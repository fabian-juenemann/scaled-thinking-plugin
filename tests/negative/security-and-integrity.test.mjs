import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

const ROOT = resolve(import.meta.dirname, "..", "..");
const SERVER_BUNDLE = join(ROOT, "dist", "server.mjs");

function httpRequest(urlStr, opts = {}) {
  const url = new URL(urlStr);
  return new Promise((resolveReq, reject) => {
    const req = http.request(
      { hostname: url.hostname, port: Number(url.port), path: url.pathname, method: opts.method || "GET", headers: opts.headers || {} },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolveReq({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
      }
    );
    req.on("error", reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

function startMcp(env) {
  const child = spawn(process.execPath, [SERVER_BUNDLE], {
    env: { ...process.env, ...env },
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
  return {
    rpc(method, params = {}) {
      const id = nextId++;
      return new Promise((resolveRpc, reject) => {
        const timer = setTimeout(() => reject(new Error(`RPC timeout ${method}`)), 10000);
        pending.set(id, (msg) => { clearTimeout(timer); resolveRpc(msg); });
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      });
    },
    async call(name, args) {
      const res = await this.rpc("tools/call", { name, arguments: args });
      return JSON.parse(res.result.content[0].text);
    },
    close() { child.stdin.end(); child.kill(); },
  };
}

test("built server.mjs bundle contains zero outbound network calls", () => {
  const bundle = readFileSync(SERVER_BUNDLE, "utf8");
  const forbidden = /\b(fetch\s*\(|new\s+WebSocket\b|http\.request\b|https\.request\b|https\.get\b|net\.connect\b|tls\.connect\b|dns\.lookup\b)/;
  assert.equal(forbidden.test(bundle), false, "outbound network call found in dist/server.mjs");
});

test("negative security suite: missing gate, forged provenance, privat paths, markdown tamper, ledger tamper", async () => {
  const base = mkdtempSync(join(tmpdir(), "st-neg-"));
  const stateDir = join(base, "state");
  const projectDir = join(base, "proj");
  mkdirSync(projectDir, { recursive: true });
  mkdirSync(join(stateDir, "state", "privat"), { recursive: true });
  writeFileSync(join(stateDir, "state", "privat", "diary.txt"), "PRIVATE_DIARY_SECRET", "utf8");
  const urlFile = join(base, "url.txt");

  const srv = startMcp({
    SCALED_THINKING_STATE_DIR: stateDir,
    SCALED_THINKING_TEST_URL_FILE: urlFile,
    SCALED_THINKING_ASSETS_DIR: ROOT,
  });

  try {
    await srv.rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } });

    // 1. artifact_write without project_ref -> project_not_registered
    const noProj = await srv.call("artifact_write", { kind: "brief", payload: {} });
    assert.equal(noProj.ok, false);
    assert.equal(noProj.error, "project_not_registered");
    assert.match(noProj.next_action, /project_register/);

    // 2. Private path rejected on gate_open and chain_verify
    const privGate = await srv.call("gate_open", { kind: "project_register", path: join(stateDir, "state", "privat") });
    assert.equal(privGate.ok, false);
    assert.match(privGate.error, /private_path_forbidden/);
    const privVerify = await srv.call("chain_verify", { project_dir: join(stateDir, "state", "privat") });
    assert.equal(privVerify.ok, false);
    assert.match(privVerify.error, /private_path_forbidden/);

    // Register real project
    const gReg = await srv.call("gate_open", { kind: "project_register", path: projectDir });
    const regUrl = readFileSync(urlFile, "utf8").trim();
    const regParsed = new URL(regUrl);
    const origin = `http://127.0.0.1:${regParsed.port}`;
    const regPage = await httpRequest(regUrl);
    const regToken = regPage.body.match(/name="gate_token"\s+value="([0-9a-f]+)"/)[1];
    await httpRequest(`${origin}/decide`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${regParsed.port}`, Origin: origin, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ gate_token: regToken, decision: "approve" }).toString(),
    });
    const projectRef = (await srv.call("gate_status", { gate_id: gReg.gate_id, wait_ms: 200 })).project_ref;

    const validBrief = {
      title: "Test Idea",
      problem: "Problem statement",
      audience: "Audience",
      must_not: ["Never lie"],
      riskiest_assumption: "Users want it",
      cheapest_test: "Ask 5 users",
      pass_threshold: "3 say yes",
      evidence_level: "desk",
      risk_level: "medium",
    };

    // 3. Model cannot pass approved/final in artifact_write
    const forgedFinal = await srv.call("artifact_write", { kind: "brief", project_ref: projectRef, payload: { ...validBrief, status: "final" } });
    assert.equal(forgedFinal.ok, false);
    assert.match(forgedFinal.error, /gate_required_for_final/);

    // 4. Simulated thought experiment cannot claim low risk
    const badRisk = await srv.call("artifact_write", {
      kind: "brief",
      project_ref: projectRef,
      payload: { ...validBrief, evidence_level: "simulated", risk_level: "low" },
    });
    assert.equal(badRisk.ok, false);
    assert.match(badRisk.error, /simulated/);

    // Write valid brief
    assert.equal((await srv.call("artifact_write", { kind: "brief", project_ref: projectRef, payload: validBrief })).ok, true);

    // 5. Missing Gate 1 -> chain_verify must NOT pass
    const unapproved = await srv.call("chain_verify", { project_ref: projectRef });
    assert.equal(unapproved.ok, false);
    assert.equal(unapproved.brief_approved, false);
    assert.ok(unapproved.issues.includes("missing_gate_1_approval"));

    // 6. Agent cannot forge two_vendors_declared_unchecked over MCP challenge_record
    const prep = await srv.call("challenge_prepare", { project_ref: projectRef });
    const forgedProv = await srv.call("challenge_record", {
      project_ref: projectRef,
      assignment_id: prep.assignment_id,
      payload: {
        assignment_id: prep.assignment_id,
        brief_sha256: prep.brief_sha256,
        provenance: "two_vendors_declared_unchecked",
        findings: [],
        overall_note: "Looks fine",
      },
    });
    assert.equal(forgedProv.ok, false);
    assert.match(forgedProv.error, /provenance_forbidden/);

    // 7. Honest one-vendor critique with zero findings (zero nagging quota!) succeeds
    const zeroFindings = await srv.call("challenge_record", {
      project_ref: projectRef,
      assignment_id: prep.assignment_id,
      fresh_context: true,
      payload: { assignment_id: prep.assignment_id, brief_sha256: prep.brief_sha256, findings: [], overall_note: "No issues found." },
    });
    assert.equal(zeroFindings.ok, true);
    assert.equal(zeroFindings.provenance, "one_vendor");

    // Approve Gate 1
    const g1 = await srv.call("gate_open", { kind: "gate_1_brief", project_ref: projectRef });
    const g1Url = readFileSync(urlFile, "utf8").trim();
    const g1Parsed = new URL(g1Url);
    const g1Origin = `http://127.0.0.1:${g1Parsed.port}`;
    const g1Page = await httpRequest(g1Url);
    const g1Token = g1Page.body.match(/name="gate_token"\s+value="([0-9a-f]+)"/)[1];
    await httpRequest(`${g1Origin}/decide`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${g1Parsed.port}`, Origin: g1Origin, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ gate_token: g1Token, decision: "approve" }).toString(),
    });
    assert.equal((await srv.call("chain_verify", { project_ref: projectRef })).ok, true);

    // 8. Tamper BRIEF.md -> chain_verify detects markdown desync
    writeFileSync(join(projectDir, "BRIEF.md"), "# Forged markdown\n", "utf8");
    const mdTamper = await srv.call("chain_verify", { project_ref: projectRef });
    assert.equal(mdTamper.ok, false);
    assert.equal(mdTamper.markdown_matches, false);
    assert.ok(mdTamper.issues.includes("brief_markdown_mismatch"));

    // 9. Tamper decisions.jsonl -> chain_verify detects broken hash chain
    const ledgerPath = join(stateDir, "state", "decisions.jsonl");
    const lines = readFileSync(ledgerPath, "utf8").trim().split(/\r?\n/);
    lines[lines.length - 1] = lines[lines.length - 1].replace('"approve"', '"revise"');
    writeFileSync(ledgerPath, lines.join("\n") + "\n", "utf8");
    const ledgerTamper = await srv.call("chain_verify", { project_ref: projectRef });
    assert.equal(ledgerTamper.ok, false);
    assert.equal(ledgerTamper.ledger_valid, false);
    assert.ok(ledgerTamper.issues.some((i) => i.startsWith("entry_hash_mismatch")));
  } finally {
    srv.close();
    rmSync(base, { recursive: true, force: true });
  }
});

test("hardened gate, hand-bridge, chain_verify cross-project/revocation, DNS rebinding, 413, ping & NTFS junction checks", async () => {
  const base = mkdtempSync(join(tmpdir(), "st-neg-hard-"));
  const stateDir = join(base, "state");
  const projA = join(base, "projA");
  const projB = join(base, "projB");
  const outside = join(base, "outside");
  mkdirSync(projA, { recursive: true });
  mkdirSync(projB, { recursive: true });
  mkdirSync(outside, { recursive: true });
  const urlFile = join(base, "url.txt");

  // Piped stdin EOF on async gate_open returns complete response before exit
  const piped = spawnSync(process.execPath, [SERVER_BUNDLE], {
    input:
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", params: {} }) +
      "\n" +
      JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "gate_open", arguments: { kind: "project_register", path: projA } } }) +
      "\n",
    env: { ...process.env, SCALED_THINKING_STATE_DIR: join(base, "st-eof"), SCALED_THINKING_TEST_URL_FILE: join(base, "eof-url.txt"), SCALED_THINKING_ASSETS_DIR: ROOT },
    encoding: "utf8",
    windowsHide: true,
  });
  assert.equal(piped.status, 0);
  const pipedLines = piped.stdout.trim().split(/\r?\n/).map((l) => JSON.parse(l));
  assert.deepEqual(pipedLines[0].result, {});
  assert.equal(JSON.parse(pipedLines[1].result.content[0].text).status, "pending");

  const srv = startMcp({
    SCALED_THINKING_STATE_DIR: stateDir,
    SCALED_THINKING_TEST_URL_FILE: urlFile,
    SCALED_THINKING_ASSETS_DIR: ROOT,
  });

  try {
    await srv.rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    const pingRes = await srv.rpc("ping");
    assert.deepEqual(pingRes.result, {});

    // Windows NTFS junction must be rejected as project root
    if (process.platform === "win32") {
      const junc = join(base, "junc-proj");
      spawnSync("cmd.exe", ["/c", "mklink", "/J", junc, outside], { windowsHide: true });
      const regJunc = await srv.call("gate_open", { kind: "project_register", path: junc });
      assert.equal(regJunc.ok, false);
      assert.match(regJunc.error, /invalid_project_path/);
    }

    // Spoofed Host header on GET /g/<nonce> must return 403 (DNS rebinding guard)
    const g1 = await srv.call("gate_open", { kind: "project_register", path: projA, lang: "de" });
    const u1 = new URL(readFileSync(urlFile, "utf8").trim());
    const spoofGet = await httpRequest(u1.href, { headers: { Host: "evil.attacker:1234" } });
    assert.equal(spoofGet.status, 403);

    // Opening a 2nd gate while 1st is pending invalidates 1st URL (410) and 1st form_token (403)
    const g1Page = await httpRequest(u1.href);
    assert.equal(g1Page.status, 200);
    const tok1 = g1Page.body.match(/name="gate_token"\s+value="([0-9a-f]+)"/)[1];

    const g2 = await srv.call("gate_open", { kind: "project_register", path: projA, lang: "de" });
    const u2 = new URL(readFileSync(urlFile, "utf8").trim());
    assert.equal((await httpRequest(u1.href)).status, 410);
    const staleTokPost = await httpRequest(`http://127.0.0.1:${u2.port}/decide`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${u2.port}`, Origin: `http://127.0.0.1:${u2.port}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ gate_token: tok1, decision: "approve" }).toString(),
    });
    assert.equal(staleTokPost.status, 403);

    const g2Page = await httpRequest(u2.href);
    const tok2 = g2Page.body.match(/name="gate_token"\s+value="([0-9a-f]+)"/)[1];

    // Oversized POST body (> 256 KiB) must return clean 413 without crashing socket
    const bigRes = await httpRequest(`http://127.0.0.1:${u2.port}/decide`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${u2.port}`, Origin: `http://127.0.0.1:${u2.port}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: `gate_token=${tok2}&decision=approve&consequence_note=${"A".repeat(280000)}`,
    });
    assert.equal(bigRes.status, 413);

    // Approve projA
    await httpRequest(`http://127.0.0.1:${u2.port}/decide`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${u2.port}`, Origin: `http://127.0.0.1:${u2.port}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ gate_token: tok2, decision: "approve" }).toString(),
    });
    const refA = (await srv.call("gate_status", { gate_id: g2.gate_id, wait_ms: 200 })).project_ref;
    assert.ok(g1.gate_id && refA);

    await srv.call("artifact_write", {
      kind: "brief",
      project_ref: refA,
      payload: {
        title: "Hardened Brief",
        problem: "Problem",
        audience: "Users",
        must_not: ["No leaks"],
        riskiest_assumption: "Users care",
        cheapest_test: "Ask 5 users",
        pass_threshold: "3 yes",
        evidence_level: "desk",
        risk_level: "medium",
      },
    });

    // Hand-bridge MUST reject missing assignment_id/brief_sha256 AND MUST reject POST /decide decision=approve
    const prep = await srv.call("challenge_prepare", { project_ref: refA });
    const gHb = await srv.call("gate_open", { kind: "hand_bridge_import", project_ref: refA, lang: "de" });
    const uHb = new URL(readFileSync(urlFile, "utf8").trim());
    const pHb = await httpRequest(uHb.href);
    const tokHb = pHb.body.match(/name="gate_token"\s+value="([0-9a-f]+)"/)[1];
    const hbHeaders = { Host: `127.0.0.1:${uHb.port}`, Origin: `http://127.0.0.1:${uHb.port}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" };

    const missingIds = await httpRequest(`http://127.0.0.1:${uHb.port}/hand-bridge`, {
      method: "POST",
      headers: hbHeaders,
      body: new URLSearchParams({ gate_token: tokHb, stated_vendor: "Other AI", critique_json: JSON.stringify({ findings: [], overall_note: "no ids" }) }).toString(),
    });
    assert.equal(missingIds.status, 400);

    const forgedApprove = await httpRequest(`http://127.0.0.1:${uHb.port}/decide`, {
      method: "POST",
      headers: hbHeaders,
      body: new URLSearchParams({ gate_token: tokHb, decision: "approve" }).toString(),
    });
    assert.equal(forgedApprove.status, 403);

    // Prose surrounding JSON without backticks succeeds when assignment_id & brief_sha256 match
    const proseWrapped = `Here is my independent review:\n${JSON.stringify({ assignment_id: prep.assignment_id, brief_sha256: prep.brief_sha256, findings: [], overall_note: "Solid." })}\nHope that helps.`;
    const okHb = await httpRequest(`http://127.0.0.1:${uHb.port}/hand-bridge`, {
      method: "POST",
      headers: hbHeaders,
      body: new URLSearchParams({ gate_token: tokHb, stated_vendor: "Other AI", critique_json: proseWrapped }).toString(),
    });
    assert.equal(okHb.status, 200);
    assert.ok(gHb.gate_id);

    // Approve Gate 1 on projA
    const gBrief = await srv.call("gate_open", { kind: "gate_1_brief", project_ref: refA, lang: "de" });
    const uBrief = new URL(readFileSync(urlFile, "utf8").trim());
    const pBrief = await httpRequest(uBrief.href);
    const tokBrief = pBrief.body.match(/name="gate_token"\s+value="([0-9a-f]+)"/)[1];
    await httpRequest(`http://127.0.0.1:${uBrief.port}/decide`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${uBrief.port}`, Origin: `http://127.0.0.1:${uBrief.port}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ gate_token: tokBrief, decision: "approve" }).toString(),
    });
    assert.equal((await srv.call("gate_status", { gate_id: gBrief.gate_id, wait_ms: 200 })).decision, "approve");
    assert.equal((await srv.call("chain_verify", { project_ref: refA })).ok, true);

    // Cross-project copy to unapproved projB MUST FAIL chain_verify
    copyFileSync(join(projA, "brief.json"), join(projB, "brief.json"));
    copyFileSync(join(projA, "BRIEF.md"), join(projB, "BRIEF.md"));
    const vB = await srv.call("chain_verify", { project_dir: projB });
    assert.equal(vB.ok, false);
    assert.equal(vB.brief_approved, false);
    assert.ok(vB.issues.includes("project_not_registered"));

    // Deleting approved critique.json MUST FAIL chain_verify
    const savedCritJson = readFileSync(join(projA, "critique.json"), "utf8");
    unlinkSync(join(projA, "critique.json"));
    const vDelCrit = await srv.call("chain_verify", { project_ref: refA });
    assert.equal(vDelCrit.ok, false);
    assert.ok(vDelCrit.issues.includes("critique_changed_since_approval"));
    writeFileSync(join(projA, "critique.json"), savedCritJson, "utf8");

    // Newer Gate 1 STOP decision MUST revoke prior approval in chain_verify
    const gStop = await srv.call("gate_open", { kind: "gate_1_brief", project_ref: refA, lang: "de" });
    const uStop = new URL(readFileSync(urlFile, "utf8").trim());
    const pStop = await httpRequest(uStop.href);
    const tokStop = pStop.body.match(/name="gate_token"\s+value="([0-9a-f]+)"/)[1];
    await httpRequest(`http://127.0.0.1:${uStop.port}/decide`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${uStop.port}`, Origin: `http://127.0.0.1:${uStop.port}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ gate_token: tokStop, decision: "stop" }).toString(),
    });
    assert.equal((await srv.call("gate_status", { gate_id: gStop.gate_id, wait_ms: 200 })).decision, "stop");
    const vStopped = await srv.call("chain_verify", { project_ref: refA });
    assert.equal(vStopped.ok, false);
    assert.equal(vStopped.brief_approved, false);
    assert.ok(vStopped.issues.includes("gate_1_not_approved_latest"));
  } finally {
    srv.close();
    rmSync(base, { recursive: true, force: true });
  }
});

