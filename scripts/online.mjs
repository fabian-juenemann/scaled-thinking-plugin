#!/usr/bin/env node
// Check the unpacked worker without network access. The optional URL is configuration only.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { writeZip } from "./zip.mjs";
import { taskSkills } from "./task-skills.mjs";
import worker from "../dist/remote/worker.mjs";
import config from "../dist/remote/wrangler.json" with { type: "json" };
import pkg from "../package.json" with { type: "json" };

const root = resolve(import.meta.dirname, "..");
const env = { ST_REMOTE_ACCESS: "public", MCP_LIMIT: { limit: async () => ({ success: true }) } };
const call = (method, params, settings = env) => worker.fetch(new Request("https://check.invalid/mcp", {
  method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
}), settings);

async function guide(program) {
  const response = await call("tools/call", { name: "guide", arguments: { topic: "code", program } });
  assert.equal(response.status, 200);
  const { result } = await response.json();
  assert.equal(result.isError, false);
  return result.structuredContent;
}

async function check() {
  assert.equal(config.main, "./worker.mjs");
  assert.equal(config.vars.ST_REMOTE_ACCESS, "disabled");
  assert.equal(config.ratelimits[0].name, "MCP_LIMIT");
  assert.equal((await call("tools/list", {}, { ...env, ...config.vars })).status, 503);
  const init = await call("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "check", version: "1" } });
  assert.equal((await init.json()).result.serverInfo.version, pkg.version);
  const list = (await (await call("tools/list", {})).json()).result.tools;
  assert.deepEqual(list.map(t => t.name), ["guide"]);
  assert.equal(list[0].annotations.readOnlyHint, true);
  const denied = await call("tools/call", { name: "artifact_write", arguments: {} });
  assert.equal((await denied.json()).error.code, -32602);
  const { directory } = await guide();
  assert.equal(Object.keys(directory).length, 26);
  const specs = {};
  for (const id of Object.keys(directory)) {
    const spec = await guide({ describe: id });
    assert.equal((await guide(spec.example)).use, id);
    specs[id] = spec;
  }
  const skills = taskSkills(specs, true);
  assert.equal(skills.length, 6);
  const example = await guide({ use: "pack:break-even", speed: "direct", input: { fixed: 7200, price: 1800, variable: 600 } });
  assert.equal(example.output.units, 6);
  console.log("Local check passed. The deployment is disabled by default. One read-only tool, 26 previews, no desktop writes.");
  return skills;
}

function pack(url, skills) {
  // A connector gets an explicit public endpoint, never a secret, query string or a local path.
  if (!/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}\/mcp$/.test(url) ||
      new URL(url).href !== url || url.length > 263 || /\.(localhost|local|internal|invalid|test)\/mcp$/.test(url)) {
    throw new Error("Provide an HTTPS hostname followed by /mcp. Omit credentials, ports and query parameters.");
  }
  const { version, homepage, author, license } = pkg;
  const name = "scaled-thinking-online";
  const identity = { name, version, homepage, author, license,
    description: "Check calculations, claims and plans using non-sensitive inputs sent to a remote service. Files and approvals stay on the device." };
  const entry = (name, value) => ({ name, data: JSON.stringify(value, null, 2) + "\n" });
  const manifest = entry("plugin.json", { $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json", ...identity,
    extensions: { "com.openai": { interface: {
      displayName: "scaled-thinking online", shortDescription: "Check numbers, claims and plans",
      longDescription: identity.description, developerName: author.name, category: "Productivity",
      websiteURL: homepage, brandColor: "#2f5bea", brandColorDark: "#7c9cff", logo: "./assets/logo.png",
      composerIcon: "./assets/logo.png", capabilities: ["Read"],
      defaultPrompt: ["Check if six tickets cover the room and materials.", "Help me test a claim.", "Give me one practice question."],
    } } } });
  const server = { type: "streamable-http", url };
  const remote = config => entry("mcp.json", {
    $schema: "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json", mcpServers: { [name]: config },
  });
  const entries = [...skills];
  for (const file of ["assets/logo.png", "LICENSE", "LICENSE-CC-BY-4.0", "NOTICE"])
    entries.push({ name: file, data: readFileSync(join(root, file)) });
  // The generic server schema disallows extra keys. OpenAI asks for a vendor auth declaration.
  const claude = entry(".claude-plugin/plugin.json", { ...identity, mcpServers: { [name]: { type: "http", url } } });
  const openai = { ...server, extensions: { "com.openai": { auth: { type: "none" } } } };
  for (const [suffix, data] of [["", [remote(server), claude]], ["-openai", [remote(openai)]]]) {
    const path = join(root, "dist", name + suffix + "-v" + version + ".zip");
    writeFileSync(path, writeZip([manifest, ...data, ...entries]));
    console.log("Created " + path);
  }
  console.log("Both use " + url + ". The endpoint was not contacted.");
}

const args = process.argv.slice(2);
if (args.length > 1) throw new Error("Expected at most one HTTPS endpoint.");
const skills = await check();
if (args.length) pack(args[0], skills);
