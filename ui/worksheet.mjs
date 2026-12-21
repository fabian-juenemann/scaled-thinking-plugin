import { worksheets } from "./worksheet-calculations.mjs";
import words from "./i18n/worksheets.json" with { type: "json" };

// Capture the unfilled document, before rendering any fields or reading preferences.
const clean = "<!doctype html>\n" + document.documentElement.outerHTML;
const by = id => document.getElementById(id);
const show = (id, value) => { by(id).textContent = value; };
const sheets = ["order", "rule", "review"];
const [topic, requested, preset] = location.hash.slice(1).split("/");
const page = document.documentElement;
let view = sheets.includes(topic) ? topic : "order";
let lang = ["en", "de"].includes(requested) ? requested : navigator.language.startsWith("de") ? "de" : "en";
let speed = "coached", theme = "auto", stopped = false;
const t = (id, ...args) => words[id][lang === "de" ? 1 : 0].replace(/\{(\d+)\}/g, (_, i) => args[i]);
const symbol = (mark, label, colour) => `<span class="role role-${colour}"><span aria-hidden="true">${mark}</span> ${t(label)}</span>`;
const duration = sec => [Math.floor(sec / 3600) + " " + t("hr"), Math.floor(sec / 60) % 60 + " min", sec % 60 + " " + t("sec")]
  .filter(part => !part.startsWith("0 ")).join(" ") || "0 min";
const bags = n => n + " " + t(n === 1 ? "bag" : "bags");
const button = (key, extra = "", style = "") => `<button type="button" class="button ${style}" id="${key}" ${extra}>${t(key)}</button>`;
const heading = key => `<h2>${t(key)}</h2>`;
const hint = key => `<p class="hint">${t(key)}</p>`;
const actions = content => `<div class="actions">${content}</div>`;
const input = (id, label, { type = "numeric", limit = 32, placeholder = "" } = {}) =>
  `<input type="text" inputmode="${type}" id="${id}" aria-label="${label}" data-field maxlength="${limit}" dir="auto" placeholder="${placeholder}" autocomplete="off" spellcheck="false">`;
const field = (id, opts) => `<label class="entry"><span>${t(id)}</span>${input(id, t(id), opts)}</label>`;
const scope = () => field("scope", { type: "text", limit: 64 }) + hint("scopeHelp");
const prices = ["fixed", "price", "variable"], categories = [...prices, "paid", "registered", "seats"];
const joinKey = (id, row) => id + "-" + row;
const startRule = () => ({ scope: t("scopeExample"), required: "10", count: "paid", rows: 3,
  "registered-0": "12", "paid-0": "8", "expected-0": "2",
  "registered-1": "12", "paid-1": "10", "expected-1": "0",
  "registered-2": "18", "paid-2": "9", "expected-2": "1" });
const example = kind => kind === "order"
  ? { quantity: "30", hours: "5", minutes: "0", sample: "", setup: "30", reserve: "30", fast: "6", slow: "10", include: false }
  : kind === "rule" ? startRule()
  : { scope: t("scopeExample"), fixed: "50", price: "10", variable: "5", registered: "12", paid: "10", seats: "16", nowfixed: "60" };
let values = {}, previous = {}, editing, current, baseline, baselineKey, revision = 0;
const course = () => ({ ...example("review"), scope: t("courseName"), price: lang === "de" ? "11,25" : "11.25",
  registered: "0", paid: "0", seats: "8", nowseats: "7", nowfixed: "", course: true });
if (view === "review" && preset === "course") values.review = course();
const data = () => values[view] ??= example(view);
const touch = () => { revision++; current = null; };
function remember(coursePreview = false) {
  // Loading the example and trying its preset prices form one undoable edit.
  if (coursePreview && previous[view]?.coursePreview) return;
  previous[view] = { fields: structuredClone(data()), coursePreview };
}
function replace(value, note, coursePreview = false) {
  remember(coursePreview);
  values[view] = value;
  render();
  if (note) show("note", t(note));
}