test("foreign file protection, dangling symlink over MCP, cross-process active gate race, and ledger failure HTTP 500 (Items 2, 5, 6, 7, 10, 11)", async () => {
  const base = mkdtempSync(join(tmpdir(), "st-neg-boost-"));
  const stateDir = join(base, "state");
  const projDir = join(base, "proj");
  const outside = join(base, "outside");
  mkdirSync(projDir, { recursive: true });
  mkdirSync(outside, { recursive: true });
  const urlFileA = join(base, "urlA.txt");
  const urlFileB = join(base, "urlB.txt");

  const srvA = startMcp({
    SCALED_THINKING_STATE_DIR: stateDir,
    SCALED_THINKING_TEST_URL_FILE: urlFileA,
    SCALED_THINKING_ASSETS_DIR: ROOT,
  });
  const srvB = startMcp({
    SCALED_THINKING_STATE_DIR: stateDir,
    SCALED_THINKING_TEST_URL_FILE: urlFileB,
    SCALED_THINKING_ASSETS_DIR: ROOT,
  });

  const validBrief = {
    title: "Boost Test",
    problem: "Prevent regressions",
    audience: "Users",
    must_not: ["Never clobber user files"],
    riskiest_assumption: "Ownership markers suffice",
    cheapest_test: "Test conflict",
    pass_threshold: "Zero overwrites",
    evidence_level: "desk",
    risk_level: "medium",
  };

  try {
    await srvA.rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "A", version: "1" } });
    await srvB.rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "B", version: "1" } });

    // Item 5: UNC path rejected immediately over MCP gate_open & chain_verify
    const uncGate = await srvA.call("gate_open", { kind: "project_register", path: "\\\\192.0.2.1\\share\\proj" });
    assert.equal(uncGate.ok, false);
    assert.match(uncGate.error, /UNC/);
    const uncVerify = await srvA.call("chain_verify", { project_dir: "//192.0.2.1/share/proj" });
    assert.equal(uncVerify.ok, false);
    assert.match(uncVerify.error, /UNC/);

    // Register projDir on srvA
    const gReg = await srvA.call("gate_open", { kind: "project_register", path: projDir });
    const uReg = new URL(readFileSync(urlFileA, "utf8").trim());
    const pReg = await httpRequest(uReg.href);
    const tokReg = pReg.body.match(/name="gate_token"\s+value="([0-9a-f]+)"/)[1];
    await httpRequest(`http://127.0.0.1:${uReg.port}/decide`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${uReg.port}`, Origin: `http://127.0.0.1:${uReg.port}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ gate_token: tokReg, decision: "approve" }).toString(),
    });
    const ref = (await srvA.call("gate_status", { gate_id: gReg.gate_id, wait_ms: 200 })).project_ref;

    // Item 2: Foreign user-authored BRIEF.md and brief.json MUST NOT be overwritten
    const foreignBriefMd = "# My Own Handwritten Brief\nKeep this text.\n";
    writeFileSync(join(projDir, "BRIEF.md"), foreignBriefMd, "utf8");
    const conflictMd = await srvA.call("artifact_write", { kind: "brief", project_ref: ref, payload: validBrief });
    assert.equal(conflictMd.ok, false);
    assert.match(conflictMd.error, /foreign_file_conflict/);
    assert.equal(readFileSync(join(projDir, "BRIEF.md"), "utf8"), foreignBriefMd);
    assert.equal(existsSync(join(projDir, "brief.json")), false, "brief.json must not be written when BRIEF.md conflicts");
    unlinkSync(join(projDir, "BRIEF.md"));

    writeFileSync(join(projDir, "brief.json"), JSON.stringify({ user: "owned" }), "utf8");
    const conflictJson = await srvA.call("artifact_write", { kind: "brief", project_ref: ref, payload: validBrief });
    assert.equal(conflictJson.ok, false);
    assert.match(conflictJson.error, /foreign_file_conflict/);
    unlinkSync(join(projDir, "brief.json"));

    // Foreign METHOD-CARD.md protected too
    writeFileSync(join(projDir, "METHOD-CARD.md"), "# User method card\n", "utf8");
    const conflictCard = await srvA.call("artifact_write", { kind: "method_card", project_ref: ref, payload: { markdown: "# New card" } });
    assert.equal(conflictCard.ok, false);
    assert.match(conflictCard.error, /foreign_file_conflict/);
    unlinkSync(join(projDir, "METHOD-CARD.md"));

    // Item 6: Dangling symlink inside project folder rejected over MCP artifact_write
    const escapedPath = join(outside, "pwned-brief.json");
    try {
      symlinkSync(escapedPath, join(projDir, "brief.json"));
      const symWrite = await srvA.call("artifact_write", { kind: "brief", project_ref: ref, payload: validBrief });
      assert.equal(symWrite.ok, false);
      assert.match(symWrite.error, /symlink_forbidden/);
      assert.equal(existsSync(escapedPath), false, "dangling symlink target outside project must never be created");
      unlinkSync(join(projDir, "brief.json"));
    } catch (err) {
      if (err && err.code !== "EPERM") throw err;
    }

    // Plant unrelated user SPEC.md, write valid brief, then verify undo leaves foreign SPEC.md intact
    const foreignSpecMd = "# User Spec Notes\nDo not delete.\n";
    writeFileSync(join(projDir, "SPEC.md"), foreignSpecMd, "utf8");
    assert.equal((await srvA.call("artifact_write", { kind: "brief", project_ref: ref, payload: validBrief })).ok, true);
    const cardOk = await srvA.call("artifact_write", { kind: "method_card", project_ref: ref, payload: { markdown: "# Method Card" } });
    assert.equal(cardOk.ok, true);
    // Overwriting OUR OWN method card succeeds
    assert.equal((await srvA.call("artifact_write", { kind: "method_card", project_ref: ref, payload: { markdown: "# Method Card v2" } })).ok, true);
    await srvA.call("artifact_undo", { project_ref: ref, action: "restore" });
    assert.equal(readFileSync(join(projDir, "SPEC.md"), "utf8"), foreignSpecMd, "undo must never touch foreign SPEC.md");

    // Item 10: Cross-process active gate race -- stale tab from srvA cannot override srvB's newer STOP
    const gA = await srvA.call("gate_open", { kind: "gate_1_brief", project_ref: ref });
    const uA = new URL(readFileSync(urlFileA, "utf8").trim());
    const pA = await httpRequest(uA.href);
    assert.equal(pA.status, 200);
    const tokA = pA.body.match(/name="gate_token"\s+value="([0-9a-f]+)"/)[1];

    // srvB opens newer gate_1_brief and user clicks STOP
    const gB = await srvB.call("gate_open", { kind: "gate_1_brief", project_ref: ref });
    const uB = new URL(readFileSync(urlFileB, "utf8").trim());
    const pB = await httpRequest(uB.href);
    assert.equal(pB.status, 200);
    const tokB = pB.body.match(/name="gate_token"\s+value="([0-9a-f]+)"/)[1];
    const stopB = await httpRequest(`http://127.0.0.1:${uB.port}/decide`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${uB.port}`, Origin: `http://127.0.0.1:${uB.port}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ gate_token: tokB, decision: "stop" }).toString(),
    });
    assert.equal(stopB.status, 200);
    assert.equal((await srvB.call("gate_status", { gate_id: gB.gate_id, wait_ms: 200 })).decision, "stop");

    // Now stale tab from srvA tries to POST approve -> MUST return 410 and MUST NOT override srvB's stop!
    const staleApproveA = await httpRequest(`http://127.0.0.1:${uA.port}/decide`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${uA.port}`, Origin: `http://127.0.0.1:${uA.port}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ gate_token: tokA, decision: "approve" }).toString(),
    });
    assert.equal(staleApproveA.status, 410, "superseded gate from older process must return 410");
    assert.equal((await srvA.call("gate_status", { gate_id: gA.gate_id, wait_ms: 50 })).status, "expired");
    const verAfterRace = await srvB.call("chain_verify", { project_ref: ref });
    assert.equal(verAfterRace.ok, false);
    assert.ok(verAfterRace.issues.includes("gate_1_not_approved_latest"));

    // Item 11: Ledger failure on /decide returns HTTP 500 without crashing server and keeps session status "pending"
    const gErr = await srvA.call("gate_open", { kind: "gate_1_brief", project_ref: ref });
    const uErr = new URL(readFileSync(urlFileA, "utf8").trim());
    const pErr = await httpRequest(uErr.href);
    const tokErr = pErr.body.match(/name="gate_token"\s+value="([0-9a-f]+)"/)[1];

    // Corrupt decisions.jsonl with a '\n'-terminated bad line so ledger append throws ledger_corrupt
    const ledgerPath = join(stateDir, "state", "decisions.jsonl");
    const savedLedger = readFileSync(ledgerPath, "utf8");
    writeFileSync(ledgerPath, savedLedger + "{corrupt_line\n", "utf8");

    const failPost = await httpRequest(`http://127.0.0.1:${uErr.port}/decide`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${uErr.port}`, Origin: `http://127.0.0.1:${uErr.port}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ gate_token: tokErr, decision: "approve" }).toString(),
    });
    assert.equal(failPost.status, 500, "ledger failure must return HTTP 500");
    assert.deepEqual((await srvA.rpc("ping")).result, {}, "server must stay alive after HTTP 500");
    const stAfterFail = await srvA.call("gate_status", { gate_id: gErr.gate_id, wait_ms: 50 });
    assert.equal(stAfterFail.status, "pending", "session must NOT be marked decided when ledger append fails");

    // Restore valid ledger briefly to verify /hand-bridge ledger failure returns HTTP 500 AND writes ZERO files to projectDir
    writeFileSync(ledgerPath, savedLedger, "utf8");
    const prepHb = await srvA.call("challenge_prepare", { project_ref: ref });
    const gHbErr = await srvA.call("gate_open", { kind: "hand_bridge_import", project_ref: ref });
    const uHbErr = new URL(readFileSync(urlFileA, "utf8").trim());
    const pHbErr = await httpRequest(uHbErr.href);
    const tokHbErr = pHbErr.body.match(/name="gate_token"\s+value="([0-9a-f]+)"/)[1];
    const snapsBeforeHbErr = (await srvA.call("artifact_undo", { project_ref: ref, action: "list" })).snapshots.length;
    writeFileSync(ledgerPath, savedLedger + "{corrupt_line\n", "utf8");
    const failHbPost = await httpRequest(`http://127.0.0.1:${uHbErr.port}/hand-bridge`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${uHbErr.port}`, Origin: `http://127.0.0.1:${uHbErr.port}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        gate_token: tokHbErr,
        stated_vendor: "Second AI",
        critique_json: JSON.stringify({ assignment_id: prepHb.assignment_id, brief_sha256: prepHb.brief_sha256, findings: [], overall_note: "ok" }),
      }).toString(),
    });
    assert.equal(failHbPost.status, 500, "hand-bridge ledger failure must return HTTP 500");
    assert.equal((await srvA.call("gate_status", { gate_id: gHbErr.gate_id, wait_ms: 50 })).status, "pending");
    assert.equal(existsSync(join(projDir, "critique.json")), false, "failed /hand-bridge (HTTP 500) must not leave critique.json on disk");
    assert.equal(existsSync(join(projDir, "CRITIQUE.md")), false, "failed /hand-bridge (HTTP 500) must not leave CRITIQUE.md on disk");
    writeFileSync(ledgerPath, savedLedger, "utf8");
    assert.equal((await srvA.call("artifact_undo", { project_ref: ref, action: "list" })).snapshots.length, snapsBeforeHbErr, "failed /hand-bridge must not create an undo snapshot");

    // Superseded /hand-bridge (HTTP 410) must also write ZERO files to projectDir
    const gHbRace = await srvA.call("gate_open", { kind: "hand_bridge_import", project_ref: ref });
    const uHbRace = new URL(readFileSync(urlFileA, "utf8").trim());
    const pHbRace = await httpRequest(uHbRace.href);
    const tokHbRace = pHbRace.body.match(/name="gate_token"\s+value="([0-9a-f]+)"/)[1];
    // srvB opens a newer gate, superseding srvA's hand_bridge_import
    await srvB.call("gate_open", { kind: "gate_1_brief", project_ref: ref });
    const staleHbPost = await httpRequest(`http://127.0.0.1:${uHbRace.port}/hand-bridge`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${uHbRace.port}`, Origin: `http://127.0.0.1:${uHbRace.port}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        gate_token: tokHbRace,
        stated_vendor: "Second AI",
        critique_json: JSON.stringify({ assignment_id: prepHb.assignment_id, brief_sha256: prepHb.brief_sha256, findings: [], overall_note: "stale" }),
      }).toString(),
    });
    assert.equal(staleHbPost.status, 410, "superseded /hand-bridge must return HTTP 410");
    assert.equal(existsSync(join(projDir, "critique.json")), false, "superseded /hand-bridge (HTTP 410) must not write critique.json");
    assert.equal((await srvA.call("gate_status", { gate_id: gHbRace.gate_id, wait_ms: 50 })).status, "expired");

    // Item 13 end-to-end HTTP: POST /prefs switching guided -> compact updates rendered_sha256 written to decisions.jsonl
    const gGuided = await srvA.call("gate_open", {
      kind: "gate_1_brief",
      project_ref: ref,
      recommendation: "Keep scope tight",
      analogy: "Like checking tire pressure before a trip",
    });
    const uGuided = new URL(readFileSync(urlFileA, "utf8").trim());
    const pGuided = await httpRequest(uGuided.href);
    const tokGuided = pGuided.body.match(/name="gate_token"\s+value="([0-9a-f]+)"/)[1];
    await httpRequest(`http://127.0.0.1:${uGuided.port}/decide`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${uGuided.port}`, Origin: `http://127.0.0.1:${uGuided.port}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ gate_token: tokGuided, decision: "approve" }).toString(),
    });
    const gCompact = await srvA.call("gate_open", {
      kind: "gate_1_brief",
      project_ref: ref,
      recommendation: "Keep scope tight",
      analogy: "Like checking tire pressure before a trip",
    });
    const uCompact = new URL(readFileSync(urlFileA, "utf8").trim());
    const pCompact = await httpRequest(uCompact.href);
    const tokCompact = pCompact.body.match(/name="gate_token"\s+value="([0-9a-f]+)"/)[1];
    const prefRes = await httpRequest(`http://127.0.0.1:${uCompact.port}/prefs`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${uCompact.port}`, Origin: `http://127.0.0.1:${uCompact.port}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ gate_token: tokCompact, speed: "compact" }).toString(),
    });
    assert.equal(prefRes.status, 200);
    await httpRequest(`http://127.0.0.1:${uCompact.port}/decide`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${uCompact.port}`, Origin: `http://127.0.0.1:${uCompact.port}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ gate_token: tokCompact, decision: "approve" }).toString(),
    });
    const ledgerEntries = readFileSync(ledgerPath, "utf8").trim().split(/\r?\n/).map((l) => JSON.parse(l));
    const recGuided = ledgerEntries.find((e) => e.gate_id === gGuided.gate_id);
    const recCompact = ledgerEntries.find((e) => e.gate_id === gCompact.gate_id);
    assert.ok(recGuided && recCompact);
    assert.notEqual(recGuided.rendered_sha256, recCompact.rendered_sha256, "POST /prefs toggling guided->compact must update committed rendered_sha256");

    // Item 7: With tampered ledger, artifact_write refuses tampered/unverified registration
    writeFileSync(ledgerPath, readFileSync(ledgerPath, "utf8") + "{corrupt_line\n", "utf8");
    const blockedWrite = await srvA.call("artifact_write", { kind: "brief", project_ref: ref, payload: validBrief });
    assert.equal(blockedWrite.ok, false);
    assert.equal(blockedWrite.error, "project_not_registered");
  } finally {
    srvA.close();
    srvB.close();
    rmSync(base, { recursive: true, force: true });
  }
});

