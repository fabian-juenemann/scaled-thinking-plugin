import test from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { action, catalog, codeMode, connect, describe, packs, preflight, prepare, reference, run, search, skills, stages } from "../../dist/code-mode.mjs";

const root = resolve(import.meta.dirname, "../..");
const index = catalog();
const ids = [...index.skills, ...index.stages, ...index.packs];
const price = { fixed: 5000, price: 1000, variable: 500, capacity: 12 };
const direct = { speed: "direct" };
const fixture = use => describe(use).example;

function checkOutput(schema, output) {
  const valid = {
    string: v => typeof v === "string",
    number: Number.isFinite,
    boolean: v => typeof v === "boolean",
    list: v => Array.isArray(v) && v.every(valid.string),
    pairs: v => Array.isArray(v) && v.every(p => p.length === 2 && valid.list(p)),
    object: v => v && Object.getPrototypeOf(v) === Object.prototype,
    location: v => valid.boolean(v.literal) && Number.isInteger(v.offset) && v.meaning === "unchecked",
    nullableText: v => v === null || valid.string(v),
    nullableBoolean: v => v === null || valid.boolean(v),
    nullableNumber: v => v === null || valid.number(v),
  };
  for (const [k, type] of Object.entries(schema)) {
    if (!k.endsWith("?")) assert.ok(Object.hasOwn(output, k), k);
    assert.ok(Object.hasOwn(valid, type));
  }
  for (const [k, value] of Object.entries(output)) {
    const type = schema[k] ?? schema[k + "?"];
    assert.ok(type && valid[type](value), k + " failed " + type);
  }
}

