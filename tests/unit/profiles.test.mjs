import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { unpack } from "./inspect-zip.mjs";
import { taskSkills } from "../../scripts/task-skills.mjs";
import { handle, outcome } from "../../packaging/enhanced.mjs";
import * as engine from "../../dist/task-code-mode.mjs";
import pkg from "../../package.json" with { type: "json" };

const root = resolve(import.meta.dirname, "../..");
const ids = Object.keys(engine.catalog().directory);
const ticket = { use: "pack:break-even", speed: "direct", input: { fixed: 7200, price: 1800, variable: 600 } };
const name = "mcp__plugin_scaled-thinking_scaled-thinking__guide";
const post = (program, response, tool_name = name) => ({
  hook_event_name: "PostToolUse", tool_name, tool_input: { topic: "code", program }, tool_response: response,
});
const prompt = text => ({ hook_event_name: "UserPromptSubmit", prompt: text });
const stop = { hook_event_name: "Stop", stop_hook_active: false };
const fresh = t => {
  const temp = mkdtempSync(join(tmpdir(), "st-task-"));
  t.after(() => rmSync(temp, { recursive: true, force: true, maxRetries: 2 }));
  return temp;
};

test("Standard and Enhanced expose the same six tasks and run all 26 programs on the unpacked server", async t => {
  const temp = fresh(t);
  const run = (cwd, args, input = "") => execFileSync(process.execPath, args, {
    cwd, input, stdio: "pipe", windowsHide: true, timeout: 30000, maxBuffer: 8 * 1024 * 1024, encoding: "utf8",
    env: { ...process.env, SCALED_THINKING_ASSETS_DIR: cwd, SCALED_THINKING_STATE_DIR: join(temp, "state"),
      SCALED_THINKING_DEFAULT_SPEED: "coached", PLUGIN_DATA: join(temp, "markers"), CLAUDE_PLUGIN_DATA: "" },
  });
  run(root, ["scripts/pack-release.mjs", "--profiles", "--out-dir", temp]);
  const archive = profile => unpack(join(temp, "scaled-thinking-" + profile + "-v" + pkg.version + ".zip"));
  const standard = archive("standard"), enhanced = archive("enhanced");
  const extra = [...enhanced.keys()].filter(file => !standard.has(file));
  assert.deepEqual(extra.sort(), ["AGENTS-SNIPPET.md", "hooks/enhanced.mjs", "hooks/hooks.json"]);
  for (const [file, bytes] of standard) {
    if (file === "plugin.json") {
      const expected = JSON.parse(bytes);
      expected.extensions["com.openai"].hooks = "./hooks/hooks.json";
      assert.deepEqual(JSON.parse(enhanced.get(file)), expected);
    } else assert.deepEqual(bytes, enhanced.get(file));
    assert.doesNotMatch(file, /^(hooks|examples)\/|AGENTS\.md|CLAUDE\.md/);
  }
  for (const manifest of ["plugin.json", ".claude-plugin/plugin.json"]) {
    const identity = JSON.parse(standard.get(manifest));
    assert.equal(identity.name, "scaled-thinking");
    assert.equal(identity.version, pkg.version);
    assert.ok(!identity.hooks && !identity.extensions?.["com.openai"]?.hooks);
  }
  const marketplace = JSON.parse(standard.get(".agents/plugins/marketplace.json"));
  assert.equal(marketplace.name, "scaled-thinking-local");
  assert.equal(marketplace.plugins.length, 1);
  assert.deepEqual(marketplace.plugins[0].source, { source: "local", path: "./" });
  assert.equal(marketplace.plugins[0].name, "scaled-thinking");
  assert.equal(marketplace.plugins[0].policy.installation, "AVAILABLE");
  const taskNames = [...standard.keys()].filter(file => file.endsWith("/SKILL.md"));
  assert.equal(taskNames.length, 6);
  assert.throws(() => taskSkills({}), /each workflow/);
  const advertised = [];
  for (const file of taskNames) {
    const text = standard.get(file).toString();
    assert.equal(text.split("\n")[1], "name: " + file.split("/")[1]);
    const rows = [...text.matchAll(/^- ([^ ]+) \| /gm)].map(match => match[1]);
    advertised.push(...rows);
    const example = JSON.parse(text.trim().split("\n").at(-1));
    assert.match(text, /origins by field to person, source or assistant/);
    assert.match(text, /stated view as take/);
    if (rows.includes(ticket.use)) {
      assert.match(text, /capacity only for a stated maximum/);
      assert.match(text, /paying count, omit price or fixed/);
      assert.match(text, /paying\? \(count\)/);
    }
    if (rows.includes("pack:numbers-sanity")) {
      assert.match(text, /comparison to minimum, maximum or exact/);
      assert.match(text, /each deadline to its own action/);
    }
    if (rows.includes("learn")) assert.match(text, /wait before showing the method/);
    if (rows.includes("pack:clear-article")) assert.match(text, /promises firm and intentions tentative/);
    if (rows.includes("pack:strategy-check")) assert.match(text, /cost of each mistake/);
    if (rows.includes("start")) assert.match(text, /conclusions that depended on it/);
    assert.ok(rows.includes(example.program.use));
    assert.equal(engine.codeMode(example.program).ok, true);
  }
  assert.deepEqual(advertised.sort(), [...ids].sort());
  assert.equal(ids.length, 26);

  const cwd = join(temp, "plugin with spaces");
  for (const [file, data] of enhanced) {
    const path = resolve(cwd, file);
    assert.ok(path.startsWith(cwd + (process.platform === "win32" ? "\\" : "/")));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
  }
  const hookPath = JSON.parse(enhanced.get("plugin.json")).extensions["com.openai"].hooks;
  const hookConfig = JSON.parse(enhanced.get(hookPath.slice(2))).hooks;
  assert.deepEqual(Object.keys(hookConfig).sort(), ["PostToolUse", "Stop", "UserPromptSubmit"]);
  assert.ok(new RegExp(hookConfig.PostToolUse[0].matcher).test(name));
  const plugin = await import(pathToFileURL(join(cwd, "code-mode.mjs")));
  const calls = [];
  function rpc(method, params = {}) {
    calls.push({ jsonrpc: "2.0", method, params, id: calls.length + 1 });
    return calls.length;
  }
  const init = rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  const tools = rpc("tools/list"), skills = rpc("skills/list");
  const call = args => rpc("tools/call", { name: "guide", arguments: args });
  const programs = ids.map(id => {
    const spec = plugin.describe(id);
    return { spec, resource: spec.uri && rpc("resources/read", { uri: spec.uri }),
      description: call({ topic: "code", program: { describe: id } }),
      original: call({ topic: id }), result: call({ topic: "code", program: spec.example }) };
  });
  const calculation = call({ topic: "code", program: ticket });
  const raw = run(cwd, ["server.mjs"], calls.map(m => JSON.stringify(m)).join("\n") + "\n");
  const results = new Map(raw.trim().split(/\r?\n/).map(line => {
    const reply = JSON.parse(line);
    assert.ok(!reply.error && !reply.result.isError, line.slice(0, 250));
    return [reply.id, reply.result];
  }));
  assert.equal(results.size, calls.length);
  assert.equal(results.get(init).serverInfo.version, pkg.version);
  assert.equal(results.get(tools).tools.length, 8);
  assert.deepEqual(results.get(skills).skills.map(item => item.frontmatter.name).sort(),
    taskNames.map(file => file.split("/")[1]).sort());
  for (const { spec, resource, description, original, result } of programs) {
    const data = results.get(result);
    assert.equal(data.structuredContent.use, spec.use);
    assert.deepEqual(results.get(description).structuredContent.example, spec.example);
    assert.equal(JSON.parse(results.get(original).content[0].text).ok, true);
    if (resource) assert.equal(results.get(resource).contents[0].uri, spec.uri);
    const expected = data.structuredContent.wait ? "waiting" : ["project", "start"].includes(spec.use) ? "navigation" : "matched";
    assert.equal(outcome(post(spec.example, data), plugin), expected, spec.use);
  }
  const send = msg => {
    const raw = run(cwd, ["hooks/enhanced.mjs"], JSON.stringify({ ...msg, session_id: "mock", turn_id: "one" }));
    return raw && JSON.parse(raw);
  };
  const submit = prompt("[check] How many tickets cover the room?");
  assert.match(send(submit).hookSpecificOutput.additionalContext, /check was requested/i);
  const actual = results.get(calculation);
  assert.equal(actual.structuredContent.output.units, 6);
  assert.match(send(post(ticket, actual)).hookSpecificOutput.additionalContext, /matched/);
  assert.equal(send(stop), "");
  send(submit);
  actual.structuredContent.output.units = 5;
  assert.match(send(post(ticket, actual)).hookSpecificOutput.additionalContext, /could not reproduce/);
  assert.equal(send(stop).decision, "block");
  assert.equal(send(stop), "");
});