function switcher(key, options, chosen) {
  const items = options.map(id => `<button class="switch-button" data-${key}="${id}" type="button" aria-pressed="${chosen === id}">${key === "lang" ? id.toUpperCase() : t(id)}</button>`);
  return `<fieldset class="switch"><legend>${t(key)}</legend><div class="switch-options">${items.join("")}</div></fieldset>`;
}

function orderForm() {
  return `<div class="fields triple">${field("quantity")}${field("hours")}${field("minutes")}</div>
    <div class="timing">
      <label class="entry"><span id="sampleLabel"></span>${input("sample", t("optional"), { placeholder: t("optional") })}</label>
      <div class="samples" id="samples"></div>
    </div>
    ${hint("durationHint")}
    <details class="bounds" id="assumptions"><summary>${t("timing")} <span id="times"></span></summary>
      <div class="fields">${["setup","reserve","fast","slow"].map(k => field(k)).join("")}</div>
    </details>`;
}

function ruleForm() {
  const columns = ["registered", "paid", "expected"];
  const rows = Array.from({ length: data().rows }, (_, n) =>
    `<div class="case-row"><strong>${n + 1}</strong>${columns.map(key => input(joinKey(key, n), t("case") + " " + (n + 1) + " · " + t(key))).join("")}</div>`);
  return `${scope()}<div class="fields"><label class="entry"><span>${t("count")}</span>
    <select id="count" data-field>${["paid", "registered"].map(k => `<option value="${k}">${t(k)}</option>`).join("")}</select></label>
    ${field("required")}</div>
    <h3>${t("cases")}</h3>
    <div class="case-row captions"><span></span>${columns.map(k => `<span>${t(k)}</span>`).join("")}</div>${rows.join("")}
    ${actions(button("addCase", data().rows === 20 ? "disabled" : "", "button-compact") +
      button("dropCase", data().rows === 2 ? "disabled" : "", "button-compact button-quiet"))}
    <details class="bounds" id="trial" ${data().trialOpen ? "open" : ""}><summary>${t("laterCase")}</summary>
      ${hint("sameWorkshop")}
      <div class="fields">${["registered","paid"].map(key =>
        `<label class="entry"><span>${t(key)}</span>${input("extra-" + key, t("laterCase") + " · " + t(key))}</label>`).join("")}</div>
      <p class="trial-result" role="status" id="newGap"></p>
    </details>`;
}

function reviewForm() {
  const rows = categories.map(key => {
    const controls = ["original", "now"].map(when => {
      const prefix = when === "original" ? "" : "now";
      return input(prefix + key, t(when) + " · " + t(key), {
        type: prices.includes(key) ? "decimal" : "numeric", placeholder: prefix ? t("same") : "",
      });
    });
    return `<div class="compare-row"><label for="${key}">${t(key)}</label>${controls.join("")}</div>`;
  });
  const examples = data().course ? `<fieldset class="course"><legend>${t("tryPrice")}</legend>
    ${[1000, 1125, 1215].map(price => `<button type="button" class="button button-compact" data-price="${price}">${euros(price)}</button>`).join("")}</fieldset>` : "";
  return `${scope()}${examples}<div class="compare-row captions"><span>${t("item")}</span><span>${t("original")}</span><span>${t("now")}</span></div>
    ${rows.join("")}${hint("compareHint")}${actions(button("tryCourse", "", "button-compact") +
      button("raise", "", "button-compact button-quiet") + button("clearChanges", "", "button-compact button-quiet"))}`;
}

