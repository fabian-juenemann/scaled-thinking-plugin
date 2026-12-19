// Standalone reader. Only a position, on request, may outlive this tab.
import labels from "./i18n/journal.json" with { type: "json" };

const byId = id => document.getElementById(id);
const source = byId("journal-data");
const book = JSON.parse(source.textContent);
const { goals, claims, works } = book;
const de = /^de\b/i.test(book.lang);
const t = key => labels[key][de ? 1 : 0];
const number = n => String(n).padStart(2, "0");
const work = id => works.find(w => w.id === id);
const claim = id => claims.find(c => c.id === id);
const hasPractice = goals.some(g => g.chapter);
const storage = "scaled-thinking/journal/" + source.dataset.revision;
const root = document.documentElement;
const main = byId("main"), prefs = byId("prefs");
const narrow = matchMedia("(max-width: 48rem)");
const pages = new Map();
document.title = book.title + " · scaled-thinking";
root.lang = de ? "de" : "en";
byId("skip").textContent = t("skip");
byId("boundary").textContent = t(hasPractice ? "boundary" : "sourcesOnly");

function node(tag, value = "", css = "") {
  const el = document.createElement(tag);
  if (css) el.className = css;
  el.textContent = value;
  return el;
}
function link(text, to, css) {
  const el = node("a", text, css);
  el.href = "#" + to;
  return el;
}
function button(label, fn, css = "button button-quiet") {
  const el = node("button", label, css);
  el.type = "button";
  el.addEventListener("click", fn);
  return el;
}
const prose = (value, css) => {
  const el = node("p", value, css);
  el.lang = book.lang;
  el.dir = "auto";
  return el;
};
const caption = (value, css = "") => node("p", value, "eyebrow " + css);
function fold(label, ...children) {
  const detail = node("details");
  detail.append(node("summary", label), ...children);
  return detail;
}
function citations(ids, title) {
  const list = node("div", "", "citations");
  if (title) list.append(node("span", title));
  for (const id of ids) list.append(link(id, "claim-" + id));
  return list;
}
function scratch(id, label) {
  const field = node("textarea");
  field.id = id;
  field.rows = 3;
  field.spellcheck = false;
  field.autocomplete = "off";
  field.maxLength = 10000;
  field.setAttribute("aria-label", t(label));
  return field;
}
function thinking(goal, n, panel) {
  const h = goal.chapter;
  const before = scratch("before-" + n, "note"), after = scratch("after-" + n, "rethink");
  before.placeholder = t("placeholder");
  const task = node("div", "", "judgement");
  task.append(caption(t("thinking"), "person"), node("h3", goal.question), before, node("p", t("private"), "fine"));
  panel.append(caption(h.fictional ? t("example") : t("case")), prose(h.scene, "scene"), task);
  const primary = claim(h.basis);
  const explanation = fold(t("why"), prose(h.explanation),
    link(t("basis") + " · " + primary.id + " / " + primary.location, "claim-" + primary.id, "passage-link"));
  const remaining = goal.claims.filter(id => id !== h.basis);
  if (remaining.length) explanation.append(citations(remaining, t("evidence")));
  const answer = fold(t("answer"));
  answer.className = "answer";
  answer.addEventListener("toggle", () => {
    if (answer.open && answer.childElementCount === 1)
      answer.append(prose(h.answer), caption(t("objection")), prose(h.objection));
  });
  const changed = fold(t("transfer"), prose(h.change), node("h3", h.transfer), prose(t("error")), after);
  changed.className = "changed";
  panel.append(explanation, answer, changed);
  const status = node("span", "", "fine");
  status.setAttribute("role", "status");
  const save = button(t("download"), () => {
    const notes = [goal.task, before.value.trim() && t("thinking") + "\n" + before.value,
      after.value.trim() && t("rethink") + "\n" + after.value].filter(Boolean).join("\n\n");
    const a = node("a");
    a.href = URL.createObjectURL(new Blob([notes], { type: "text/plain;charset=utf-8" }));
    a.download = "notes-" + goal.id + ".txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 15000);
    status.textContent = t("saved");
  });
  function edited() {
    save.disabled = !(before.value.trim() || after.value.trim());
    status.textContent = "";
  }
  for (const field of [before, after]) field.addEventListener("input", edited);
  edited();
  const tools = node("div", "", "note-tools");
  tools.append(save, status);
  panel.append(tools);
}
function casePage(g, i) {
  const panel = node("article", "", "question");
  const count = number(i + 1) + " / " + number(goals.length);
  panel.append(caption(t("cases") + "   " + count, "step"), node("h2", g.task));
  if (g.review) panel.append(prose(t("review"), "gap"));
  if (g.chapter) thinking(g, i, panel);
  else {
    panel.append(prose(g.question, "scene"));
    if (g.claims.length) panel.append(citations(g.claims, t("evidence")));
  }
  if (g.gap) panel.append(caption(t("gap")), prose(g.gap, "gap"));
  panel.append(prose(t("origin") + " · " + g.origin, "fine"));
  if (goals[i + 1]) panel.append(link(t("next") + "   →", "goal-" + goals[i + 1].id, "button button-primary"));
  else panel.append(link(t("reveal") + "   →", "index", "button button-primary"));
  return panel;
}
function reference(w) {
  const block = node("div", "", "reference");
  block.append(caption([w.id, w.version, w.role, t(w.depth)].join("  /  ")), prose(w.reference));
  return block;
}
function evidencePage(c) {
  const panel = node("article", "", "passage");
  const w = work(c.work);
  panel.append(caption([t("evidence"), c.id, c.kind].join("  /  "), "step"), node("h2", c.claim),
    caption(t("context")), prose(c.context), caption(t("passage"), "checked"),
    node("blockquote", c.quote), prose([w.version, c.location, c.locator].filter(Boolean).join("  /  "), "fine"),
    caption(t("limit"), "person"), prose(c.limit), reference(w));
  for (const k of ["related", "conflicts"]) if (c[k]?.length) panel.append(citations(c[k], t(k)));
  const used = goals.filter(g => g.claims.includes(c.id));
  if (used.length) panel.append(caption(t("used")), ...used.map(g => link(g.task, "goal-" + g.id, "used")));
  panel.append(fold(t("identity"), node("code", w.fingerprint), node("code", c.evidence_id)), link(t("index"), "index", "button button-quiet"));
  return panel;
}
function evidenceIndex() {
  const panel = node("section", "", "evidence-index");
  const finder = node("input"), list = node("div"), total = node("p", "", "fine");
  finder.id = "find";
  finder.type = "text";
  finder.autocomplete = "off";
  finder.spellcheck = false;
  const label = node("label", t("find"));
  label.htmlFor = finder.id;
  total.setAttribute("role", "status");
  function filter() {
    const terms = finder.value.trim().toLowerCase().split(/\s+/);
    const matches = (...items) => {
      const corpus = items.flatMap(Object.values).join(" ").toLowerCase();
      return terms.every(q => corpus.includes(q));
    };
    const records = claims.filter(c => matches(c, work(c.work)));
    const refs = works.filter(w => matches(w) || records.some(c => c.work === w.id));
    list.replaceChildren();
    total.textContent = t("matches") + "   " + records.length + " " + t("evidence") + "  /  " + refs.length + " " + t("works");
    for (const c of records) {
      const row = link("", "claim-" + c.id, "record");
      row.append(caption([c.id, c.work, c.location, c.kind].join("  /  ")), prose(c.claim), prose(c.limit, "fine"));
      list.append(row);
    }
    if (refs.length) list.append(node("h3", t("works")), ...refs.map(reference));
    else list.append(prose(t("none")));
  }
  finder.addEventListener("input", filter);
  filter();
  panel.append(node("h2", t("evidence")), label, finder, total, list);
  return panel;
}
function record() {
  const panel = node("article");
  panel.append(node("h2", t("record")));
  for (const key of ["decisions", "corrections", "next"]) {
    if (book[key]) panel.append(caption(t(key === "next" ? "resume" : key)), prose(book[key]));
  }
  for (const g of goals) if (g.review || g.gap)
    panel.append(link(g.task, "goal-" + g.id), prose(g.review ? t("review") : g.gap, "gap"));
  return panel;
}

