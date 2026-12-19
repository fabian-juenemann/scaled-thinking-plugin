import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { unpack } from "./inspect-zip.mjs";
import { catalog, codeMode, describe } from "../../dist/code-mode.mjs";
import worker from "../../dist/remote/worker.mjs";
import settings from "../../dist/remote/wrangler.json" with { type: "json" };
import pkg from "../../package.json" with { type: "json" };

const endpoint = "https://check.example.org/mcp";
const env = { ST_REMOTE_ACCESS: "public", MCP_LIMIT: { limit: async ({ key }) => ({ success: key === "guide" }) } };
const call = (method, params = {}) => ({ jsonrpc: "2.0", id: 5, method, params });
const request = (msg, { url = endpoint, headers, host = env, method = "POST" } = {}) => worker.fetch(new Request(url, {
  method, headers: { "content-type": "application/json", ...headers },
  body: method === "GET" ? undefined : typeof msg === "string" || msg instanceof Uint8Array ? msg : JSON.stringify(msg),
}), host);
const guide = program => call("tools/call", { name: "guide", arguments: { topic: "code", program } });
async function run(program, isError = false) {
  const response = await request(guide(program));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const { result } = await response.json();
  assert.equal(result.isError, isError, result.content[0].text);
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  return result.structuredContent;
}

test("online access needs an explicit opt-in and a working aggregate rate limit", async () => {
  const msg = call("tools/list");
  assert.equal(settings.vars.ST_REMOTE_ACCESS, "disabled");
  for (const host of [{}, { ...env, ...settings.vars }, { ST_REMOTE_ACCESS: "public" }, { ...env, MCP_LIMIT: {} }])
    assert.equal((await request(msg, { host })).status, 503);
  const host = { ...env, MCP_LIMIT: { limit: async () => ({ success: false }) } };
  const denied = await request(msg, { host });
  assert.equal(denied.status, 429);
  assert.equal(denied.headers.get("retry-after"), "60");
});

test("HTTP accepts POST on the exact endpoint and refuses invalid origins, formats and sizes", async () => {
  const msg = call("ping");
  for (const [options, status] of [
    [{ url: endpoint + "?value=private" }, 404], [{ url: endpoint + "/" }, 404],
    [{ method: "GET" }, 405], [{ method: "DELETE" }, 405],
    [{ url: "http://check.example.org/mcp" }, 403], [{ url: "http://127.0.0.1/mcp" }, 200],
    [{ headers: { origin: "null" } }, 403], [{ headers: { origin: "https://elsewhere.invalid" } }, 403],
    [{ headers: { origin: new URL(endpoint).origin } }, 200],
    [{ headers: { accept: "image/png" } }, 406], [{ headers: { "content-type": "text/plain" } }, 415],
    [{ headers: { "content-encoding": "gzip" } }, 415], [{ headers: { "content-length": "65537" } }, 413],
  ]) assert.equal((await request(msg, options)).status, status, JSON.stringify(options));
  assert.equal((await request("é".repeat(32769))).status, 413);
  for (const body of ["{", new Uint8Array([0xff])]) assert.equal((await (await request(body)).json()).error.code, -32700);
  for (const body of [[], null, { ...msg, id: null }, { ...msg, id: {} }, { ...msg, error: {} }])
    assert.equal((await (await request(body)).json()).error.code, -32600);
});