function keepPanel() {
  if (view === "order") return `<section class="follow" id="message">
    <div>${symbol("□", "draftTitle", "agent")}<p id="draft"></p></div>
    <div><label class="check"><input type="checkbox" data-field id="include">${t("include")}</label>
    <p id="copyHint" class="hint"></p>${button("copy")}<p role="status" id="copyNote"></p></div></section>`;
  const rule = view === "rule";
  return `<section class="follow"><div>
    ${heading("fileTitle")}<p>${t(rule ? "ruleFile" : "reviewFile")}</p>
    ${actions(button(rule ? "savedRule" : "saveCurrent") + button("load") + button("remove", "", "button-quiet"))}
    <input type="file" id="import" accept=".json,application/json" hidden></div>
    ${rule ? `<div id="handover">${hint("ruleLink")}${button("applyRule")}</div>` : ""}</section>`;
}

function render(focusId) {
  touch();
  editing = undefined;
  page.lang = lang;
  page.dataset.theme = theme;
  page.dataset.speed = speed;
  document.title = t(stopped ? "cleared" : view) + " | scaled-thinking";
  show("skip", t("skip"));
  show("cost", t("cost"));
  show("boundary", t(stopped ? "clearedNote" : "boundary"));
  by("pace").innerHTML = stopped ? "" : switcher("speed", ["coached","explain","direct"], speed);
  by("prefs").innerHTML = switcher("theme", ["auto","light","dark"], theme) + switcher("lang", ["en","de"], lang);
  by("controls").innerHTML = stopped ? "" : button("undo", "", "button-compact") + button("stop", "", "button-compact");
  if (stopped) {
    by("main").innerHTML = `<h1>${t("cleared")}</h1><p>${t("clearedNote")}</p>${button("start")}`;
    by("start").focus();
    return;
  }
  const tabs = sheets.map((id, i) => `<button type="button" class="sheet-tab" data-view="${id}" aria-pressed="${view === id}"><span>0${i+1}</span> ${t(id)}</button>`).join("");
  const method = { order: "mathOrder", rule: "mathRule", review: "mathReview" }[view];
  const risk = { order: "paceRisk", rule: "ruleRisk", review: "reviewRisk" }[view];
  by("main").innerHTML = `<div class="folio"><nav aria-label="${t("nav")}">${tabs}</nav>
      <span class="local">${t("offline")}</span></div>
    <h1 tabindex="-1" id="title">${t(view + "Title")}</h1><p class="lead">${t(view + "Lead")}</p>
    <div class="spread">
      <section class="inputs"><h2>${symbol("●", "you", "you")}</h2>
        ${speed === "coached" ? `<p class="coach">${t(view + "Coach")}</p>` : ""}
        ${{order: orderForm, rule: ruleForm, review: reviewForm}[view]()}
        <div class="reset">${button("reset", "", "button-compact button-quiet")}<a href="#answer" id="jump">${t(view === "rule" ? "testResults" : "evidence")} ↓</a></div>
      </section>
      <section id="answer" tabindex="-1" class="result">
        <h2 id="evidence"></h2>
        <div id="summary" class="summary" role="status" aria-atomic="true"></div>
        <div id="detail"></div>
        <details class="bounds" ${speed === "explain" ? "open" : ""}><summary>${t("method")}</summary><p>${t(method)}</p></details>
        <p class="risk">${symbol("◌", "unchecked", "fact")} ${t(risk)}</p>
      </section>
    </div>${keepPanel()}
    <p role="status" id="note"></p>
    <div class="extras">${button("clean", "", "button-quiet button-compact")}${hint("downloadNote")}</div>`;
  for (const el of document.querySelectorAll("[data-field]")) {
    if (el.type === "checkbox") el.checked = Boolean(data()[el.id]);
    else el.value = data()[el.id] ?? "";
  }
  if (view === "order" && (data().expanded ?? speed === "explain")) by("assumptions").open = true;
  refresh();
  if (focusId) by(focusId)?.focus({ preventScroll: true });
}

let bounds = [];
function fail(key, ...ids) {
  for (const id of ids) {
    by(id)?.setAttribute("aria-invalid", "true");
    const detail = by(id)?.closest("details");
    if (detail) detail.open = true;
  }
  throw Error(key);
}