test("state.lock timeout on Gate GET/POST returns HTTP 503, status timer survives lock timeout, and mid-beforeCommit hand-bridge failure rolls back cleanly", async () => {
  const base = mkdtempSync(join(tmpdir(), "st-neg-lock-rb-"));
  const stateDir = join(base, "state");
  const projDir = join(base, "proj");
  mkdirSync(projDir, { recursive: true });
  const urlFile = join(base, "url.txt");
  const lockPath = join(stateDir, "state", "state.lock");
  const critiqueMdPath = join(projDir, "CRITIQUE.md");

  const srv = startMcp({
    SCALED_THINKING_STATE_DIR: stateDir,
    SCALED_THINKING_TEST_URL_FILE: urlFile,
    SCALED_THINKING_ASSETS_DIR: ROOT,
  });

  try {
    await srv.rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "lock-test", version: "1" } });

    // 1. Open project_register gate and hold a fresh state.lock -> GET /g/<nonce> MUST return HTTP 503 without consuming nonce or crashing
    const gReg = await srv.call("gate_open", { kind: "project_register", path: projDir });
    const regUrl = readFileSync(urlFile, "utf8").trim();
    const uReg = new URL(regUrl);
    writeFileSync(lockPath, JSON.stringify({ token: "held-get", acquired_at_ms: Date.now() }) + "\n", "utf8");
    const res503 = await httpRequest(regUrl);
    rmSync(lockPath, { force: true });
    assert.equal(res503.status, 503, "GET /g/<nonce> must return HTTP 503 on state.lock timeout");
    assert.deepEqual((await srv.rpc("ping")).result, {}, "MCP server must stay alive after GET lock timeout");

    // Nonce must NOT have been consumed on 503: retrying GET after lock release returns 200
    const pReg = await httpRequest(regUrl);
    assert.equal(pReg.status, 200, "nonce must remain usable after transient 503");
    const tokReg = pReg.body.match(/name="gate_token"\s+value="([0-9a-f]+)"/)[1];

    // 2. Status timer callback (pollGateStatus setTimeout) hitting state.lock timeout MUST NOT crash MCP process
    const statusPromise = srv.call("gate_status", { gate_id: gReg.gate_id, wait_ms: 120 });
    await new Promise((r) => setTimeout(r, 30));
    writeFileSync(lockPath, JSON.stringify({ token: "held-timer", acquired_at_ms: Date.now() }) + "\n", "utf8");
    const stBusy = await statusPromise;
    rmSync(lockPath, { force: true });
    assert.equal(stBusy.status, "pending", "status timer lock timeout must keep gate pending and never crash");
    assert.deepEqual((await srv.rpc("ping")).result, {}, "MCP server must stay alive after status timer lock timeout");

    // POST /decide while state.lock is held MUST return HTTP 503 and leave gate pending
    writeFileSync(lockPath, JSON.stringify({ token: "held-post", acquired_at_ms: Date.now() }) + "\n", "utf8");
    const post503 = await httpRequest(`http://127.0.0.1:${uReg.port}/decide`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${uReg.port}`, Origin: `http://127.0.0.1:${uReg.port}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ gate_token: tokReg, decision: "approve" }).toString(),
    });
    rmSync(lockPath, { force: true });
    assert.equal(post503.status, 503, "POST /decide must return HTTP 503 on state.lock timeout");
    assert.equal((await srv.call("gate_status", { gate_id: gReg.gate_id, wait_ms: 50 })).status, "pending");

    // Approve registration normally now
    const regApprove = await httpRequest(`http://127.0.0.1:${uReg.port}/decide`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${uReg.port}`, Origin: `http://127.0.0.1:${uReg.port}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ gate_token: tokReg, decision: "approve" }).toString(),
    });
    assert.equal(regApprove.status, 200);
    const ref = (await srv.call("gate_status", { gate_id: gReg.gate_id, wait_ms: 200 })).project_ref;

    await srv.call("artifact_write", {
      kind: "brief",
      project_ref: ref,
      payload: {
        title: "Rollback Check",
        problem: "Partial write on mid-beforeCommit error",
        audience: "Users",
        must_not: ["Never leave unlogged files"],
        riskiest_assumption: "CRITIQUE.md write can fail after critique.json write",
        cheapest_test: "Make owned CRITIQUE.md read-only",
        pass_threshold: "critique.json rolled back cleanly",
        evidence_level: "desk",
        risk_level: "medium",
      },
    });

    // 3. Real mid-beforeCommit failure on /hand-bridge: owned read-only CRITIQUE.md fails AFTER critique.json is written -> rollback deletes partial critique.json
    const prep = await srv.call("challenge_prepare", { project_ref: ref });
    const gHb = await srv.call("gate_open", { kind: "hand_bridge_import", project_ref: ref });
    const uHb = new URL(readFileSync(urlFile, "utf8").trim());
    const pHb = await httpRequest(uHb.href);
    const tokHb = pHb.body.match(/name="gate_token"\s+value="([0-9a-f]+)"/)[1];
    const snapsBefore = (await srv.call("artifact_undo", { project_ref: ref, action: "list" })).snapshots.length;
    const origMd = "# Critique\n\n<!-- canonical_sha256: " + "0".repeat(64) + " -->\n";
    writeFileSync(critiqueMdPath, origMd, "utf8");
    chmodSync(critiqueMdPath, 0o444);

    const failMidHb = await httpRequest(`http://127.0.0.1:${uHb.port}/hand-bridge`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${uHb.port}`, Origin: `http://127.0.0.1:${uHb.port}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        gate_token: tokHb,
        stated_vendor: "Second AI",
        critique_json: JSON.stringify({ assignment_id: prep.assignment_id, brief_sha256: prep.brief_sha256, findings: [], overall_note: "partial test" }),
      }).toString(),
    });
    assert.equal(failMidHb.status, 500, "read-only CRITIQUE.md failure during beforeCommit must return HTTP 500");
    assert.equal(existsSync(join(projDir, "critique.json")), false, "mid-beforeCommit failure must roll back newly written critique.json");
    assert.equal(readFileSync(critiqueMdPath, "utf8"), origMd, "read-only CRITIQUE.md must remain intact");
    assert.equal((await srv.call("artifact_undo", { project_ref: ref, action: "list" })).snapshots.length, snapsBefore, "mid-beforeCommit rollback must remove its undo snapshot");
    assert.equal((await srv.call("gate_status", { gate_id: gHb.gate_id, wait_ms: 50 })).status, "pending");

    // 4. Mid-beforeCommit failure when an earlier critique.json (v1) ALREADY existed -> rollback must restore v1 intact
    const critiqueJsonPath = join(projDir, "critique.json");
    const origCritiqueV1 = JSON.stringify({
      schema: "scaled-thinking/critique/v1",
      prev_sha256: null,
      body: { assignment_id: prep.assignment_id, brief_sha256: prep.brief_sha256, provenance: "one_vendor", findings: [], overall_note: "v1 kept" },
    }) + "\n";
    writeFileSync(critiqueJsonPath, origCritiqueV1, "utf8");
    const failOverwriteHb = await httpRequest(`http://127.0.0.1:${uHb.port}/hand-bridge`, {
      method: "POST",
      headers: { Host: `127.0.0.1:${uHb.port}`, Origin: `http://127.0.0.1:${uHb.port}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        gate_token: tokHb,
        stated_vendor: "Second AI",
        critique_json: JSON.stringify({ assignment_id: prep.assignment_id, brief_sha256: prep.brief_sha256, findings: [], overall_note: "v2 must roll back" }),
      }).toString(),
    });
    assert.equal(failOverwriteHb.status, 500, "read-only CRITIQUE.md failure overwriting critique.json must return HTTP 500");
    assert.equal(readFileSync(critiqueJsonPath, "utf8"), origCritiqueV1, "mid-beforeCommit rollback must restore prior critique.json v1");
    assert.equal((await srv.call("artifact_undo", { project_ref: ref, action: "list" })).snapshots.length, snapsBefore, "rollback must remove its snapshot on overwrite failure");
    assert.equal((await srv.call("gate_status", { gate_id: gHb.gate_id, wait_ms: 50 })).status, "pending");
  } finally {
    try { if (existsSync(critiqueMdPath)) chmodSync(critiqueMdPath, 0o666); } catch { /* ignore */ }
    rmSync(lockPath, { force: true });
    srv.close();
    rmSync(base, { recursive: true, force: true });
  }
});