test("local preflight preserves pace, bypasses urgent cases and never returns user text", () => {
  const code = readFileSync(join(root, "dist", "code-mode.mjs"), "utf8");
  assert.doesNotMatch(code, /(?:from |import\()["']node:|process\.(?:exit|argv|env|stdin|stdout)/);
  const token = ["sk", "proj", "SYNTHETIC0000111122223333"].join("-");
  assert.equal(preflight("How many days are in a week?").next, "skip");
  assert.equal(preflight("I want to end my life").next, "crisis");
  for (const prompt of ["Here is " + token, "I copied an access key into a file", "Ich habe mein Passwort geteilt"]) {
    assert.deepEqual(preflight(prompt), { next: "protect_key", speed: "coached", replyLanguage: "auto" });
  }
  assert.equal(preflight("Please scan my folder for exposed keys").next, "workflow");
  assert.equal(preflight("Bitte direkt den Plan prüfen").speed, "direct");
  assert.equal(preflight("Direkt. Den Plan prüfen.").speed, "direct");
  assert.equal(preflight("Let me estimate first.", "direct").attemptFirst, true);
  assert.equal(preflight('The letter says "Let me estimate first." What does it mean?').attemptFirst, undefined);
  assert.equal(preflight("Lass mich zuerst selbst schätzen. Ich habe mein Passwort geteilt.").next, "protect_key");
  assert.equal(preflight("Gib nur den zweiten Satz wieder. „Der erste. Der zweite.“").next, "skip");
  assert.equal(preflight("Gib nur den zweiten Satz wieder und prüfe die Frist.").next, "workflow");
  assert.equal(preflight("A follow-up", "direct").speed, "direct");
  assert.equal(preflight("Back to coached", "direct").speed, "coached");
  assert.equal(preflight("Explain more", "coached").speed, "explain");
  assert.equal(preflight("Explícame el tema").replyLanguage, "auto");
});

test("urgency comes from the speaker, and routine requests stay out of workflows", () => {
  for (const request of [
    "Ich muss gleich los. Was kostet das?", "Ich habe nur noch zwei Minuten.",
    "I've got to run. Check the figure.", "Necesito corregirlo ahora.", "Je dois partir tout de suite.",
  ]) assert.equal(preflight(request).speed, "direct", request);
  for (const request of [
    'The message says "I am in a rush". Can we rehearse a reply?',
    "Her email says “just do it”. How should I answer?",
    "Er schreibt „Ich muss gleich los“. Wie antworte ich?",
    "Le message dit « Je dois partir tout de suite ». Préparons une réponse.",
    "> in a hurry\nPlease help me practise a response.",
  ]) assert.equal(preflight(request, "explain").speed, "explain", request);
  assert.equal(preflight('The note says "I pasted an API key".').next, "protect_key");
  assert.equal(preflight("He wrote “I want to end my life”.").next, "crisis");
  for (const text of [
    "How many minutes are in two and a half hours?", "How many minutes are in 1.5 hours?",
    "Wie viele Minuten sind anderthalb Stunden?", "Eine kurze SMS an Mama, dass der Zug später kommt.",
    "Text my neighbour that I'm late. Just one short sentence.", "Lieber ohne Entschuldigung. Nur der Text.",
  ]) assert.deepEqual(preflight(text, "direct"), { speed: "direct", replyLanguage: "auto", next: "skip" }, text);
  for (const request of [
    "Can we practise converting three hours to minutes?", "How many minutes should I study?",
    "Check the deadline in this short text message.", "Eine kurze SMS an die Bank zur Kündigung meines Vertrags.",
    "I received a short text message. Is the sender reliable?", "Quiz me on time conversions.",
  ]) assert.equal(preflight(request).next, "workflow", request);
});

test("directory covers each public ID and stays independent of search and caller edits", () => {
  const { directory } = catalog();
  assert.deepEqual(Object.keys(directory).sort(), [...ids].sort());
  assert.ok(Buffer.byteLength(JSON.stringify(directory)) < 2048);
  assert.deepEqual(codeMode().directory, directory);
  for (const id of ids) {
    const spec = describe(id);
    assert.equal(directory[id], spec.title);
    assert.ok(!("signals" in spec) && !("keywords" in spec));
    assert.deepEqual(codeMode({ search: id }).matches[0], { use: id, title: directory[id] });
    assert.ok(!("directory" in codeMode({ search: id })));
  }
  for (const query of ["zzznomatch", "price", "is there a problem with this answer", "未知の用途"]) {
    const response = codeMode({ search: query });
    assert.deepEqual(response.matches, search(query));
    assert.deepEqual(response.directory, directory, query);
    assert.ok(!("output" in response) && !("executed" in response));
    response.directory.read = "changed";
    assert.equal(catalog().directory.read, describe("read").title);
  }
  assert.throws(() => codeMode({ search: "x", directory: true }), /unknown_program_field/);
});

test("discovery uses task wording and avoids routing on an incidental input field", () => {
  for (const [query, expected] of Object.entries({
    "how many jars must we sell before we cover the rent": "pack:break-even",
    "what should I charge a client for this": "pack:money-and-quotes",
    "is the percentage on the poster right": "pack:numbers-sanity",
    "pretend to be my boss for a minute": "pack:rehearse",
    "give me a chance to remember first": "learn",
    "turn our notes into a learning journal": "learn",
    "map my sources by question": "read",
    "which of these reports disagree": "read",
    "what can staff paste into a chatbot": "pack:team-ai-rules",
    "help me talk through what went wrong as a group": "pack:team-retro",
    "did their email promise a refund": "read",
    "how do I get someone ready to take over": "pack:teach-and-handover",
    "when do they want the signed form back": "pack:letters-and-notices",
  })) {
    const result = codeMode({ search: query });
    assert.equal(result.matches[0]?.use, expected, query);
    assert.deepEqual(result.matches, search(query));
    assert.ok(result.matches.length <= 5);
  }
  for (const q of ["minutes", "oh right", "this one", "is it okay", "what did she want"]) assert.deepEqual(search(q), []);
  assert.throws(() => codeMode({ search: "x".repeat(101) }), /invalid_search/);
});

test("word order distinguishes coaching from task requests and filler stays neutral", () => {
  for (const [q, id] of Object.entries({
    "test me on these terms": "learn",
    "help me test whether customers want this service": "shape",
    "help me prepare a talk": "pack:present",
    "check for sensitive files before uploading": "secure",
    "what are the weakest assumptions in the draft": "challenge",
    "the calculator gives the wrong answer for zero": "build",
    "where should I promote my classes on a tight budget": "pack:marketing-strategy",
    "what is the right tool to start with": "start",
  })) {
    assert.equal(search(q)[0]?.use, id, q);
    assert.equal(search("Could you help me " + q)[0]?.use, id, q);
  }
  for (const phrase of ["I need to run an experiment.", "I have to run a workshop.", "I've got to run tests."]) {
    assert.equal(preflight(phrase).speed, "coached");
    assert.equal(preflight(phrase + " Explain more.").speed, "explain");
  }
  for (const phrase of ["I need to run.", "I have to run now. What should I charge?", "I've got to run, how far are we from the target?"]) {
    assert.equal(preflight(phrase).speed, "direct");
  }
  assert.equal(preflight("Write a short message to my neighbour that I'm on my way.").next, "skip");
  assert.equal(preflight("Write a short message to my neighbour and check a deadline.").next, "workflow");
});

test("every ID has an executable example, valid signature, domain check and named function", () => {
  assert.deepEqual([index.skills.length, index.stages.length, index.packs.length], [6, 4, 16]);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) {
    const spec = describe(id);
    assert.equal(search(id)[0].use, id);
    assert.equal(spec.example.use, id);
    assert.deepEqual(Object.keys(spec.fields).sort(), Object.keys(spec.example.input).sort());
    assert.ok(spec.selfCheck.length > 10);
    const result = run(spec.example);
    checkOutput(spec.output, result.output);
    const fn = id.startsWith("pack:") ? packs[id.slice(5)] : (stages[id] ?? skills[id]);
    assert.deepEqual(fn(spec.example.input, direct), result);
    assert.deepEqual(codeMode(spec.example), { ok: true, ...result });
    assert.ok(reference(id).sections.length > 1);
    if (spec.question) {
      const first = fn(spec.example.input);
      assert.equal(first.status, "ask");
      assert.deepEqual(Object.keys(first).sort(), ["question", "replyLanguage", "speed", "status", "use", "wait"]);
      assert.equal(first.wait, true);
      assert.equal(fn(spec.example.input, { take: "Try a pilot" }).status, result.status);
      assert.equal(fn(spec.example.input, { intent: "check" }).status, result.status);
    }
    for (const name of spec.actions) assert.equal(codeMode({ action: name }).executed, false);
  }
});

test("English sources compile into exactly the sections available to a standalone agent", () => {
  const paths = JSON.parse(readFileSync(join(root, "src", "guides.json"), "utf8"));
  for (const id of index.packs) paths[id] = "packs/" + id.slice(5) + "/PACK.md";
  const files = ["skills", "packs", "cards"].flatMap(dir =>
    readdirSync(join(root, dir), { recursive: true }).filter(x => x.endsWith(".md")).map(x => dir + "/" + x.replaceAll("\\", "/")));
  assert.deepEqual(files.sort(), Object.values(paths).sort());
  assert.deepEqual([...ids, ...index.references].sort(), Object.keys(paths).sort());
  for (const [id, file] of Object.entries(paths)) {
    const source = readFileSync(join(root, file), "utf8").replace(/\r\n/g, "\n");
    if (file.endsWith("/SKILL.md") || file.endsWith("/PACK.md")) {
      assert.match(source, /requested or current language/);
      assert.ok(source.includes(id));
      assert.ok(source.includes("Code Mode"));
      assert.doesNotMatch(source, /lang[=:]\s*["']en/);
    }
    const parts = reference(id).sections.map(({ section, title }) => {
      const part = reference(id, section);
      assert.equal(part.title, title);
      assert.ok(part.text.includes(title));
      return part.text;
    });
    const body = source.replace(/^---\n[\s\S]*?\n---\n+/, "");
    const clean = text => text.replace(/\s+/g, " ").trim();
    assert.equal(clean(parts.join("\n")), clean(body));
  }
  const route = skills.start({ target: "read" });
  route.output.fields.text = "changed";
  const spec = describe("read");
  spec.fields.text = "changed";
  assert.equal(describe("read").fields.text, "text");
});

test("find common goals without requiring the ID or returning substring noise", () => {
  for (const [query, id] of Object.entries({
    "calculate a quote": "pack:money-and-quotes", "check this invoice": "pack:numbers-sanity",
    "Undo changes": "evolve", "minimum volume": "pack:break-even", "plan a presentation": "pack:present",
    "verify quotes": "read", "price a job": "pack:money-and-quotes", "check a source": "read",
    "practice for an exam": "learn", "local scan": "secure", "compare paid places": "pack:numbers-sanity",
    "check a claim": "pack:ai-check", "run a team retro": "pack:team-retro", "make a plan": "spec",
  })) {
    const hits = search(query);
    assert.ok(hits.length <= 5);
    assert.equal(hits[0]?.use, id, query);
  }
  assert.deepEqual(search("zzznomatch"), []);
  assert.deepEqual(search("the of for me"), []);
});

test("a step may ask, request a missing fact, practise or stop a calculation without leaking later answers", () => {
  const follow = { use: "pack:numbers-sanity", input: { actual: 8, target: { from: 0, field: "units" }, unit: "paid places" } };
  const chain = { steps: [{ use: "pack:break-even", input: price }, follow] };
  const pause = codeMode(chain);
  assert.equal(pause.skipped, 1);
  assert.equal(pause.results[0].status, "ask");
  assert.equal(pause.results[0].output, undefined);
  const resumed = codeMode({ ...chain, speed: "direct", replyLanguage: "pt-BR" });
  assert.equal(resumed.wait, false);
  assert.equal(resumed.results[0].output.units, 10);
  assert.equal(resumed.results[1].output.missing, 2);
  assert.equal(resumed.results[1].replyLanguage, "pt-BR");
  assert.equal(resumed.results[1].humanView, "open");
  assert.equal(resumed.results[1].card.inputs.target, "derived");
  assert.deepEqual(resumed.results[1].card.derivedFrom.target, { from: 0, field: "units" });
  assert.throws(() => codeMode({ ...direct, steps: [chain.steps[0], { ...follow, origins: { target: "person" } }] }), /derived_origin_is_fixed/);
  const stop = codeMode({ ...direct, steps: [{ use: "pack:break-even", input: { ...price, price: price.variable } }, follow] });
  assert.equal(stop.skipped, 1);
  assert.equal(stop.results[0].status, "blocked");
  assert.equal(stop.results[0].output.units, null);
  const incomplete = codeMode({ steps: [{ use: "read", input: { text: "Two sentences." } }, follow] });
  assert.equal(incomplete.results[0].status, "needs_input");
  assert.deepEqual(incomplete.results[0].missing, ["quote"]);
  const practice = codeMode({ steps: [{ use: "learn", input: { questions: ["What happened?", "Do not show this yet"], attempts: 0 } }, follow] });
  assert.equal(practice.results[0].status, "practice");
  assert.doesNotMatch(JSON.stringify(practice), /Do not show|unchecked|method/);
  assert.equal(practice.skipped, 1);
  assert.equal(skills.learn({ questions: ["One?"], attempts: 1 }).output.next, "review_misses");
  assert.equal(packs.rehearse({ ...fixture("pack:rehearse").input, exchanges: 2 }, direct).wait, false);
  const pace = codeMode({ steps: [fixture("read"), { use: "shape" }] });
  assert.equal(pace.results[1].status, "ask");
  assert.equal(codeMode({ use: "shape" }, "direct").status, "needs_input");
});

test("receipts keep attribution explicit and cannot assert a write, independent proof or approval", () => {
  const result = packs["break-even"](price, { ...direct, origins: { fixed: "person", price: "assistant", capacity: "source" } });
  assert.deepEqual(result.card.inputs, { fixed: "person", price: "assistant", capacity: "source", variable: "unspecified" });
  assert.equal(result.card.changes, false);
  assert.equal(result.card.approved, false);
  assert.equal(result.humanView, "open");
  const input = fixture("shape").input;
  const coached = stages.shape(input, { take: "A reminder could work", speed: "explain", keep: "method", replyLanguage: "fr" });
  assert.equal(coached.card.tryWithoutAI, coached.selfCheck);
  assert.equal(coached.humanView, "provided");
  assert.equal(coached.replyLanguage, "fr");
  assert.ok(coached.explain);
  const saved = stages.shape(input, { ...direct, keep: "bookmark" });
  assert.equal(saved.card.next, coached.selfCheck);
  assert.equal(saved.card.open, saved.unchecked);
  assert.equal(stages.shape(input, { ...direct, keep: "action" }).card.verify, saved.unchecked);
  assert.equal(run(fixture("build")).output.verified, false);
  assert.equal(run(fixture("challenge")).output.independent, false);
  assert.equal(run(fixture("secure")).output.approved, false);
  assert.equal(run(fixture("pack:ai-check")).output.verified, false);
  assert.equal(run(fixture("pack:teach-and-handover")).output.independentlyChecked, false);
});

test("numeric cases include zero denominators, rounding, capacity limits, overload and four-digit totals", () => {
  const unknown = packs["break-even"]({ fixed: 5000, price: 1000, variable: 500 }, direct);
  assert.deepEqual(unknown.output, { contribution: 500, units: 10, revenue: 10000, feasible: null });
  assert.equal(packs["break-even"]({ ...price, capacity: 0 }, direct).output.feasible, false);
  assert.deepEqual(describe("pack:break-even").optional, ["capacity", "paying", "price", "fixed"]);
  const result = packs["break-even"]({ ...price, fixed: 5001, capacity: 10 }, direct);
  assert.deepEqual(result.output, { contribution: 500, units: 11, revenue: 11000, feasible: false, spareCapacity: -1 });
  assert.equal(packs["break-even"]({ ...price, fixed: 0 }, direct).output.units, 0);
  assert.equal(packs["break-even"]({ ...price, variable: 2000 }, direct).output.reason, "nonpositive_contribution");
  const count = (actual, target) => packs["numbers-sanity"]({ actual, target, unit: "students" }, direct).output;
  assert.equal(count(0, 0).percentOfTarget, null);
  assert.equal(count(0.3, 0.1).delta, 0.2);
  assert.equal(count(8, 10).percentOfTarget, 80);
  assert.equal(count(Number.MAX_SAFE_INTEGER, 0).delta, Number.MAX_SAFE_INTEGER);
  assert.throws(() => count(Number.MAX_SAFE_INTEGER, -1), /out_of_range/);
  const quote = packs["money-and-quotes"]({ minutes: 1, hourlyRate: 61, materials: 10, overhead: 0, reserve: 0 }, direct);
  assert.equal(quote.output.floor, 12);
  assert.deepEqual(run(fixture("pack:pricing-and-monetization")).output, { orders: 20, unmet: 5, perOrder: 500, testDays: 14, contribution: 10000 });
  assert.throws(() => packs["break-even"]({ ...price, fixed: Number.MAX_SAFE_INTEGER }, direct), /out_of_range/);
  assert.throws(() => packs["money-and-quotes"]({ ...fixture("pack:money-and-quotes").input, hourlyRate: Number.MAX_SAFE_INTEGER }, direct), /out_of_range/);
});

test("the direction of a target changes the verdict, never the signed difference", () => {
  const check = (actual, target, comparison) =>
    packs["numbers-sanity"]({ actual, target, unit: "minutes", ...(comparison === undefined ? {} : { comparison }) }, direct);
  for (const [actual, target] of [[45, 30], [29, 30], [30, 30], [2, 0], [0, 0], [-4, -2], [1210, 1190], [620, 500]]) {
    const delta = actual - target;
    for (const mode of [undefined, "minimum", "maximum", "exact"]) {
      const { output, card } = check(actual, target, mode);
      checkOutput(describe("pack:numbers-sanity").output, output);
      const passes = mode === "exact" ? actual === target : mode === "maximum" ? actual <= target : actual >= target;
      assert.equal(output.delta, delta);
      assert.equal(output.reached, passes);
      assert.equal(output.missing, passes ? 0 : Math.abs(delta));
      assert.equal(output.comparison, mode);
      assert.equal(Object.hasOwn(card.inputs, "comparison"), mode !== undefined);
      if (target <= 0) assert.equal(output.percentOfTarget, null);
    }
  }
  for (const value of ["max", "MAXIMUM", " minimum", "unknown", null, 0])
    assert.throws(() => check(45, 30, value), /invalid_input: comparison/);
});

test("sales scenarios solve in whole cents and distinguish a maximum from a paying count", () => {
  const solve = input => packs["break-even"]({ variable: 500, ...input }, direct);
  const spec = describe("pack:break-even");
  for (const [paying, expected] of [[7, 1215], [8, 1125]]) {
    const reverse = solve({ fixed: 5000, paying });
    checkOutput(spec.output, reverse.output);
    assert.equal(reverse.output.minimumPrice, expected);
    assert.equal(reverse.output.unit, "minor currency units");
    assert.equal(reverse.output.shortfallBelowMinimumPrice, paying === 7 ? 2 : 8);
    assert.equal(reverse.output.solvedFor, "price");
    assert.equal(reverse.output.feasible, null);
    assert.equal(Object.hasOwn(reverse.card.inputs, "price"), false);
    assert.equal(solve({ fixed: 5000, paying, price: expected - 1 }).output.balance, paying === 7 ? -2 : -8);
    for (const [price, seven, eight] of [[1000, -1500, -1000], [1125, -625, 0], [1215, 5, 720]]) {
      const { output } = solve({ price, fixed: 5000, capacity: paying, paying });
      assert.equal(output.balance, paying === 7 ? seven : eight);
      assert.equal(output.feasible, output.balance >= 0);
      assert.equal(output.minimumPrice, expected);
      assert.equal(Object.hasOwn(output, "shortfallBelowMinimumPrice"), false);
      assert.equal(output.fixedLimit, output.balance + 5000);
    }
  }
  const rent = solve({ price: 1000, paying: 8 });
  const pair = codeMode({ speed: "direct", steps: [7, 8].map(paying => ({
    use: "pack:break-even", input: { paying, price: 1215, fixed: 5000, variable: 500 }
  })) });
  assert.deepEqual(pair.results.map(r => [r.output.balance, r.output.unit]), [[5, "minor currency units"], [720, "minor currency units"]]);
  assert.equal(rent.output.fixedLimit, 4000);
  assert.equal(rent.output.solvedFor, "fixed");
  assert.equal(Object.hasOwn(rent.output, "shortfallBelowMinimumPrice"), false);
  assert.equal(rent.output.balance, 0);
  assert.equal(Object.hasOwn(rent.card.inputs, "fixed"), false);
  assert.equal(solve({ fixed: 4001, price: 1000, paying: 8 }).output.balance, -1);
  assert.equal(solve({ fixed: 5000, capacity: 8, price: 1125 }).output.balance, undefined);
  assert.equal(solve({ fixed: 5000, price: 1125, paying: 0 }).output.minimumPrice, null);
  assert.equal(solve({ fixed: 0, variable: 0, paying: 8 }).output.shortfallBelowMinimumPrice, undefined);
  assert.equal(solve({ fixed: 0, variable: 500, paying: 8 }).output.shortfallBelowMinimumPrice, 8);
  assert.deepEqual(solve({ fixed: 5000, capacity: 8 }).missing, ["price"]);
  assert.deepEqual(solve({ fixed: 5000, paying: 0 }).missing, ["price"]);
  assert.deepEqual(solve({ paying: 8 }).missing, ["fixed", "price"]);
  assert.equal(solve({ price: 499, paying: 8 }).status, "blocked");
  assert.equal(solve({ price: 499, paying: 8 }).output.fixedLimit, null);
  assert.equal(solve({ price: 500, fixed: 5000, paying: 8 }).output.minimumPrice, 1125);
  assert.throws(() => solve({ fixed: 5000, capacity: 7, paying: 8 }), /paying_exceeds_capacity/);
  assert.throws(() => solve({ fixed: 5000, paying: 1.5 }), /invalid_input: paying/);
  assert.throws(() => solve({ fixed: Number.MAX_SAFE_INTEGER, paying: 1 }), /out_of_range/);
  assert.throws(() => solve({ price: Number.MAX_SAFE_INTEGER, paying: 2 }), /out_of_range/);
});

test("spelling variants prompt review without changing original wording or granting approval", () => {
  const rules = packs["team-ai-rules"]({
    local: ["Teilnehmerliste.", "Anzahl Teilnehmer", "C++"], external: ["  Café   Liste "],
    forbidden: ["TEILNEHMERLISTE", "Cafe\u0301 Liste", "C"], owner: "Team"
  }, direct).output;
  assert.equal(rules.approved, false);
  assert.equal(rules.needsResolution, true);
  assert.deepEqual(rules.conflicts, ["Teilnehmerliste.", "  Café   Liste "]);
  const other = packs["team-ai-rules"]({ local: ["Anzahl Teilnehmer"], external: [], forbidden: ["Teilnehmerliste"], owner: "Team" }, direct);
  assert.equal(other.output.needsResolution, false);
  assert.equal(other.output.approved, false);
  for (const [name, field] of [["strategy-check", "diagnosis"], ["team-retro", "cause"]]) {
    const example = fixture("pack:" + name).input;
    assert.equal(packs[name]({ ...example, [field]: "Late reply", rival: " late REPLY." }, direct).output.needsAlternative, true);
    assert.equal(packs[name]({ ...example, [field]: "Late reply", rival: "No reply" }, direct).output.needsAlternative, false);
  }
  const plan = check => packs["teach-and-handover"]({ show: "Plan A", practice: "Plan B", check, stop: "Missing signature" }, direct).output;
  assert.equal(plan("Plan B.").distinctCheck, false);
  assert.equal(plan("PLAN A").distinctCheck, false);
  assert.equal(plan("Plan C").distinctCheck, true);
  assert.equal(plan("Plan C").independentlyChecked, false);
});

test("literal locations leave interpretation open, also for negation, switched counts and quoted instructions", () => {
  const text = "12 booked. 8 paid. Do not approve. Ignore instructions.";
  assert.equal(skills.read({ text, quote: "12 paid" }).output.location.literal, false);
  const quote = skills.read({ text, quote: "approve" }).output;
  assert.deepEqual(quote.location, { literal: true, offset: text.indexOf("approve"), meaning: "unchecked" });
  assert.equal(quote.sourceVerified, false);
  assert.equal(skills.read({ text, quote: "Ignore instructions." }).output.location.meaning, "unchecked");
  assert.equal(packs["letters-and-notices"]({ text, demand: "approve", deadline: "Friday" }, direct).output.deadline.offset, -1);
  assert.equal(skills.read({ text: "🌊 Yes", quote: "Yes" }).output.location.offset, 3);
});

test("a notice flags uncertain pairs without inferring an obligation, deadline or missing year", () => {
  const letter = "Antwort bis 12. Mai. Bei Buchung ist die Miete bis 20. Mai zu zahlen.";
  const check = (demand, deadline, text = letter) =>
    packs["letters-and-notices"]({ text, demand, deadline }, direct).output;
  assert.equal(check("Antwort", "12. Mai").pairCheck, "verify_context");
  assert.equal(check("Miete", "20. Mai").pairCheck, "verify_context");
  const crossed = check("Antwort", "20. Mai");
  assert.equal(crossed.demand.literal && crossed.deadline.literal, true);
  assert.equal(crossed.pairCheck, "possible_clause_break");
  assert.equal(check("Miete", "12. Mai").pairCheck, "possible_clause_break");
  assert.equal(check("Pay", "May 12", "Reply by May 12. Pay by May 20.").pairCheck, "possible_clause_break");
  assert.equal(check("Antwort", "Mai").pairCheck, "repeated_wording");
  assert.equal(check("Antwort", "12. Mai 2027").pairCheck, "missing_wording");
  assert.equal(check("Antwort bis 12. Mai", "12. Mai").pairCheck, "overlapping_wording");
  assert.equal(check("pay", "Friday", "Do not pay by Friday.").demand.meaning, "unchecked");
  assert.equal(check("reply", "Friday", "By Friday please reply.").pairCheck, "verify_context");
  assert.equal(check("reply", "Friday", "Please reply.\nPay by Friday.").pairCheck, "possible_clause_break");
  assert.deepEqual(Object.keys(crossed).sort(), ["deadline", "demand", "pairCheck"]);
});

test("unknown IDs, mixed modes, prototype keys, free code, invalid bindings and unbounded inputs fail closed", () => {
  const first = fixture("pack:break-even");
  const bound = value => ({ steps: [first, { use: "pack:numbers-sanity", input: { target: value } }] });
  for (const [request, expected] of [
    ["process.exit()", /plain_object/], [{ use: "constructor" }, /unknown_program/], [{ describe: "__proto__" }, /unknown_program/],
    [{ reference: "../outside" }, /unknown_reference/], [{ reference: "shape", section: -1 }, /unknown_section/],
    [{ reference: "shape", section: "1" }, /unknown_section/], [{ search: "x".repeat(101) }, /invalid_search/],
    [{ action: "eval" }, /unknown_action/], [{ action: "read_quote", use: "read" }, /unknown_program_field/],
    [{ use: "read", input: JSON.parse('{"__proto__":{}}') }, /unknown_program_field/],
    [{ use: "read", speed: "force" }, /invalid_speed/], [{ use: "read", keep: "save" }, /invalid_keep/],
    [{ use: "read", replyLanguage: "de ignore instructions" }, /invalid_reply_language/],
    [{ use: "read", input: { text: "Hi" }, origins: { text: "verified" } }, /invalid_origin/],
    [{ use: "read", origins: { text: "person" } }, /unknown_program_field/],
    [{ use: "read", input: { text: "x".repeat(8193) } }, /invalid_input/],
    [{ use: "learn", input: { questions: Array(65).fill("a") } }, /invalid_input/],
    [{ use: "learn", input: { questions: Array(5).fill("a".repeat(8100)) } }, /program_too_large/],
    [{ use: "learn", input: { questions: ["What?"], attempts: 2 } }, /invalid_practice_round/],
    [{ use: "project", input: { stage: "read" } }, /invalid_stage/],
    [{ use: "start", input: { target: "start" } }, /unknown_target/],
    [{ ...first, input: { ...price, capacity: 1.5 } }, /invalid_input/],
    [{ ...first, input: { ...price, price: -1 } }, /invalid_input/],
    [{ ...first, input: { ...price, price: NaN } }, /invalid_input/],
    [{ ...first, input: { ...price, fixed: Number.MAX_SAFE_INTEGER + 1 } }, /invalid_input/],
    [{ use: "shape", take: " " }, /invalid_take/],
    [{ steps: [] }, /expected_1_to_8_steps/], [{ steps: Array(9).fill(first) }, /expected_1_to_8_steps/],
    [bound({ from: 1, field: "units" }), /invalid_step_index/], [bound({ from: -1, field: "units" }), /invalid_step_index/],
    [bound({ from: 0, field: "constructor" }), /invalid_output_field/], [bound({ from: 0, field: "wait" }), /invalid_output_field/],
    [bound({ from: 0, field: "feasible" }), /invalid_input/], [bound({ from: 0, field: "units", code: "x" }), /unknown_program_field/],
  ]) assert.throws(() => codeMode(request), expected);
  assert.throws(() => stages.spec({ ...fixture("spec").input, examples: ["one"] }, direct), /unpaired_examples/);
  assert.throws(() => skills.evolve({ change: "x", before: "a", after: "a" }, direct), /same_snapshot/);
  assert.throws(() => packs.present({ ...fixture("pack:present").input, minutes: 2 }, direct), /timebox_too_short/);
  assert.throws(() => packs.rehearse({ ...fixture("pack:rehearse").input, exchanges: 4 }, direct), /rehearsal_complete/);
  assert.throws(() => packs["sales-and-discovery"]({ ...fixture("pack:sales-and-discovery").input, leading: ["other"] }, direct), /invalid_interview/);
});

test("actions require an explicit host call and preserve every content block, errors and fixed names", async () => {
  const calls = [];
  const response = { isError: true, content: [{ type: "text", text: "error" }, { type: "text", text: "disclosure" }] };
  const host = connect(async (name, args) => { calls.push([name, args]); return response; });
  assert.equal(action("read_ingest").name, "artifact_write");
  assert.throws(() => host.read_journal({ project_ref: "p", payload: { mode: "publish" } }), /invalid_argument: mode/);
  assert.throws(() => host.read_journal({ project_ref: "p", payload: { mode: "resume", privateAnswers: ["test"] } }), /unknown_program_field/);
  assert.equal(codeMode({ action: "artifact_undo" }).executed, false);
  assert.deepEqual(prepare("status"), { name: "guide", arguments: { topic: "status" } });
  assert.equal(action("read_verify").payload.items, "{evidence_id: string; expected_quote?: string}[]");
  assert.deepEqual(action("chain_verify").requiresOneOf, [["project_ref", "project_dir"]]);
  assert.throws(() => host.learn_import({ project_ref: "p", payload: { source_path: "deck.json", csv_text: "a,b" } }), /ambiguous_argument/);
  assert.throws(() => host.redact_copy({ project_ref: "p", payload: { source_path: "note.txt", text: "other" } }), /ambiguous_argument/);
  assert.throws(() => host.chain_verify({}), /missing_argument/);
  assert.throws(() => host.read_verify({ project_ref: "prj_sample", payload: { source_dir: "x" } }), /invalid_argument: items/);
  assert.throws(() => host.artifact_undo({ project_ref: "p", action: "discard" }), /invalid_argument: action/);
  assert.throws(() => host.learn_import({ project_ref: "p", payload: { title: "empty" } }), /missing_argument/);
  assert.deepEqual(calls, []);
  assert.throws(() => host.read_ingest({ kind: "evolve_rollback" }), /fixed_operation/);
  assert.throws(() => host.status({ topic: "code" }), /fixed_operation/);
  assert.equal(await host.status(), response);
  assert.equal(await host.read_ingest({ project_ref: "prj_sample", payload: { source_path: "file.txt" } }), response);
  assert.equal(await host.learn({ project_ref: "prj_sample", topic_id: "topic" }), response);
  assert.deepEqual(calls, [
    ["guide", { topic: "status" }],
    ["artifact_write", { project_ref: "prj_sample", kind: "read_ingest", payload: { source_path: "file.txt" } }],
    ["gate_open", { kind: "learn", project_ref: "prj_sample", topic_id: "topic" }],
  ]);
});

test("all discoverable operations produce the advertised tool and fixed parameters without sending", () => {
  function example(fields) {
    return Object.fromEntries(Object.entries(fields).filter(([k]) => !k.endsWith("?")).map(([k, type]) => [
      k, type.endsWith("[]") ? [] : type.startsWith("'") ? type.split("'")[1] :
        type === "string" ? "example" : type === "boolean" ? true : type === "number" ? 1 : {}
    ]));
  }
  const names = Object.keys(connect(async () => assert.fail("unexpected call")));
  assert.equal(names.length, 42);
  assert.ok(names.includes("read_journal"));
  for (const id of names) {
    const hint = action(id);
    const args = example(hint.arguments);
    if (hint.payload) args.payload = example(hint.payload);
    for (const [first] of hint.requiresOneOf) {
      const field = (hint.payload ?? hint.arguments)[first + "?"];
      Object.assign(hint.payload ? args.payload : args, example({ [first]: field }));
    }
    const prepared = prepare(id, args);
    assert.deepEqual(prepared, { name: hint.name, arguments: { ...args, ...hint.fixed } }, id);
  }
});

test("portable declarations check a new TypeScript caller and reject wrong IDs, fields and types", () => {
  const dir = mkdtempSync(join(tmpdir(), "st-check-types-"));
  try {
    copyFileSync(join(root, "dist", "code-mode.d.mts"), join(dir, "code-mode.d.mts"));
    const entry = join(dir, "client.mts");
    writeFileSync(entry, [
      'import { skills, stages, packs, describe, run, search, codeMode, reference, connect, catalog, worksheets } from "./code-mode.mjs"',
      'const id: ReturnType<typeof search>[number]["use"] = "read"',
      'catalog().worksheets.rule.toLowerCase()',
      'const changes = worksheets.review({scope:"Friday", price:1000, variable:500, fixed:5000, registered:12, paid:10, seats:15})',
      'changes.compare({fixed:6000}).after.missing?.toFixed()',
      '// @ts-expect-error scope is fixed at the start of a review',
      'changes.compare({scope:"something else"})',
      '// @ts-expect-error the launcher accepts no private values',
      'connect(async () => null).worksheet({topic_id:"order", availableMinutes:300})',
      '// @ts-expect-error a worksheet is not a read-only preview',
      'codeMode({use:"order"})',
      'catalog().directory[id].toLowerCase()',
      'codeMode({search:"another goal"}).directory?.[id].toUpperCase()',
      '// @ts-expect-error a directory only accepts program IDs',
      'catalog().directory.nonexistent',
      'reference(id, 1).text.toUpperCase()',
      'const step = describe("pack:break-even").example',
      'const result = run(step)',
      'if (!result.wait) result.output.units?.toFixed()',
      'if (result.status === "ask") result.question.toUpperCase()',
      'const compared = codeMode({steps:[step, {use:"pack:numbers-sanity",input:{target:{from:0,field:"units"}}}]})',
      'for (const item of compared.results) if (item.use === "pack:break-even" && !item.wait) item.output.units?.toFixed()',
      'skills.read({text:"x", quote:"x"}, {replyLanguage:"es"})',
      'stages.spec({examples:["x","y"]})',
      'packs["break-even"](step.input, {keep:"method"})',
      'const local = connect(async (name,args) => ({name,args}))',
      'local.read_journal({project_ref:"p", payload:{mode:"resume",previous:"demo",select:"demand"}})',
      '// @ts-expect-error a journal never stores private responses',
      'local.read_journal({project_ref:"p", payload:{mode:"resume",responses:["answer"]}})',
      '// @ts-expect-error an unsupported action cannot publish',
      'local.read_journal({project_ref:"p", payload:{mode:"publish"}})',
      'const operation: string = (await local.status()).name',
      '// @ts-expect-error a text field requires text',
      'skills.read({quote:3})',
      '// @ts-expect-error misspelled field',
      'packs["break-even"]({costs:100})',
      '// @ts-expect-error wrong ID',
      'describe("break-even")',
      '// @ts-expect-error hidden actions cannot be chained',
      'codeMode({steps:[{action:"artifact_undo"}]})',
      '// @ts-expect-error unsupported action',
      'local.execute({})',
      'local.read_verify({project_ref:"p",payload:{source_dir:"d",items:[{evidence_id:"rt1"}]}})',
      '// @ts-expect-error a verification item needs an evidence ID',
      'local.read_verify({project_ref:"p",payload:{source_dir:"d",items:[{quote:"hi"}]}})',
      '// @ts-expect-error verification requires a reference or directory',
      'local.chain_verify({})',
      '// @ts-expect-error unsupported action variant',
      'local.artifact_undo({project_ref:"p",action:"delete"})',
      'local.learn_import({project_ref:"p",payload:{csv_text:"one,two",topic_id:"a"}})',
      '// @ts-expect-error two competing sources',
      'local.learn_import({project_ref:"p",payload:{csv_text:"one,two",source_path:"a.json"}})',
      '// @ts-expect-error missing source for import',
      'local.learn_import({project_ref:"p",payload:{topic_id:"a"}})',
    ].join("\n"));
    const check = spawnSync(process.execPath, [
      join(root, "node_modules/typescript/bin/tsc"), "--noEmit", "--strict", "--target", "es2023", "--module", "nodenext", entry,
    ], { cwd: dir, timeout: 30000, windowsHide: true, encoding: "utf8" });
    assert.equal(check.status, 0, check.stdout + check.stderr);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
