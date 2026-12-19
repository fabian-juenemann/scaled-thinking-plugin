import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import test, { after } from "node:test";
import { build } from "../../scripts/bundle.mjs";

const ROOT = resolve(import.meta.dirname, "../..");
const DIST = join(ROOT, "dist");
const TMP = join(ROOT, ".tmp");
const HOUR = 3600 * 1000;
const T0 = Date.parse("2026-03-02T09:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString();
const SECRET = "SECRET_ANS_TOKEN_991";
const WRONG = "USER_WRONG_ANSWER_42";
const OPTIONS = ["Alpha", "Beta", "Gamma", "Delta"];
const FORMATS = { g01: "short_exact", g02: "short_exact", g03: "short_exact", g04: "single_choice", g05: "single_choice", g06: "multiple_choice", g07: "multiple_choice", g08: "number", g09: "number", g10: "number" };
const GROUPS = Object.keys(FORMATS);

// Direct unit access: bundle the module sources once, import the bundle in this process.
mkdirSync(TMP, { recursive: true });
const BUILD = realpathSync(mkdtempSync(join(TMP, "learn-units-")));
const BUNDLE = join(BUILD, "learn.mjs");
const WORKER = join(BUILD, "pretest-worker.mjs");
await build({
  stdin: { contents: ["scoring", "leitner", "store", "io", "engine", "ui"].map((m) => `export * from "./${m}.ts";`).join("\n"), resolveDir: join(ROOT, "modules", "learn"), loader: "ts", sourcefile: "learn-units.ts" },
  bundle: true, format: "esm", platform: "node", target: "node22", outfile: BUNDLE, logLevel: "silent",
});
writeFileSync(WORKER, "const m = await import(process.argv[2]);\nprocess.stdout.write(JSON.stringify(m.startOrGetPretest(process.argv[3], Number(process.argv[4]))));\n");
const L = await import(pathToFileURL(BUNDLE).href);
after(() => rmSync(BUILD, { recursive: true, force: true, maxRetries: 5 }));

function item(id, group, format, review = "checked") {
  const base = { id, concept_id: group, parallel_group: group, format, prompt: `PROMPT_TEXT_${id}`, explanation: `${SECRET} explanation ${id}`, review };
  if (format === "short_exact") return { ...base, answer: { accepted: [`${SECRET} ${id}`] } };
  if (format === "single_choice") return { ...base, options: OPTIONS, answer: { correct: [1] } };
  if (format === "multiple_choice") return { ...base, options: OPTIONS, answer: { correct: [0, 2] } };
  return { ...base, answer: { value: "0.1", tolerance: "0.2" } };
}
const draft = (id, group) => ({ id, parallel_group: group, format: "short_exact", prompt: `DRAFT_PROMPT_${id}`, answer: { accepted: [`DRAFT_KEY_${id}`] }, explanation: `DRAFT_EXPLAIN_${id}`, review: "draft" });
const EXTRAS = [draft("draft-1", "g01"), item("solo-a", "solo", "short_exact"), draft("draft-2", "gd"), draft("draft-3", "gd")];
const CARDS = [{ id: "card-1", front: "Was ist eine Zelle", back: "Kleinste Einheit des Lebens" }, { id: "card-2", front: "Was ist DNA", back: "Träger der Erbinformation" }];
function deck(id = "bio-basics", extra = EXTRAS) {
  const items = GROUPS.flatMap((g) => ["a", "b"].map((v) => item(`${g}-${v}`, g, FORMATS[g])));
  return { schema_version: 1, topic: { id, title: "Biologie Grundlagen", language: "de" }, cards: CARDS, items: [...items, ...extra] };
}
const byId = Object.fromEntries(deck().items.map((it) => [it.id, it]));
const twin = (id) => (id.endsWith("-a") ? id.replace(/-a$/, "-b") : id.replace(/-b$/, "-a"));

// order maps display index to original option index, exactly as the test page shows it.
function answerFor(it, order, correct) {
  if (it.format === "short_exact") return [correct ? it.answer.accepted[0] : WRONG];
  if (it.format === "number") return [correct ? "0,3" : "99"];
  return (correct ? it.answer.correct : [3]).map((orig) => String(order.indexOf(orig)));
}

async function withState(fn) {
  const base = realpathSync(mkdtempSync(join(TMP, "learn-test-")));
  const prev = process.env.SCALED_THINKING_STATE_DIR;
  const state = join(base, "local-state");
  const project = join(base, "project");
  mkdirSync(project);
  process.env.SCALED_THINKING_STATE_DIR = state;
  try {
    return await fn({ base, state, project });
  } finally {
    if (prev === undefined) delete process.env.SCALED_THINKING_STATE_DIR;
    else process.env.SCALED_THINKING_STATE_DIR = prev;
    rmSync(base, { recursive: true, force: true, maxRetries: 5 });
  }
}

test("gradeItem matches scoring.py for all four formats", () => {
  const { gradeItem, normalizeAnswer } = L;
  const single = { format: "single_choice", answer: { correct: [2] } };
  assert.equal(gradeItem(single, ["0"], [2, 0, 1]), true);
  assert.equal(gradeItem(single, ["2"], [2, 0, 1]), false);
  assert.equal(gradeItem(single, ["3"], [2, 0, 1]), false);
  assert.equal(gradeItem({ format: "single_choice", answer: {} }, ["0"], [0, 1]), false);
  const multi = { format: "multiple_choice", answer: { correct: [0, 2] } };
  assert.equal(gradeItem(multi, ["0", "2"], [0, 1, 2, 3]), true);
  assert.equal(gradeItem(multi, [" 2 ", "0"], [0, 1, 2, 3]), true);
  assert.equal(gradeItem(multi, ["0", "0", "2"], [0, 1, 2, 3]), false, "duplicate index");
  assert.equal(gradeItem(multi, ["0", "4"], [0, 1, 2, 3]), false, "out of range");
  assert.equal(gradeItem(multi, ["-1", "2"], [0, 1, 2, 3]), false);
  assert.equal(gradeItem(multi, ["0.0", "2"], [0, 1, 2, 3]), false);
  assert.equal(gradeItem(multi, ["0"], [0, 1, 2, 3]), false, "partial");
  assert.equal(gradeItem(multi, ["1", "3"], [3, 2, 1, 0]), true, "shuffled order");
  assert.equal(gradeItem(multi, ["0", "2"], [3, 2, 1, 0]), false, "shuffled order, original indices");
  const short = { format: "short_exact", answer: { accepted: ["New  York", "NYC"] } };
  assert.equal(normalizeAnswer("  New \t  York \n"), "new york");
  assert.equal(gradeItem(short, ["  new   YORK "], []), true);
  assert.equal(gradeItem(short, ["nyc"], []), true);
  assert.equal(gradeItem(short, ["newyork"], []), false);
  assert.equal(gradeItem(short, ["nyc", "nyc"], []), false);
  assert.equal(gradeItem(short, [], []), false);
  const num = { format: "number", answer: { value: "0.1", tolerance: "0.2" } };
  assert.equal(gradeItem(num, ["0.3"], []), true, "0.3 against 0.1 with tolerance 0.2");
  const tight = { format: "number", answer: { value: "0.7", tolerance: "0.1" } };
  assert.equal(Math.abs(0.8 - 0.7) <= 0.1, false, "binary floats would reject this boundary");
  assert.equal(gradeItem(tight, ["0.8"], []), true, "exact decimal boundary");
  assert.equal(gradeItem(tight, ["0.6"], []), true);
  assert.equal(gradeItem(tight, ["0.81"], []), false);
  assert.equal(gradeItem(num, ["-0.1"], []), true);
  assert.equal(gradeItem(num, ["0.30000000001"], []), false);
  assert.equal(gradeItem(num, ["3e-1"], []), true);
  assert.equal(gradeItem({ format: "number", answer: { value: 0.1 } }, ["1e-1"], []), true, "default tolerance 0");
  assert.equal(gradeItem({ format: "number", answer: { value: "1", tolerance: "-1" } }, ["1"], []), false, "negative tolerance");
  for (const bad of ["NaN", "Infinity", "-Infinity", "", " ", ".", "abc", "0x1", "1e5000", "1,5", "1 2"]) assert.equal(gradeItem(num, [bad], []), false, bad);
  assert.equal(gradeItem(num, ["0.2", "0.2"], []), false);
  assert.equal(gradeItem({ format: "essay", answer: {} }, ["x"], []), false);
  assert.equal(gradeItem(short, "nyc", []), false);
  // Python str.casefold() parity for sharp s, capital sharp s, ligatures and final sigma.
  for (const [a, b] of [["STRASSE", "Straße"], ["STRAẞE", "strasse"], ["ﬁsch", "FISCH"], ["ΟΔΟΣ", "οδος"]]) assert.equal(normalizeAnswer(a), normalizeAnswer(b), `${a} ${b}`);
  assert.equal(normalizeAnswer("Straße"), "strasse");
  assert.equal(gradeItem({ format: "short_exact", answer: { accepted: ["Straße"] } }, ["STRASSE"], []), true);
});

test("computePairedScore reproduces all five verdicts, decline and small basis", () => {
  const { computePairedScore, DEFAULT_SCORING_CONFIG } = L;
  const run = (n, correct, prefix = "g") => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${prefix}${String(i).padStart(2, "0")}`, i < correct]));
  const empty = computePairedScore({}, {});
  assert.deepEqual(empty, { pre: null, post: null, gain: null, groups: [], verdict: "not_scorable", pairs: 0, declined: false, small_basis: true });
  assert.equal(computePairedScore({ a: true }, { b: true }).verdict, "not_scorable", "no overlap");
  const cases = [
    [10, 5, 3, "not_retained", true], [10, 10, 8, "not_retained", true], [9, 9, 7, "known_before", true],
    [10, 7, 7, "known_before", false], [10, 4, 7, "learned", false], [10, 5, 7, "learned", false],
    [10, 6, 7, "not_yet", false], [10, 0, 6, "not_yet", false], [10, 6, 5, "not_yet", true], [12, 0, 12, "learned", false],
  ];
  for (const [n, pre, post, verdict, declined] of cases) {
    const s = computePairedScore(run(n, pre), run(n, post));
    assert.equal(s.verdict, verdict, `${n}/${pre}/${post}`);
    assert.equal(s.declined, declined, `${n}/${pre}/${post}`);
    assert.equal(s.pairs, n);
    assert.equal(s.small_basis, n < 10);
  }
  const s = computePairedScore({ ...run(10, 4), only_pre: true }, { ...run(10, 7), only_post: true });
  assert.deepEqual([s.pre, s.post, s.gain, s.pairs, s.groups.length], [40, 70, 30, 10, 10]);
  assert.deepEqual(s.groups, [...s.groups].sort());
  assert.equal(computePairedScore(run(9, 0), run(9, 9)).small_basis, true);
  assert.equal(computePairedScore(run(10, 0), run(10, 9)).small_basis, false);
  assert.equal(computePairedScore(run(3, 0), run(3, 3), { ...DEFAULT_SCORING_CONFIG, small_basis_pairs: null }).small_basis, false);
  assert.equal(DEFAULT_SCORING_CONFIG.posttest_delay_hours, 168);
});

test("Leitner boxes, ratings and seeded generator", () => {
  const { nextBox, parseRating, rateCard, BOX_HOURS, mulberry32, cleanResponses } = L;
  assert.deepEqual([nextBox(1, 3), nextBox(2, 3), nextBox(3, 3)], [2, 3, 3]);
  assert.deepEqual([nextBox(3, 1), nextBox(3, 2), nextBox(1, 4), nextBox(2, 4)], [1, 1, 3, 3]);
  for (const bad of [0, 5, "x", null, 2.5]) assert.throws(() => parseRating(bad), /invalid_rating/);
  assert.equal(parseRating("4"), 4);
  const card = { id: "c1", box: 1, due_utc: iso(T0) };
  assert.deepEqual(rateCard(card, 3, T0), { card_id: "c1", ts_utc: iso(T0), rating: 3, box_before: 1, box_after: 2, due_utc: iso(T0 + 72 * HOUR) });
  assert.deepEqual(card, { id: "c1", box: 2, due_utc: iso(T0 + BOX_HOURS[2] * HOUR) });
  const a = mulberry32(42);
  const b = mulberry32(42);
  const seq = Array.from({ length: 5 }, () => a());
  assert.deepEqual(seq, Array.from({ length: 5 }, () => b()));
  assert.ok(seq.every((x) => x >= 0 && x < 1));
  assert.deepEqual(cleanResponses(null), {});
  assert.deepEqual(cleanResponses(["x"]), {});
  const cleaned = cleanResponses({ a: "1", b: [" ", "x".repeat(600), ...Array(30).fill("y")] });
  assert.deepEqual(cleaned.a, ["1"]);
  assert.equal(cleaned.b.length, 19);
  assert.equal(cleaned.b[0].length, 500);
});

test("JSON v1 import: external file is not AI authored, inline data is labelled openly", () => withState(({ project, state }) => {
  const { importTopic, loadTopic, renderOverview, learnDir, HONESTY } = L;
  const file = join(project, "example.json");
  writeFileSync(file, JSON.stringify(deck("vetted")));
  assert.throws(() => importTopic({ source_path: file, csv_text: "first,second", topic_id: "mixed" }, T0), /exactly one source/);
  assert.throws(() => importTopic({ topic_id: "missing" }, T0), /exactly one source/);
  const ext = importTopic({ source_path: file, source_origin: "external_file" }, T0);
  assert.deepEqual([ext.ok, ext.topic_id, ext.cards_added, ext.items_added], [true, "vetted", 2, 24]);
  assert.equal(ext.summary.ai_authored, false);
  assert.equal(ext.summary.honesty_label_de, HONESTY.file[0]);
  const ctx = (lang) => ({ lang, theme: "auto", token: "t" });
  assert.match(renderOverview(ctx("de"), loadTopic("vetted"), T0, "", null), /◌ Fragen aus eigener Datei/);
  const inline = importTopic({ data: deck("inline") }, T0);
  assert.equal(inline.summary.ai_authored, true);
  assert.equal(inline.summary.honesty_label_de, "◌ KI kennt Fragen / Fremdprüfung ungeprüft");
  assert.equal(inline.summary.honesty_label_en, "◌ AI knows questions / external check unchecked");
  assert.match(renderOverview(ctx("de"), loadTopic("inline"), T0, "", null), /◌ KI kennt Fragen/);
  assert.match(renderOverview(ctx("en"), loadTopic("inline"), T0, "", null), /◌ AI knows questions/);
  assert.equal(importTopic({ source_path: file, topic_id: "no-origin" }, T0).summary.ai_authored, true, "file without origin");
  const mixed = importTopic({ data: { schema_version: 1, topic: { id: "vetted" }, items: [item("g11-a", "g11", "short_exact")] } }, T0);
  assert.equal(mixed.summary.ai_authored, true, "AI items added to a vetted topic flip the label");
  for (const [n, extra] of [[1, { data: { schema_version: 1, cards: [{ front: "Neu", back: "Karte" }] } }], [2, { csv_text: "Hund,dog\n" }]]) {
    assert.equal(importTopic({ source_path: file, source_origin: "external_file", topic_id: `vetted-${n}` }, T0).summary.ai_authored, false);
    assert.equal(importTopic({ ...extra, topic_id: `vetted-${n}` }, T0).summary.ai_authored, true, "AI cards added to a vetted topic flip the label");
  }
  const broken = join(project, "broken.json");
  writeFileSync(broken, `{"schema_version":1,"items":[{"prompt":"PROMPT_TEXT_leak","answer":{"accepted":["${SECRET}"]}}`);
  for (const payload of [{ source_path: broken, source_origin: "external_file" }, { handoff_path: broken, topic_id: "broken" }]) {
    assert.throws(() => importTopic(payload, T0), (err) => err.message === "invalid_learn_json", "fixed code, no parser message with file text");
  }
  const stored = loadTopic("inline");
  assert.deepEqual(stored.items.find((i) => i.id === "g04-a"), { ...item("g04-a", "g04", "single_choice"), answer: { correct: [1] }, seen_at: null, assigned_to: null });
  assert.deepEqual(stored.cards[0], { ...CARDS[0], concept_id: "card-1", box: 1, due_utc: iso(T0) });
  assert.equal(learnDir(), join(state, "state", "privat", "learn"));
  assert.ok(existsSync(join(state, "state", "privat", "learn", "inline.json")));
  assert.deepEqual(readdirSync(project).sort(), ["broken.json", "example.json"], "nothing is written into the project");
  for (const [payload, error] of [
    [{ data: { ...deck("bad"), schema_version: 2 } }, /invalid_learn_import/],
    [{ data: { ...deck("Bad Id") } }, /invalid_topic_id/],
    [{ data: { ...deck("dup"), items: [item("x", "g", "number"), item("x", "g", "number")] } }, /duplicate_item_id: x/],
    [{ data: { ...deck("bad2"), items: [{ ...item("x", "g", "single_choice"), answer: { correct: [0, 1] } }] } }, /invalid_learn_field: items\[0\]\.answer\.correct/],
    [{ data: { ...deck("bad3"), items: [{ ...item("x", "g", "number"), answer: { value: "NaN" } }] } }, /invalid_learn_field: items\[0\]\.answer\.value/],
    [{ source_path: "example.json" }, /invalid_source_path/],
  ]) assert.throws(() => importTopic(payload, T0), error);
}));

test("concept handoff, CSV and Anki export", () => withState(({ project, state }) => {
  const { importTopic, loadTopic, parseCsv, exportAnki, readLocalText } = L;
  const handoff = join(project, "concept-handoff.json");
  writeFileSync(handoff, JSON.stringify({ schema: "scaled-thinking/concept-handoff/v1", concepts: [{ term: "Zelle", definition: "Kleinste Einheit", evidence_id: "rt1:abc:p_1:0-5", quote: "Zelle" }] }));
  assert.equal(importTopic({ handoff_path: handoff, topic_id: "from-read" }, T0).cards_added, 1);
  assert.deepEqual(loadTopic("from-read").cards, [{ id: "card-1", concept_id: "card-1", front: "Zelle", back: "Kleinste Einheit", source_ref: "rt1:abc:p_1:0-5", box: 1, due_utc: iso(T0) }]);
  writeFileSync(handoff, JSON.stringify({ schema: "other", concepts: [] }));
  assert.throws(() => importTopic({ handoff_path: handoff, topic_id: "from-read" }, T0), /invalid_concept_handoff/);

  const csv = 'front,back\r\n"Hauptstadt, Frankreich",Paris\n"Er sagte ""Hallo""","Zeile eins\nZeile zwei"\n\nHund,dog\n';
  assert.deepEqual(parseCsv(csv), [["front", "back"], ["Hauptstadt, Frankreich", "Paris"], ['Er sagte "Hallo"', "Zeile eins\nZeile zwei"], ["Hund", "dog"]]);
  assert.equal(importTopic({ csv_text: csv, topic_id: "csv-en" }, T0).cards_added, 3, "header stripped");
  assert.deepEqual(loadTopic("csv-en").cards.map((c) => c.front), ["Hauptstadt, Frankreich", 'Er sagte "Hallo"', "Hund"]);
  const semi = join(project, "karten.csv");
  writeFileSync(semi, '﻿Vorderseite;Rückseite\r\nHund;dog\r\n"Komma, drin; auch";x\r\n');
  assert.equal(importTopic({ csv_path: semi, topic_id: "csv-de" }, T0).cards_added, 2);
  assert.deepEqual(loadTopic("csv-de").cards.map((c) => [c.front, c.back]), [["Hund", "dog"], ["Komma, drin; auch", "x"]]);
  const rows = (n) => "front,back\n" + Array.from({ length: n }, (_, i) => `f${i},b${i}`).join("\n");
  assert.equal(importTopic({ csv_text: rows(500), topic_id: "csv-max" }, T0).cards_added, 500);
  assert.throws(() => importTopic({ csv_text: rows(501), topic_id: "csv-over" }, T0), /csv_too_many_rows: max 500/);
  assert.throws(() => importTopic({ csv_text: "a,b,c\n", topic_id: "csv-3" }, T0), /csv_expected_two_columns: row 1/);
  assert.throws(() => importTopic({ csv_text: '"open,b\n', topic_id: "csv-q" }, T0), /csv_unterminated_quote/);

  importTopic({ data: { ...deck("anki"), cards: [{ front: "Zelle\tKern", back: "Zeile eins\r\nZeile zwei" }, CARDS[1]] } }, T0);
  const out = exportAnki(loadTopic("anki"), project);
  assert.equal(out.file, join(project, "learn", "anki-anki.txt"));
  assert.equal(out.cards_exported, 2);
  const text = readFileSync(out.file, "utf8");
  assert.equal(text, "#separator:Tab\n#html:false\nZelle Kern\tZeile eins Zeile zwei\nWas ist DNA\tTräger der Erbinformation\n");
  assert.doesNotMatch(text, new RegExp(`${SECRET}|PROMPT_TEXT_|Alpha|explanation`));
  assert.throws(() => exportAnki(loadTopic("anki"), "relative"), /project_not_registered/);
  assert.throws(() => exportAnki(loadTopic("anki"), project), /^Error: export_file_already_exists/, "create-only, never overwrites");
  assert.equal(readFileSync(out.file, "utf8"), text, "first export unchanged");
  const second = exportAnki(loadTopic("anki"), project, "second-pass");
  assert.equal(second.file, join(project, "learn", "anki-second-pass-anki.txt"));
  assert.equal(readFileSync(second.file, "utf8"), text);
  for (const bad of ["../x", "Upper", "a--b", "", 7]) assert.throws(() => exportAnki(loadTopic("anki"), project, bad), /invalid_export_output_name/, String(bad));

  const priv = join(state, "state", "privat", "learn", "anki.json");
  assert.throws(() => readLocalText(priv), /private_path_forbidden/);
  assert.throws(() => importTopic({ handoff_path: priv, topic_id: "steal" }, T0), /private_path_forbidden/);
  assert.throws(() => importTopic({ source_path: priv, source_origin: "external_file" }, T0), /private_path_forbidden/);
}));

test("7-day proof loop: pretest lock, Leitner practice, exact 168 h UTC lock, unseen twins", () => withState(() => {
  const { importTopic, loadTopic, startOrGetPretest, submitPretest, startOrGetPosttest, submitPosttest, ratePracticeCard, viewOrReviewDraft, stageOf, buildSafeSummary, pairedResult, renderTest, renderPractice, eligibleGroups } = L;
  importTopic({ data: deck() }, T0 - HOUR);
  const id = "bio-basics";
  assert.equal(stageOf(loadTopic(id), T0), "pretest_ready");
  assert.deepEqual([...eligibleGroups(loadTopic(id)).keys()].sort(), GROUPS, "drafts and single item groups are not eligible");
  assert.throws(() => ratePracticeCard(id, "card-1", 3, T0), /practice_locked_until_pretest/);
  assert.throws(() => startOrGetPosttest(id, T0 + 999 * HOUR), /pretest_not_completed/);
  assert.throws(() => submitPretest(id, {}, T0), /pretest_not_started/);

  const pre = startOrGetPretest(id, T0);
  assert.deepEqual(startOrGetPretest(id, T0 + HOUR), pre, "second call returns the same assignment");
  assert.deepEqual(pre.items.map((a) => a.parallel_group), GROUPS);
  assert.ok(pre.items.every((a) => /^g\d\d-[ab]$/.test(a.item_id)));
  for (const a of pre.items) assert.deepEqual([...a.order].sort(), a.order.length ? [0, 1, 2, 3] : []);
  assert.equal(stageOf(loadTopic(id), T0), "pretest_in_progress");
  const html = renderTest({ lang: "de", theme: "auto", token: "tok" }, loadTopic(id), "pre", T0);
  assert.equal((html.match(/name="r_\d+"/g) || []).length >= 10, true);
  assert.doesNotMatch(html, new RegExp(`${SECRET}|explanation|<script`, "i"));
  assert.throws(() => importTopic({ data: { schema_version: 1, topic: { id }, items: [item("late", "g", "number")] } }, T0), /items_locked_after_pretest/);

  const preAnswers = Object.fromEntries(pre.items.map((a) => [a.item_id, answerFor(byId[a.item_id], a.order, false)]));
  submitPretest(id, preAnswers, T0);
  assert.throws(() => submitPretest(id, preAnswers, T0), /pretest_already_submitted/);
  assert.ok(Object.values(loadTopic(id).pretest.results).every((r) => r === false));
  assert.equal(stageOf(loadTopic(id), T0), "practice_waiting_posttest");
  // A draft in a pretest group is viewed and approved after day 0: it is burnt and never becomes the twin.
  assert.equal(viewOrReviewDraft(id, "draft-1", true, T0 + HOUR).review, "checked");

  const log = [[3, 1, 2], [3, 2, 3], [3, 3, 3], [2, 3, 1], [4, 1, 3], [1, 3, 1]].map(([rating, before, after], n) => {
    const now = T0 + (n + 1) * HOUR;
    const entry = ratePracticeCard(id, "card-1", rating, now);
    assert.deepEqual(entry, { card_id: "card-1", ts_utc: iso(now), rating, box_before: before, box_after: after, due_utc: iso(now + { 1: 24, 2: 72, 3: 168 }[after] * HOUR) });
    return entry;
  });
  assert.deepEqual(loadTopic(id).review_log, log);
  assert.throws(() => ratePracticeCard(id, "nope", 3, T0), /unknown_card/);
  assert.match(renderPractice({ lang: "de", theme: "auto", token: "t" }, loadTopic(id), T0 + 7 * HOUR, null), /◌ Übung, kein Testbeweis/);

  const almost = T0 + 168 * HOUR - 60 * 1000;
  assert.throws(() => startOrGetPosttest(id, almost), /posttest_locked_168h/);
  assert.equal(buildSafeSummary(loadTopic(id), almost).hours_until_posttest, 1);
  assert.equal(buildSafeSummary(loadTopic(id), almost).posttest_unlock_utc, iso(T0 + 168 * HOUR));
  assert.equal(loadTopic(id).posttest, null);
  const unlock = T0 + 168 * HOUR;
  assert.equal(stageOf(loadTopic(id), unlock), "posttest_ready");
  const post = startOrGetPosttest(id, unlock);
  assert.deepEqual(startOrGetPosttest(id, unlock + HOUR), post);
  assert.deepEqual(post.items.map((a) => a.item_id), pre.items.map((a) => twin(a.item_id)), "only the unseen twins");
  const preIds = new Set(pre.items.map((a) => a.item_id));
  assert.ok(post.items.every((a) => !preIds.has(a.item_id) && a.item_id !== "draft-1"));
  assert.throws(() => ratePracticeCard(id, "card-1", 3, unlock), /practice_paused_during_posttest/);

  const correctGroups = new Set(["g01", "g02", "g03", "g04", "g05", "g06", "g07", "g09"]);
  const postAnswers = Object.fromEntries(post.items.map((a) => [a.item_id, answerFor(byId[a.item_id], a.order, correctGroups.has(a.parallel_group))]));
  const score = submitPosttest(id, postAnswers, unlock + 2 * HOUR);
  assert.deepEqual(score, { pre: 0, post: 80, gain: 80, groups: GROUPS, verdict: "learned", pairs: 10, declined: false, small_basis: false });
  assert.deepEqual(pairedResult(loadTopic(id)), score, "stored results grade the same way again");
  assert.throws(() => submitPosttest(id, postAnswers, unlock), /posttest_already_submitted/);
  const summary = buildSafeSummary(loadTopic(id), unlock + 3 * HOUR);
  assert.equal(summary.stage, "completed");
  assert.deepEqual(summary.proof, { verdict: "learned", pairs: 10, pre_pct: 0, post_pct: 80, gain_pct: 80, small_basis: false, declined: false });
  assert.doesNotMatch(JSON.stringify(summary), new RegExp(`${SECRET}|${WRONG}|PROMPT_TEXT_|g\\d\\d-[ab]`));
}));

test("concurrent pretest starts under the state lock return one identical assignment", () => withState(async ({ state }) => {
  L.importTopic({ data: deck("conc", []) }, T0);
  const env = { ...process.env, SCALED_THINKING_STATE_DIR: state };
  const runOne = () => new Promise((ok, fail) => {
    const child = spawn(process.execPath, [WORKER, pathToFileURL(BUNDLE).href, "conc", String(T0)], { env, windowsHide: true });
    let out = "";
    let err = "";
    child.stdout.on("data", (c) => { out += c; });
    child.stderr.on("data", (c) => { err += c; });
    child.on("close", (code) => (code === 0 ? ok(JSON.parse(out)) : fail(new Error(err))));
  });
  const runs = await Promise.all(Array.from({ length: 6 }, runOne));
  for (const r of runs) assert.deepEqual(r, runs[0]);
  const assigned = L.loadTopic("conc").items.filter((i) => i.assigned_to === "pre");
  assert.equal(assigned.length, 10);
  assert.deepEqual(assigned.map((i) => i.parallel_group).sort(), GROUPS, "one item per group, no double assignment");
  assert.ok(assigned.every((i) => i.seen_at === iso(T0)));
}));

test("viewing a draft stamps seen_at at once and keeps it out of unseen pools even when approved", () => withState(() => {
  const { importTopic, loadTopic, viewOrReviewDraft, eligibleGroups, startOrGetPretest, stageOf } = L;
  const items = [item("g01-a", "g01", "number"), item("g01-b", "g01", "number"), item("gy-a", "gy", "number"), draft("gy-b", "gy"), draft("gz-a", "gz"), draft("gz-b", "gz")];
  importTopic({ data: { schema_version: 1, topic: { id: "drafts" }, items } }, T0);
  const first = viewOrReviewDraft("drafts", "gy-b", false, T0 + HOUR);
  assert.deepEqual(first, { id: "gy-b", review: "draft", seen_at: iso(T0 + HOUR) }, "review metadata only");
  const second = viewOrReviewDraft("drafts", "gy-b", true, T0 + 2 * HOUR);
  assert.deepEqual(second, { id: "gy-b", review: "checked", seen_at: iso(T0 + HOUR) }, "first seen_at is kept");
  viewOrReviewDraft("drafts", "gz-a", true, T0);
  viewOrReviewDraft("drafts", "gz-b", true, T0);
  assert.throws(() => viewOrReviewDraft("drafts", "gy-b", true, T0), /item_not_draft/);
  assert.throws(() => viewOrReviewDraft("drafts", "g01-a", true, T0), /item_not_draft/);
  assert.throws(() => viewOrReviewDraft("drafts", "missing", true, T0), /unknown_item/);
  assert.equal(loadTopic("drafts").items.find((i) => i.id === "gy-b").seen_at, iso(T0 + HOUR));
  assert.deepEqual([...eligibleGroups(loadTopic("drafts")).keys()], ["g01"]);
  assert.deepEqual(startOrGetPretest("drafts", T0 + 3 * HOUR).items.map((a) => a.parallel_group), ["g01"]);
  importTopic({ data: { schema_version: 1, topic: { id: "only-drafts" }, items: [draft("d1", "g"), draft("d2", "g")] } }, T0);
  assert.equal(stageOf(loadTopic("only-drafts"), T0), "needs_checked_items");
  assert.throws(() => startOrGetPretest("only-drafts", T0), /pretest_needs_checked_pairs/);
}));

test("study page escapes topic text and never ships client scripts", () => withState(() => {
  const { importTopic, loadTopic, renderOverview, renderNotice, nowUtcMs } = L;
  importTopic({ data: { schema_version: 1, topic: { id: "xss", title: "<script>alert(1)</script>" }, cards: CARDS } }, T0);
  const html = renderOverview({ lang: "en", theme: '"><script>', token: "t" }, loadTopic("xss"), T0, "posttest_locked_168h", null);
  assert.doesNotMatch(html, /<script/i);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /The posttest opens 7 days \(168 hours\) after the pretest\./);
  assert.match(renderNotice({ lang: "de", theme: "auto", token: "t" }, "unknown_code"), /Das hat nicht geklappt/);
  assert.equal(nowUtcMs("2026-03-02T09:00:00Z"), T0);
  assert.throws(() => nowUtcMs("not a date"), /invalid_learn_clock/);
}));

test("a single pair keeps its outcome in the browser, the chat only learns the pair count", () => withState(() => {
  const { importTopic, loadTopic, startOrGetPretest, submitPretest, startOrGetPosttest, submitPosttest, buildSafeSummary, moduleSummary, pairedResult, renderOverview } = L;
  importTopic({ data: { schema_version: 1, topic: { id: "one-pair" }, items: [item("g01-a", "g01", "short_exact"), item("g01-b", "g01", "short_exact")] } }, T0);
  const pre = startOrGetPretest("one-pair", T0);
  submitPretest("one-pair", { [pre.items[0].item_id]: [WRONG] }, T0);
  const post = startOrGetPosttest("one-pair", T0 + 168 * HOUR);
  const postId = post.items[0].item_id;
  submitPosttest("one-pair", { [postId]: byId[postId].answer.accepted }, T0 + 169 * HOUR);
  const d = loadTopic("one-pair");
  const summary = buildSafeSummary(d, T0 + 170 * HOUR);
  assert.deepEqual(summary.proof, { pairs: 1, small_basis: true, browser_only: true });
  const mod = moduleSummary(d, T0 + 170 * HOUR);
  assert.deepEqual(mod, { topic_id: "one-pair", stage: "completed", due_count: 0, browser_only: true, pairs: 1, small_basis: true, ai_authored: true });
  assert.doesNotMatch(JSON.stringify([summary, mod]), /verdict|pre_pct|post_pct|gain_pct|learned/);
  const html = renderOverview({ lang: "de", theme: "auto", token: "t" }, d, T0 + 170 * HOUR, "", pairedResult(d));
  assert.match(html, /Gelernt: nach 7 Tagen deutlich mehr richtig als vorher\./);
  assert.match(html, /<dd>0 %<\/dd>[\s\S]*<dd>100 %<\/dd>/);
}));

test("twins with the same prompt never count as a pair, and the day-7 twin always has a different prompt", () => withState(() => {
  const { importTopic, loadTopic, eligibleGroups, mutateTopic, startOrGetPosttest, iso: isoOf } = L;
  const same = (id, group, prompt) => ({ ...item(id, group, "number"), prompt });
  const items = [same("gs-a", "gs", "PROMPT_TEXT_same"), same("gs-b", "gs", "  prompt_text_SAME "), same("gt-a", "gt", "PROMPT_TEXT_x"), same("gt-b", "gt", "prompt_text_X"), same("gt-c", "gt", "PROMPT_TEXT_other")];
  importTopic({ data: { schema_version: 1, topic: { id: "twins" }, items } }, T0);
  assert.deepEqual([...eligibleGroups(loadTopic("twins")).keys()], ["gt"], "identical prompts are no pair");
  mutateTopic("twins", (d) => {
    const a = d.items.find((i) => i.id === "gt-a");
    Object.assign(a, { assigned_to: "pre", seen_at: isoOf(T0) });
    d.pretest = { seed: 1, started_at_utc: isoOf(T0), completed_at_utc: isoOf(T0), items: [{ item_id: "gt-a", parallel_group: "gt", order: [] }], responses: {}, results: { "gt-a": false } };
  });
  assert.deepEqual(startOrGetPosttest("twins", T0 + 168 * HOUR).items.map((a) => a.item_id), ["gt-c"], "gt-b repeats the pretest prompt");
}));

test("test page caps groups and keeps text fields short and named by their question", () => withState(() => {
  const { importTopic, loadTopic, startOrGetPretest, renderTest, MAX_TEST_GROUPS } = L;
  const groups = Array.from({ length: 60 }, (_, n) => `g${String(n).padStart(2, "0")}`);
  importTopic({ data: { schema_version: 1, topic: { id: "big" }, items: groups.flatMap((g) => [item(`${g}-a`, g, "short_exact"), item(`${g}-b`, g, "number")]) } }, T0);
  assert.equal(MAX_TEST_GROUPS, 50);
  assert.deepEqual(startOrGetPretest("big", T0).items.map((a) => a.parallel_group), groups.slice(0, 50), "deterministic sorted slice");
  const html = renderTest({ lang: "en", theme: "auto", token: "t" }, loadTopic("big"), "pre", T0);
  const inputs = html.match(/<input type="text"[^>]*>/g);
  assert.equal(inputs.length, 50);
  assert.ok(inputs.every((i) => i.includes('maxlength="300"') && !i.includes("aria-label")), inputs[0]);
  assert.match(html, /<label class="field"><span>1\. PROMPT_TEXT_g00-[ab]<\/span><input type="text"/);
}));

// End to end: real MCP stdio server, real tool bundle, real loopback HTTP.
function startServer(env) {
  const child = spawn(process.execPath, [join(DIST, "server.mjs")], { env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  const closed = once(child, "close");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  let stderr = "";
  child.stderr.on("data", (c) => { stderr += c; });
  const transcript = [];
  const rpc = async (method, params = {}) => {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n");
    const { value } = await lines.next();
    assert.ok(value, stderr);
    const msg = JSON.parse(value);
    assert.equal(msg.id, id);
    assert.equal(msg.error, undefined, JSON.stringify(msg));
    return msg.result;
  };
  const tool = async (name, args) => {
    const text = (await rpc("tools/call", { name, arguments: args })).content[0].text;
    transcript.push({ name, kind: args.kind, text });
    return JSON.parse(text);
  };
  return { rpc, tool, transcript, close: async () => { child.stdin.end(); child.kill(); await closed; } };
}

async function register(srv, urlFile, project) {
  const pending = srv.tool("gate_open", { kind: "project_register", path: project, wait_ms: 5000 });
  for (let i = 0; i < 200 && !existsSync(urlFile); i++) await delay(25);
  const gate = new URL(readFileSync(urlFile, "utf8").trim());
  const gate_token = /name="gate_token"\s+value="([0-9a-f]+)"/.exec(await (await fetch(gate)).text())?.[1];
  const res = await fetch(new URL("/decide", gate), { method: "POST", headers: { Origin: gate.origin, "Sec-Fetch-Site": "same-origin" }, body: new URLSearchParams({ gate_token, decision: "approve" }) });
  assert.equal(res.status, 200, await res.text());
  const out = await pending;
  assert.match(out.project_ref, /^prj_[a-z0-9]+$/);
  return out.project_ref;
}

function checkPage(html) {
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /\b(Git|MCP|SHA|JSON|Commit|Provenance)\b/);
  assert.ok(!html.includes(SECRET) && !html.includes(WRONG), "no answer key and no user answer on any page");
}

async function openLearn(srv, urlFile, project_ref) {
  rmSync(urlFile, { force: true });
  const opened = await srv.tool("gate_open", { kind: "learn", topic_id: "bio-basics", project_ref, lang: "de" });
  assert.deepEqual([opened.kind, opened.status], ["learn", "pending"]);
  const url = new URL(readFileSync(urlFile, "utf8").trim());
  assert.match(url.pathname, /^\/m\/learn\/[0-9a-f]+$/);
  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.ok(page.headers.get("content-security-policy"));
  const html = await page.text();
  checkPage(html);
  const token = /name="gate_token" value="([0-9a-f]+)"/.exec(html)[1];
  const same = { Origin: url.origin, "Sec-Fetch-Site": "same-origin" };
  const post = async (body, headers = same) => {
    const res = await fetch(new URL("/m/learn/action", url), { method: "POST", headers, body });
    return { status: res.status, html: await res.text() };
  };
  const act = async (action, extra = []) => {
    const r = await post(new URLSearchParams([["gate_token", token], ["action", action], ...extra]));
    assert.equal(r.status, 200, r.html);
    if (action !== "finish") checkPage(r.html);
    return r.html;
  };
  return { gate_id: opened.gate_id, url, html, token, same, post, act };
}

// Reads the questions in display order and recovers each shuffled option order from the visible labels.
function answerPage(html, correctFor) {
  const fields = [];
  const ids = [];
  for (const m of html.matchAll(/(?:<label class="field"><span>|<legend>)(\d+)\. PROMPT_TEXT_([\w-]+)/g)) {
    const [n, id] = [Number(m[1]) - 1, m[2]];
    const it = byId[id];
    const block = html.slice(m.index, html.indexOf("</fieldset>", m.index) >>> 0);
    const order = [...block.matchAll(/value="(\d+)"><span class="choice-text"><span class="choice-title">([^<]+)</g)].map((o) => OPTIONS.indexOf(o[2]));
    ids.push(id);
    for (const v of answerFor(it, it.options ? order : [], correctFor(it.parallel_group))) fields.push([`r_${n}`, v]);
  }
  return { ids, fields };
}

function filesUnder(dir) {
  return readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? filesUnder(join(dir, name)) : [join(dir, name)]));
}

test("full MCP and loopback flow over 7 days leaks no answers, prompts or per-item scores", { timeout: 120_000 }, async () => {
  const base = realpathSync(mkdtempSync(join(TMP, "learn-e2e-")));
  const project = join(base, "project");
  const state = join(base, "local-state");
  const urlFile = join(base, "gate-url.txt");
  mkdirSync(project);
  const baseEnv = { ...process.env, SCALED_THINKING_STATE_DIR: state, SCALED_THINKING_ASSETS_DIR: ROOT, SCALED_THINKING_TEST_URL_FILE: urlFile };
  const servers = [];
  const session = (nowMs) => { const s = startServer({ ...baseEnv, SCALED_THINKING_LEARN_NOW_UTC: iso(nowMs) }); servers.push(s); return s; };
  const write = (srv, project_ref, kind, payload) => srv.tool("artifact_write", { kind, project_ref, payload });
  try {
    // Day 0.
    const s1 = session(T0);
    await s1.rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "learn-test", version: "1" } });
    assert.equal((await s1.rpc("tools/list")).tools.length, 8);
    const de = await s1.tool("guide", { topic: "learn", lang: "de" });
    const en = await s1.tool("guide", { topic: "learn", lang: "en" });
    assert.deepEqual([de.lang, en.lang], ["en", "en"]);
    assert.equal(de.content, en.content);
    assert.match(en.content, /# learn: Remember what you study, then prove it/);
    const ref = await register(s1, urlFile, project);

    const imported = await write(s1, ref, "learn_import", { data: deck() });
    assert.deepEqual([imported.ok, imported.cards_added, imported.items_added], [true, 2, 24], JSON.stringify(imported));
    assert.equal(imported.summary.ai_authored, true);
    assert.match(imported.summary.honesty_label_de, /^◌ KI kennt Fragen/);
    assert.match(imported.summary.honesty_label_en, /^◌ AI knows questions/);
    const status0 = await write(s1, ref, "learn_status", { topic_id: "bio-basics" });
    assert.deepEqual([status0.stage, status0.checked_count, status0.draft_count], ["pretest_ready", 21, 3]);
    assert.deepEqual(status0.draft_item_ids, ["draft-1", "draft-2", "draft-3"]);
    const reviewed = await write(s1, ref, "learn_review_draft", { topic_id: "bio-basics", item_id: "draft-1", approve: true });
    assert.deepEqual(reviewed, { ok: true, topic_id: "bio-basics", item: { id: "draft-1", review: "checked", seen_at: iso(T0) } }, "review metadata only");

    const privDir = join(state, "state", "privat", "learn");
    const privFile = join(privDir, "bio-basics.json");
    assert.ok(existsSync(privFile), "learner data lives in the private state folder");
    for (const [name, args] of [
      ["artifact_write", { kind: "read_ingest", project_ref: ref, payload: { source_path: privFile } }],
      ["artifact_write", { kind: "learn_import", project_ref: ref, payload: { handoff_path: privFile, topic_id: "steal" } }],
      ["artifact_write", { kind: "learn_import", project_ref: ref, payload: { csv_path: privFile, topic_id: "steal" } }],
      ["chain_verify", { project_dir: privDir }],
    ]) assert.match((await s1.tool(name, args)).error, /private_path_forbidden/, `${name} ${args.kind || ""}`);

    const anki = await write(s1, ref, "learn_export_anki", { topic_id: "bio-basics" });
    assert.equal(anki.cards_exported, 2);
    assert.equal(readFileSync(join(project, "learn", "bio-basics-anki.txt"), "utf8"), "#separator:Tab\n#html:false\nWas ist eine Zelle\tKleinste Einheit des Lebens\nWas ist DNA\tTräger der Erbinformation\n");

    const g1 = await openLearn(s1, urlFile, ref);
    assert.match(g1.html, /◌ KI kennt Fragen/);
    assert.match(g1.html, /Schritt 1 von 3/);
    const body = (pairs) => new URLSearchParams(pairs);
    assert.equal((await g1.post(body([["action", "pretest_start"]]))).status, 403, "missing form token");
    assert.equal((await g1.post(body([["gate_token", "0".repeat(g1.token.length)], ["action", "pretest_start"]]))).status, 403, "wrong form token");
    const good = [["gate_token", g1.token], ["action", "pretest_start"]];
    assert.equal((await g1.post(body(good), { ...g1.same, Origin: "http://evil.example" })).status, 403, "foreign origin");
    assert.equal((await g1.post(body(good), { ...g1.same, "Sec-Fetch-Site": "cross-site" })).status, 403, "cross-site request");
    assert.equal((await g1.post(body(good), {})).status, 403, "no origin headers");
    assert.equal((await fetch(new URL("/m/learn/" + "0".repeat(32), g1.url))).status, 404, "wrong page address");
    assert.equal((await write(s1, ref, "learn_status", { topic_id: "bio-basics" })).stage, "pretest_ready", "rejected posts change nothing");

    assert.match(await g1.act("practice"), /Üben ist erst nach dem Vortest möglich\./);
    // The human reviews a draft privately on the local page: question and key show here, never in the chat.
    assert.match(g1.html, /name="action" value="draft_view"><input type="hidden" name="item_id" value="draft-2">/);
    const draftHtml = await g1.act("draft_view", [["item_id", "draft-2"]]);
    assert.ok(["DRAFT_PROMPT_draft-2", "DRAFT_KEY_draft-2", "DRAFT_EXPLAIN_draft-2"].every((s) => draftHtml.includes(s)), draftHtml);
    assert.equal(JSON.parse(readFileSync(privFile, "utf8")).items.find((i) => i.id === "draft-2").seen_at, iso(T0), "viewing stamps seen_at");
    assert.match(await g1.act("draft_approve", [["item_id", "draft-2"], ["decision", "approve"]]), /Entwurf freigegeben\./);
    assert.match(await g1.act("draft_view", [["item_id", "draft-3"]]), /DRAFT_PROMPT_draft-3/);
    assert.match(await g1.act("draft_approve", [["item_id", "draft-3"], ["decision", "reject"]]), /Entwurf bleibt gesperrt\./);
    const reviewedItems = JSON.parse(readFileSync(privFile, "utf8")).items;
    assert.deepEqual(["draft-2", "draft-3"].map((x) => reviewedItems.find((i) => i.id === x).review), ["checked", "draft"]);
    const preHtml = await g1.act("pretest_start");
    assert.match(await g1.act("draft_view", [["item_id", "draft-3"]]), /Während eines Tests ist das Prüfen von Entwürfen pausiert\./);
    assert.match(preHtml, /Lösungen werden hier nicht gezeigt/);
    assert.equal(new Set(preHtml.match(/name="r_\d+"/g)).size, 10);
    const preAnswers = answerPage(preHtml, () => false);
    assert.equal(preAnswers.ids.length, 10);
    assert.deepEqual(preAnswers.ids.map((i) => i.slice(0, 3)), GROUPS, "one question per paired group, no drafts, no single items");
    assert.deepEqual(answerPage(await g1.act("pretest_start"), () => false).ids, preAnswers.ids, "reload keeps the assignment");
    assert.match(await g1.act("pretest_submit", preAnswers.fields), /Vortest gespeichert/);
    const practice = await g1.act("practice");
    assert.match(practice, /◌ Übung, kein Testbeweis/);
    assert.ok(practice.includes("Was ist eine Zelle") && !practice.includes("Kleinste Einheit des Lebens"));
    assert.match(await g1.act("practice_show", [["card_id", "card-1"]]), /Kleinste Einheit des Lebens/);
    assert.match(await g1.act("practice_rate", [["card_id", "card-1"], ["rating", "3"]]), /Was ist DNA/);
    assert.match(await g1.act("posttest_start"), /Der Nachtest öffnet sich erst 7 Tage \(168 Stunden\) nach dem Vortest\./);
    await g1.act("finish");
    const done1 = await s1.tool("gate_status", { gate_id: g1.gate_id, wait_ms: 0 });
    assert.equal(done1.status, "decided");
    assert.deepEqual(done1.module_summary, { topic_id: "bio-basics", stage: "practice_waiting_posttest", due_count: 1, verdict: null, pairs: 0, small_basis: null, ai_authored: true });
    const box = JSON.parse(readFileSync(privFile, "utf8")).cards.find((c) => c.id === "card-1");
    assert.deepEqual([box.box, box.due_utc], [2, iso(T0 + 72 * HOUR)]);
    await s1.close();

    // One minute before the lock opens.
    const s2 = session(T0 + 168 * HOUR - 60 * 1000);
    const waiting = await write(s2, ref, "learn_status", { topic_id: "bio-basics" });
    assert.deepEqual([waiting.stage, waiting.hours_until_posttest, waiting.posttest_unlock_utc], ["practice_waiting_posttest", 1, iso(T0 + 168 * HOUR)]);
    const g2 = await openLearn(s2, urlFile, ref);
    assert.match(await g2.act("posttest_start"), /Der Nachtest öffnet sich erst 7 Tage/);
    await g2.act("finish");
    assert.equal(JSON.parse(readFileSync(privFile, "utf8")).posttest, null);
    await s2.close();

    // Day 7, exactly 168 hours after the pretest.
    const s3 = session(T0 + 168 * HOUR);
    assert.equal((await write(s3, ref, "learn_status", { topic_id: "bio-basics" })).stage, "posttest_ready");
    const g3 = await openLearn(s3, urlFile, ref);
    const correct = new Set(["g01", "g02", "g03", "g04", "g05", "g06", "g07", "g09"]);
    const postHtml = await g3.act("posttest_start");
    assert.equal(new Set(postHtml.match(/name="r_\d+"/g)).size, 10);
    const postAnswers = answerPage(postHtml, (g) => correct.has(g));
    assert.deepEqual(postAnswers.ids, preAnswers.ids.map(twin), "only unseen twins of the pretest items");
    assert.ok(postAnswers.ids.every((i) => !preAnswers.ids.includes(i)));
    const result = await g3.act("posttest_submit", postAnswers.fields);
    assert.match(result, /Gelernt: nach 7 Tagen deutlich mehr richtig als vorher\./);
    assert.match(result, /<dd>0 %<\/dd>[\s\S]*<dd>80 %<\/dd>[\s\S]*<dd>\+80 Punkte<\/dd>[\s\S]*<dd>10<\/dd>/);
    assert.doesNotMatch(result, /Kleine Basis/);
    await g3.act("finish");
    const done3 = await s3.tool("gate_status", { gate_id: g3.gate_id, wait_ms: 0 });
    assert.deepEqual([done3.status, done3.decision], ["decided", "approve"]);
    assert.deepEqual(done3.module_summary, { topic_id: "bio-basics", stage: "completed", due_count: 2, verdict: "learned", pairs: 10, small_basis: false, ai_authored: true });
    const final = await write(s3, ref, "learn_status", { topic_id: "bio-basics" });
    assert.deepEqual(final.proof, { verdict: "learned", pairs: 10, pre_pct: 0, post_pct: 80, gain_pct: 80, small_basis: false, declined: false });
    assert.match((await write(s3, ref, "learn_export_anki", { topic_id: "bio-basics" })).error, /export_file_already_exists/);
    assert.equal((await write(s3, ref, "learn_export_anki", { topic_id: "bio-basics", output_name: "day-7" })).cards_exported, 2);
    assert.equal((await write(s3, ref, "learn_status", {})).topics.length, 1);
    await s3.close();

    // Zero leak: nothing secret in any chat-side response or project file, while the private store keeps it all.
    const leak = new RegExp(`${SECRET}|${WRONG}|PROMPT_TEXT_|DRAFT_(PROMPT|KEY|EXPLAIN)_|\\bg\\d\\d-[ab]\\b|"(responses|results|accepted|correct|seed|order|prompt|options|answer|explanation)"`);
    const scanned = servers.flatMap((s) => s.transcript).filter((e) => e.name !== "guide");
    assert.ok(scanned.length >= 18);
    assert.ok(scanned.some((e) => e.kind === "learn_review_draft"), "the raw draft review response is scanned too");
    for (const e of scanned) assert.doesNotMatch(e.text, leak, `${e.name} ${e.kind || ""}`);
    for (const file of filesUnder(project)) assert.doesNotMatch(readFileSync(file, "utf8"), leak, file);
    const stored = readFileSync(privFile, "utf8");
    assert.ok(stored.includes(SECRET) && stored.includes(WRONG) && stored.includes('"responses"'));
  } finally {
    for (const s of servers) await s.close();
    rmSync(base, { recursive: true, force: true, maxRetries: 5 });
  }
});

test("English study-and-deck reference JSON templates pass real learn_import", async () => {
  await withState(() => {
    for (const rel of ["skills/learn/references/study-and-deck.md"]) {
      const raw = readFileSync(join(ROOT, rel), "utf8");
      const m = /```json\r?\n([\s\S]*?)\r?\n```/.exec(raw);
      assert.ok(m, `${rel} must contain a JSON code block`);
      const parsed = JSON.parse(m[1]);
      const imp = L.importTopic({ data: parsed }, T0);
      assert.equal(imp.ok, true, `${rel} JSON must import cleanly`);
      assert.equal(imp.items_added, 2);
      const cardBack = parsed.cards[0].back;
      for (const it of parsed.items) {
        assert.equal(L.gradeItem(it, [cardBack]), true, `${rel} card back must grade true on ${it.id}`);
      }
    }
  });
});
