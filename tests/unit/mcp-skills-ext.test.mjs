import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SERVER_BUNDLE = join(ROOT, "dist", "server.mjs");

function startMcp(env = {}) {
  const child = spawn(process.execPath, [SERVER_BUNDLE], {
    env: { ...process.env, ...env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let buf = "";
  const pending = new Map();
  let seq = 0;
  child.stdout.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      const cb = pending.get(msg.id);
      if (cb) {
        pending.delete(msg.id);
        cb(msg);
      }
    }
  });
  const rpc = (method, params = {}) =>
    new Promise((res, rej) => {
      const id = ++seq;
      const t = setTimeout(() => rej(new Error(`RPC timeout: ${method}`)), 10000);
      pending.set(id, (msg) => {
        clearTimeout(t);
        res(msg);
      });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  return { rpc, close: () => { try { child.kill(); } catch { /* ignore */ } } };
}

function sha256Text(text) {
  return "sha256:" + createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
}

function parseSimpleFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  assert.ok(m, "SKILL.md must begin with YAML frontmatter");
  const out = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (kv) out[kv[1]] = kv[2].trim();
  }
  return out;
}

test("v0.9.1 MCP Skills Extension (io.modelcontextprotocol/skills): capabilities, skills/list, skills/get, resources/read, directory/read, SHA-256 & DE/EN parity", async () => {
  for (const lang of ["de", "en"]) {
    const base = mkdtempSync(join(tmpdir(), `st-mcpskills-${lang}-`));
    const srv = startMcp({
      SCALED_THINKING_STATE_DIR: join(base, "state"),
      SCALED_THINKING_ASSETS_DIR: ROOT,
      SCALED_THINKING_DEFAULT_LANG: lang,
    });
    try {
      // 1. Initialize negotiates 2026-07-28 and declares resources + io.modelcontextprotocol/skills
      const init = await srv.rpc("initialize", {
        protocolVersion: "2026-07-28",
        capabilities: { extensions: { "io.modelcontextprotocol/skills": {} } },
        clientInfo: { name: "skills-ext-test", version: "1.0.0" },
      });
      assert.equal(init.result.protocolVersion, "2026-07-28");
      assert.equal(init.result.serverInfo.version, "1.0.0");
      assert.deepEqual(init.result.capabilities.resources, {});
      assert.deepEqual(init.result.capabilities.tools, {});
      assert.deepEqual(init.result.capabilities.extensions["io.modelcontextprotocol/skills"], { directoryRead: true });

      // 2. skills/list returns all 6 skills with complete manifests and digests
      const listed = await srv.rpc("skills/list", {
        _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" },
      });
      assert.equal(listed.result.resultType, "complete");
      assert.equal(listed.result.cacheScope, "public");
      assert.ok(typeof listed.result.ttlMs === "number" && listed.result.ttlMs > 0);
      const names = listed.result.skills.map((s) => s.frontmatter.name).sort();
      assert.deepEqual(names, ["evolve", "learn", "project", "read", "secure", "start"]);

      // 3. Verify every skill entry, skills/get, resources/read bytes, SHA-256 digest & frontmatter match
      for (const entry of listed.result.skills) {
        const expectedUri = `skill://${entry.frontmatter.name}/SKILL.md`;
        assert.equal(entry.uri, expectedUri);
        assert.ok(Array.isArray(entry.resources) && entry.resources.length >= 1);
        assert.ok(entry.resources.length <= 512);
        const totalBytes = entry.resources.reduce((acc, r) => acc + r.size, 0);
        assert.ok(totalBytes > 0 && totalBytes <= 16 * 1024 * 1024);
        assert.ok(entry.resources.some((r) => r.uri === entry.uri), "resources must include SKILL.md itself");
        assert.ok(!entry.resources.some((r) => r.uri.endsWith(".de.md")), "canonical URIs must not expose raw .de.md duplicates");

        const fetched = await srv.rpc("skills/get", { uri: entry.uri });
        assert.equal(fetched.result.resultType, "complete");
        assert.deepEqual(fetched.result.skill, entry);

        for (const ref of entry.resources) {
          assert.match(ref.digest, /^sha256:[0-9a-f]{64}$/);
          const readRes = await srv.rpc("resources/read", { uri: ref.uri });
          assert.equal(readRes.result.contents.length, 1);
          const item = readRes.result.contents[0];
          assert.equal(item.uri, ref.uri);
          assert.equal(item.mimeType, "text/markdown");
          assert.equal(Buffer.byteLength(item.text, "utf8"), ref.size);
          assert.equal(sha256Text(item.text), ref.digest);
          if (ref.uri === entry.uri) {
            const parsedFm = parseSimpleFrontmatter(item.text);
            assert.deepEqual(parsedFm, entry.frontmatter);
          }
        }
      }

      // Language verification on start skill description & trust-and-dataflow reference
      const startSkill = listed.result.skills.find((s) => s.frontmatter.name === "start");
      const trustRes = await srv.rpc("resources/read", { uri: "skill://start/references/trust-and-dataflow.md" });
      if (lang === "de") {
        assert.match(startSkill.frontmatter.description, /Orientiert in scaled-thinking/);
        assert.match(trustRes.result.contents[0].text, /Was bleibt auf meinem Rechner\?/);
      } else {
        assert.match(startSkill.frontmatter.description, /Routes scaled-thinking|Orients|scaled-thinking/i);
        assert.match(trustRes.result.contents[0].text, /Where does my data go\?/);
      }

      // 4. resources/list includes all skill and reference files
      const resList = await srv.rpc("resources/list");
      assert.ok(resList.result.resources.some((r) => r.uri === "skill://project/SKILL.md" && r.description));
      assert.ok(resList.result.resources.some((r) => r.uri === "skill://project/references/shape.md"));

      // 5. resources/directory/read lists direct children with inode/directory for subdirs
      const projDir = await srv.rpc("resources/directory/read", { uri: "skill://project" });
      assert.equal(projDir.result.resultType, "complete");
      assert.ok(projDir.result.resources.some((r) => r.uri === "skill://project/SKILL.md" && r.mimeType === "text/markdown"));
      assert.ok(projDir.result.resources.some((r) => r.uri === "skill://project/references" && r.mimeType === "inode/directory"));

      const refDir = await srv.rpc("resources/directory/read", { uri: "skill://project/references" });
      assert.equal(refDir.result.resources.length, 6);
      assert.ok(refDir.result.resources.every((r) => r.mimeType === "text/markdown"));

      // 6. Strict -32602 error handling for unknown URIs, trailing slash, file-as-dir, traversal & bad cursor
      for (const [method, params] of [
        ["skills/get", { uri: "skill://does-not-exist/SKILL.md" }],
        ["skills/get", { uri: "skill://project/references/shape.md" }],
        ["resources/read", { uri: "skill://start/../../package.json" }],
        ["resources/read", { uri: "file:///C:/Windows/win.ini" }],
        ["resources/directory/read", { uri: "skill://project/" }],
        ["resources/directory/read", { uri: "skill://project/SKILL.md" }],
        ["resources/directory/read", { uri: "skill://missing" }],
        ["skills/list", { cursor: "bogus" }],
      ]) {
        const errRes = await srv.rpc(method, params);
        assert.equal(errRes.error?.code, -32602, `Expected -32602 for ${method} ${JSON.stringify(params)}`);
      }

      // 7. Backward compatibility: guide() and 8 tools still work unchanged
      const toolsRes = await srv.rpc("tools/list");
      assert.equal(toolsRes.result.tools.length, 8);
      const statusRes = await srv.rpc("tools/call", { name: "guide", arguments: { topic: "status", lang } });
      const statusPayload = JSON.parse(statusRes.result.content[0].text);
      assert.equal(statusPayload.ok, true);
      assert.equal(statusPayload.version, "1.0.0");
    } finally {
      srv.close();
      rmSync(base, { recursive: true, force: true });
    }
  }
});

test("v0.9.1 MCP initialize remains backward-compatible with 2024-11-05 clients", async () => {
  const base = mkdtempSync(join(tmpdir(), "st-mcpskills-legacy-"));
  const srv = startMcp({
    SCALED_THINKING_STATE_DIR: join(base, "state"),
    SCALED_THINKING_ASSETS_DIR: ROOT,
  });
  try {
    const init = await srv.rpc("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "legacy-client", version: "1.0" },
    });
    assert.equal(init.result.protocolVersion, "2024-11-05");
    assert.equal(init.result.serverInfo.version, "1.0.0");
    assert.deepEqual(init.result.capabilities.tools, {});
  } finally {
    srv.close();
    rmSync(base, { recursive: true, force: true });
  }
});
