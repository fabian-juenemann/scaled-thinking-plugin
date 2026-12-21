import test from "node:test";
import { verifyCodeMode } from "../code-mode-probe.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..", "..");
const DIST = join(ROOT, "dist");
const INSTALL_CLI = join(DIST, "install.mjs");

// Managed Windows runners may deny Win32_Process queries. In that case the
// uninstaller must leave the child alive. Still test all of the config edits.
async function checkOwnedChild(t, child, stopped) {
  const denied = process.platform === "win32" && spawnSync("powershell.exe", [
    "-NoProfile", "-NonInteractive", "-Command",
    'try { $null = Get-CimInstance Win32_Process -Filter "ProcessId=$PID" -ErrorAction Stop } catch { if ($_.FullyQualifiedErrorId -match "0x80041003") { exit 77 } else { throw } }',
  ], { windowsHide: true, timeout: 5000 }).status === 77;
  if (denied) {
    assert.equal(stopped.includes(child.pid), false, "never stop an unverifiable PID");
    assert.doesNotThrow(() => process.kill(child.pid, 0), "unverifiable child must still be alive");
  }
  await t.test("uninstall stops its identified running server", { skip: denied && "Win32_Process access denied, fail-closed behavior verified" }, () => {
    assert.ok(stopped.includes(child.pid), "uninstall must stop its verified child");
  });
}

function runCli(args, env) {
  return spawnSync(process.execPath, [INSTALL_CLI, ...args], {
    env: { ...process.env, ...env },
    encoding: "utf8",
    windowsHide: true,
  });
}

