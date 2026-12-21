import test from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { catalog, codeMode, prepare, worksheets } from "../../dist/code-mode.mjs";

const dist = join(import.meta.dirname, "../../dist");
const order = { quantity: 30, availableMinutes: 300, setupMinutes: 30, reserveMinutes: 30, fastMinutes: 6, slowMinutes: 10 };
const rule = { scope: "Friday workshop", count: "paid", required: 10, cases: [
  { registered: 12, paid: 8, expected: 2 },
  { registered: 12, paid: 10, expected: 0 },
  { registered: 18, paid: 9, expected: 1 },
] };
const base = { scope: rule.scope, fixed: 5000, price: 1000, variable: 500, registered: 12, paid: 10, seats: 16 };

test("an agent can choose every worksheet by purpose without automatic search or execution", () => {
  const hints = catalog().worksheets;
  assert.deepEqual(Object.keys(hints), ["order", "rule", "review"]);
  hints.order = "mutated";
  assert.ok(catalog().worksheets.order.includes("privately"));
  for (const search of ["I've got eight minutes on stage. How should I divide my talk?", "money", "考えたい", "my needs"]) {
    const reply = codeMode({ search });
    assert.deepEqual(reply.directory, catalog().directory);
    assert.ok(reply.directory["pack:present"]);
    assert.equal(reply.use, undefined);
    assert.equal(reply.output, undefined);
  }
  for (const topic_id of Object.keys(hints)) {
    assert.deepEqual(prepare("worksheet", { topic_id }), { name: "gate_open", arguments: { kind: "worksheet", topic_id } });
    assert.throws(() => codeMode({ use: topic_id, input: order }), /unknown_program/);
  }
  for (const args of [{}, { topic_id: "toString" }, { topic_id: ["order"] }, { topic_id: "../rule" },
    { topic_id: "rule", lang: "any" }, { topic_id: "order", availableMinutes: 120 }, { topic_id: "order", formula: "2+2" }])
    assert.throws(() => prepare("worksheet", args));
  assert.throws(() => codeMode({ action: "worksheet", input: order }), /unknown_program_field/);
});

test("private order reports a whole-second cutoff, preserves the reserve and includes the timed sample", () => {
  const calc = patch => worksheets.order({ ...order, ...patch });
  assert.equal(calc({}).limitSeconds, 1440);
  assert.equal(calc({}).status, "time_sample");
  assert.equal(calc({ availableMinutes: 239 }).status, "short");
  assert.equal(calc({ availableMinutes: 240 }).status, "time_sample");
  assert.equal(calc({ availableMinutes: 360 }).status, "fits");
  assert.equal(calc({ availableMinutes: 0 }).fit, 0);
  assert.equal(calc({ quantity: 1, sampleMinutes: 1 }).sampleSize, 1);
  assert.equal(calc({ quantity: 2, sampleMinutes: 1 }).sampleSize, 2);
  assert.equal(calc({ sampleMinutes: 24 }).marginSeconds, 0);
  assert.equal(calc({ sampleMinutes: 27 }).fit, 26);
  assert.equal(calc({ sampleMinutes: 27 }).remaining, 4);
  assert.equal(calc({ sampleMinutes: 31 }).outsideEstimate, true);
  for (const quantity of [1, 2, 3, 7, 29, 30, 59, 60, 99, 999]) {
    const size = Math.min(quantity, 3);
    for (const availableMinutes of [0, 29, 60, 61, 120, 239, 240, 299, 300, 301, 359, 360, 361, 10080]) {
      for (const sampleMinutes of [undefined, 1, 2, 11, 18, 24, 27, 30, 41, 4320]) {
        const r = calc({ quantity, availableMinutes, sampleMinutes });
        const useful = Math.max(0, availableMinutes - 60);
        const possible = Math.floor(useful * size / (sampleMinutes ?? (size * 10)));
        assert.equal(r.fit, Math.min(possible, quantity));
        assert.equal(r.fit + r.remaining, quantity);
        assert.equal(r.limitSeconds, Math.floor(60 * useful * size / quantity));
        assert.equal(r.approved, false);
      }
    }
  }
  for (const patch of [{ quantity: 0 }, { sampleMinutes: 0 }, { quantity: 1000 }, { fastMinutes: 15 },
    { reserveMinutes: -1 }, { setupMinutes: 1.1 }, { availableMinutes: "300" }, { availableMinutes: Infinity },
    { calculation: "return 1" }, { approved: true }]) assert.throws(() => calc(patch));
});