let current = 0, remembered = false;
try {
  const saved = localStorage.getItem(storage);
  if (saved !== null && goals[Number(saved)]) {
    current = Number(saved);
    remembered = true;
  }
} catch { /* File storage is optional. */ }
const title = node("div", "", "issue");
title.append(caption(t(hasPractice ? "journal" : "map")), node("h1", book.title));
const spread = node("div", "", "reading");
const outline = node("nav"), panel = node("div", "", "article");
outline.id = "contents";
outline.setAttribute("aria-label", t("contents"));
panel.tabIndex = -1;
const nav = goals.map((g, i) => link(number(i + 1) + "   " + g.task, "goal-" + g.id));
const viewIndex = link(t("evidence") + "   " + claims.length, "index");
const viewLog = link(t("record"), "record");
outline.append(caption(t("contents")), ...nav, viewIndex, viewLog);
const remember = button("", () => {
  remembered = !remembered;
  savePlace();
}, "remember");
function savePlace() {
  remember.textContent = t(remembered ? "forget" : "remember");
  try {
    if (remembered) localStorage.setItem(storage, String(current));
    else localStorage.removeItem(storage);
  } catch {
    remember.textContent = t("memoryOff");
    remember.disabled = true;
  }
}
remember.textContent = t(remembered ? "forget" : "remember");
outline.append(remember);
const toggle = button("", () => displayContents(outline.hidden));
toggle.setAttribute("aria-controls", "contents");
function displayContents(visible) {
  outline.hidden = !visible;
  toggle.setAttribute("aria-expanded", String(visible));
  toggle.textContent = t(visible ? "hide" : "show");
}
narrow.addEventListener("change", () => displayContents(!narrow.matches));
displayContents(!narrow.matches);
let scale = 1;
function resize(change) {
  scale = Math.max(0, Math.min(3, scale + change));
  root.dataset.size = String(scale);
  less.disabled = scale === 0;
  more.disabled = scale === 3;
}
const less = button("A−", () => resize(-1)), more = button("A+", () => resize(1));
less.setAttribute("aria-label", t("smaller"));
more.setAttribute("aria-label", t("larger"));
prefs.append(toggle, less, more);
spread.append(outline, panel);
main.append(title, spread);
const home = () => "goal-" + goals[current].id;
const fallback = remembered || hasPractice ? home() : "index";
function show(initial = false) {
  const route = location.hash.slice(1) || fallback;
  const item = route.startsWith("claim-") && claim(route.slice(6));
  const i = goals.findIndex(g => route === "goal-" + g.id);
  if (i !== -1) {
    current = i;
    if (remembered) savePlace();
  }
  const key = item || i !== -1 || route === "index" || route === "record" ? route : home();
  if (!pages.has(key)) pages.set(key, item ? evidencePage(item) :
    key === "index" ? evidenceIndex() : key === "record" ? record() : casePage(goals[current], current));
  if (narrow.matches) displayContents(false);
  for (const a of [...nav, viewIndex, viewLog]) {
    if (a.hash.slice(1) === (item ? "index" : key)) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  const bar = node("div", "", "reader-tools");
  if (item || key === "index" || key === "record") bar.append(link("←   " + t("back"), home()));
  else bar.append(link(t("evidence") + "   " + claims.length + "   ↗", "index"));
  panel.replaceChildren(bar, pages.get(key));
  if (!initial) {
    panel.focus({ preventScroll: true });
    panel.scrollIntoView({ block: "start" });
  }
}
outline.addEventListener("click", event => {
  if (narrow.matches && event.target.closest("a")) displayContents(false);
});
window.addEventListener("hashchange", () => show());
show(true);
