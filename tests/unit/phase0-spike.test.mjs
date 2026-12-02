import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

const ROOT = resolve(import.meta.dirname, "..", "..");
const DIST = join(ROOT, "dist");

function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function httpRequest(urlStr, opts = {}) {
  const url = new URL(urlStr);
  return new Promise((resolveReq, reject) => {
    const req = http.request(
      {
        hostname: url.hostname,
        port: Number(url.port),
        path: url.pathname + url.search,
        method: opts.method || "GET",
        headers: opts.headers || {},
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolveReq({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          })
        );
      }
    );
    req.on("error", reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

function startMcpServer(scriptPath, env) {
  const child = spawn(process.execPath, [scriptPath], {
    env: { ...process.env, ...env },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  const rl = createInterface({ input: child.stdout });
  const pending = new Map();
  let rawStdout = "";
  let stderr = "";
  child.stderr.on("data", (d) => {
    stderr += d.toString("utf8");
  });
  rl.on("line", (line) => {
    rawStdout += line + "\n";
    const msg = JSON.parse(line);
    if (msg.id !== undefined && pending.has(msg.id)) {
      const fn = pending.get(msg.id);
      pending.delete(msg.id);
      fn(msg);
    }
  });
  let nextId = 1;
  return {
    child,
    getRawStdout: () => rawStdout,
    getStderr: () => stderr,
    rpc(method, params = {}) {
      const id = nextId++;
      return new Promise((resolveRpc, reject) => {
        const timer = setTimeout(() => reject(new Error(`RPC timeout: ${method}; stderr=${stderr}`)), 10000);
        pending.set(id, (msg) => {
          clearTimeout(timer);
          resolveRpc(msg);
        });
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      });
    },
    close() {
      child.stdin.end();
      child.kill();
    },
  };
}

test("launcher verifies SHA-256, rejects tampering, and supports atomic update + rollback", async () => {
  const base = mkdtempSync(join(tmpdir(), "st-launcher-Max Müller-"));
  try {
    const appDir = join(base, "app");
    const v1Dir = join(appDir, "v0.0.1");
    const v2Dir = join(appDir, "v0.0.2");
    const stateDir = join(base, "state");
    mkdirSync(v1Dir, { recursive: true });
    mkdirSync(v2Dir, { recursive: true });
    mkdirSync(stateDir, { recursive: true });

    const launcherCopy = join(appDir, "launcher.mjs");
    copyFileSync(join(DIST, "launcher.mjs"), launcherCopy);

    const v1Script = `process.stdout.write("VERSION=v0.0.1\\n");\n`;
    const v2Script = `process.stdout.write("VERSION=v0.0.2\\n");\n`;
    writeFileSync(join(v1Dir, "server.mjs"), v1Script, "utf8");
    writeFileSync(join(v2Dir, "server.mjs"), v2Script, "utf8");
    const stateMarker = JSON.stringify({ state_id: "fixed-state-123", state_schema_version: 1 });
    writeFileSync(join(stateDir, "meta.json"), stateMarker, "utf8");

    const v1Hash = sha256File(join(v1Dir, "server.mjs"));
    const v2Hash = sha256File(join(v2Dir, "server.mjs"));
    writeFileSync(
      join(base, "install-receipt.json"),
      JSON.stringify({ versions: { "v0.0.1": { server_sha256: v1Hash }, "v0.0.2": { server_sha256: v2Hash } } }),
      "utf8"
    );
    writeFileSync(join(appDir, "current.json"), JSON.stringify({ active: "v0.0.1", previous: null }), "utf8");

    const run1 = spawnSync(process.execPath, [launcherCopy], { encoding: "utf8", windowsHide: true });
    assert.equal(run1.status, 0, run1.stderr);
    assert.match(run1.stdout, /VERSION=v0\.0\.1/);

    // Atomic update to v0.0.2
    writeFileSync(join(appDir, "current.json"), JSON.stringify({ active: "v0.0.2", previous: "v0.0.1" }), "utf8");
    const run2 = spawnSync(process.execPath, [launcherCopy], { encoding: "utf8", windowsHide: true });
    assert.equal(run2.status, 0, run2.stderr);
    assert.match(run2.stdout, /VERSION=v0\.0\.2/);

    // Rollback to v0.0.1
    writeFileSync(join(appDir, "current.json"), JSON.stringify({ active: "v0.0.1", previous: "v0.0.2" }), "utf8");
    const run3 = spawnSync(process.execPath, [launcherCopy], { encoding: "utf8", windowsHide: true });
    assert.equal(run3.status, 0, run3.stderr);
    assert.match(run3.stdout, /VERSION=v0\.0\.1/);
    assert.equal(readFileSync(join(stateDir, "meta.json"), "utf8"), stateMarker);

    // Tamper v0.0.1 server.mjs -> must exit 1
    writeFileSync(join(v1Dir, "server.mjs"), v1Script + "// tampered\n", "utf8");
    const runTampered = spawnSync(process.execPath, [launcherCopy], { encoding: "utf8", windowsHide: true });
    assert.equal(runTampered.status, 1);
    assert.match(runTampered.stderr, /SHA-256 mismatch/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("MCP stdio + loopback gate security in space+umlaut path (Max Müller)", async () => {
  const base = mkdtempSync(join(tmpdir(), "st-Max Müller-"));
  const stateDir = join(base, "Max Müller State");
  const projectDir = join(base, "Max Müller Projekt");
  mkdirSync(projectDir, { recursive: true });
  const urlFile = join(base, "gate-url.txt");

  const srv = startMcpServer(join(DIST, "server.mjs"), {
    SCALED_THINKING_STATE_DIR: stateDir,
    SCALED_THINKING_TEST_URL_FILE: urlFile,
  });

  try {
    const init = await srv.rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    assert.equal(init.result.serverInfo.name, "scaled-thinking");

    const listed = await srv.rpc("tools/list");
    const names = listed.result.tools.map((t) => t.name);
    assert.ok(names.includes("guide"));
    assert.ok(names.includes("gate_open"));
    assert.ok(names.includes("gate_status"));
    assert.ok(names.length >= 3 && names.length <= 8);

    const g1 = JSON.parse((await srv.rpc("tools/call", { name: "guide", arguments: { topic: "status" } })).result.content[0].text);
    const g2 = JSON.parse((await srv.rpc("tools/call", { name: "guide", arguments: { topic: "status" } })).result.content[0].text);
    assert.equal(g1.ok, true);
    assert.equal(g1.state_id, g2.state_id);
    assert.notEqual(g1.probe_nonce, g2.probe_nonce);

    const opened = JSON.parse(
      (await srv.rpc("tools/call", { name: "gate_open", arguments: { kind: "project_register", path: projectDir } })).result.content[0].text
    );
    assert.equal(opened.status, "pending");
    assert.ok(opened.gate_id);

    const gateUrl = readFileSync(urlFile, "utf8").trim();
    const parsed = new URL(gateUrl);
    const nonce = parsed.pathname.split("/").pop();
    assert.equal(parsed.hostname, "127.0.0.1");

    // Raw MCP stdout must NEVER leak URL, port, or nonce
    const rawOut = srv.getRawStdout();
    assert.ok(!rawOut.includes(gateUrl), "gate URL leaked to MCP stdout");
    assert.ok(!rawOut.includes(nonce), "gate nonce leaked to MCP stdout");
    assert.ok(!rawOut.includes(`127.0.0.1:${parsed.port}`), "gate port leaked to MCP stdout");

    // 1st GET -> 200 with Referrer-Policy: same-origin & Cache-Control: no-store
    const get1 = await httpRequest(gateUrl);
    assert.equal(get1.status, 200);
    assert.equal(get1.headers["referrer-policy"], "same-origin");
    assert.match(String(get1.headers["cache-control"] || ""), /no-store/);
    const tokenMatch = get1.body.match(/name="gate_token"\s+value="([0-9a-f]+)"/);
    assert.ok(tokenMatch, "missing hidden gate_token in gate HTML");
    const formToken = tokenMatch[1];
    assert.ok(!srv.getRawStdout().includes(formToken), "form token leaked to MCP stdout");

    // 2nd GET -> 410 Gone
    const get2 = await httpRequest(gateUrl);
    assert.equal(get2.status, 410);

    const postUrl = `http://127.0.0.1:${parsed.port}/decide`;
    const validBody = new URLSearchParams({ gate_token: formToken, decision: "approve" }).toString();
    const baseHeaders = {
      Host: `127.0.0.1:${parsed.port}`,
      Origin: `http://127.0.0.1:${parsed.port}`,
      "Sec-Fetch-Site": "same-origin",
      "Content-Type": "application/x-www-form-urlencoded",
    };

    // Origin: null -> 403
    const badNull = await httpRequest(postUrl, { method: "POST", headers: { ...baseHeaders, Origin: "null" }, body: validBody });
    assert.equal(badNull.status, 403);

    // Missing Sec-Fetch-Site -> 403
    const noFetchSiteHeaders = { ...baseHeaders };
    delete noFetchSiteHeaders["Sec-Fetch-Site"];
    const badNoFetch = await httpRequest(postUrl, { method: "POST", headers: noFetchSiteHeaders, body: validBody });
    assert.equal(badNoFetch.status, 403);

    // Wrong port in Origin -> 403
    const badPort = await httpRequest(postUrl, {
      method: "POST",
      headers: { ...baseHeaders, Origin: `http://127.0.0.1:${Number(parsed.port) + 1}` },
      body: validBody,
    });
    assert.equal(badPort.status, 403);

    // Wrong gate_token -> 403
    const badToken = await httpRequest(postUrl, {
      method: "POST",
      headers: baseHeaders,
      body: new URLSearchParams({ gate_token: "0".repeat(formToken.length), decision: "approve" }).toString(),
    });
    assert.equal(badToken.status, 403);

    // Valid POST -> 200
    const goodPost = await httpRequest(postUrl, { method: "POST", headers: baseHeaders, body: validBody });
    assert.equal(goodPost.status, 200);

    const status = JSON.parse(
      (await srv.rpc("tools/call", { name: "gate_status", arguments: { gate_id: opened.gate_id, wait_ms: 500 } })).result.content[0].text
    );
    assert.equal(status.status, "decided");
    assert.equal(status.decision, "approve");

    const ledgerPath = join(stateDir, "state", "decisions.jsonl");
    assert.ok(existsSync(ledgerPath), "decisions.jsonl missing");
    const lines = readFileSync(ledgerPath, "utf8").trim().split(/\r?\n/);
    assert.ok(lines.length >= 1);
    const rec = JSON.parse(lines[lines.length - 1]);
    assert.equal(rec.gate_id, opened.gate_id);
    assert.equal(rec.decision, "approve");
  } finally {
    srv.close();
    rmSync(base, { recursive: true, force: true });
  }
});

test("mcpb bundle is a valid ZIP archive containing manifest.json and server.mjs", () => {
  const packDir = mkdtempSync(join(tmpdir(), "st-mcpb-pack-"));
  const mcpbPath = join(packDir, "scaled-thinking.mcpb");
  const extractDir = mkdtempSync(join(tmpdir(), "st-mcpb-Max Müller-"));
  try {
    const packed = spawnSync(process.execPath, [join(ROOT, "scripts", "pack-mcpb.mjs"), "--out", mcpbPath], {
      cwd: ROOT,
      encoding: "utf8",
      windowsHide: true,
    });
    assert.equal(packed.status, 0, packed.stderr || packed.stdout);
    assert.ok(existsSync(mcpbPath), "mcpb bundle missing after pack-mcpb");

    const raw = readFileSync(mcpbPath);
    assert.equal(raw[0], 0x50);
    assert.equal(raw[1], 0x4b);
    assert.equal(raw[2], 0x03);
    assert.equal(raw[3], 0x04);

    // Extract with OS tar into a space+umlaut path and verify contents + Windows certutil hash check
    const tarCmd = process.platform === "win32" ? join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar";
    const res = spawnSync(tarCmd, ["-xf", mcpbPath, "-C", extractDir], { encoding: "utf8", windowsHide: true });
    assert.equal(res.status, 0, res.stderr);
    const manifest = JSON.parse(readFileSync(join(extractDir, "manifest.json"), "utf8"));
    assert.equal(manifest.name, "scaled-thinking");
    assert.equal(manifest.server.entry_point, "server.mjs");
    assert.ok(existsSync(join(extractDir, "server.mjs")));

    // Boot extracted server.mjs from a different cwd WITHOUT SCALED_THINKING_ASSETS_DIR to verify self-contained .mcpb
    const mcpbState = join(extractDir, "state-root");
    const mcpbBoot = spawnSync(
      process.execPath,
      [join(extractDir, "server.mjs")],
      {
        cwd: tmpdir(),
        input: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "guide", arguments: { topic: "router" } } }) + "\n",
        env: { ...process.env, SCALED_THINKING_STATE_DIR: mcpbState },
        encoding: "utf8",
        windowsHide: true,
      }
    );
    assert.equal(mcpbBoot.status, 0, mcpbBoot.stderr);
    const bootReply = JSON.parse(JSON.parse(mcpbBoot.stdout.trim()).result.content[0].text);
    assert.equal(bootReply.ok, true);
    assert.equal(bootReply.topic, "start");
    assert.equal(bootReply.alias_from, "router");
    assert.match(bootReply.content, /scaled-thinking (Start|Einstieg)/);

    if (process.platform === "win32") {
      const copied = join(extractDir, "bundle.mcpb");
      copyFileSync(mcpbPath, copied);
      const expected = sha256File(copied);
      const okHash = spawnSync(`certutil -hashfile "${copied}" SHA256 | findstr /i /x /c:"${expected}" >nul`, {
        shell: true,
        windowsHide: true,
      });
      assert.equal(okHash.status, 0);
      const badHash = spawnSync(`certutil -hashfile "${copied}" SHA256 | findstr /i /x /c:"${"0".repeat(64)}" >nul`, {
        shell: true,
        windowsHide: true,
      });
      assert.equal(badHash.status, 1);
    }
  } finally {
    rmSync(packDir, { recursive: true, force: true });
    rmSync(extractDir, { recursive: true, force: true });
  }
});