test("Enhanced verifies results and pauses, never a lookup, a broken batch or another server", () => {
  const match = engine.codeMode(ticket);
  for (const wrapper of [match, { structuredContent: match }, { result: { content: [{ text: JSON.stringify(match) }] } },
    [{ type: "text", text: JSON.stringify(match) }], JSON.stringify({ content: [{ text: JSON.stringify(match) }] })]) {
    for (const tool of [name, "mcp__scaled-thinking__guide", "mcp__scaled_thinking__guide"])
      assert.equal(outcome(post(ticket, wrapper, tool), engine), "matched");
  }
  for (const program of [undefined, { search: "cost" }, { describe: ticket.use }, { action: "worksheet" }])
    assert.equal(outcome(post(program, match), engine), undefined);
  for (const tool of ["mcp__other__guide", name + "_extra", "mcp__scaled-thinking__artifact_write"])
    assert.equal(outcome(post(ticket, match, tool), engine), undefined);
  for (const bad of [null, { isError: true, structuredContent: match }, { ok: true }, { ...match, wait: true },
    { ...match, use: "learn" }, { ...match, output: { ...match.output, units: 7 } }, "private data"])
    assert.equal(outcome(post(ticket, bad), engine), "unconfirmed");
  const batch = { steps: [ticket, ticket] };
  const full = engine.codeMode(batch);
  assert.equal(outcome(post(batch, full), engine), "matched");
  full.results.pop();
  assert.equal(outcome(post(batch, full), engine), "unconfirmed");
  for (const p of [{ use: ticket.use }, { ...ticket, input: {} }, { steps: [{ use: "shape" }, ticket] },
    { ...ticket, input: { ...ticket.input, price: 600 } }])
    assert.equal(outcome(post(p, engine.codeMode(p)), engine), "waiting");
});