function number(id, min = 0, max = 100000) {
  const value = data()[id]?.trim();
  bounds = [min, max];
  if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) fail("invalid", id);
  return Number(value);
}

function renderResult(title, text, html) {
  by("summary").innerHTML = `<strong>${title}</strong><p>${text}</p>`;
  by("detail").innerHTML = html;
}

const facts = rows => `<dl class="facts">${rows.map(([key, val]) => `<div><dt>${key}</dt><dd>${val}</dd></div>`).join("")}</dl>`;
const table = (headings, rows) => `<table><thead><tr>${headings.map(key => `<th scope="col">${t(key)}</th>`).join("")}</tr></thead>
  <tbody>${rows.map(([first, ...others]) => `<tr><th scope="row">${first}</th>${others.map(s => `<td>${s}</td>`).join("")}</tr>`).join("")}</tbody></table>`;

function printRun(total, fit) {
  if (total > 60) return `<progress class="progress-bar" aria-label="${t("ready")}" max="${total}" value="${fit}"></progress>`;
  const bags = Array.from({ length: total }, (_, i) => {
    const ready = i < fit;
    return `<svg class="${ready ? "done" : "pending"}" viewBox="0 0 32 36" focusable="false">
      <path d="M10 12V8C10 0 22 0 22 8V12"/><path class="cloth" d="M4 10H28L30 33H2Z"/>
      <path class="tick" d="${ready ? "M10 21L14 25L22 17" : "M10 28L22 16"}"/></svg>`;
  });
  return `<div class="print-run" aria-hidden="true">${bags.join("")}</div>`;
}

function orderResult() {
  const d = data();
  const quantity = number("quantity", 1, 999);
  const size = Math.min(3, quantity);
  const sampleLabel = t("sample", bags(size));
  by("sample").setAttribute("aria-label", sampleLabel);
  show("sampleLabel", sampleLabel);
  by("samples").innerHTML = [8 * size, 9 * size, ""].map(n =>
    `<button type="button" class="button button-compact" data-time="${n}" aria-pressed="${String(n) === d.sample}">${n ? t("try") + " " + n + " min" : t("noSample")}</button>`).join("");
  const availableMinutes = number("hours", 0, 168) * 60 + number("minutes", 0, 59);
  if (availableMinutes > 10080) fail("timeError", "hours", "minutes");
  const setupMinutes = number("setup", 0, 1440), reserveMinutes = number("reserve", 0, 1440);
  const fastMinutes = number("fast", 1, 1440), slowMinutes = number("slow", 1, 1440);
  if (slowMinutes < fastMinutes) fail("speedError", "fast", "slow");
  const sampleMinutes = d.sample.trim() ? number("sample", 1, 4320) : undefined;
  show("times", " · " + setupMinutes + " + " + reserveMinutes + " min · " + fastMinutes + "–" + slowMinutes + " min");
  const r = worksheets.order({ quantity, availableMinutes, setupMinutes, reserveMinutes, fastMinutes, slowMinutes, sampleMinutes });
  const uncertain = r.status === "time_sample";
  const fit = r.status === "fits";
  const cutoff = duration(r.limitSeconds);
  const title = uncertain ? t("cutoff", cutoff, bags(size)) :
    fit ? quantity === 1 ? t("fitsOne") : t("fits", quantity) : t("short", r.fit, quantity);
  const reason = !r.productiveSeconds ? t("noTime") : uncertain ? t("timeSample") :
    r.marginSeconds === 0 ? t("exact") : r.marginSeconds > 0 ? t("spare", duration(r.marginSeconds)) : t("extra", duration(-r.marginSeconds));
  const stats = [
    [t("productive"), duration(r.productiveSeconds)],
    [t("range"), duration(r.earliestSeconds) + " – " + duration(r.latestSeconds)],
  ];
  if (!uncertain) stats.push([t("limit", bags(size)), cutoff]);
  renderResult(title, reason,
    `<figure>${printRun(quantity, r.fit)}<figcaption>${t(sampleMinutes ? "measured" : "slowEstimate")}
      <div><span class="role-route">✓ ${r.fit} ${t("ready")}</span><span class="role-fact">◌ ${r.remaining} ${t("later")}</span></div></figcaption></figure>
      ${r.outsideEstimate ? `<p>▲ ${t("outside")}</p>` : ""}${facts(stats)}`);
  by("message").hidden = false;
  by("include").disabled = r.fit === 0;
  const draft = r.fit === 0 ? "draftNone" : uncertain ? "draftTry" : fit ? "draftFull" : "draftSplit";
  const numbers = d.include && r.fit > 0;
  show("draft", t(draft + (numbers ? "N" : ""), bags(r.fit), r.remaining));
  show("copyHint", t(numbers ? "privacy" : "draftHint"));
  show("copyNote", "");
}