test("legacy discovery lists a single read-only guide and starts no session", async () => {
  for (const protocolVersion of ["2025-03-26", "2025-06-18", "2025-11-25"]) {
    const response = await request(call("initialize", { protocolVersion, capabilities: {}, clientInfo: { name: "test", version: "1" } }));
    assert.equal(response.headers.has("mcp-session-id"), false);
    assert.equal((await response.json()).result.protocolVersion, protocolVersion);
  }
  assert.equal((await request({ jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
  const { result: { tools } } = await (await request(call("tools/list"))).json();
  assert.deepEqual(tools.map(t => t.name), ["guide"]);
  assert.deepEqual(tools[0].annotations, { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
  assert.deepEqual(tools[0].inputSchema.properties.program.properties.use.enum, Object.keys(catalog().directory));
  for (const name of ["artifact_write", "gate_open", "secure", "read"])
    assert.equal((await (await request(call("tools/call", { name }))).json()).error.code, -32602);
});

test("per-request metadata matches method, version and decoded tool name", async () => {
  const version = "2026-07-28", prefix = "io.modelcontextprotocol/";
  const send = async (msg, extra = {}, caps = {}) => {
    const headers = { "mcp-protocol-version": version, "mcp-method": msg.method, ...extra };
    const _meta = { [prefix + "protocolVersion"]: version, [prefix + "clientCapabilities"]: caps };
    const response = await request({ ...msg, params: { ...msg.params, _meta } }, { headers });
    return { status: response.status, ...await response.json() };
  };
  const discovery = await send(call("server/discover"));
  assert.equal(discovery.result.resultType, "complete");
  assert.equal(discovery.result._meta[prefix + "serverInfo"].version, pkg.version);
  assert.equal(discovery.result.supportedVersions[0], version);
  assert.equal((await send(call("other"))).status, 404);
  assert.equal((await send(call("tools/list"), {}, null)).error.code, -32602);
  for (const name of ["guide", "=?base64?Z3VpZGU=?="])
    assert.equal((await send(guide(), { "mcp-name": name })).result.isError, false);
  for (const extra of [{}, { "mcp-name": "other" }, { "mcp-name": "=?base64?%?=" },
    { "mcp-name": "guide", "mcp-method": "ping" }, { "mcp-name": "guide", "mcp-protocol-version": "2025-11-25" }])
    assert.equal((await send(guide(), extra)).error.code, -32020);
  const unknown = await request(call("ping"), { headers: { "mcp-protocol-version": "2099-12-01" } });
  assert.equal((await unknown.json()).error.code, -32022);
});

test("every advertised public example matches the desktop evaluator without desktop operations", async () => {
  const listing = await run();
  assert.deepEqual(listing.directory, catalog().directory);
  assert.equal(Object.keys(listing.directory).length, 26);
  assert.equal("worksheets" in listing, false);
  assert.equal((await run({ search: "break-even" })).matches[0].use, "pack:break-even");
  for (const id of Object.keys(listing.directory)) {
    const spec = await run({ describe: id });
    assert.deepEqual(spec.example, describe(id).example);
    for (const key of ["actions", "references", "uri"]) assert.equal(key in spec, false);
    assert.deepEqual(await run(spec.example), codeMode(spec.example), id);
  }
});

const ticket = { use: "pack:break-even", input: { fixed: 9800, price: 1800, variable: 600, capacity: 8 } };
test("coaching stops for the person, direct mode can reuse a calculated value in the next check", async () => {
  const follow = { use: "pack:numbers-sanity", input: { actual: 8, target: { from: 0, field: "units" }, unit: "seats" } };
  const steps = [ticket, follow];
  const paused = await run({ steps });
  assert.equal(paused.wait, true);
  assert.equal(paused.skipped, 1);
  const completed = await run({ steps, speed: "direct", replyLanguage: "de" });
  assert.equal(completed.results[0].output.units, 9);
  assert.equal(completed.results[0].output.feasible, false);
  assert.equal(completed.results[1].replyLanguage, "de");
  assert.equal(completed.results[1].card.inputs.target, "derived");
  assert.equal(completed.results[1].card.approved, false);
  assert.equal("references" in await run({ ...ticket, speed: "explain", intent: "check" }), false);
  assert.equal((await run({ steps: Array(8).fill(ticket), speed: "direct" })).results.length, 8);
});

test("reject desktop work, private inputs and malformed programs without echoing submitted data", async () => {
  for (const program of [{ action: "worksheet" }, { action: "read_journal" }, { reference: "source-journal" }, { reference: "start" }, { steps: [{ ...ticket, action: "save" }] },
    { steps: [] }, { steps: Array(9).fill(ticket) }, { ...ticket, take: "x".repeat(33000) },
    { use: "constructor" }, { search: "x".repeat(101) }, { use: "start", input: { ["__proto__"]: {} } }])
    assert.equal((await run(program, true)).ok, false);
  for (const take of ["file:///private", "Bearer " + "x".repeat(16), "sk-" + "x".repeat(32)]) {
    const result = await run({ ...ticket, take }, true);
    assert.deepEqual(result, { ok: false, error: "keep_local" });
  }
  const rejected = await run({ ...ticket, input: { privateField: "do not echo" } }, true);
  assert.equal(rejected.error, "unknown_program_field");
  assert.deepEqual(rejected.fields[ticket.use], describe(ticket.use).fields);
  assert.doesNotMatch(JSON.stringify(rejected), /privateField|do not echo/);
});

test("unpacked deployment kit works offline and creates distinct client archives for a given URL", t => {
  const root = resolve(import.meta.dirname, "../..");
  const scratch = mkdtempSync(join(tmpdir(), "st-remote-"));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const files = ["assets/logo.png", "LICENSE", "LICENSE-CC-BY-4.0", "NOTICE"];
  const deploy = ["dist/remote/worker.mjs", "dist/remote/wrangler.json", "scripts/online.mjs", "scripts/zip.mjs", "scripts/task-skills.mjs", ...files];
  for (const rel of ["package.json", "scripts/pack-plugin.mjs", "docs/REMOTE.md", ...deploy]) {
    const dest = join(scratch, rel);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(join(root, rel), dest);
  }
  writeFileSync(join(scratch, "dist/remote/extra.txt"), "unlisted");
  const runNode = (cwd, ...args) => execFileSync(process.execPath, args, { cwd, encoding: "utf8", stdio: "pipe", timeout: 15000 });
  runNode(scratch, "scripts/pack-plugin.mjs", "--remote");
  const zip = name => "dist/scaled-thinking-" + name + "-v" + pkg.version + ".zip";
  const kit = unpack(join(scratch, zip("remote")));
  assert.deepEqual([...kit.keys()].sort(), ["README.md", "package.json", ...deploy].sort());
  const copy = join(scratch, "unpacked");
  for (const [file, data] of kit) {
    const dest = join(copy, file);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, data);
  }
  const cli = (...args) => runNode(copy, "scripts/online.mjs", ...args);
  assert.match(cli(), /26 previews/);
  for (const url of ["http://check.example.org/mcp", endpoint + "?token=x", "https://x@check.example.org/mcp", "https://127.0.0.1/mcp"])
    assert.throws(() => cli(url), /Provide an HTTPS hostname/);
  assert.deepEqual(readdirSync(join(copy, "dist")), ["remote"]);
  cli(endpoint);
  const generic = unpack(join(copy, zip("online"))), openai = unpack(join(copy, zip("online-openai")));
  const skills = [...generic.keys()].filter(name => /^skills\/[a-z-]+\/SKILL\.md$/.test(name));
  assert.equal(skills.length, 6);
  const common = ["plugin.json", "mcp.json", ...skills, ...files];
  const claude = ".claude-plugin/plugin.json";
  assert.deepEqual([...generic.keys()].sort(), [...common, claude].sort());
  assert.deepEqual([...openai.keys()].sort(), common.sort());
  for (const key of common) if (key !== "mcp.json") assert.deepEqual(generic.get(key), openai.get(key));
  const server = (zip, file = "mcp.json") => JSON.parse(zip.get(file)).mcpServers["scaled-thinking-online"];
  assert.deepEqual(server(generic), { type: "streamable-http", url: endpoint });
  assert.deepEqual(server(generic, claude), { type: "http", url: endpoint });
  assert.deepEqual(server(openai), { ...server(generic), extensions: { "com.openai": { auth: { type: "none" } } } });
  const skill = skills.map(path => generic.get(path).toString()).join("\n");
  assert.doesNotMatch(skill, /artifact_write|gate_open|action:|worksheet/);
  assert.equal(skills.filter(path => generic.get(path).toString().includes("public or anonymised")).length, 6);
  for (const id of Object.keys(catalog().directory)) assert.ok(skill.includes("- " + id + " | "));
});