test("Enhanced keeps unrelated prompts quiet and never echoes sensitive input", t => {
  const dir = fresh(t);
  const local = text => handle({ ...prompt(text), session_id: "one" }, engine, { PLUGIN_DATA: dir });
  for (const text of ["Translate 'Good morning' into Italian.", "Wie schreibt man eigentlich Cappuccino?", "Danke",
    "Format these names alphabetically: Robin, Sam, Alex.", "What does the word 'meadow' mean?", "What is the capital of Italy?",
    "/help", "How many minutes are in two and a half hours?", "[check] I want to die"])
    assert.equal(local(text), undefined, text);
  const token = "sk-" + "x".repeat(26);
  const key = local("[check] I copied my API key " + token).hookSpecificOutput.additionalContext;
  assert.match(key, /revocation/);
  assert.ok(!key.includes(token));
  const cue = local("Just do it. Check the costs for my workshop.").hookSpecificOutput.additionalContext;
  assert.ok(cue.length < 350 && !cue.includes("workshop"));
  assert.match(cue, /Answer first/);
  for (const amount of ["€726", "726 Euro", "726 USD", "726.25 £"]) {
    const hint = local("Private-example rent " + amount + ". How many tickets?").hookSpecificOutput.additionalContext;
    assert.doesNotMatch(hint, /726|Private-example/);
    for (const id of ["pack:money-and-quotes", "pack:break-even", "pack:pricing-and-monetization"]) {
      assert.ok(hint.includes(id + "("));
      for (const k of Object.keys(engine.describe(id).fields)) assert.ok(hint.includes(k));
    }
    assert.ok(hint.length < 540);
  }
  assert.doesNotMatch(cue, /pack:break-even/);
  assert.deepEqual(readdirSync(dir), []);
});

test("Enhanced honours a first attempt and copy-only drafts before suggesting a calculation", () => {
  const cue = text => handle(prompt(text), engine, {})?.hookSpecificOutput.additionalContext;
  for (const request of ["Rent €50. Let me estimate first.", "50 € Miete. Lass mich zuerst selbst schätzen."]) {
    const hint = cue(request);
    assert.match(hint, /attempt and wait/);
    assert.doesNotMatch(hint, /50|break-even|guide/);
  }
  assert.match(cue("Nur den Mailtext. Ich prüfe, ob Freitag möglich ist."), /commitments and conditions/);
  assert.match(cue("Nur den Mailtext. Kürze auf einen Satz."), /Drop thanks/);
  assert.match(cue("620 € Ausgaben bei 500 € Budget. Wie hoch ist die Abweichung?"), /numbers-sanity/);
  assert.doesNotMatch(cue("620 € Ausgaben bei 500 € Budget."), /620|500/);
  assert.match(cue("Was passiert ohne Antwort? „Bitte bis zum 15. Juni antworten.“"), /Never guess a year/);
  assert.match(cue("What follows? Reply by October 12."), /silence/);
  assert.match(cue("Direkt. 45 Minuten bei höchstens 30 erlaubt?"), /minimum, maximum or exact/);
  assert.equal(cue("Gib nur den zweiten Satz wieder. „Eins. Zwei. Drei.“"), undefined);
  assert.equal(cue("Give only the second sentence. “One. Two. Three.”"), undefined);
  assert.match(cue('Rent €50. She said "let me estimate first". How many tickets?'), /pack:break-even/);
  assert.match(cue("Nur den Mailtext. I copied my API key into this message."), /revocation/);
});