function ruleResult() {
  const d = data();
  const required = number("required", 1);
  const cases = Array.from({ length: d.rows }, (_, i) => {
    const [registered, paid, expected] = ["registered", "paid", "expected"].map(key => number(joinKey(key, i)));
    if (paid > registered) fail("exampleError", "registered-" + i, "paid-" + i);
    if (expected > required) fail("exampleError", "expected-" + i, "required");
    return { registered, paid, expected };
  });
  const input = { scope: d.scope.trim(), count: d.count, required, cases };
  const r = worksheets.rule(input);
  const matched = n => n === 1 ? t("oneMatch", d.rows) : t("matches", n, d.rows);
  const rows = cases.map((row, i) => [i+1, row.expected, ...["registered","paid"].map(key => {
    const n = r[key][i];
    return n === row.expected ? `<span class="role-route">✓ ${n}<span class="sr-only"> ${t("match")}</span></span>` :
      `<span>▲ ${n}<span class="sr-only"> ${t("different")}</span></span>`;
  })]);
  renderResult(matched(r.matches[d.count]), t(!r.distinct ? "noDifference" : r.passed ? "passed" : "failed"),
    table(["case", "expected", "registered", "paid"], rows) + hint("resultsLegend") +
    facts(["registered", "paid"].map(key => [t(key), matched(r.matches[key])])));
  by("savedRule").disabled = !r.passed;
  by("handover").hidden = !r.passed || d.count !== "paid" || required > 20000;
  if (r.passed) current = input;
  by("extra-paid").disabled = by("extra-registered").disabled = !r.passed;
  const counts = ["extra-registered", "extra-paid"].map(key => d[key]?.trim());
  if (!r.passed) return show("newGap", t("gapHeld"));
  if (counts.some(n => !n)) return show("newGap", t("noNewCase"));
  const [registered, paid] = counts.map(Number);
  if (counts.some(n => !/^\d+$/.test(n)) || registered > 100000 || paid > registered) {
    return show("newGap", "▲ " + t("newCaseError"));
  }
  const trial = worksheets.rule(input, { scope: input.scope, registered, paid });
  show("newGap", t("newGap") + " · " + trial.gap);
}

function amount(key) {
  const s = (data()[key] ?? "").trim();
  if (!/^\d+([.,]\d{1,2})?$/.test(s)) fail("invalidCost", key);
  const [whole, fraction = ""] = s.split(/[.,]/);
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (cents > 10000000) fail("invalidCost", key);
  return cents;
}

function euros(cents) {
  return new Intl.NumberFormat(lang === "de" ? "de-DE" : "en-IE", { style: "currency", currency: "EUR" }).format(cents / 100);
}

