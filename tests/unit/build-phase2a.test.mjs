import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { build } from "../../scripts/bundle.mjs";

const ROOT = resolve(import.meta.dirname, "..", "..");
const SERVER_BUNDLE = join(ROOT, "dist", "server.mjs");
const IMAGE = `node:22-alpine@sha256:${"a".repeat(64)}`;

const tmpBundleDir = mkdtempSync(join(tmpdir(), "st-build-unit-"));
const buildModPath = join(tmpBundleDir, "build-bundle.mjs");
await build({
  stdin: {
    contents: `
      export * from ${JSON.stringify(join(ROOT, "src", "build", "container-probe.ts"))};
      export * from ${JSON.stringify(join(ROOT, "src", "build", "runner.ts"))};
      export * from ${JSON.stringify(join(ROOT, "src", "build", "static-passive.ts"))};
      export * from ${JSON.stringify(join(ROOT, "src", "build", "export-only.ts"))};
    `,
    resolveDir: ROOT,
    loader: "ts",
  },
  outfile: buildModPath,
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
});

const mod = await import("file:///" + buildModPath.replace(/\\/g, "/"));

test.after(() => {
  rmSync(tmpBundleDir, { recursive: true, force: true });
});

test("buildSafeContainerArgs enforces --network none, --read-only and workdir-only mount", () => {
  const base = mkdtempSync(join(tmpdir(), "st-crun-"));
  const workdir = join(base, "proj");
  mkdirSync(workdir, { recursive: true });
  try {
    const argv = mod.buildSafeContainerArgs(workdir, IMAGE, ["node", "--test"]);
    assert.ok(argv.includes("--read-only"));
    assert.ok(argv.includes("--pull=never"));
    assert.equal(argv[argv.indexOf("--user") + 1], "10001:10001");
    const netIdx = argv.indexOf("--network");
    assert.ok(netIdx !== -1 && argv[netIdx + 1] === "none");
    const check = mod.validateIsolationArgv(argv, workdir);
    assert.equal(check.ok, true, JSON.stringify(check));

    const skipped = [".GIT", ".ENV.LOCAL", "signing.PEM", "id_ed25519.pub", "~$notes", "node_modules", "DIST", "thumbs.DB"];
    mkdirSync(join(workdir, "app"));
    writeFileSync(join(workdir, "app", "source.txt"), "line 1\r\nline 2\n");
    for (const name of skipped) writeFileSync(join(workdir, name), "private");
    symlinkSync(join(workdir, "app"), join(workdir, "linked-app"), process.platform === "win32" ? "junction" : "dir");
    let mounted;
    const run = mod.runIsolatedBuildTests({
      specSha256: "a".repeat(64),
      workdir,
      image: IMAGE,
      command: ["node", "--test"],
      probe: () => ({ available: true, runtime: "docker", version: "29.8.1" }),
      exec: (_runtime, args) => {
        const mount = args[args.indexOf("-v") + 1];
        assert.ok(mount.endsWith(":/workspace:ro"));
        mounted = mount.slice(0, -":/workspace:ro".length);
        assert.notEqual(mounted, realpathSync(workdir));
        assert.deepEqual(readdirSync(mounted), ["app"]);
        assert.equal(readFileSync(join(mounted, "app", "source.txt"), "utf8"), "line 1\r\nline 2\n");
        return { status: 0, stdout: "all green", stderr: "" };
      },
    });
    assert.equal(existsSync(mounted), false);
    assert.equal(run.ok, true);
    assert.equal(run.report.mode, "container_verified");
    assert.equal(run.report.isolation_verified, true);
    assert.equal(run.report.status, "tests_passed");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("MCP Phase-2a flow: brief -> spec -> Gate 2 -> static_passive -> export_only -> Gate 3", async () => {
  const base = mkdtempSync(join(tmpdir(), "st-p2a-mcp-"));
  const stateDir = join(base, "state");
  const projectDir = join(base, "proj");
  mkdirSync(projectDir, { recursive: true });
  const urlFile = join(base, "url.txt");

  const child = spawn(process.execPath, [SERVER_BUNDLE], {
    env: { ...process.env, SCALED_THINKING_STATE_DIR: stateDir, SCALED_THINKING_TEST_URL_FILE: urlFile, SCALED_THINKING_ASSETS_DIR: ROOT },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  const rl = createInterface({ input: child.stdout });
  const pending = new Map();
  let nextId = 1;
  rl.on("line", (line) => {
    const msg = JSON.parse(line);
    if (msg.id !== undefined && pending.has(msg.id)) {
      const fn = pending.get(msg.id);
      pending.delete(msg.id);
      fn(msg);
    }
  });
  const rpc = (method, params = {}) =>
    new Promise((res, rej) => {
      const id = nextId++;
      const t = setTimeout(() => rej(new Error(`timeout ${method}`)), 10000);
      pending.set(id, (m) => { clearTimeout(t); res(m); });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  const call = async (name, args) => JSON.parse((await rpc("tools/call", { name, arguments: args })).result.content[0].text);
  const httpReq = (urlStr, opts = {}) =>
    new Promise((res, rej) => {
      const u = new URL(urlStr);
      const r = http.request({ hostname: u.hostname, port: Number(u.port), path: u.pathname, method: opts.method || "GET", headers: opts.headers || {} }, (resp) => {
        const chunks = [];
        resp.on("data", (c) => chunks.push(c));
        resp.on("end", () => res({ status: resp.statusCode, body: Buffer.concat(chunks).toString("utf8") }));
      });
      r.on("error", rej);
      if (opts.body) r.write(opts.body);
      r.end();
    });
  const approveGate = async (gateCall) => {
    const opened = await call("gate_open", gateCall);
    const url = readFileSync(urlFile, "utf8").trim();
    const u = new URL(url);
    const page = await httpReq(url);
    const token = page.body.match(/name="gate_token"\s+value="([0-9a-f]+)"/)[1];
    await httpReq(`http://127.0.0.1:${u.port}/decide`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${u.port}`, Origin: `http://127.0.0.1:${u.port}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ gate_token: token, decision: "approve" }).toString(),
    });
    return call("gate_status", { gate_id: opened.gate_id, wait_ms: 200 });
  };

  try {
    await rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    // Still exact 8 tools in Phase 2a!
    const tools = (await rpc("tools/list")).result.tools;
    assert.equal(tools.length, 8);

    const reg = await approveGate({ kind: "project_register", path: projectDir });
    const projectRef = reg.project_ref;

    await call("artifact_write", {
      kind: "brief",
      project_ref: projectRef,
      payload: {
        title: "Checklist App",
        problem: "Steps get forgotten",
        audience: "Workshop teams",
        must_not: ["Never send data to a server"],
        riskiest_assumption: "Teams open it weekly",
        cheapest_test: "Paper sheet for 5 days",
        pass_threshold: "4 of 5 days filled",
        evidence_level: "desk",
        risk_level: "medium",
      },
    });
    await approveGate({ kind: "gate_1_brief", project_ref: projectRef });

    const sp = await call("artifact_write", {
      kind: "spec",
      project_ref: projectRef,
      payload: {
        title: "Checklist Prototype Spec",
        requirements: ["Show 5 checklist items", "Display unchecked label clearly"],
        acceptance_criteria: ["All 5 items readable offline"],
        test_references: ["static-passive render check"],
        out_of_scope: ["Cloud sync"],
      },
    });
    assert.equal(sp.ok, true);
    // Verify Gate 2 renders Spec title and Gate 3 renders Build title (not Gate 1 Brief title)
    const g2Open = await call("gate_open", { kind: "gate_2_spec", project_ref: projectRef, lang: "de" });
    const g2Url = readFileSync(urlFile, "utf8").trim();
    const g2Parsed = new URL(g2Url);
    const g2Page = await httpReq(g2Url);
    assert.match(g2Page.body, /<h1>Bauplan prüfen und entscheiden<\/h1>/);
    const g2Tok = g2Page.body.match(/name="gate_token"\s+value="([0-9a-f]+)"/)[1];
    await httpReq(`http://127.0.0.1:${g2Parsed.port}/decide`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${g2Parsed.port}`, Origin: `http://127.0.0.1:${g2Parsed.port}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ gate_token: g2Tok, decision: "approve" }).toString(),
    });
    const g2Status = await call("gate_status", { gate_id: g2Open.gate_id, wait_ms: 200 });
    assert.equal(g2Status.decision, "approve");

    // static_passive via MCP
    const passive = await call("artifact_write", {
      kind: "static_passive",
      project_ref: projectRef,
      payload: {
        title: "Workshop Checklist",
        summary: "Static preview of the five steps.",
        sections: [{ heading: "Steps", items: ["Check power", "Clear bench"] }],
      },
    });
    assert.equal(passive.ok, true);
    assert.equal(passive.status, "static_checked_behavior_unchecked");
    assert.equal(passive.isolation_verified, false);
    assert.ok(existsSync(join(projectDir, "PREVIEW-PASSIVE.html")));

    // export_only via MCP
    const exp = await call("artifact_write", {
      kind: "export_only",
      project_ref: projectRef,
      payload: {
        title: "Workshop Checklist Export",
        blueprint: "Single script + test",
        files: [{ path: "app.js", content: "export const ok = true;\n" }],
        testCommand: "node --test",
      },
    });
    assert.equal(exp.ok, true);
    assert.equal(exp.status, "export_only_unchecked");
    assert.equal(exp.isolation_verified, false);
    assert.ok(existsSync(join(projectDir, "BUILD-EXPORT.md")));
    // Verify NO loose .js files were written into projectDir!
    const files = readdirSync(projectDir);
    assert.equal(files.some((f) => f.endsWith(".js")), false, `loose JS file found: ${files.join(", ")}`);

    // Gate 3 opens cleanly for honest unchecked report and renders Build title
    const g3Open = await call("gate_open", { kind: "gate_3_build", project_ref: projectRef, lang: "de" });
    const g3Url = readFileSync(urlFile, "utf8").trim();
    const g3Parsed = new URL(g3Url);
    const g3Page = await httpReq(g3Url);
    assert.match(g3Page.body, /<h1>Entwurf prüfen und entscheiden<\/h1>/);
    const g3Tok = g3Page.body.match(/name="gate_token"\s+value="([0-9a-f]+)"/)[1];
    await httpReq(`http://127.0.0.1:${g3Parsed.port}/decide`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${g3Parsed.port}`, Origin: `http://127.0.0.1:${g3Parsed.port}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ gate_token: g3Tok, decision: "approve" }).toString(),
    });
    const g3 = await call("gate_status", { gate_id: g3Open.gate_id, wait_ms: 200 });
    assert.equal(g3.decision, "approve");

    // Gate origin MUST NOT serve PREVIEW-PASSIVE.html
    const gCheck = await call("gate_open", { kind: "gate_3_build", project_ref: projectRef });
    const gUrl = new URL(readFileSync(urlFile, "utf8").trim());
    const passiveOnGate = await httpReq(`http://127.0.0.1:${gUrl.port}/PREVIEW-PASSIVE.html`);
    assert.equal(passiveOnGate.status, 404);
    assert.ok(gCheck.gate_id);

    // Clean chain_verify passes with spec_approved === true
    const verClean = await call("chain_verify", { project_ref: projectRef });
    assert.equal(verClean.ok, true, JSON.stringify(verClean));
    assert.equal(verClean.spec_approved, true);

    // Forged export_only claiming tests_passed MUST be rejected by BOTH gate_3_build AND chain_verify
    const repPath = join(projectDir, "build-report.json");
    const rep = JSON.parse(readFileSync(repPath, "utf8"));
    rep.body.status = "tests_passed";
    writeFileSync(repPath, JSON.stringify(rep), "utf8");
    const forgedG3 = await call("gate_open", { kind: "gate_3_build", project_ref: projectRef });
    assert.equal(forgedG3.ok, false);
    assert.match(forgedG3.error, /export_promotion_forbidden/);

    const verForged = await call("chain_verify", { project_ref: projectRef });
    assert.equal(verForged.ok, false);
    assert.ok(verForged.issues.includes("build_report_status_promotion_forbidden"));
  } finally {
    child.stdin.end();
    child.kill();
    rmSync(base, { recursive: true, force: true });
  }
});

test("Gate 2/3 & output binding, undo snapshot ordering, and forged vs runner-receipted container_verified (Items 4, 8, 9)", async () => {
  const base = mkdtempSync(join(tmpdir(), "st-p2a-sec-"));
  const stateDir = join(base, "state");
  const projectDir = join(base, "proj");
  mkdirSync(projectDir, { recursive: true });
  const urlFile = join(base, "url.txt");
  const prevStateEnv = process.env.SCALED_THINKING_STATE_DIR;

  const child = spawn(process.execPath, [SERVER_BUNDLE], {
    env: { ...process.env, SCALED_THINKING_STATE_DIR: stateDir, SCALED_THINKING_TEST_URL_FILE: urlFile, SCALED_THINKING_ASSETS_DIR: ROOT },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  const rl = createInterface({ input: child.stdout });
  const pending = new Map();
  let nextId = 1;
  rl.on("line", (line) => {
    const msg = JSON.parse(line);
    if (msg.id !== undefined && pending.has(msg.id)) {
      const fn = pending.get(msg.id);
      pending.delete(msg.id);
      fn(msg);
    }
  });
  const rpc = (method, params = {}) =>
    new Promise((res, rej) => {
      const id = nextId++;
      const t = setTimeout(() => rej(new Error(`timeout ${method}`)), 10000);
      pending.set(id, (m) => { clearTimeout(t); res(m); });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  const call = async (name, args) => JSON.parse((await rpc("tools/call", { name, arguments: args })).result.content[0].text);
  const httpReq = (urlStr, opts = {}) =>
    new Promise((res, rej) => {
      const u = new URL(urlStr);
      const r = http.request({ hostname: u.hostname, port: Number(u.port), path: u.pathname, method: opts.method || "GET", headers: opts.headers || {} }, (resp) => {
        const chunks = [];
        resp.on("data", (c) => chunks.push(c));
        resp.on("end", () => res({ status: resp.statusCode, body: Buffer.concat(chunks).toString("utf8") }));
      });
      r.on("error", rej);
      if (opts.body) r.write(opts.body);
      r.end();
    });
  const decideGate = async (gateCall, decision) => {
    const opened = await call("gate_open", gateCall);
    assert.equal(opened.status, "pending", JSON.stringify(opened));
    const url = readFileSync(urlFile, "utf8").trim();
    const u = new URL(url);
    const page = await httpReq(url);
    const token = page.body.match(/name="gate_token"\s+value="([0-9a-f]+)"/)[1];
    const post = await httpReq(`http://127.0.0.1:${u.port}/decide`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${u.port}`, Origin: `http://127.0.0.1:${u.port}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ gate_token: token, decision }).toString(),
    });
    assert.equal(post.status, 200);
    return call("gate_status", { gate_id: opened.gate_id, wait_ms: 200 });
  };

  try {
    await rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    const reg = await decideGate({ kind: "project_register", path: projectDir }, "approve");
    const projectRef = reg.project_ref;

    await call("artifact_write", {
      kind: "brief",
      project_ref: projectRef,
      payload: {
        title: "Build Integrity App",
        problem: "Outputs can drift",
        audience: "Teams",
        must_not: ["Never run untrusted code on host"],
        riskiest_assumption: "Static check suffices",
        cheapest_test: "Review 1 preview",
        pass_threshold: "Zero drift",
        evidence_level: "desk",
        risk_level: "medium",
      },
    });
    await decideGate({ kind: "gate_1_brief", project_ref: projectRef }, "approve");

    const sp = await call("artifact_write", {
      kind: "spec",
      project_ref: projectRef,
      payload: {
        title: "Build Integrity Spec",
        requirements: ["Render static preview"],
        acceptance_criteria: ["Hash bound at Gate 3"],
        test_references: ["chain_verify"],
        out_of_scope: ["Cloud deploy"],
      },
    });
    assert.equal(sp.ok, true);
    const specSha = sp.sha256;

    // Item 4: rejected static_passive and export_only drafts MUST NOT create empty undo snapshots
    const snapsBefore = (await call("artifact_undo", { project_ref: projectRef, action: "list" })).snapshots.length;
    const badStatic = await call("artifact_write", {
      kind: "static_passive",
      project_ref: projectRef,
      payload: { title: "Bad <script>alert(1)</script>", summary: "x", sections: [{ heading: "H", paragraphs: ["p"] }] },
    });
    assert.equal(badStatic.ok, false);
    const badExport = await call("artifact_write", {
      kind: "export_only",
      project_ref: projectRef,
      payload: { title: "Bad", blueprint: "P", files: [{ path: "a.js", content: "1" }], testCommand: "node", outputFilename: "evil.js" },
    });
    assert.equal(badExport.ok, false);
    const snapsAfterRejected = (await call("artifact_undo", { project_ref: projectRef, action: "list" })).snapshots.length;
    assert.equal(snapsAfterRejected, snapsBefore, "rejected build drafts must not create undo snapshots");

    // Item 8: build-report.json BEFORE Gate 2 approval -> chain_verify must fail (missing Gate 2 & Gate 3)
    const passive = await call("artifact_write", {
      kind: "static_passive",
      project_ref: projectRef,
      payload: { title: "Safe Preview", summary: "Calm summary", sections: [{ heading: "Step 1", paragraphs: ["Do it safely."] }] },
    });
    assert.equal(passive.ok, true);
    const vNoG2G3 = await call("chain_verify", { project_ref: projectRef });
    assert.equal(vNoG2G3.ok, false);
    assert.ok(vNoG2G3.issues.includes("missing_gate_2_approval"));
    assert.ok(vNoG2G3.issues.includes("missing_gate_3_approval"));

    // Approve Gate 2 and Gate 3 -> chain_verify passes with build_approved === true
    await decideGate({ kind: "gate_2_spec", project_ref: projectRef }, "approve");
    await decideGate({ kind: "gate_3_build", project_ref: projectRef }, "approve");
    const vGreen = await call("chain_verify", { project_ref: projectRef });
    assert.equal(vGreen.ok, true, JSON.stringify(vGreen));
    assert.equal(vGreen.spec_approved, true);
    assert.equal(vGreen.build_approved, true);
    assert.ok(vGreen.build_report_sha256 && vGreen.build_output_sha256);

    // Swapping rendered PREVIEW-PASSIVE.html after Gate 3 MUST make chain_verify return ok: false
    const previewPath = join(projectDir, "PREVIEW-PASSIVE.html");
    const origPreview = readFileSync(previewPath, "utf8");
    writeFileSync(previewPath, origPreview + "\n<!-- swapped -->\n", "utf8");
    const vSwapped = await call("chain_verify", { project_ref: projectRef });
    assert.equal(vSwapped.ok, false);
    assert.equal(vSwapped.build_approved, false);
    assert.ok(vSwapped.issues.includes("build_output_hash_mismatch") || vSwapped.issues.includes("build_output_changed_since_approval"));
    writeFileSync(previewPath, origPreview, "utf8");

    // Same for export_only BUILD-EXPORT.md: Gate 3 binds report + export file; swapping export fails chain_verify
    const expRes = await call("artifact_write", {
      kind: "export_only",
      project_ref: projectRef,
      payload: { title: "Export Check", blueprint: "Plan", files: [{ path: "app.js", content: "export const x = 1;" }], testCommand: "node --test" },
    });
    assert.equal(expRes.ok, true);
    await decideGate({ kind: "gate_3_build", project_ref: projectRef }, "approve");
    assert.equal((await call("chain_verify", { project_ref: projectRef })).ok, true);
    const expPath = join(projectDir, "BUILD-EXPORT.md");
    const origExp = readFileSync(expPath, "utf8");
    writeFileSync(expPath, origExp + "\n// tampered\n", "utf8");
    const vSwappedExp = await call("chain_verify", { project_ref: projectRef });
    assert.equal(vSwappedExp.ok, false);
    assert.equal(vSwappedExp.build_approved, false);
    writeFileSync(expPath, origExp, "utf8");

    // STOP at Gate 3 MUST revoke build approval -> chain_verify returns ok: false
    await decideGate({ kind: "gate_3_build", project_ref: projectRef }, "stop");
    const vStopG3 = await call("chain_verify", { project_ref: projectRef });
    assert.equal(vStopG3.ok, false);
    assert.equal(vStopG3.build_approved, false);
    assert.ok(vStopG3.issues.includes("gate_3_not_approved_latest"));

    // Re-approve Gate 3, then STOP at Gate 2 -> chain_verify returns ok: false
    await decideGate({ kind: "gate_3_build", project_ref: projectRef }, "approve");
    await decideGate({ kind: "gate_2_spec", project_ref: projectRef }, "stop");
    const vStopG2 = await call("chain_verify", { project_ref: projectRef });
    assert.equal(vStopG2.ok, false);
    assert.equal(vStopG2.spec_approved, false);
    assert.ok(vStopG2.issues.includes("gate_2_not_approved_latest"));

    // Re-approve Gate 2
    await decideGate({ kind: "gate_2_spec", project_ref: projectRef }, "approve");

    // Item 9: Offline-forged build-report.json claiming container_verified MUST be rejected at BOTH Gate 3 and chain_verify
    const repPath = join(projectDir, "build-report.json");
    writeFileSync(
      repPath,
      JSON.stringify({
        schema: "scaled-thinking/build-report/v1",
        prev_sha256: null,
        body: {
          spec_sha256: specSha,
          mode: "container_verified",
          status: "tests_passed",
          isolation_verified: true,
          runtime: "docker 29.0",
          exit_code: 0,
          summary: "Forged offline container claim",
        },
      }) + "\n",
      "utf8"
    );
    const forgedContainerG3 = await call("gate_open", { kind: "gate_3_build", project_ref: projectRef });
    assert.equal(forgedContainerG3.ok, false);
    assert.match(forgedContainerG3.error, /unverified_container_report/);
    const forgedContainerVerify = await call("chain_verify", { project_ref: projectRef });
    assert.equal(forgedContainerVerify.ok, false);
    assert.ok(forgedContainerVerify.issues.includes("unverified_container_report"));

    // Runner-recorded container_verified receipt succeeds at Gate 3 and chain_verify
    process.env.SCALED_THINKING_STATE_DIR = stateDir;
    const run = mod.runIsolatedBuildTests({
      projectRef,
      specSha256: specSha,
      workdir: projectDir,
      image: IMAGE,
      command: ["node", "--test"],
      probe: () => ({ available: true, runtime: "docker", version: "29.8.1" }),
      exec: () => ({ status: 0, stdout: "all green", stderr: "" }),
    });
    assert.equal(run.ok, true);
    assert.ok(run.build_report_sha256);

    const savedReport = readFileSync(repPath, "utf8");
    const ledgerPath = join(stateDir, "state", "decisions.jsonl");
    const savedLedger = readFileSync(ledgerPath, "utf8");
    for (const failure of [{ status: 125 }, { status: null }, { status: 0, errorCode: "ETIMEDOUT" }]) {
      const refused = mod.runIsolatedBuildTests({ projectRef, specSha256: specSha, workdir: projectDir,
        image: IMAGE, command: ["node", "--test"], probe: () => ({ available: true, runtime: "docker" }),
        exec: () => ({ stdout: "", stderr: "", ...failure }),
      });
      assert.equal(refused.ok, false);
      assert.equal(refused.error, "container_not_started");
      assert.equal(readFileSync(repPath, "utf8"), savedReport);
      assert.equal(readFileSync(ledgerPath, "utf8"), savedLedger);
    }

    await decideGate({ kind: "gate_3_build", project_ref: projectRef }, "approve");
    const vContainerOk = await call("chain_verify", { project_ref: projectRef });
    assert.equal(vContainerOk.ok, true, JSON.stringify(vContainerOk));
    assert.equal(vContainerOk.build_approved, true);

    // Deleting approved build-report.json AND all output artifacts after Gate 3 MUST still fail chain_verify (missing_build_report)
    const savedContainerRep = readFileSync(repPath, "utf8");
    for (const art of ["build-report.json", "PREVIEW-PASSIVE.html", "BUILD-EXPORT.md", "BUILD-EXPORT.txt"]) {
      rmSync(join(projectDir, art), { force: true });
    }
    const vDeletedG3Report = await call("chain_verify", { project_ref: projectRef });
    assert.equal(vDeletedG3Report.ok, false, "deleting approved Gate 3 build-report.json must never verify ok:true");
    assert.equal(vDeletedG3Report.build_approved, false);
    assert.ok(vDeletedG3Report.issues.includes("missing_build_report"), JSON.stringify(vDeletedG3Report));

    // Also tampering spec.json while build-report.json is deleted after Gate 3 must report both missing_build_report and spec_changed_since_approval
    const specPath = join(projectDir, "spec.json");
    const specMdPath = join(projectDir, "SPEC.md");
    const savedSpec = readFileSync(specPath, "utf8");
    const savedSpecMd = readFileSync(specMdPath, "utf8");
    const mutatedSpec = JSON.parse(savedSpec);
    mutatedSpec.body.title = "Mutated after Gate 3";
    writeFileSync(specPath, JSON.stringify(mutatedSpec) + "\n", "utf8");
    const vDeletedAndTamperedSpec = await call("chain_verify", { project_ref: projectRef });
    assert.equal(vDeletedAndTamperedSpec.ok, false);
    assert.ok(vDeletedAndTamperedSpec.issues.includes("missing_build_report"));
    assert.ok(vDeletedAndTamperedSpec.issues.includes("spec_changed_since_approval"));
    writeFileSync(specPath, savedSpec, "utf8");
    writeFileSync(specMdPath, savedSpecMd, "utf8");
    writeFileSync(repPath, savedContainerRep, "utf8");

    // Gate 3 STOP followed by deleting build-report.json & all output artifacts MUST still fail chain_verify
    await decideGate({ kind: "gate_3_build", project_ref: projectRef }, "stop");
    rmSync(repPath, { force: true });
    const vDeletedStoppedG3 = await call("chain_verify", { project_ref: projectRef });
    assert.equal(vDeletedStoppedG3.ok, false);
    assert.equal(vDeletedStoppedG3.build_approved, false);
    assert.ok(vDeletedStoppedG3.issues.includes("missing_build_report"));
    assert.ok(vDeletedStoppedG3.issues.includes("gate_3_not_approved_latest"));
    writeFileSync(repPath, savedContainerRep, "utf8");
    await decideGate({ kind: "gate_3_build", project_ref: projectRef }, "approve");

    // Runner-recorded tests_failed report tampered offline into tests_passed MUST be rejected at Gate 3 & chain_verify
    const failedRun = mod.runIsolatedBuildTests({
      projectRef,
      specSha256: specSha,
      workdir: projectDir,
      image: IMAGE,
      command: ["node", "--test"],
      probe: () => ({ available: true, runtime: "docker", version: "29.8.1" }),
      exec: () => ({ status: 1, stdout: "", stderr: "1 failed" }),
    });
    assert.equal(failedRun.ok, true);
    assert.equal(failedRun.report.status, "tests_failed");
    const failedRep = JSON.parse(readFileSync(repPath, "utf8"));
    failedRep.body.status = "tests_passed";
    failedRep.body.exit_code = 0;
    writeFileSync(repPath, JSON.stringify(failedRep) + "\n", "utf8");
    const forgedFromFailedG3 = await call("gate_open", { kind: "gate_3_build", project_ref: projectRef });
    assert.equal(forgedFromFailedG3.ok, false);
    assert.match(forgedFromFailedG3.error, /unverified_container_report/);
    const forgedFromFailedVer = await call("chain_verify", { project_ref: projectRef });
    assert.equal(forgedFromFailedVer.ok, false);
    assert.ok(forgedFromFailedVer.issues.includes("unverified_container_report"));

    // Empty output_sha256 on static_passive build-report.json MUST be rejected at Gate 3 & chain_verify
    await call("artifact_write", {
      kind: "static_passive",
      project_ref: projectRef,
      payload: { title: "Hash Check", summary: "Verify output_sha256 required", sections: [{ heading: "S", paragraphs: ["p"] }] },
    });
    const staticRep = JSON.parse(readFileSync(repPath, "utf8"));
    staticRep.body.output_sha256 = "";
    writeFileSync(repPath, JSON.stringify(staticRep) + "\n", "utf8");
    const emptyHashG3 = await call("gate_open", { kind: "gate_3_build", project_ref: projectRef });
    assert.equal(emptyHashG3.ok, false);
    assert.match(emptyHashG3.error, /build_output_hash_mismatch/);
    const emptyHashVer = await call("chain_verify", { project_ref: projectRef });
    assert.equal(emptyHashVer.ok, false);
    assert.ok(emptyHashVer.issues.includes("build_output_hash_mismatch"));

    // Deleting build-report.json while owned PREVIEW-PASSIVE.html remains MUST fail chain_verify (missing_build_report)
    rmSync(repPath, { force: true });
    const orphanOutVer = await call("chain_verify", { project_ref: projectRef });
    assert.equal(orphanOutVer.ok, false);
    assert.ok(orphanOutVer.issues.includes("missing_build_report"));

    // Stale spec.json (after editing brief.json) MUST be rejected at gate_open(kind="gate_3_build")
    await call("artifact_write", {
      kind: "static_passive",
      project_ref: projectRef,
      payload: { title: "Before Brief Edit", summary: "ok", sections: [{ heading: "S", paragraphs: ["p"] }] },
    });
    await call("artifact_write", {
      kind: "brief",
      project_ref: projectRef,
      payload: {
        title: "Build Integrity App v2",
        problem: "Brief updated",
        audience: "Teams",
        must_not: ["Never run untrusted code on host"],
        riskiest_assumption: "Static check suffices",
        cheapest_test: "Review 1 preview",
        pass_threshold: "Zero drift",
        evidence_level: "desk",
        risk_level: "medium",
      },
    });
    const staleSpecG3 = await call("gate_open", { kind: "gate_3_build", project_ref: projectRef });
    assert.equal(staleSpecG3.ok, false);
    assert.match(staleSpecG3.error, /spec_stale_for_brief/);
  } finally {
    if (prevStateEnv === undefined) delete process.env.SCALED_THINKING_STATE_DIR;
    else process.env.SCALED_THINKING_STATE_DIR = prevStateEnv;
    child.stdin.end();
    child.kill();
    rmSync(base, { recursive: true, force: true });
  }
});

test("static_passive emits large-type high-contrast @media print CSS for printable Action Cards with zero active elements", () => {
  const { html } = mod.renderStaticPassiveHtml({
    specSha256: "b".repeat(64),
    title: "Merkzettel: Gesprächs-Vorbereitung",
    summary: "Ein-Seiten-Blatt für das echte Gespräch ohne KI.",
    callout: "Grenze: Keine Zusage ohne 24 Stunden Bedenkzeit.",
    sections: [
      { heading: "Ziel", paragraphs: ["Klare Einigung über die nächsten drei Monate."] },
      { heading: "Nächste 3 Schritte", items: ["Einstiegssatz ruhig vortragen", "Gegenangebot notieren", "Termin zur Rückmeldung festhalten"] },
    ],
    lang: "de",
  });
  assert.match(html, /@media print/);
  assert.match(html, /font-size:\s*13pt/);
  assert.match(html, /color:\s*#000000/);
  assert.match(html, /page-break-inside:\s*avoid/);
  assert.doesNotMatch(html, /<script\b|<form\b|<a\b|<iframe\b/i);
});