test("a correction needs independent expectations and at least one distinguishing example", () => {
  const result = worksheets.rule(rule);
  assert.deepEqual(result.paid, [2, 0, 1]);
  assert.deepEqual(result.registered, [0, 0, 0]);
  assert.deepEqual(result.matches, { registered: 1, paid: 3 });
  assert.equal(result.passed, true);
  assert.equal(result.approved || result.verified, false);
  assert.equal(worksheets.rule(JSON.parse(JSON.stringify(rule))).passed, true);
  const next = { scope: rule.scope, registered: 13, paid: 7 };
  assert.equal(worksheets.rule(rule, next).gap, 3);
  assert.equal(worksheets.rule(rule).gap, null);
  assert.equal(worksheets.rule({ ...rule, count: "registered" }, next).gap, null);
  assert.throws(() => worksheets.rule(rule, { ...next, scope: "Outside" }), /scope_mismatch/);
  assert.throws(() => worksheets.rule(rule, { ...next, paid: 14 }));
  assert.throws(() => worksheets.rule(rule, { ...next, extra: true }));
  const old = worksheets.rule({ ...rule, count: "registered" });
  assert.deepEqual(old.observations, ["different", "matched", "different"]);
  assert.equal(old.passed, false);
  const tie = worksheets.rule({ ...rule, cases: [rule.cases[1], { paid: 9, registered: 9, expected: 1 }] });
  assert.equal(tie.matches.paid, 2);
  assert.equal(tie.passed, false);
  const extra = (...cases) => ({ cases: [rule.cases[0], ...cases] });
  for (const patch of [{ scope: "" }, { scope: "<tag>" }, { scope: "test\u202e" }, { count: "total" }, { approved: true },
    { required: 0 }, extra(), extra(null), extra({ paid: 2, registered: 1, expected: 8 }), extra({ paid: 1, registered: 1, expected: -1 }),
    extra({ registered: 2, paid: 1, expected: 9, code: "run" }), { cases: Array(21).fill(rule.cases[1]) }])
    assert.throws(() => worksheets.rule({ ...rule, ...patch }));
});

test("a change only recomputes affected decisions and cannot carry approval or mutate the baseline", () => {
  const original = { ...base };
  const sheet = worksheets.review(original);
  original.fixed = 6000;
  assert.deepEqual(sheet.before, { required: 10, missing: 0, free: 4 });
  const hire = sheet.compare({ fixed: 6000 });
  assert.deepEqual(hire.after, { required: 12, missing: 2, free: 4 });
  assert.deepEqual(hire.rerun, ["threshold", "funding"]);
  assert.deepEqual(hire.reconsider, ["funding"]);
  assert.equal(hire.approved, false);
  hire.after.missing = 5;
  assert.throws(() => { sheet.before.missing = 1; });
  assert.deepEqual(sheet.compare({}).after, sheet.before);
  assert.deepEqual(sheet.compare({ fixed: 5000 }).rerun, []);
  assert.deepEqual(sheet.compare({ fixed: 4999 }).rerun, ["threshold"]);
  assert.deepEqual(sheet.compare({ fixed: 4500 }).reconsider, []);
  assert.deepEqual(sheet.compare({ paid: 8 }).rerun, ["funding"]);
  assert.deepEqual(sheet.compare({ registered: 17 }).rerun, ["places"]);
  assert.deepEqual(sheet.compare({ seats: 11, paid: 7 }).reconsider, ["funding","places"]);
  assert.equal(sheet.compare({ price: 500 }).after.missing, null);
  assert.equal(worksheets.review({ ...base, price: 499 }).compare({ price: 1000 }).after.missing, 0);
  assert.equal(sheet.compare({ fixed: 5001 }).after.required, 11);
  for (const patch of [{ paid: 13 }, { fixed: -1 }, { price: 4.5 }, { scope: "elsewhere" }, { id: 1 },
    { variable: NaN }, { seats: "1" }, { approved: true }, JSON.parse('{"__proto__":{}}')])
    assert.throws(() => sheet.compare(patch));
});

