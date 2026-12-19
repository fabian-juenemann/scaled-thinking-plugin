// Exercise exactly what an agent sees after unpacking a release. No external clients.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const root = join(import.meta.dirname, "..");

export async function verifyCodeMode(dir) {
  const dist = join(root, "dist");
  const sdk = await import(pathToFileURL(join(dir, "code-mode.mjs")).href);
  for (const name of ["code-mode.mjs", "code-mode.d.mts", "CODE-MODE.md", "worksheets.html"]) {
    assert.deepEqual(readFileSync(join(dir, name)), readFileSync(join(dist, name)), name);
  }
  const doc = readFileSync(join(dir, "CODE-MODE.md"), "utf8");
  assert.equal(doc, readFileSync(join(root, "CODE-MODE.md"), "utf8"), "rebuild after changing the guide");
  const blocks = type => [...doc.matchAll(new RegExp("\x60\x60\x60" + type + "\\r?\\n([\\s\\S]*?)\\r?\\n\x60\x60\x60", "g"))].map(m => m[1]);
  const examples = blocks("json").map(text => JSON.parse(text));
  assert.ok(examples.length >= 7);
  const [preview, create, resume] = blocks("js");
  assert.equal(blocks("js").length, 3);
  const demo = spawnSync(process.execPath, ["--input-type=module", "-"], {
    cwd: dir, input: preview, timeout: 10000, encoding: "utf8", windowsHide: true,
  });
  assert.equal(demo.status, 0, demo.stderr);
  assert.match(demo.stdout, /missing: 2, literal: true/);

  // Exercise both documented journal calls with a recording transport. The
  // separate server test uses a registered, disposable notes directory.
  const setup = [
    'import { connect } from "./code-mode.mjs"',
    'const local = connect(async (name, args) => console.log(JSON.stringify({ name, args })))',
    'const project_ref = "test", source_path = "log.txt", source_dir = "index", evidence_id = "anchor"',
  ];
  const journal = spawnSync(process.execPath, ["--input-type=module", "-"], {
    cwd: dir, input: [...setup, create, resume].join("\n"), encoding: "utf8", windowsHide: true, timeout: 10000,
  });
  assert.equal(journal.status, 0, journal.stderr);
  const calls = journal.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert.deepEqual(calls.map(c => [c.name, c.args.kind, c.args.payload.mode]), [
    ["artifact_write", "read_journal", "both"], ["artifact_write", "read_journal", "resume"],
  ]);
  assert.equal(calls[0].args.payload.output_name, calls[1].args.payload.previous);
  assert.equal(calls[0].args.payload.claims[0].id, calls[1].args.payload.select);

  const state = mkdtempSync(join(tmpdir(), "st-code-mode-"));
  const env = { ...process.env, SCALED_THINKING_STATE_DIR: state, SCALED_THINKING_DEFAULT_SPEED: "coached", SCALED_THINKING_DEFAULT_LANG: "de" };
  env.SCALED_THINKING_TEST_URL_FILE = join(state, "worksheet-url.txt");
  delete env.SCALED_THINKING_ASSETS_DIR;
  const server = spawn(process.execPath, [join(dir, "server.mjs")], { cwd: dir, env, windowsHide: true });
  const reader = createInterface({ input: server.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
  const exit = once(server, "exit");
  const timeout = setTimeout(() => server.kill(), 30000);
  let stderr = "", id = 0;
  server.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
  async function rpc(method, params = {}) {
    server.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n");
    const { value, done } = await reader.next();
    assert.equal(done, false, "server closed early " + stderr);
    const message = JSON.parse(value);
    assert.equal(message.id, id);
    assert.equal(message.error, undefined, JSON.stringify(message.error));
    return message.result;
  }
  const call = (name, args) => rpc("tools/call", { name, arguments: args });
  async function guide(args) {
    const result = await call("guide", args);
    const parsed = JSON.parse(result.content[0].text);
    assert.ok(!result.isError && parsed.ok, parsed.error);
    assert.deepEqual(result.structuredContent, parsed, "sanitized text and object agree");
    assert.equal(parsed.must_disclose_tool, undefined);
    assert.match(parsed.competence_check, /current language/);
    const { active_mode, this_turn_tool, next_turn_default_tool, competence_check, ...body } = parsed;
    assert.deepEqual(body, sdk.codeMode(args.program), "MCP must agree with the standalone SDK");
    return body;
  }
  const program = p => guide({ topic: "code", program: p });
  try {
    const init = await rpc("initialize", {
      protocolVersion: "2025-11-25", capabilities: { extensions: { "io.modelcontextprotocol/skills": {} } },
      clientInfo: { name: "portable-workflow-probe", version: "1" },
    });
    server.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    assert.match(init.instructions, /topic:"code"/);
    const { tools } = await rpc("tools/list");
    assert.equal(tools.length, 8);
    assert.ok(tools.find(t => t.name === "guide").inputSchema.properties.program);
    const responses = [];
    for (const args of examples) responses.push(await guide(args));
    const catalog = responses[0];
    const ids = [...catalog.skills, ...catalog.stages, ...catalog.packs];
    assert.equal(new Set(ids).size, 26);
    assert.deepEqual(Object.keys(catalog.directory).sort(), [...ids].sort());
    assert.match(init.instructions, /directory/);
    const uncertain = await program({ search: "unknownthing" });
    assert.deepEqual(uncertain.matches, []);
    assert.deepEqual(uncertain.directory, catalog.directory);
    assert.deepEqual((await program({ search: "price" })).directory, catalog.directory);
    assert.equal((await program({ search: "how many candles do I have to sell" })).matches[0].use, "pack:break-even");
    assert.equal(responses.find(r => r.matches).matches[0].use, "pack:break-even");
    const batch = responses.find(r => r.results);
    assert.deepEqual(batch.results.map(r => r.output.units ?? r.output.missing), [10, 2]);
    assert.ok(responses.find(r => r.executed === false && r.fixed.kind === "read_verify"));
    assert.deepEqual(responses.find(r => r.card).card.inputs, { actual: "source", target: "assistant", unit: "person" });
    const actions = new Set();
    const references = new Set();
    for (const use of ids) {
      const description = await program({ describe: use });
      assert.equal(description.example.use, use);
      assert.equal(catalog.directory[use], description.title);
      const run = await program(description.example);
      assert.equal(run.use, use);
      for (const action of description.actions) actions.add(action);
      for (const id of description.references) references.add(id);
      if (description.uri) {
        const { contents } = await rpc("resources/read", { uri: description.uri });
        assert.ok(contents[0].text.includes(sdk.reference(use, 0).title));
      }
    }
    const names = new Set();
    for (const action of actions) {
      const hint = await program({ action });
      assert.equal(hint.executed, false);
      assert.ok(tools.some(t => t.name === hint.name));
      names.add(hint.name);
    }
    assert.equal(names.size, tools.length);
    const local = sdk.connect(call);
    assert.deepEqual(Object.keys(local).sort(), [...actions].sort());
    assert.equal(JSON.parse((await local.status()).content[0].text).version, init.serverInfo.version);
    assert.deepEqual(catalog.worksheets, sdk.catalog().worksheets);
    assert.deepEqual(Object.keys(catalog.worksheets), ["order", "rule", "review"]);
    const sentinel = "PRIVATE_WORKSHEET_SAMPLE_809122";
    const launch = env.SCALED_THINKING_TEST_URL_FILE;
    assert.equal(existsSync(launch), false, "describing a worksheet cannot open it");
    for (const bad of [{ topic_id: "order", formula: sentinel }, { topic_id: "rule", path: sentinel },
      { topic_id: sentinel }, { topic_id: "order", wait_ms: 0 }, { topic_id: "order", lang: sentinel },
      { topic_id: "review", input: { paid: sentinel } }, { topic_id: "order", project_ref: sentinel }]) {
      const reply = await call("gate_open", { kind: "worksheet", ...bad });
      assert.equal(reply.isError, true);
      assert.ok(!JSON.stringify(reply).includes(sentinel));
      assert.equal(existsSync(launch), false);
    }
    for (const topic_id of Object.keys(catalog.worksheets)) {
      let first;
      for (const lang of ["en", "en", "de"]) {
        const response = await local.worksheet({ topic_id, lang });
        const result = JSON.parse(response.content[0].text);
        assert.equal(result.status, "launch_requested", response.content[0].text);
        assert.equal(result.returnsAnswers, false);
        assert.equal(result.approved, false);
        assert.equal(result.must_disclose_tool, true);
        assert.equal(result.gate_id, undefined);
        assert.equal(result.output, undefined);
        assert.doesNotMatch(response.content[0].text, /file:|127\.0\.0\.1|#order|#review|#rule|gate_token/);
        if (lang === "en" && first) assert.deepEqual(result, first, "repeated calls disclose no state");
        first = result;
        assert.equal(readFileSync(launch, "utf8"), pathToFileURL(join(dir, "worksheets.html")).href + "#" + topic_id + "/" + lang);
      }
    }
    const waited = JSON.parse((await call("gate_status", { gate_id: "worksheet", wait_ms: 0 })).content[0].text);
    assert.equal(waited.status, "expired");
    assert.equal(waited.output, undefined);
    assert.ok(!stderr.includes(sentinel));
    assert.equal(existsSync(join(state, "state", "active-gate.json")), false);
    for (const id of catalog.references) assert.ok(references.has(id), id);
    for (const reference of [...ids, ...catalog.references]) {
      const outline = await program({ reference });
      assert.ok(outline.sections.length);
      for (const { section } of outline.sections) {
        const chunk = await program({ reference, section });
        assert.ok(chunk.text.startsWith("#"));
      }
    }
    const localized = await guide({ topic: " CODE ", lang: "de", program: { use: "shape", replyLanguage: "ja" } });
    assert.equal(localized.replyLanguage, "ja");
    assert.equal(localized.status, "ask");
    for (const args of [
      { topic: "start", program: { use: "shape" } }, { topic: "code", program: "process.exit(5)" },
      { topic: "code", program: { use: "artifact_undo" } }, { topic: "code", program: { reference: "../outside" } },
      { topic: "code", program: { steps: [{ action: "project_register" }] } },
    ]) {
      const result = await call("guide", args);
      assert.equal(result.isError, true);
      assert.equal(JSON.parse(result.content[0].text).ok, false);
    }
    assert.equal(existsSync(join(state, "state", "projects.json")), false);
    return { workflows: ids.length, references: catalog.references.length, actions: actions.size, calls: id, toolsBytes: Buffer.byteLength(JSON.stringify({tools})) };
  } finally {
    server.stdin.end();
    try {
      const [code] = await exit;
      assert.equal(code, 0, stderr);
    } finally {
      clearTimeout(timeout);
      rmSync(state, { recursive: true, force: true });
    }
  }
}
