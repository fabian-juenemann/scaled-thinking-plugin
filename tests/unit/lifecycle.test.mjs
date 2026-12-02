import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";

const ROOT = resolve(import.meta.dirname, "..", "..");
const DIST = join(ROOT, "dist");
const INSTALL_CLI = join(DIST, "install.mjs");

function runCli(args, stateDir) {
  return spawnSync(process.execPath, [INSTALL_CLI, ...args], {
    env: { ...process.env, SCALED_THINKING_STATE_DIR: stateDir },
    encoding: "utf8",
    windowsHide: true,
  });
}

function applyRaw(client, cfg, version, stateDir, extra = [], source = DIST) {
  const planRes = runCli(["plan", "--client", client, "--config", cfg, "--version", version, "--source", source, "--json"], stateDir);
  assert.equal(planRes.status, 0, planRes.stderr);
  const plan = JSON.parse(planRes.stdout);
  return runCli(["apply", "--client", client, "--config", cfg, "--version", version, "--source", source, "--plan-sha", plan.plan_sha, "--json", ...extra], stateDir);
}

function planApply(client, cfg, version, stateDir, extra = []) {
  const res = applyRaw(client, cfg, version, stateDir, extra);
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.stdout);
}

function httpRequest(urlStr, opts = {}) {
  const url = new URL(urlStr);
  return new Promise((done, reject) => {
    const req = http.request({ hostname: url.hostname, port: Number(url.port), path: url.pathname + url.search, method: opts.method || "GET", headers: opts.headers || {} }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => done({ status: res.statusCode, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

function startLauncher(stateDir, urlFile) {
  const child = spawn(process.execPath, [join(stateDir, "app", "launcher.mjs")], {
    env: { ...process.env, SCALED_THINKING_STATE_DIR: stateDir, SCALED_THINKING_TEST_URL_FILE: urlFile, SCALED_THINKING_ASSETS_DIR: ROOT },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  const pending = new Map();
  let nextId = 1;
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d.toString("utf8")));
  createInterface({ input: child.stdout }).on("line", (line) => {
    const msg = JSON.parse(line);
    if (pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  });
  return {
    async call(name, args) {
      const id = nextId++;
      const msg = await new Promise((done, reject) => {
        const timer = setTimeout(() => reject(new Error(`RPC timeout ${name}: ${stderr}`)), 10000);
        pending.set(id, (m) => { clearTimeout(timer); done(m); });
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }) + "\n");
      });
      return JSON.parse(msg.result.content[0].text);
    },
    close() { child.stdin.end(); child.kill(); },
  };
}

async function approveGate(srv, urlFile, args) {
  const opened = await srv.call("gate_open", args);
  const pageUrl = readFileSync(urlFile, "utf8").trim();
  const port = new URL(pageUrl).port;
  const page = await httpRequest(pageUrl);
  const token = page.body.match(/name="gate_token"\s+value="([0-9a-f]+)"/)[1];
  const origin = `http://127.0.0.1:${port}`;
  const post = await httpRequest(`${origin}/decide`, {
    method: "POST",
    headers: { Host: `127.0.0.1:${port}`, Origin: origin, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ gate_token: token, decision: "approve" }).toString(),
  });
  assert.equal(post.status, 200, post.body);
  const status = await srv.call("gate_status", { gate_id: opened.gate_id, wait_ms: 200 });
  assert.equal(status.decision, "approve");
  return { status, html: page.body };
}

test("Codex lifecycle keeps foreign TOML byte-exact and restores user keys after uninstall and re-apply", async () => {
  const base = mkdtempSync(join(tmpdir(), "st-life-codex-"));
  const stateDir = join(base, "state-root");
  const cfg = join(base, "config.toml");
  const projectDir = join(base, "Projekt Zwei");
  const urlFile = join(base, "url.txt");
  mkdirSync(projectDir, { recursive: true });
  const foreign = `# my codex settings\n\nmodel = "o3"\n\n\n[mcp_servers.foreign_tool]\ncommand = "python"   # keep this comment\nargs = ["tool.py"]\n\n\n\n[profiles.work]\nmodel = "x"\n`;
  writeFileSync(cfg, foreign, "utf8");

  try {
    planApply("codex", cfg, "0.1.0", stateDir);
    const afterApply = readFileSync(cfg, "utf8");
    assert.ok(afterApply.startsWith(foreign), "foreign TOML must stay a byte-exact prefix");

    // The person adds own options to our block and a sub-table
    const edited = afterApply.replace(/(args = \[[^\n]*launcher\.mjs"\]\n)/, "$1startup_timeout_sec = 45\n") + `\n[mcp_servers.scaled-thinking.env]\nFOO = "bar"\n`;
    assert.ok(edited.includes("startup_timeout_sec = 45"));
    writeFileSync(cfg, edited, "utf8");

    // Update to v0.2.0, then same-version apply keeps previous and does not rewrite or back up the config
    const v2 = join(base, "v2-src");
    mkdirSync(v2, { recursive: true });
    copyFileSync(join(DIST, "server.mjs"), join(v2, "server.mjs"));
    const v2Sha = createHash("sha256").update(readFileSync(join(v2, "server.mjs"))).digest("hex");
    const upd = runCli(["update", "--version", "0.2.0", "--source", v2, "--expected-sha", v2Sha, "--json"], stateDir);
    assert.equal(upd.status, 0, upd.stderr);
    const backupsBefore = existsSync(join(stateDir, "backups")) ? readdirSync(join(stateDir, "backups")).length : 0;
    const same = planApply("codex", cfg, "0.2.0", stateDir);
    assert.equal(same.backup_path, null);
    assert.equal(readdirSync(join(stateDir, "backups")).length, backupsBefore, "identical re-apply must not add a backup");
    assert.equal(readFileSync(cfg, "utf8"), edited, "same-version apply must keep user keys and foreign TOML");
    const current = JSON.parse(readFileSync(join(stateDir, "app", "current.json"), "utf8"));
    assert.deepEqual(current, { active: "v0.2.0", previous: "v0.1.0" });

    // Register project, save preferences, approve Gate 1
    const srv = startLauncher(stateDir, urlFile);
    let projectRef;
    try {
      projectRef = (await approveGate(srv, urlFile, { kind: "project_register", path: projectDir })).status.project_ref;
      const brief = await srv.call("artifact_write", {
        kind: "brief",
        project_ref: projectRef,
        payload: {
          title: "Repair Cafe Signup",
          problem: "Broken items are thrown away.",
          audience: "One neighborhood.",
          must_not: ["Never charge entry"],
          riskiest_assumption: "Ten people bring an item.",
          cheapest_test: "Paper signup for one week.",
          pass_threshold: "10 signups.",
          evidence_level: "desk",
          risk_level: "low",
        },
      });
      assert.equal(brief.ok, true, JSON.stringify(brief));
      writeFileSync(join(stateDir, "state", "config.json"), JSON.stringify({ schema: "scaled-thinking/config/v1", lang: "de", speed: "direct" }, null, 2) + "\n", "utf8");
      const g1 = await approveGate(srv, urlFile, { kind: "gate_1_brief", project_ref: projectRef });
      assert.match(g1.html, /<html lang="de"/);
      assert.match(g1.html, /class="hint">Hinweis: Beschreibe Beobachtungen anonym/);
      assert.equal((await srv.call("chain_verify", { project_ref: projectRef })).ok, true);
    } finally {
      srv.close();
    }
    await new Promise((r) => setTimeout(r, 200));

    const configBefore = readFileSync(join(stateDir, "state", "config.json"), "utf8");
    const ledgerBefore = readFileSync(join(stateDir, "state", "decisions.jsonl"), "utf8");
    const un = runCli(["uninstall", "--client", "codex", "--config", cfg, "--purge-state=false", "--json"], stateDir);
    assert.equal(un.status, 0, un.stderr);
    assert.equal(JSON.parse(un.stdout).config_removed, true);
    assert.equal(readFileSync(cfg, "utf8"), foreign, "uninstall must leave foreign TOML byte-exact");
    assert.equal(readFileSync(join(stateDir, "state", "config.json"), "utf8"), configBefore);
    assert.equal(readFileSync(join(stateDir, "state", "decisions.jsonl"), "utf8"), ledgerBefore);
    assert.ok(existsSync(join(projectDir, "brief.json")));
    assert.ok(existsSync(join(stateDir, "state", "preserved-client-opts.json")));

    // Re-apply restores the user keys byte-exact and the kept project still verifies green
    planApply("codex", cfg, "0.1.0", stateDir);
    assert.equal(readFileSync(cfg, "utf8"), edited);
    assert.equal(existsSync(join(stateDir, "state", "preserved-client-opts.json")), false);
    const srv2 = startLauncher(stateDir, urlFile);
    try {
      const verify = await srv2.call("chain_verify", { project_ref: projectRef });
      assert.equal(verify.ok, true, JSON.stringify(verify));
    } finally {
      srv2.close();
    }
    await new Promise((r) => setTimeout(r, 200));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("JSON MCP lifecycle keeps foreign servers and user env across apply, apply, uninstall and apply", () => {
  const base = mkdtempSync(join(tmpdir(), "st-life-json-"));
  const stateDir = join(base, "state-root");
  const cfg = join(base, "mcp.json");
  const initial = JSON.stringify({ mcpServers: { foreign: { command: "npx", args: ["-y", "demo"] } }, theme: "dark" }, null, 2) + "\n";
  writeFileSync(cfg, initial, "utf8");
  try {
    planApply("cursor", cfg, "0.1.0", stateDir);
    const obj = JSON.parse(readFileSync(cfg, "utf8"));
    obj.mcpServers["scaled-thinking"].env = { MY_KEY: "1" };
    const edited = JSON.stringify(obj, null, 2) + "\n";
    writeFileSync(cfg, edited, "utf8");

    const again = planApply("cursor", cfg, "0.1.0", stateDir);
    assert.equal(again.backup_path, null);
    assert.equal(readFileSync(cfg, "utf8"), edited);

    const un = runCli(["uninstall", "--client", "cursor", "--config", cfg, "--purge-state", "false", "--json"], stateDir);
    assert.equal(un.status, 0, un.stderr);
    assert.equal(readFileSync(cfg, "utf8"), initial);
    assert.ok(existsSync(join(stateDir, "state", "meta.json")), "state must survive --purge-state false");

    planApply("cursor", cfg, "0.1.0", stateDir);
    assert.equal(readFileSync(cfg, "utf8"), edited);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("Codex keeps a following [[skills.config]] table and rewrites a multiline commented args array", () => {
  const base = mkdtempSync(join(tmpdir(), "st-life-codex2-"));
  const stateDir = join(base, "state-root");
  const cfg = join(base, "config.toml");
  try {
    const { launcher_path } = planApply("codex", cfg, "0.1.0", stateDir);
    const clean = readFileSync(cfg, "utf8");
    const argsLine = `args = [${JSON.stringify(launcher_path)}]`;
    assert.ok(clean.includes(argsLine + "\n"), clean);
    writeFileSync(cfg, clean.replace(argsLine, `args = [ # our launcher\n  ${JSON.stringify(launcher_path)}\n]\nstartup_timeout_sec = 9`), "utf8");
    planApply("codex", cfg, "0.1.0", stateDir);
    assert.equal(readFileSync(cfg, "utf8"), clean.replace(argsLine, `${argsLine}\nstartup_timeout_sec = 9`), "multiline args must collapse without leftover lines");

    const skills = `[[skills.config]]\nname = "notes"\npath = "x"\n`;
    writeFileSync(cfg, readFileSync(cfg, "utf8") + "\n" + skills, "utf8");
    const un = runCli(["uninstall", "--client", "codex", "--config", cfg, "--json"], stateDir);
    assert.equal(un.status, 0, un.stderr);
    assert.equal(JSON.parse(un.stdout).config_removed, true);
    const after = readFileSync(cfg, "utf8");
    assert.ok(after.includes(skills), after);
    assert.doesNotMatch(after, /scaled-thinking|startup_timeout_sec/);

    const broken = `${after}\n[mcp_servers.scaled-thinking]\ncommand = "node"\nargs = [ "a",\n`;
    writeFileSync(cfg, broken, "utf8");
    const res = applyRaw("codex", cfg, "0.1.0", stateDir);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /codex_config_ambiguous/);
    assert.equal(readFileSync(cfg, "utf8"), broken, "an unterminated args array must stop before writing");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("Codex uninstall keeps a following table whose quoted key contains brackets", () => {
  const base = mkdtempSync(join(tmpdir(), "st-life-codex3-"));
  const stateDir = join(base, "state-root");
  const cfg = join(base, "config.toml");
  try {
    planApply("codex", cfg, "0.1.0", stateDir);
    const projects = String.raw`[projects.'C:\[Archiv]\work']` + `\ntrust_level = "trusted"\n`;
    writeFileSync(cfg, readFileSync(cfg, "utf8") + projects, "utf8");
    const un = runCli(["uninstall", "--client", "codex", "--config", cfg, "--json"], stateDir);
    assert.equal(un.status, 0, un.stderr);
    assert.equal(JSON.parse(un.stdout).config_removed, true);
    assert.equal(readFileSync(cfg, "utf8"), projects, "the bracketed project table must survive uninstall intact");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("apply and update refuse changed server bytes under an installed version; same-version apply keeps the resume note", () => {
  const base = mkdtempSync(join(tmpdir(), "st-life-bytes-"));
  const stateDir = join(base, "state-root");
  const cfg = join(base, "mcp.json");
  const resumeFile = join(stateDir, "state", "pending-resume.json");
  try {
    planApply("json-mcp", cfg, "0.1.0", stateDir, ["--task", "first task"]);
    assert.equal(JSON.parse(readFileSync(resumeFile, "utf8")).task, "first task");
    planApply("json-mcp", cfg, "0.1.0", stateDir, ["--task", "second task"]);
    assert.equal(JSON.parse(readFileSync(resumeFile, "utf8")).task, "first task", "same-version retry must not overwrite the waiting resume note");

    const alt = join(base, "alt-src");
    mkdirSync(alt, { recursive: true });
    for (const f of ["launcher.mjs", "server.mjs"]) copyFileSync(join(DIST, f), join(alt, f));
    writeFileSync(join(alt, "server.mjs"), readFileSync(join(alt, "server.mjs"), "utf8") + "\n// changed\n", "utf8");
    const installed = join(stateDir, "app", "v0.1.0", "server.mjs");
    const before = readFileSync(installed);
    const cfgBefore = readFileSync(cfg, "utf8");
    const res = applyRaw("json-mcp", cfg, "0.1.0", stateDir, [], alt);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /same_version_bundle_changed/);
    assert.deepEqual(readFileSync(installed), before);
    assert.equal(readFileSync(cfg, "utf8"), cfgBefore);
    const upd = runCli(["update", "--version", "0.1.0", "--source", alt, "--json"], stateDir);
    assert.notEqual(upd.status, 0);
    assert.match(upd.stderr, /same_version_bundle_changed/);
    assert.deepEqual(readFileSync(installed), before);
    // Same-path update: bytes edited in place under the installed version are refused via the receipt
    writeFileSync(installed, before.toString("utf8") + "\n// edited in place\n", "utf8");
    const same = runCli(["update", "--version", "0.1.0", "--source", dirname(installed), "--json"], stateDir);
    assert.notEqual(same.status, 0);
    assert.match(same.stderr, /same_version_bundle_changed/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("preserved client options come back when the config path differs only in case on Windows", (t) => {
  if (process.platform !== "win32") return t.skip("case-insensitive config paths are a Windows behavior");
  const base = mkdtempSync(join(tmpdir(), "st-life-case-"));
  const stateDir = join(base, "state-root");
  const cfg = join(base, "mcp.json");
  const preserved = join(stateDir, "state", "preserved-client-opts.json");
  try {
    planApply("cursor", cfg, "0.1.0", stateDir);
    const obj = JSON.parse(readFileSync(cfg, "utf8"));
    obj.mcpServers["scaled-thinking"].env = { MY_KEY: "1" };
    writeFileSync(cfg, JSON.stringify(obj, null, 2) + "\n", "utf8");
    const un = runCli(["uninstall", "--client", "cursor", "--config", join(base, "MCP.json"), "--json"], stateDir);
    assert.equal(un.status, 0, un.stderr);
    assert.equal(JSON.parse(un.stdout).config_removed, true);
    planApply("cursor", cfg, "0.1.0", stateDir);
    assert.deepEqual(JSON.parse(readFileSync(cfg, "utf8")).mcpServers["scaled-thinking"].env, { MY_KEY: "1" });
    assert.equal(existsSync(preserved), false);

    // A legacy raw-case key from an older version is still found and cleaned up
    const un2 = runCli(["uninstall", "--client", "cursor", "--config", cfg, "--json"], stateDir);
    assert.equal(un2.status, 0, un2.stderr);
    writeFileSync(preserved, JSON.stringify({ [`json:${resolve(join(base, "MCP.json"))}`]: { env: { OLD: "2" } } }), "utf8");
    planApply("cursor", cfg, "0.1.0", stateDir);
    assert.deepEqual(JSON.parse(readFileSync(cfg, "utf8")).mcpServers["scaled-thinking"].env, { OLD: "2" });
    assert.equal(existsSync(preserved), false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("manifest lists schema-valid node runtimes for all four targets and rejects invalid overrides", () => {
  const base = mkdtempSync(join(tmpdir(), "st-life-manifest-"));
  try {
    const asset = join(base, "asset.bin");
    writeFileSync(asset, "x", "utf8");
    const manifestArgs = ["manifest", "--version", "0.1.0", "--zip", asset, "--mcpb", asset];
    const res = runCli(manifestArgs, base);
    assert.equal(res.status, 0, res.stderr);
    const runtimes = JSON.parse(res.stdout).node_runtimes;
    assert.deepEqual(Object.keys(runtimes).sort(), ["darwin-arm64", "darwin-x64", "linux-x64", "win32-x64"]);
    for (const entry of Object.values(runtimes)) {
      assert.deepEqual(Object.keys(entry).sort(), ["sha256", "size_bytes", "url"]);
      assert.match(entry.url, /^https:\/\/nodejs\.org\/dist\/v22\.14\.0\//);
      assert.match(entry.sha256, /^[0-9a-f]{64}$/);
      assert.ok(Number.isInteger(entry.size_bytes) && entry.size_bytes > 0);
    }

    const { "linux-x64": linux, ...withoutLinux } = runtimes;
    const cases = {
      valid: runtimes,
      array: [],
      null: null,
      entry_null: { ...runtimes, "linux-x64": null },
      extra_field: { ...runtimes, "linux-x64": { ...linux, status: "x" } },
      missing_target: withoutLinux,
      bad_sha: { ...runtimes, "linux-x64": { ...linux, sha256: "ABC" } },
      extra_target: { ...runtimes, "freebsd-x64": linux },
      bad_url: { ...runtimes, "linux-x64": { ...linux, url: "https://" } },
    };
    const bare = runCli([...manifestArgs, "--node-runtimes"], base);
    assert.notEqual(bare.status, 0);
    assert.match(bare.stderr, /invalid_node_runtimes: path required/);
    for (const [name, value] of Object.entries(cases)) {
      const file = join(base, `${name}.json`);
      writeFileSync(file, JSON.stringify(value), "utf8");
      const r = runCli([...manifestArgs, "--node-runtimes", file], base);
      if (name === "valid") assert.equal(r.status, 0, r.stderr);
      else {
        assert.notEqual(r.status, 0, `${name} must be rejected`);
        assert.match(r.stderr, /invalid_node_runtimes/, name);
      }
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