function fullRoom(result, original, amended) {
  const { before, after, flips } = result.atCapacity;
  const value = (plan, key) => plan?.[key] == null ? t("unavailable") : euros(plan[key]);
  const rows = ["balance", "minimumPrice", "fixedLimit"].map(key => [t(key), value(before, key), value(after, key)]);
  const onlySeats = result.changed.length === 1 && result.changed[0] === "seats";
  const ask = onlySeats && flips && !original.registered && !amended.registered;
  const example = data().course && original.seats === 8 && amended.seats === 7;
  const draft = ask ? `<div class="clarify">${symbol("□", "venueDraft", "agent")}
    <p id="draft">${example ? t("askInstructor") : t("askVenue", Math.min(original.seats, amended.seats), Math.max(original.seats, amended.seats))}</p>
    ${button("copy", "", "button-compact")}<p id="copyNote" role="status"></p></div>` : "";
  const title = !after ? "noSeats" : onlySeats && before ? flips ? "pivotal" : after.balance < 0 ? "bothShort" : "bothCover"
    : after.balance < 0 ? "fullShort" : after.balance === 0 ? "fullExact" : "fullCover";
  const text = after ? t("atFull", amended.seats, euros(after.balance)) : t("noProjection");
  if (original.seats !== amended.seats) rows.unshift([t("seats"), original.seats, amended.seats]);
  return { title: t(title), text, html: table(["item", "original", "now"], rows) + hint("planOnly") + draft };
}

function reviewResult() {
  const original = { scope: data().scope.trim() }, changes = {};
  for (const key of categories) {
    const parse = prices.includes(key) ? amount : number;
    original[key] = parse(key);
    if (data()["now" + key]?.trim()) changes[key] = parse("now" + key);
  }
  const amended = { ...original, ...changes };
  if (original.paid > original.registered) fail("invalidCost", "paid", "registered");
  if (amended.paid > amended.registered) fail("invalidCost", "nowpaid", "nowregistered");
  const key = JSON.stringify(original);
  if (key !== baselineKey) {
    baseline = worksheets.review(original);
    baselineKey = key;
  }
  const result = baseline.compare(changes);
  const { before, after, rerun, reconsider, atCapacity } = result;
  const title = after.required === null ? "blocked" : reconsider.length === 2 ? "both" :
    reconsider.includes("funding") ? "recheckFunding" : reconsider.includes("places") ? "recheckRoom" : "noChange";
  const desc = after.required === null ? t("blockedNote") : !after.missing ? t("covered") :
    after.missing === 1 ? t("needsOne") : t("needsMore", after.missing);
  const tasks = ["threshold", "funding", "places", "projection"];
  const updated = k => k === "projection" ? atCapacity.recalculated : rerun.includes(k);
  const steps = include => tasks.filter(k => updated(k) === include).map(k => t(k)).join(" · ") || t("nothing");
  const rows = [["threshold","required"], ["missing","missing"], ["places","free"]].map(([label, prop]) =>
    [t(label), before[prop] ?? t("blocked"), after[prop] ?? t("blocked")]);
  const plan = fullRoom(result, original, amended);
  const sales = table(["item", "original", "now"], rows);
  const updates = facts([[t("rerun"), steps(true)], [t("unchanged"), steps(false)]]);
  if (!original.registered && !amended.registered) {
    renderResult(plan.title, plan.text, plan.html + `<h3>${t("actualSales")}</h3>` + sales + updates);
  } else {
    renderResult(t(title), desc + (after.free < 0 ? " " + t("tooMany", -after.free) : ""),
      sales + `<details class="bounds"><summary>${t("projection")}</summary><p>${plan.title}. ${plan.text}</p>${plan.html}</details>` + updates);
  }
  by("saveCurrent").disabled = false;
  current = amended;
}