test("full occupancy is a separate calculation, with a price threshold and a pivotal seat only at the boundary", () => {
  for (const [price, eight, seven, flips] of [[1000, -1000, -1500, false], [1125, 0, -625, true], [1215, 720, 5, false]]) {
    const plan = worksheets.review({ ...base, price, paid: 0, registered: 0, seats: 8 });
    const { atCapacity, before, after, rerun } = plan.compare({ seats: 7 });
    assert.deepEqual(atCapacity.before, { balance: eight, minimumPrice: 1125, fixedLimit: 5000 + eight });
    assert.deepEqual(atCapacity.after, { balance: seven, minimumPrice: 1215, fixedLimit: 5000 + seven });
    assert.equal(atCapacity.flips, flips);
    assert.equal(atCapacity.recalculated, true);
    assert.deepEqual(rerun, ["places"]);
    assert.equal(before.missing, after.missing);
    assert.equal(before.missing, before.required);
    assert.throws(() => { atCapacity.before.balance = 12; });
    const sale = plan.compare({ registered: 1, paid: 1 });
    assert.equal(sale.atCapacity.recalculated, false);
    assert.equal(sale.atCapacity.before, sale.atCapacity.after);
    assert.equal(sale.after.missing, before.required - 1);
    assert.equal(plan.compare({ seats: 0 }).atCapacity.after, null);
    assert.equal(plan.compare({ seats: 0 }).atCapacity.flips, null);
    assert.equal(plan.compare({ price: 499 }).atCapacity.after.fixedLimit, null);
    assert.equal(plan.compare({ price: 499 }).atCapacity.after.balance, -5008);
    assert.equal(plan.compare({ fixed: 0 }).atCapacity.after.minimumPrice, 500);
  }
});

test("the portable document pins the script and fonts, with no network or data storage code", () => {
  const html = readFileSync(join(dist, "worksheets.html"), "utf8");
  const scripts = [...html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  const js = scripts[0][1];
  const hash = data => createHash("sha256").update(data).digest("base64");
  assert.ok(html.includes("script-src 'sha256-" + hash(js) + "'"));
  assert.ok(html.includes("style-src 'sha256-" + hash(html.match(/<style>([\s\S]*?)<\/style>/)[1]) + "'"));
  assert.match(html, /connect-src 'none'; form-action 'none'; base-uri 'none'/);
  assert.equal((html.match(/data:font\/ttf;base64,/g) || []).length, 2);
  assert.doesNotMatch(html, /<(?:script|img|link)\b[^>]*(?:src|href)="(?:https?:|\/)/i);
  assert.doesNotMatch(js, /fetch\(|XMLHttpRequest|sendBeacon|WebSocket|localStorage|sessionStorage|indexedDB|document\.cookie|postMessage\(|eval\(|new Function\(/);
  const brand = JSON.parse(readFileSync(join(dist, "../src/brand.json"), "utf8"));
  assert.ok(html.includes(brand.mark) && html.includes(brand.footer));
});

test("a missing or altered local worksheet never launches", () => {
  const dir = mkdtempSync(join(tmpdir(), "st-worksheet-"));
  try {
    const server = join(dir, "server.mjs"), marker = join(dir, "launch.txt");
    copyFileSync(join(dist, "server.mjs"), server);
    const input = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "gate_open", arguments: { kind: "worksheet", topic_id: "order" } } }) + "\n";
    for (const file of [null, "<html>altered</html>"]) {
      if (file) writeFileSync(join(dir, "worksheets.html"), file);
      const res = spawnSync(process.execPath, [server], { cwd: dir, windowsHide: true, input, timeout: 10000, encoding: "utf8",
        env: { ...process.env, SCALED_THINKING_STATE_DIR: join(dir, "state"), SCALED_THINKING_TEST_URL_FILE: marker } });
      assert.equal(res.status, 0, res.stderr);
      const payload = JSON.parse(res.stdout).result;
      assert.equal(payload.isError, true);
      assert.match(payload.content[0].text, /worksheet_missing_or_changed/);
      assert.equal(existsSync(marker), false);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