test("installer lifecycle on Codex TOML preserves foreign entries across plan, apply, update, rollback and uninstall (DF-10)", () => {
  const base = mkdtempSync(join(tmpdir(), "st-inst-codex-"));
  const stateDir = join(base, "Max Müller App");
  const codexCfg = join(base, "config.toml");
  const v2Source = join(base, "v2-src");
  mkdirSync(v2Source, { recursive: true });

  try {
    const initialToml = `[mcp_servers.foreign_tool]\ncommand = "python"\nargs = ["tool.py"]\n`;
    writeFileSync(codexCfg, initialToml, "utf8");

    // 1. Dry-run plan changes nothing
    const planRes = runCli(["plan", "--client", "codex", "--config", codexCfg, "--version", "0.1.0", "--source", DIST, "--json"], {
      SCALED_THINKING_STATE_DIR: stateDir,
    });
    assert.equal(planRes.status, 0, planRes.stderr);
    const plan = JSON.parse(planRes.stdout);
    assert.equal(readFileSync(codexCfg, "utf8"), initialToml);
    assert.equal(existsSync(join(stateDir, "app")), false);

    // 2. Apply with WRONG plan-sha must fail
    const badApply = runCli(
      ["apply", "--client", "codex", "--config", codexCfg, "--version", "0.1.0", "--source", DIST, "--plan-sha", "0".repeat(64)],
      { SCALED_THINKING_STATE_DIR: stateDir }
    );
    assert.equal(badApply.status, 1);

    // 3. Apply with EXACT plan-sha succeeds & stores pending resume task
    const applyRes = runCli(
      ["apply", "--client", "codex", "--config", codexCfg, "--version", "0.1.0", "--source", DIST, "--plan-sha", plan.plan_sha, "--task", "Sharpen idea", "--json"],
      { SCALED_THINKING_STATE_DIR: stateDir }
    );
    assert.equal(applyRes.status, 0, applyRes.stderr);
    for (const file of ["CODE-MODE.md", "code-mode.mjs", "code-mode.d.mts", "worksheets.html"]) {
      assert.deepEqual(readFileSync(join(stateDir, "app", "v0.1.0", file)), readFileSync(join(DIST, file)));
    }
    const afterApplyToml = readFileSync(codexCfg, "utf8");
    assert.match(afterApplyToml, /\[mcp_servers\.foreign_tool\]/);
    assert.match(afterApplyToml, /\[mcp_servers\.scaled-thinking\]/);
    assert.match(afterApplyToml, /launcher\.mjs/);

    // 4. install_verify passes
    const verifyRes = runCli(["install_verify", "--client", "codex", "--config", codexCfg, "--json"], {
      SCALED_THINKING_STATE_DIR: stateDir,
    });
    assert.equal(verifyRes.status, 0, verifyRes.stderr);
    assert.equal(JSON.parse(verifyRes.stdout).ok, true);

    // 5. Update to v0.2.0: 0 client config edits; wrong SHA fails
    const v2Server = join(v2Source, "server.mjs");
    copyFileSync(join(DIST, "server.mjs"), v2Server);
    writeFileSync(v2Server, readFileSync(v2Server, "utf8") + "\n// v0.2.0\n", "utf8");
    const v2Sha = createHash("sha256").update(readFileSync(v2Server)).digest("hex");

    const badUpd = runCli(["update", "--version", "0.2.0", "--source", v2Source, "--expected-sha", "f".repeat(64)], {
      SCALED_THINKING_STATE_DIR: stateDir,
    });
    assert.equal(badUpd.status, 1);

    const updRes = runCli(["update", "--version", "0.2.0", "--source", v2Source, "--expected-sha", v2Sha, "--json"], {
      SCALED_THINKING_STATE_DIR: stateDir,
    });
    assert.equal(updRes.status, 0, updRes.stderr);
    assert.equal(JSON.parse(updRes.stdout).active, "v0.2.0");
    assert.equal(readFileSync(codexCfg, "utf8"), afterApplyToml, "update must not touch client config");

    // 6. Rollback back to v0.1.0 without touching state or config
    const metaBefore = readFileSync(join(stateDir, "state", "meta.json"), "utf8");
    const rbRes = runCli(["rollback", "--json"], { SCALED_THINKING_STATE_DIR: stateDir });
    assert.equal(rbRes.status, 0, rbRes.stderr);
    assert.equal(JSON.parse(rbRes.stdout).active, "v0.1.0");
    assert.equal(readFileSync(join(stateDir, "state", "meta.json"), "utf8"), metaBefore);
    assert.equal(readFileSync(codexCfg, "utf8"), afterApplyToml);

    // 7. Uninstall removes ONLY scaled-thinking, preserves foreign_tool; 2nd uninstall is clean no-op
    const un1 = runCli(["uninstall", "--client", "codex", "--config", codexCfg, "--json"], {
      SCALED_THINKING_STATE_DIR: stateDir,
    });
    assert.equal(un1.status, 0, un1.stderr);
    const afterUnToml = readFileSync(codexCfg, "utf8");
    assert.match(afterUnToml, /\[mcp_servers\.foreign_tool\]/);
    assert.ok(!afterUnToml.includes("[mcp_servers.scaled-thinking]"));
    assert.equal(existsSync(join(stateDir, "app")), false);

    const un2 = runCli(["uninstall", "--client", "codex", "--config", codexCfg, "--json"], {
      SCALED_THINKING_STATE_DIR: stateDir,
    });
    assert.equal(un2.status, 0, un2.stderr);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("installer JSON adapter (Antigravity / Cursor / Claude Code) preserves foreign entries (DF-10) and stops own server on uninstall", async (t) => {
  const base = mkdtempSync(join(tmpdir(), "st-inst-json-"));
  const stateDir = join(base, "state-root");
  const jsonCfg = join(base, "mcp_config.json");

  try {
    writeFileSync(
      jsonCfg,
      JSON.stringify({ mcpServers: { existing_server: { command: "npx", args: ["-y", "demo"] } } }, null, 2),
      "utf8"
    );

    const plan = JSON.parse(
      runCli(["plan", "--client", "antigravity", "--config", jsonCfg, "--version", "0.1.0", "--source", DIST, "--json"], {
        SCALED_THINKING_STATE_DIR: stateDir,
      }).stdout
    );

    // Simulate concurrent foreign edit AFTER plan and BEFORE apply (DF-10)
    writeFileSync(
      jsonCfg,
      JSON.stringify(
        {
          mcpServers: {
            existing_server: { command: "npx", args: ["-y", "demo"] },
            concurrent_foreign: { command: "node", args: ["other.js"] },
          },
        },
        null,
        2
      ),
      "utf8"
    );

    const applyRes = runCli(
      ["apply", "--client", "antigravity", "--config", jsonCfg, "--version", "0.1.0", "--source", DIST, "--plan-sha", plan.plan_sha, "--json"],
      { SCALED_THINKING_STATE_DIR: stateDir }
    );
    assert.equal(applyRes.status, 0, applyRes.stderr);

    const merged = JSON.parse(readFileSync(jsonCfg, "utf8"));
    assert.ok(merged.mcpServers.existing_server);
    assert.ok(merged.mcpServers.concurrent_foreign, "DF-10 concurrent foreign entry must survive apply");
    assert.ok(merged.mcpServers["scaled-thinking"]);

    // Start a real server via launcher.mjs so its PID is registered, then verify uninstall stops it cleanly
    const running = spawn(process.execPath, [join(stateDir, "app", "launcher.mjs")], {
      env: { ...process.env, SCALED_THINKING_STATE_DIR: stateDir },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    t.after(() => { if (running.exitCode === null) running.kill(); });
    await new Promise((r) => setTimeout(r, 300));

    const unRes = runCli(["uninstall", "--client", "antigravity", "--config", jsonCfg, "--json"], {
      SCALED_THINKING_STATE_DIR: stateDir,
    });
    assert.equal(unRes.status, 0, unRes.stderr);
    const unData = JSON.parse(unRes.stdout);
    await checkOwnedChild(t, running, unData.stopped_pids);

    const afterUn = JSON.parse(readFileSync(jsonCfg, "utf8"));
    assert.ok(afterUn.mcpServers.existing_server);
    assert.ok(afterUn.mcpServers.concurrent_foreign);
    assert.equal(afterUn.mcpServers["scaled-thinking"], undefined);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("installer manifest subcommand emits valid manifest.v1 JSON", () => {
  const base = mkdtempSync(join(tmpdir(), "st-manifest-fixture-"));
  const fixtureAsset = join(base, "dummy-bundle.zip");
  writeFileSync(fixtureAsset, "PK\x03\x04dummy-release-asset\n", "utf8");
  try {
    const res = runCli([
      "manifest",
      "--version",
      "0.1.0",
      "--commit",
      "a".repeat(40),
      "--zip",
      fixtureAsset,
      "--mcpb",
      fixtureAsset,
      "--install-md",
      join(ROOT, "INSTALL.md"),
    ], {});
    assert.equal(res.status, 0, res.stderr);
    const mf = JSON.parse(res.stdout);
    assert.equal(mf.schema, "scaled-thinking/manifest/v1");
    assert.equal(mf.artifacts.release_zip.url, "https://github.com/fabian-juenemann/scaled-thinking-plugin/releases/download/v0.1.0/scaled-thinking-v0.1.0.zip");
    assert.equal(mf.artifacts.mcpb.url, "https://github.com/fabian-juenemann/scaled-thinking-plugin/releases/download/v0.1.0/scaled-thinking-v0.1.0.mcpb");
    assert.match(mf.artifacts.mcpb.sha256, /^[0-9a-f]{64}$/);
    assert.match(mf.install_md_sha256, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("installer handles --client=value syntax, UTF-8 BOM JSON, Codex multiline TOML, and PID-reuse safety", async () => {
  const base = mkdtempSync(join(tmpdir(), "st-inst-edge-"));
  const stateDir = join(base, "state");
  const bomJson = join(base, "bom.json");
  const multiToml = join(base, "multi.toml");

  const innocent = spawn(process.execPath, ["-e", "setTimeout(() => {}, 15000)"], {
    stdio: "ignore",
    windowsHide: true,
  });

  try {
    // 1. --client=codex equals syntax
    const planEq = runCli(["plan", "--client=codex", `--config=${multiToml}`, "--version=0.1.0", `--source=${DIST}`, "--json"], {
      SCALED_THINKING_STATE_DIR: stateDir,
    });
    assert.equal(planEq.status, 0, planEq.stderr);
    const parsedEq = JSON.parse(planEq.stdout);
    assert.equal(parsedEq.client, "codex");

    // 2. Codex TOML with multiline triple-quoted string containing [mcp_servers.scaled-thinking]
    writeFileSync(multiToml, 'note = """\n[mcp_servers.scaled-thinking]\n"""\n', "utf8");
    const applyToml = runCli(
      ["apply", "--client=codex", `--config=${multiToml}`, "--version=0.1.0", `--source=${DIST}`, `--plan-sha=${parsedEq.plan_sha}`, "--json"],
      { SCALED_THINKING_STATE_DIR: stateDir }
    );
    assert.equal(applyToml.status, 0, applyToml.stderr);
    const afterToml = readFileSync(multiToml, "utf8");
    assert.match(afterToml, /note = """/);
    assert.match(afterToml, /launcher\.mjs/);

    // 3. UTF-8 BOM JSON config handled cleanly
    writeFileSync(bomJson, '\uFEFF{"mcpServers":{"other":{"command":"echo","args":["hi"]}}}\n', "utf8");
    const planJson = JSON.parse(
      runCli(["plan", "--client=cursor", `--config=${bomJson}`, "--version=0.1.0", `--source=${DIST}`, "--json"], {
        SCALED_THINKING_STATE_DIR: stateDir,
      }).stdout
    );
    const applyJson = runCli(
      ["apply", "--client=cursor", `--config=${bomJson}`, "--version=0.1.0", `--source=${DIST}`, `--plan-sha=${planJson.plan_sha}`, "--json"],
      { SCALED_THINKING_STATE_DIR: stateDir }
    );
    assert.equal(applyJson.status, 0, applyJson.stderr);
    const mergedBom = JSON.parse(readFileSync(bomJson, "utf8"));
    assert.ok(mergedBom.mcpServers.other);
    assert.ok(mergedBom.mcpServers["scaled-thinking"]);

    // 4. Uninstall MUST NOT kill an unrelated live PID listed in stale server-pids.json
    mkdirSync(join(stateDir, "state"), { recursive: true });
    writeFileSync(join(stateDir, "state", "server-pids.json"), JSON.stringify([innocent.pid]) + "\n", "utf8");
    const unRes = runCli(["uninstall", "--client=cursor", `--config=${bomJson}`, "--json"], {
      SCALED_THINKING_STATE_DIR: stateDir,
    });
    assert.equal(unRes.status, 0, unRes.stderr);
    const unData = JSON.parse(unRes.stdout);
    assert.equal(unData.stopped_pids.includes(innocent.pid), false, "uninstall must not kill unrelated PID");
    // Verify innocent process is still alive
    assert.doesNotThrow(() => process.kill(innocent.pid, 0));
  } finally {
    try { innocent.kill(); } catch { /* ignore */ }
    rmSync(base, { recursive: true, force: true });
  }
});

test("Branch 4 staging install flow, same-path apply skip, schema check before mutations, and full-path PID safety", async (t) => {
  const base = mkdtempSync(join(tmpdir(), "st-inst-branch4-"));
  const stateDir = join(base, "state-root");
  const staging = join(base, "staging-v0.1.0");
  const cfgPath = join(base, "mcp_config.json");
  const otherAppDir = join(base, "unrelated-app");
  mkdirSync(staging, { recursive: true });
  mkdirSync(otherAppDir, { recursive: true });

  // Populate staging directory exactly like an unpacked release ZIP
  for (const f of ["launcher.mjs", "server.mjs", "install.mjs"]) {
    copyFileSync(join(DIST, f), join(staging, f));
  }
  for (const folder of ["ui", "skills", "contracts"]) {
    cpSync(join(ROOT, folder), join(staging, folder), { recursive: true });
  }

  // Spawn an unrelated Node process whose script is literally named "server.mjs" OUTSIDE <root>/app/
  // AND pass our own launcher.mjs path as a CLI argument to it -- uninstall MUST NOT kill it!
  const foreignScript = join(otherAppDir, "server.mjs");
  writeFileSync(foreignScript, "setTimeout(() => {}, 20000);\n", "utf8");
  const foreignProc = spawn(process.execPath, [foreignScript, join(stateDir, "app", "launcher.mjs")], { stdio: "ignore", windowsHide: true });

  // Also spawn a live `node --run=build <own launcher.mjs>` child process -- uninstall MUST NOT kill it!
  writeFileSync(join(otherAppDir, "wait.mjs"), "process.stdin.resume(); process.stdin.on('end', () => process.exit(0));\n", "utf8");
  writeFileSync(
    join(otherAppDir, "package.json"),
    JSON.stringify({ name: "foreign-run", scripts: { build: `"${process.execPath}" wait.mjs` } }),
    "utf8"
  );
  const runFlagProc = spawn(process.execPath, ["--run=build", join(stateDir, "app", "launcher.mjs")], {
    cwd: otherAppDir,
    stdio: ["pipe", "ignore", "ignore"],
    windowsHide: true,
  });

  const runFrom = (scriptPath, args, env) =>
    spawnSync(process.execPath, [scriptPath, ...args], {
      env: { ...process.env, ...env },
      encoding: "utf8",
      windowsHide: true,
    });

  try {
    const initialCfg = JSON.stringify({ mcpServers: { keep_me: { command: "echo", args: ["ok"] } } }, null, 2);
    writeFileSync(cfgPath, initialCfg, "utf8");

    // 1. Exact Branch 4 documented flow: plan from staging (changes nothing), then apply with matching flags
    const stagingCli = join(staging, "install.mjs");
    const planRes = runFrom(
      stagingCli,
      ["plan", "--client", "antigravity", "--version", "0.1.0", "--source", staging, "--config", cfgPath, "--json"],
      { SCALED_THINKING_STATE_DIR: stateDir }
    );
    assert.equal(planRes.status, 0, planRes.stderr);
    const plan = JSON.parse(planRes.stdout);
    assert.equal(existsSync(join(stateDir, "app")), false, "plan must leave app/ untouched");
    assert.equal(readFileSync(cfgPath, "utf8"), initialCfg, "plan must leave client config untouched");

    const applyRes = runFrom(
      stagingCli,
      ["apply", "--client", "antigravity", "--version", "0.1.0", "--source", staging, "--config", cfgPath, "--plan-sha", plan.plan_sha, "--json"],
      { SCALED_THINKING_STATE_DIR: stateDir }
    );
    assert.equal(applyRes.status, 0, applyRes.stderr);

    const verifyRes = runFrom(
      join(stateDir, "app", "v0.1.0", "install.mjs"),
      ["install_verify", "--client", "antigravity", "--config", cfgPath, "--json"],
      { SCALED_THINKING_STATE_DIR: stateDir }
    );
    assert.equal(verifyRes.status, 0, verifyRes.stderr);
    assert.equal(JSON.parse(verifyRes.stdout).ok, true);

    // 2. Re-running apply when --source === <root>/app/v0.1.0 skips self-copy instead of throwing ERR_FS_CP_EINVAL
    const installedVerDir = join(stateDir, "app", "v0.1.0");
    copyFileSync(join(stateDir, "app", "launcher.mjs"), join(installedVerDir, "launcher.mjs"));
    const sameSrcApply = runFrom(
      join(installedVerDir, "install.mjs"),
      ["apply", "--client", "antigravity", "--version", "0.1.0", "--source", installedVerDir, "--config", cfgPath, "--plan-sha", plan.plan_sha, "--json"],
      { SCALED_THINKING_STATE_DIR: stateDir }
    );
    assert.equal(sameSrcApply.status, 0, sameSrcApply.stderr);

    // 3. Schema compatibility check runs BEFORE mutating client config or app/current.json
    const currentBefore = readFileSync(join(stateDir, "app", "current.json"), "utf8");
    const cfgBeforeSchemaFail = readFileSync(cfgPath, "utf8");
    writeFileSync(join(stateDir, "state", "meta.json"), JSON.stringify({ state_id: "future", state_schema_version: 99 }) + "\n", "utf8");
    const planV2 = JSON.parse(
      runFrom(
        stagingCli,
        ["plan", "--client", "antigravity", "--version", "0.2.0", "--source", staging, "--config", cfgPath, "--json"],
        { SCALED_THINKING_STATE_DIR: stateDir }
      ).stdout
    );
    const applyV2 = runFrom(
      stagingCli,
      ["apply", "--client", "antigravity", "--version", "0.2.0", "--source", staging, "--config", cfgPath, "--plan-sha", planV2.plan_sha, "--json"],
      { SCALED_THINKING_STATE_DIR: stateDir }
    );
    assert.equal(applyV2.status, 1);
    assert.match(applyV2.stderr, /state_newer_than_app/);
    assert.equal(readFileSync(join(stateDir, "app", "current.json"), "utf8"), currentBefore, "current.json must not change on schema mismatch");
    assert.equal(readFileSync(cfgPath, "utf8"), cfgBeforeSchemaFail, "client config must not change on schema mismatch");
    assert.equal(existsSync(join(stateDir, "app", "v0.2.0")), false, "new version dir must not be created on schema mismatch");

    // 4. Uninstall MUST NOT kill an unrelated "server.mjs" OR a live `node --run=build <launcher.mjs>` process
    await new Promise((r) => setTimeout(r, 250));
    // Check before uninstall. A Windows Node --run startup crash must never
    // be confused with the uninstaller having stopped a foreign process.
    const unavailable = process.platform === "win32" && runFlagProc.exitCode === 0xc0000409;
    const foreignPids = unavailable ? [foreignProc.pid] : [foreignProc.pid, runFlagProc.pid];
    writeFileSync(join(stateDir, "state", "server-pids.json"), JSON.stringify(foreignPids) + "\n", "utf8");
    const unRes = runFrom(
      join(installedVerDir, "install.mjs"),
      ["uninstall", "--client", "antigravity", "--config", cfgPath, "--json"],
      { SCALED_THINKING_STATE_DIR: stateDir }
    );
    assert.equal(unRes.status, 0, unRes.stderr);
    const stoppedList = JSON.parse(unRes.stdout).stopped_pids;
    assert.equal(stoppedList.includes(foreignProc.pid), false, "must not kill unrelated server.mjs");
    assert.equal(stoppedList.includes(runFlagProc.pid), false, "must not kill live node --run=build process");
    assert.doesNotThrow(() => process.kill(foreignProc.pid, 0), "unrelated server.mjs must still be alive");
    await t.test("the unrelated node --run=build process survives uninstall", { skip: unavailable && "Node --run crashed at startup (0xc0000409) before uninstall" }, () => {
      assert.doesNotThrow(() => process.kill(runFlagProc.pid, 0), "live node --run=build process must still be alive");
    });

    // 5. Update & rollback schema compatibility before mutations + same-path update + live umlaut+parens PID stop
    const umlautState = join(base, "Max Müller (test)");
    const umlautCfg = join(base, "umlaut_mcp.json");
    writeFileSync(umlautCfg, JSON.stringify({ mcpServers: {} }, null, 2), "utf8");
    const uPlan = JSON.parse(
      runFrom(stagingCli, ["plan", "--client", "antigravity", "--version", "0.1.0", "--source", staging, "--config", umlautCfg, "--json"], {
        SCALED_THINKING_STATE_DIR: umlautState,
      }).stdout
    );
    const uApply = runFrom(
      stagingCli,
      ["apply", "--client", "antigravity", "--version", "0.1.0", "--source", staging, "--config", umlautCfg, "--plan-sha", uPlan.plan_sha, "--json"],
      { SCALED_THINKING_STATE_DIR: umlautState }
    );
    assert.equal(uApply.status, 0, uApply.stderr);

    // Same-path update (--source === <root>/app/v0.1.0) must skip self-copy without ERR_FS_CP_EINVAL
    const uInstalledVerDir = join(umlautState, "app", "v0.1.0");
    const samePathUpd = runFrom(
      join(uInstalledVerDir, "install.mjs"),
      ["update", "--version", "0.1.0", "--source", uInstalledVerDir, "--json"],
      { SCALED_THINKING_STATE_DIR: umlautState }
    );
    assert.equal(samePathUpd.status, 0, samePathUpd.stderr);

    // Update & rollback reject incompatible schema BEFORE mutating app/ or current.json
    const uMetaPath = join(umlautState, "state", "meta.json");
    const uSavedMeta = readFileSync(uMetaPath, "utf8");
    const uCurrentBefore = readFileSync(join(umlautState, "app", "current.json"), "utf8");
    writeFileSync(uMetaPath, JSON.stringify({ state_id: "future", state_schema_version: 99 }) + "\n", "utf8");
    const failUpdSchema = runFrom(
      join(uInstalledVerDir, "install.mjs"),
      ["update", "--version", "0.2.0", "--source", staging, "--json"],
      { SCALED_THINKING_STATE_DIR: umlautState }
    );
    assert.equal(failUpdSchema.status, 1);
    assert.match(failUpdSchema.stderr, /state_newer_than_app/);
    assert.equal(existsSync(join(umlautState, "app", "v0.2.0")), false, "update must not create v0.2.0 on schema mismatch");
    assert.equal(readFileSync(join(umlautState, "app", "current.json"), "utf8"), uCurrentBefore);
    const failRbSchema = runFrom(join(uInstalledVerDir, "install.mjs"), ["rollback", "--json"], {
      SCALED_THINKING_STATE_DIR: umlautState,
    });
    assert.equal(failRbSchema.status, 1);
    assert.match(failRbSchema.stderr, /state_newer_than_app/);
    writeFileSync(uMetaPath, uSavedMeta, "utf8");

    // Live running server in space+umlaut+parentheses path ("Max Müller (test)") MUST be detected and stopped by uninstall!
    const umlautProc = spawn(process.execPath, [join(umlautState, "app", "launcher.mjs")], {
      env: { ...process.env, SCALED_THINKING_STATE_DIR: umlautState },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    try {
      await new Promise((r) => setTimeout(r, 350));
      const uUn = runFrom(
        join(uInstalledVerDir, "install.mjs"),
        ["uninstall", "--client", "antigravity", "--config", umlautCfg, "--json"],
        { SCALED_THINKING_STATE_DIR: umlautState }
      );
      assert.equal(uUn.status, 0, uUn.stderr);
      await checkOwnedChild(t, umlautProc, JSON.parse(uUn.stdout).stopped_pids);
    } finally {
      try { umlautProc.kill(); } catch { /* already stopped */ }
    }
  } finally {
    try { foreignProc.kill(); } catch { /* ignore */ }
    try {
      runFlagProc.stdin?.end();
      await new Promise((r) => {
        if (runFlagProc.exitCode !== null) return r();
        const t = setTimeout(r, 1000);
        runFlagProc.once("exit", () => { clearTimeout(t); r(); });
      });
      if (runFlagProc.exitCode === null) runFlagProc.kill();
    } catch { /* ignore */ }
    rmSync(base, { recursive: true, force: true });
  }
});

test("antigravity default config path uses ~/.gemini/config/mcp_config.json and pack-release builds verified 3-file release", async (t) => {
  const base = mkdtempSync(join(tmpdir(), "st-pack-release-"));
  const stateDir = join(base, "state-root");
  const extractDir = join(base, "unpacked Max Müller");
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  const version = String(pkg.version);

  try {
    // 1. Default Antigravity config path points to ~/.gemini/config/mcp_config.json
    const agyPlan = runCli(["plan", "--client", "antigravity", "--version", version, "--source", DIST, "--json"], {
      SCALED_THINKING_STATE_DIR: stateDir,
    });
    assert.equal(agyPlan.status, 0, agyPlan.stderr);
    const parsedPlan = JSON.parse(agyPlan.stdout);
    const normalizedCfg = String(parsedPlan.config_path).replace(/\\/g, "/");
    assert.ok(normalizedCfg.endsWith("/.gemini/config/mcp_config.json"), `unexpected antigravity path: ${normalizedCfg}`);

    // 2. Run pack-release.mjs and verify all 3 release files + manifest SHA-256 integrity
    const packRes = spawnSync(process.execPath, [join(ROOT, "scripts", "pack-release.mjs"), "--out-dir", base], {
      cwd: ROOT,
      encoding: "utf8",
      windowsHide: true,
    });
    assert.equal(packRes.status, 0, packRes.stderr || packRes.stdout);
    assert.match(packRes.stdout, /\s+1\.\s+.*\.mcpb[\s\S]*\s+2\.\s+.*\.zip[\s\S]*\s+3\.\s+.*manifest\.json/, "pack-release console numbering must be 1, 2, 3");

    const mcpbFile = join(base, `scaled-thinking-v${version}.mcpb`);
    const zipFile = join(base, `scaled-thinking-v${version}.zip`);
    const mfFile = join(base, "manifest.json");
    assert.ok(existsSync(mcpbFile), "versioned .mcpb missing");
    assert.ok(existsSync(zipFile), "versioned .zip missing");
    assert.ok(existsSync(mfFile), "manifest.json missing");

    const mf = JSON.parse(readFileSync(mfFile, "utf8"));
    assert.equal(mf.schema, "scaled-thinking/manifest/v1");
    assert.equal(mf.version, version);
    const schema = JSON.parse(readFileSync(join(ROOT, "contracts/manifest.v1.schema.json"), "utf8"));
    assert.match(mf.version, new RegExp(schema.properties.version.pattern));
    if (packRes.stdout.includes("Local preview")) assert.equal(mf.release_commit, "0".repeat(40));
    assert.equal(mf.artifacts.release_zip.url, `https://github.com/fabian-juenemann/scaled-thinking-plugin/releases/download/v${version}/scaled-thinking-v${version}.zip`);
    assert.equal(mf.artifacts.mcpb.url, `https://github.com/fabian-juenemann/scaled-thinking-plugin/releases/download/v${version}/scaled-thinking-v${version}.mcpb`);
    assert.equal(mf.artifacts.release_zip.sha256, createHash("sha256").update(readFileSync(zipFile)).digest("hex"));
    assert.equal(mf.artifacts.mcpb.sha256, createHash("sha256").update(readFileSync(mcpbFile)).digest("hex"));
    assert.equal(mf.install_md_sha256, createHash("sha256").update(readFileSync(join(ROOT, "INSTALL.md"))).digest("hex"));
    assert.deepEqual(Object.keys(mf.artifacts).sort(), ["mcpb", "release_zip"]);

    // 3. Extract release ZIP via OS tar and verify required runtime files + thin manifests
    mkdirSync(extractDir, { recursive: true });
    const tarCmd = process.platform === "win32" ? join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar";
    const unzipRes = spawnSync(tarCmd, ["-xf", zipFile, "-C", extractDir], { encoding: "utf8", windowsHide: true });
    assert.equal(unzipRes.status, 0, unzipRes.stderr);

    for (const rel of [
      "launcher.mjs",
      "server.mjs",
      "install.mjs",
      "INSTALL.md",
      "NOTICE",
      "plugin.json",
      "mcp.json",
      ".antigravity-plugin/plugin.json",
      "mcp_config.json",
      ".claude-plugin/plugin.json",
      "tools/read.mjs",
      "tools/learn.mjs",
      "tools/evolve.mjs",
      "tools/secure.mjs",
      "ui/favicon.svg",
      "assets/logo.png",
      "assets/logo-light-256.png",
      "assets/logo-dark-256.png",
      "assets/logo-light-64.png",
      "assets/logo-dark-64.png",
      "skills/start/SKILL.md",
      "code-mode.mjs",
      "worksheets.html",
      "code-mode.d.mts",
      "skills/project/SKILL.md",
      "skills/secure/SKILL.md",
      "packs/ai-check/PACK.md",
      "packs/pricing-and-monetization/PACK.md",
      "cards/prompt-records.md",
      "cards/present-methods.md",
      "contracts/manifest.v1.schema.json",
      "examples/competence-hook.mjs",
      "examples/claude-code.settings.json",
      "examples/codex.hooks.json",
      "examples/AGENTS-SNIPPET.md",
      "examples/README.md",
    ]) {
      assert.ok(existsSync(join(extractDir, rel)), `release zip missing ${rel}`);
    }
    assert.equal(existsSync(join(extractDir, "assets", "social-preview.jpg")), false, "release zip must exclude assets/social-preview.jpg");
    assert.equal(existsSync(join(extractDir, "docs")), false, "release zip must exclude docs/");
    assert.equal(existsSync(join(extractDir, "docs", "assets", "social-preview.jpg")), false, "release zip must exclude docs/assets/social-preview.jpg");
    assert.equal(existsSync(join(extractDir, "docs", "assets", "scaled-thinking-plugin-header-light.webp")), false, "release zip must exclude README header light WebP");
    assert.equal(existsSync(join(extractDir, "docs", "assets", "scaled-thinking-plugin-header-dark.webp")), false, "release zip must exclude README header dark WebP");
    assert.deepEqual(readdirSync(extractDir, { recursive: true }).filter((f) => String(f).toLowerCase().endsWith(".webp")), [], "release zip must contain zero WebP files");

    // Verify exact 6 B1 skills (zero extra non-skill dirs under skills/) and 16 packs inside unpacked ZIP
    const zipSkills = readdirSync(join(extractDir, "skills")).sort();
    assert.deepEqual(zipSkills, ["evolve", "learn", "project", "read", "secure", "start"]);
    const zipPacks = readdirSync(join(extractDir, "packs")).sort();
    assert.equal(zipPacks.length, 16, `expected 16 packs in zip, got ${zipPacks.length}`);

    const noticeTxt = readFileSync(join(extractDir, "NOTICE"), "utf8");
    assert.match(noticeTxt, /gitleaks[\s\S]*MIT/i, "NOTICE in zip must attribute Gitleaks (MIT)");
    assert.match(noticeTxt, /Cisco[\s\S]*mcp-scanner[\s\S]*Apache-2\.0|Cisco[\s\S]*Apache-2\.0[\s\S]*mcp-scanner/i, "NOTICE in zip must attribute Cisco AI Defense mcp-scanner (Apache-2.0)");

    const pluginJson = JSON.parse(readFileSync(join(extractDir, "plugin.json"), "utf8"));
    assert.equal(pluginJson.$schema, "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json");
    assert.equal(pluginJson.version, version);
    const iface = pluginJson.extensions["com.openai"].interface;
    assert.ok(iface.shortDescription.length <= 30, "shortDescription must be <= 30 chars");
    assert.match(iface.longDescription, /File checks and private tests run locally on your device; chat messages are processed by your AI app\./);
    assert.doesNotMatch(pluginJson.description + " " + iface.longDescription, /\bsafe prototypes\b/i);
    assert.doesNotMatch(iface.defaultPrompt.join(" "), /active recall|7-day check/i);
    assert.equal(iface.logo, "./assets/logo.png");
    assert.equal(iface.logoDark, undefined);
    assert.equal(iface.composerIcon, "./assets/logo.png");
    assert.equal(iface.composerIconDark, undefined);
    assert.equal(iface.brandColor, "#2f5bea");
    assert.equal(iface.brandColorDark, "#7c9cff");
    assert.deepEqual(iface.defaultPrompt, [
      "Show me what I can do with you, and help me pick where to start.",
      "Stress-test a business idea, numbers or AI advice with me before I decide.",
      "Quiz me on a study topic first, then help me close the gaps so it sticks.",
    ]);
    for (const p of iface.defaultPrompt) {
      assert.ok(typeof p === "string" && p.length > 0 && p.length <= 128 && !p.includes("\n") && !p.includes("@"));
    }
    // Check PNG magic header & square dimensions on bundled logo PNGs (including transparent 512x512 logo.png)
    for (const [fname, expectedPx] of [["logo.png", 512], ["logo-light-256.png", 256], ["logo-dark-256.png", 256], ["logo-light-64.png", 64], ["logo-dark-64.png", 64]]) {
      const buf = readFileSync(join(extractDir, "assets", fname));
      assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", `${fname} must be valid PNG`);
      assert.equal(buf.readUInt32BE(16), expectedPx, `${fname} width`);
      assert.equal(buf.readUInt32BE(20), expectedPx, `${fname} height`);
    }

    const mcpJson = JSON.parse(readFileSync(join(extractDir, "mcp.json"), "utf8"));
    assert.equal(mcpJson.$schema, "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json");
    assert.equal(mcpJson.mcpServers["scaled-thinking"].type, "stdio");

    // 4. Verify .mcpb manifest version matches package.json (0 version drift)
    const mcpbExtract = join(base, "mcpb-unpacked");
    mkdirSync(mcpbExtract, { recursive: true });
    const unMcpb = spawnSync(tarCmd, ["-xf", mcpbFile, "-C", mcpbExtract], { encoding: "utf8", windowsHide: true });
    assert.equal(unMcpb.status, 0, unMcpb.stderr);
    const mcpbMf = JSON.parse(readFileSync(join(mcpbExtract, "manifest.json"), "utf8"));
    assert.equal(mcpbMf.version, version);
    for (const dir of [extractDir, mcpbExtract]) {
      const probe = await verifyCodeMode(dir);
      t.diagnostic("Packaged Code Mode " + JSON.stringify(probe));
    }
    for (const rel of [
      "examples/competence-hook.mjs",
      "examples/claude-code.settings.json",
      "examples/codex.hooks.json",
      "examples/AGENTS-SNIPPET.md",
      "examples/README.md",
    ]) {
      assert.ok(existsSync(join(mcpbExtract, rel)), `.mcpb missing ${rel}`);
    }
    assert.equal(existsSync(join(mcpbExtract, "assets", "social-preview.jpg")), false, ".mcpb must exclude assets/social-preview.jpg");
    assert.equal(existsSync(join(mcpbExtract, "docs")), false, ".mcpb must exclude docs/");
    assert.equal(existsSync(join(mcpbExtract, "docs", "assets", "social-preview.jpg")), false, ".mcpb must exclude docs/assets/social-preview.jpg");
    assert.equal(existsSync(join(mcpbExtract, "docs", "assets", "scaled-thinking-plugin-header-light.webp")), false, ".mcpb must exclude README header light WebP");
    assert.equal(existsSync(join(mcpbExtract, "docs", "assets", "scaled-thinking-plugin-header-dark.webp")), false, ".mcpb must exclude README header dark WebP");
    assert.deepEqual(readdirSync(mcpbExtract, { recursive: true }).filter((f) => String(f).toLowerCase().endsWith(".webp")), [], ".mcpb must contain zero WebP files");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("install_verify warns when a stale Codex plugin cache shadows local MCP", () => {
  const base = mkdtempSync(join(tmpdir(), "st-stale-cache-"));
  const stateDir = join(base, "state");
  const codexDir = join(base, ".codex");
  const codexCfg = join(codexDir, "config.toml");
  const staleCache = join(codexDir, "plugins", "cache", "created-by-me-remote", "scaled-thinking", "0.6.5");
  mkdirSync(staleCache, { recursive: true });
  writeFileSync(codexCfg, "", "utf8");
  try {
    const planRes = runCli(["plan", "--client", "codex", "--config", codexCfg, "--version", "0.7.0", "--source", DIST, "--json"], {
      SCALED_THINKING_STATE_DIR: stateDir,
    });
    assert.equal(planRes.status, 0, planRes.stderr);
    const plan = JSON.parse(planRes.stdout);
    const applyRes = runCli(["apply", "--client", "codex", "--config", codexCfg, "--version", "0.7.0", "--source", DIST, "--plan-sha", plan.plan_sha, "--json"], {
      SCALED_THINKING_STATE_DIR: stateDir,
    });
    assert.equal(applyRes.status, 0, applyRes.stderr);
    const ver = runCli(["install_verify", "--client", "codex", "--config", codexCfg, "--json"], {
      SCALED_THINKING_STATE_DIR: stateDir,
    });
    assert.equal(ver.status, 0, ver.stderr);
    const parsed = JSON.parse(ver.stdout);
    assert.equal(parsed.ok, true);
    assert.ok(parsed.warnings.some((w) => w.includes("stale_codex_plugin_cache:created-by-me-remote/scaled-thinking/0.6.5")), JSON.stringify(parsed));

    // Also install Antigravity (updating receipt.client to antigravity), then verify codex with explicit --client codex + --config codexCfg
    const agCfg = join(base, "mcp_config.json");
    writeFileSync(agCfg, "{}\n", "utf8");
    const agPlan = JSON.parse(runCli(["plan", "--client", "antigravity", "--config", agCfg, "--version", "0.7.0", "--source", DIST, "--json"], { SCALED_THINKING_STATE_DIR: stateDir }).stdout);
    assert.equal(runCli(["apply", "--client", "antigravity", "--config", agCfg, "--version", "0.7.0", "--source", DIST, "--plan-sha", agPlan.plan_sha, "--json"], { SCALED_THINKING_STATE_DIR: stateDir }).status, 0);
    // Verify switching --client without --config does not reuse the other client's receipt.config_path
    const crossVerify = runCli(["install_verify", "--client", "codex", "--config", codexCfg, "--json"], { SCALED_THINKING_STATE_DIR: stateDir });
    assert.equal(crossVerify.status, 0, crossVerify.stderr);
    assert.equal(JSON.parse(crossVerify.stdout).ok, true);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("install.mjs self-test detects synthetic canary with zero leak in raw MCP response and report", () => {
  const res = runCli(["self-test", "--json"]);
  assert.equal(res.status, 0, res.stderr || res.stdout);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
  assert.equal(parsed.canary_scan.detected, true);
  assert.equal(parsed.canary_scan.zero_canary_in_mcp_response, true);
  assert.equal(parsed.canary_scan.zero_canary_in_report, true);
  const expected16 = [
    "ai-check", "break-even", "clear-article", "letters-and-notices", "marketing-strategy",
    "money-and-quotes", "numbers-sanity", "present", "pricing-and-monetization", "rehearse",
    "sales-and-discovery", "start-prompt", "strategy-check", "teach-and-handover",
    "team-ai-rules", "team-retro",
  ];
  assert.deepEqual([...parsed.packs].sort(), expected16, `self-test expected all 16 packs, got ${JSON.stringify(parsed.packs)}`);
  assert.ok(["available", "skipped"].includes(parsed.container_runtime.status));
});