function refresh() {
  touch();
  for (const el of document.querySelectorAll("[data-price]")) el.setAttribute("aria-pressed", "false");
  by("undo").disabled = !previous[view];
  show("note", "");
  for (const node of document.querySelectorAll("[aria-invalid]")) node.removeAttribute("aria-invalid");
  try {
    ({ order: orderResult, rule: ruleResult, review: reviewResult })[view]();
    if (view === "review" && current?.price === amount("price")) {
      document.querySelector('[data-price="' + current.price + '"]')?.setAttribute("aria-pressed", "true");
    }
    by("evidence").innerHTML = view === "rule" && !current ? symbol("▲", "testResults", "fact") :
      symbol("✓", view === "rule" ? "testResults" : "evidence", "route");
  } catch (error) {
    if (error.message === "invalid_scope") by("scope").setAttribute("aria-invalid", "true");
    const id = error.message === "invalid_scope" ? "scopeError" : error.message;
    if (!Object.hasOwn(words, id)) throw error;
    by("evidence").innerHTML = symbol("◌", "unchecked", "fact");
    show("summary", "▲ " + t(id, ...bounds));
    show("detail", "");
    if (view === "order") {
      by("message").hidden = true;
      show("draft", "");
      show("times", "");
    } else {
      by(view === "rule" ? "savedRule" : "saveCurrent").disabled = true;
      if (view === "rule") {
        by("handover").hidden = true;
        by("extra-paid").disabled = by("extra-registered").disabled = true;
        show("newGap", t("gapHeld"));
      }
    }
  }
}