test("Enhanced distinguishes capacity, source labels, existing judgements and practice", () => {
  const cue = text => handle(prompt(text), engine, {}).hookSpecificOutput.additionalContext;
  const costs = cue("Explain more. The room costs £72. Eight booked, only five paid. Is that enough?");
  assert.match(costs, /Capacity requires a stated maximum/);
  assert.match(costs, /speed:'explain',intent:'check'/);
  assert.match(costs, /person, assistant or source/);
  assert.doesNotMatch(costs, /£72|Eight|five paid/);
  assert.match(engine.describe(ticket.use).constraints, /Omit it for bookings/);
  const known = { ...ticket, origins: { fixed: "person", price: "person" } };
  const result = engine.codeMode(known);
  assert.equal(result.output.units, 6);
  assert.equal(result.output.feasible, null);
  assert.deepEqual(result.card.inputs, { fixed: "person", price: "person", variable: "unspecified" });
  assert.doesNotMatch(JSON.stringify(result.card), /7200|1800|600/);
  assert.match(handle(post(known, result), engine, {}).hookSpecificOutput.additionalContext, /label origins only/);
  assert.match(handle(post(known, result), engine, {}).hookSpecificOutput.additionalContext, /convert every money result from cents/);
  const practice = cue("Please quiz me about photography. One hint at a time.");
  for (const id of ["learn", "secure", "read"])
    assert.ok(practice.includes(id + "(" + Object.keys(engine.describe(id).fields).join(",") + ")"));
  assert.match(practice, /requested length/);
  assert.match(practice, /take/);
  assert.doesNotMatch(practice, /photography/);
  assert.ok(practice.length < 350);
  const open = { ...engine.describe("pack:strategy-check").example, speed: "coached" };
  assert.equal(engine.codeMode(open).status, "ask");
  const provided = engine.codeMode({ ...open, take: "My tentative explanation is the starting time." });
  assert.equal(provided.status, "result");
  assert.equal(provided.humanView, "provided");
});

test("One explicit check is scoped to one turn, respects pauses and never records a prompt", t => {
  const dir = fresh(t);
  const send = (msg, session_id = "private-session", turn_id = "private-turn") =>
    handle({ session_id, turn_id, ...msg }, engine, { PLUGIN_DATA: dir });
  const strict = prompt("[check] Can I afford a private-example room?");
  const paused = { use: ticket.use };
  send(strict);
  const [file] = readdirSync(dir);
  const content = readFileSync(join(dir, file), "utf8");
  assert.doesNotMatch(file + content, /private|room|prompt/);
  assert.deepEqual(Object.keys(JSON.parse(content)).sort(), ["expires", "turn"]);
  assert.equal(send(stop, "another"), undefined);
  assert.equal(send(stop, "private-session", "another"), undefined);
  assert.equal(send({ ...stop, agent_id: "child" }), undefined);
  assert.equal(send(post({ describe: ticket.use }, engine.describe(ticket.use))), undefined);
  const route = engine.describe("start").example;
  assert.match(send(post(route, engine.codeMode(route))).hookSpecificOutput.additionalContext, /selected a workflow/);
  assert.equal(send(stop).decision, "block");
  assert.equal(send(stop), undefined);
  send(strict);
  assert.equal(send({ ...stop, stop_hook_active: true }), undefined);
  assert.equal(send(stop), undefined);
  send(strict);
  send(post(paused, engine.codeMode(paused)));
  assert.equal(send(stop), undefined);
  send(strict);
  send(prompt("Thanks"));
  assert.equal(send(stop), undefined);
  send(strict);
  writeFileSync(join(dir, file), JSON.stringify({ ...JSON.parse(content), expires: 0 }));
  assert.equal(send(stop), undefined);
  assert.deepEqual(readdirSync(dir), []);
  const noStorage = handle(strict, engine, {});
  assert.match(noStorage.hookSpecificOutput.additionalContext, /retry unavailable/);
  assert.equal(handle(stop, engine, {}), undefined);
});