function download(name, source, type) {
  const link = document.createElement("a");
  link.download = name;
  link.href = URL.createObjectURL(new Blob([source], { type }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

function asFields(workshop) {
  const fields = { scope: workshop.scope };
  for (const key of categories) {
    fields[key] = prices.includes(key) ? (workshop[key] / 100).toFixed(2).replace(".", lang === "de" ? "," : ".") : String(workshop[key]);
  }
  return fields;
}

function readFile(text) {
  const file = JSON.parse(text);
  if (!file || Object.keys(file).sort().join() !== "data,format,sheet" || file.format !== "scaled-thinking/worksheet/1" ||
      file.sheet !== view || view === "order") throw Error("badFile");
  const input = file.data;
  if (view === "review") {
    worksheets.review(input);
    return asFields(input);
  }
  worksheets.rule(input);
  const loaded = { scope: input.scope, required: String(input.required), count: input.count, rows: input.cases.length };
  input.cases.forEach((row, i) => {
    for (const key of ["paid","registered","expected"]) loaded[joinKey(key, i)] = String(row[key]);
  });
  return loaded;
}

document.addEventListener("change", async event => {
  if (event.target.id !== "import") return;
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = "";
  const requested = revision;
  try {
    if (file.size > 16384) throw Error("badFile");
    const text = await file.text();
    if (revision === requested) replace(readFile(text), "opened");
  } catch {
    if (revision === requested) show("note", "▲ " + t("badFile"));
  }
});

document.addEventListener("focusout", () => { editing = undefined; });
document.addEventListener("input", event => {
  const el = event.target;
  if (!el.matches("[data-field]") || stopped) return;
  if (editing !== el.id || el.type !== "text") remember();
  editing = el.id;
  data()[el.id] = el.type === "checkbox" ? el.checked : el.value;
  const sizeChange = el.id === "quantity" && data().sample && /^\d+$/.test(el.value) &&
    Number(el.value) > 0 && Math.min(Number(el.value), 3) !== Math.min(Number(previous[view].fields.quantity), 3);
  if (sizeChange) by("sample").value = data().sample = "";
  refresh();
  if (sizeChange) show("copyNote", t("sampleSize"));
});

function clearPage() {
  stopped = true;
  previous = {};
  values = {};
  baseline = baselineKey = current = undefined;
  render();
}

document.addEventListener("click", async event => {
  const el = event.target.closest("button, a");
  if (!el || el.disabled) return;
  if (el.tagName === "A") {
    event.preventDefault();
    by(el.id === "jump" ? "answer" : "main").focus();
    return;
  }
  const { theme: mode, speed: pace, lang: locale, view: sheet, time } = el.dataset;
  if (mode || pace || locale || sheet) {
    if (!stopped && view === "order") data().expanded = pace ? pace === "explain" : by("assumptions").open;
    if (!stopped && view === "rule") data().trialOpen = by("trial").open;
    theme = mode || theme;
    speed = pace || speed;
    lang = locale || lang;
    view = sheet || view;
    render();
    if (!stopped) document.querySelector("[data-" + Object.keys(el.dataset)[0] + "][aria-pressed=true]").focus({ preventScroll: true });
    return;
  }
  if (el.id === "start") { stopped = false; render("title"); return; }
  if (stopped) return;
  if (el.id === "stop") { clearPage(); return; }
  const d = data();
  if (el.dataset.price) {
    const price = (Number(el.dataset.price) / 100).toFixed(2);
    const preview = previous[view]?.coursePreview;
    replace({ ...d, price: lang === "de" ? price.replace(".", ",") : price, nowprice: "" },
      preview ? "courseNote" : undefined, preview);
    document.querySelector('[data-price="' + el.dataset.price + '"]').focus({ preventScroll: true });
    return;
  }
  if (time !== undefined) {
    remember();
    by("sample").value = d.sample = time;
    refresh();
    document.querySelector('[data-time="' + time + '"]').focus({ preventScroll: true });
    return;
  }
  switch (el.id) {
    case "undo":
      if (previous[view]) {
        values[view] = previous[view].fields;
        delete previous[view];
        render("title");
      }
      break;
    case "reset": replace(example(view)); break;
    case "clean":
      download("scaled-thinking-worksheets.html", clean, "text/html;charset=utf-8");
      show("note", t("cleanDone"));
      break;
    case "copy": {
      const requested = revision;
      try {
        await navigator.clipboard.writeText(by("draft").textContent);
        if (revision === requested) show("copyNote", t("copied"));
      } catch {
        if (revision === requested) show("copyNote", t("copyError"));
      }
      break;
    }
    case "addCase": {
      const more = { ...d, rows: d.rows + 1 };
      for (const key of ["registered","paid","expected"]) more[joinKey(key, d.rows)] = "";
      replace(more);
      by("registered-" + d.rows).focus();
      break;
    }
    case "dropCase": {
      const fewer = { ...d, rows: d.rows - 1 };
      for (const key of ["registered","paid","expected"]) delete fewer[joinKey(key, fewer.rows)];
      replace(fewer);
      by("dropCase").focus();
      break;
    }
    case "applyRule": {
      if (!current || current.count !== "paid") break;
      const { scope, cases, required } = current;
      const { paid, registered } = cases[0];
      view = "review";
      replace(asFields({ scope, paid, registered, price: 1000, variable: 500, fixed: required * 500, seats: Math.max(16, registered) }), "transferred");
      by("title").focus();
      break;
    }
    case "tryCourse": replace(course(), "courseNote", true); by("title").focus(); break;
    case "raise": replace({ ...d, nowfixed: "60" }); break;
    case "clearChanges": replace(Object.fromEntries(Object.entries(d).filter(([id]) => !id.startsWith("now")))); break;
    case "remove":
      replace(view === "rule" ? { scope: "", rows: 2, count: "paid" } : { scope: "" }, "clearedSheet");
      break;
    case "load": by("import").click(); break;
    case "savedRule":
    case "saveCurrent":
      if (current) {
        const source = JSON.stringify({ format: "scaled-thinking/worksheet/1", sheet: view, data: current }, null, 2);
        download("scaled-thinking-" + view + ".json", source, "application/json");
        show("note", t("download"));
      }
      break;
  }
});

window.addEventListener("pagehide", clearPage);
if (window.top === window && location.protocol === "file:") render();
else show("main", t("noScript"));
