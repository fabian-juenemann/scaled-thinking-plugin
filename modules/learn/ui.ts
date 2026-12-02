import type { PairedScore } from "./scoring.js";
import { buildSafeSummary, dueCards, HONESTY, type Card, type Item, type TestRun, type Topic } from "./store.js";

export interface UiCtx { lang: "de" | "en"; theme: string; token: string }

const STRINGS = {
  de: {
    skip: "Zum Inhalt springen", heading: "Lernen mit Beweis nach 7 Tagen", side: "Dein Stand", cards: "Karten", due: "Heute fällig", stage: "Schritt",
    practice_banner: "◌ Übung, kein Testbeweis", private_note: "Deine Antworten bleiben privat auf diesem Gerät. Der Chat sieht nur eine Zusammenfassung ohne Antworten.",
    cost: "Kosten: keine, alles bleibt auf diesem Gerät.",
    needs_checked_items: "Es fehlen noch geprüfte Fragenpaare. Ergänze sie im Chat und öffne diese Seite danach neu.",
    pretest_ready: "Schritt 1 von 3: ein kurzer Vortest. Er zeigt, was du heute schon weißt. Lösungen werden dabei nicht gezeigt.",
    pretest_in_progress: "Schritt 1 von 3: dein Vortest ist begonnen.",
    practice_waiting_posttest: "Schritt 2 von 3: üben. Der Nachtest öffnet sich am {date} (in etwa {hours} Stunden).",
    posttest_ready: "Schritt 3 von 3: der Nachtest ist offen. Er nutzt neue Fragen zu denselben Themen.",
    posttest_in_progress: "Schritt 3 von 3: dein Nachtest ist begonnen.",
    completed: "Fertig. Hier ist dein Vergleich von vorher und nach 7 Tagen.",
    pretest_start: "Vortest starten", pretest_continue: "Vortest fortsetzen", posttest_start: "Nachtest starten", posttest_continue: "Nachtest fortsetzen",
    submit: "Antworten abgeben", practice: "Üben", show: "Rückseite zeigen", overview: "Zur Übersicht", finish: "Fertig und zurück zum Chat",
    rate_legend: "Wie gut wusstest du es?", rate_1: "Nochmal", rate_2: "Schwer", rate_3: "Gut", rate_4: "Leicht",
    no_due: "Heute ist nichts mehr fällig. Komm morgen wieder.", pre_title: "Vortest", post_title: "Nachtest",
    test_hint: "Beantworte jede Frage so gut du kannst. Lösungen werden hier nicht gezeigt.", choose_many: "Mehrere Antworten möglich",
    drafts_heading: "Entwürfe prüfen", drafts_hint: "Diese Fragen hat die KI entworfen. Eine angesehene Frage zählt nie für einen Test, sie dient nur der Prüfung.",
    draft_open: "Entwurf {n} ansehen", draft_title: "Entwurf prüfen", draft_answer: "Richtige Antwort", draft_explanation: "Erklärung",
    draft_approve: "Freigeben", draft_reject: "Nicht freigeben", draft_approved: "Entwurf freigegeben.", draft_rejected: "Entwurf bleibt gesperrt.",
    draft_review_paused_during_test: "Während eines Tests ist das Prüfen von Entwürfen pausiert.",
    before: "Vorher", after: "Nach 7 Tagen", change: "Veränderung", points: "Punkte", pairs: "Fragenpaare",
    learned: "Gelernt: nach 7 Tagen deutlich mehr richtig als vorher.", known_before: "Schon vorher gewusst.", not_yet: "Noch nicht sicher gelernt.",
    not_retained: "Weniger behalten, als du vorher wusstest.", not_scorable: "Keine vergleichbaren Fragenpaare.",
    small_basis: "◌ Erste Orientierung (kleine Basis): weniger als 10 Fragenpaare, das Ergebnis schwankt deshalb stark.",
    small_basis_pre: "◌ Hinweis vor dem Start: Dieses Thema hat weniger als 10 geprüfte Fragenpaare. Der 7-Tage-Vergleich dient daher als erste Orientierung.",
    pretest_saved: "Vortest gespeichert. Dein Ergebnis siehst du erst nach dem Nachtest.",
    posttest_locked_168h: "Der Nachtest öffnet sich erst 7 Tage (168 Stunden) nach dem Vortest.",
    practice_locked_until_pretest: "Üben ist erst nach dem Vortest möglich.", practice_paused_during_posttest: "Während des Nachtests ist Üben pausiert.",
    posttest_no_unseen_twins: "Für den Nachtest fehlen ungesehene Zwillingsfragen.", no_topic: "Kein Lernthema gefunden. Lege es zuerst im Chat an.",
    generic: "Das hat nicht geklappt. Bitte versuche es noch einmal.",
  },
  en: {
    skip: "Skip to main content", heading: "Learning with a 7-day proof", side: "Where you are", cards: "Cards", due: "Due today", stage: "Step",
    practice_banner: "◌ Practice only, not test evidence", private_note: "Your answers stay private on this device. The chat only sees a summary without answers.",
    cost: "Cost: none, everything stays on this device.",
    needs_checked_items: "Checked question pairs are still missing. Add them in the chat, then open this page again.",
    pretest_ready: "Step 1 of 3: a short pretest. It shows what you already know today. Solutions are not shown.",
    pretest_in_progress: "Step 1 of 3: your pretest has started.",
    practice_waiting_posttest: "Step 2 of 3: practice. The posttest opens on {date} (in about {hours} hours).",
    posttest_ready: "Step 3 of 3: the posttest is open. It uses new questions on the same topics.",
    posttest_in_progress: "Step 3 of 3: your posttest has started.",
    completed: "Done. Here is your comparison of before and after 7 days.",
    pretest_start: "Start pretest", pretest_continue: "Continue pretest", posttest_start: "Start posttest", posttest_continue: "Continue posttest",
    submit: "Submit answers", practice: "Practice", show: "Show back", overview: "Back to overview", finish: "Done, back to the chat",
    rate_legend: "How well did you know it?", rate_1: "Again", rate_2: "Hard", rate_3: "Good", rate_4: "Easy",
    no_due: "Nothing else is due today. Come back tomorrow.", pre_title: "Pretest", post_title: "Posttest",
    test_hint: "Answer each question as well as you can. Solutions are not shown here.", choose_many: "Several answers possible",
    drafts_heading: "Review draft questions", drafts_hint: "The AI drafted these questions. A viewed question never counts for a test, it only serves the review.",
    draft_open: "View draft {n}", draft_title: "Review draft", draft_answer: "Correct answer", draft_explanation: "Explanation",
    draft_approve: "Approve", draft_reject: "Do not approve", draft_approved: "Draft approved.", draft_rejected: "Draft stays locked.",
    draft_review_paused_during_test: "Draft review is paused during a test.",
    before: "Before", after: "After 7 days", change: "Change", points: "points", pairs: "Question pairs",
    learned: "Learned: clearly more correct after 7 days than before.", known_before: "Already known before.", not_yet: "Not learned securely yet.",
    not_retained: "Less retained than you knew before.", not_scorable: "No comparable question pairs.",
    small_basis: "◌ Early orientation (small basis): fewer than 10 question pairs, so the result varies a lot.",
    small_basis_pre: "◌ Note before starting: this topic has fewer than 10 checked question pairs, so the 7-day comparison is an early orientation.",
    pretest_saved: "Pretest saved. You will see your result after the posttest.",
    posttest_locked_168h: "The posttest opens 7 days (168 hours) after the pretest.",
    practice_locked_until_pretest: "Practice opens after the pretest.", practice_paused_during_posttest: "Practice is paused during the posttest.",
    posttest_no_unseen_twins: "Unseen twin questions for the posttest are missing.", no_topic: "No study topic found. Create it in the chat first.",
    generic: "That did not work. Please try again.",
  },
};
type Key = keyof typeof STRINGS.en;

export function esc(raw: unknown): string {
  return String(raw ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export const noticeKey = (code: string): Key => (code in STRINGS.en ? (code as Key) : "generic");
const tr = (c: UiCtx, key: Key): string => STRINGS[c.lang][key];
const hidden = (name: string, value: string): string => `<input type="hidden" name="${esc(name)}" value="${esc(value)}">`;

function form(c: UiCtx, fields: Record<string, string>, inner: string): string {
  return `<form method="POST" action="/m/learn/action">${hidden("gate_token", c.token)}${Object.entries(fields).map(([k, v]) => hidden(k, v)).join("")}${inner}</form>`;
}
const button = (label: string, cls = "button"): string => `<button class="${cls}" type="submit">${esc(label)}</button>`;
const actionButton = (c: UiCtx, action: string, key: Key, cls?: string, extra: Record<string, string> = {}): string => form(c, { action, ...extra }, button(tr(c, key), cls));

const BRAND_SVG = `<svg class="mark" viewBox="0 0 100 100" aria-hidden="true"><path class="mk-agent" fill-rule="evenodd" d="M10 50a40 40 0 1 0 80 0a40 40 0 1 0 -80 0ZM13.203 53.147a33.65 33.65 0 1 0 67.3 0a33.65 33.65 0 1 0 -67.3 0Z"/><path class="mk-route" fill-rule="evenodd" d="M15.419 63.081a21.5 21.5 0 1 0 43 0a21.5 21.5 0 1 0 -43 0ZM18.622 66.228a15.15 15.15 0 1 0 30.3 0a15.15 15.15 0 1 0 -30.3 0Z"/><path class="mk-you" fill-rule="evenodd" d="M18.992 71.708a9.3 9.3 0 1 0 18.6 0a9.3 9.3 0 1 0 -18.6 0Z"/></svg>`;
const BRAND_LINE = "scaled-thinking · scaled-thinking.com · Competence-enhancing AI for everyone · Don't outsource your thinking. Scale it.";

function shell(c: UiCtx, title: string, main: string, aside: string): string {
  return `<!doctype html>
<html lang="${c.lang}" translate="no" data-theme="${esc(c.theme)}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="google" content="notranslate">
<title>${esc(title)} | scaled-thinking</title><link rel="icon" type="image/svg+xml" href="/assets/favicon.svg"><link rel="stylesheet" href="/assets/gate.css"></head>
<body>
<a class="skip-link" href="#main">${esc(tr(c, "skip"))}</a>
<div class="ink-bar" aria-hidden="true"><span class="i-you"></span><span class="i-agent"></span><span class="i-route"></span></div>
<header class="masthead"><div class="wrap mast-inner"><p class="brand">${BRAND_SVG}<span>scaled-thinking</span></p></div></header>
<div class="wrap gate-wrap"><div class="spread-gate"><main id="main" class="page">${main}</main>${aside}</div></div>
<footer class="footbar"><div class="wrap footbar-inner"><div class="foot-info"><p>${esc(tr(c, "cost"))}</p><p class="foot-note">${esc(tr(c, "private_note"))}</p><p class="foot-brand">${BRAND_SVG}<span>${esc(BRAND_LINE)}</span></p></div>
<div class="foot-actions">${actionButton(c, "finish", "finish", "button button-quiet button-compact")}</div></div></footer>
</body>
</html>`;
}

function sideSheet(c: UiCtx, d: Topic, nowMs: number): string {
  const s = buildSafeSummary(d, nowMs);
  return `<aside class="spec-sheet" aria-label="${esc(tr(c, "side"))}"><div class="spec-row"><h2 class="side-heading">${esc(tr(c, "side"))}</h2>
<dl class="facts"><dt>${esc(tr(c, "cards"))}</dt><dd>${esc(s.card_count)}</dd><dt>${esc(tr(c, "due"))}</dt><dd>${esc(s.due_cards)}</dd></dl></div></aside>`;
}

const honesty = (c: UiCtx, d: Topic): string => `<p class="badge badge-unchecked">${esc((d.ai_authored ? HONESTY.ai : HONESTY.file)[c.lang === "de" ? 0 : 1])}</p>`;
const noticeHtml = (c: UiCtx, code: string): string => (code ? `<div class="notice" role="status"><p>${esc(tr(c, noticeKey(code)))}</p></div>` : "");
const pct = (c: UiCtx, n: number | null): string => (n === null ? "-" : `${(Math.round(n * 10) / 10).toLocaleString(c.lang === "de" ? "de-DE" : "en-US")} %`);

function proofHtml(c: UiCtx, score: PairedScore): string {
  const gain = score.gain === null ? "-" : `${score.gain > 0 ? "+" : ""}${(Math.round(score.gain * 10) / 10).toLocaleString(c.lang === "de" ? "de-DE" : "en-US")} ${tr(c, "points")}`;
  return `<section class="section"><dl class="facts"><dt>${esc(tr(c, "before"))}</dt><dd>${esc(pct(c, score.pre))}</dd><dt>${esc(tr(c, "after"))}</dt><dd>${esc(pct(c, score.post))}</dd>
<dt>${esc(tr(c, "change"))}</dt><dd>${esc(gain)}</dd><dt>${esc(tr(c, "pairs"))}</dt><dd>${esc(score.pairs)}</dd></dl>
${score.small_basis ? `<p class="hint">${esc(tr(c, "small_basis"))}</p>` : ""}<p class="lead">${esc(tr(c, noticeKey(score.verdict)))}</p></section>`;
}

export function renderOverview(c: UiCtx, d: Topic, nowMs: number, notice: string, score: PairedScore | null): string {
  const s = buildSafeSummary(d, nowMs);
  const stage = String(s.stage) as Key;
  const unlock = s.posttest_unlock_utc ? new Date(String(s.posttest_unlock_utc)).toLocaleString(c.lang === "de" ? "de-DE" : "en-US", { dateStyle: "full", timeStyle: "short" }) : "";
  const lead = tr(c, stage).replace("{date}", unlock).replace("{hours}", String(s.hours_until_posttest ?? ""));
  const actions: string[] = [];
  if (stage === "pretest_ready" || stage === "pretest_in_progress") actions.push(actionButton(c, "pretest_start", stage === "pretest_ready" ? "pretest_start" : "pretest_continue", "button button-primary"));
  if (stage === "posttest_ready" || stage === "posttest_in_progress") actions.push(actionButton(c, "posttest_start", stage === "posttest_ready" ? "posttest_start" : "posttest_continue", "button button-primary"));
  if (s.pretest_done && stage !== "posttest_in_progress") actions.push(actionButton(c, "practice", "practice"));
  const drafts = d.items.filter((i) => i.review === "draft");
  const draftList = drafts.length && !stage.endsWith("_in_progress")
    ? `<section class="section"><h2>${esc(tr(c, "drafts_heading"))}</h2><p class="hint">${esc(tr(c, "drafts_hint"))}</p><div class="actions">${drafts.map((it, n) =>
      form(c, { action: "draft_view", item_id: it.id }, button(tr(c, "draft_open").replace("{n}", String(n + 1))))).join("")}</div></section>` : "";
  const smallPre = stage === "pretest_ready" && Number(s.checked_groups ?? 0) < 10 ? `<p class="hint">${esc(tr(c, "small_basis_pre"))}</p>` : "";
  const main = `${honesty(c, d)}<h1>${esc(d.topic.title)}</h1><p class="lead">${esc(lead)}</p>${smallPre}${noticeHtml(c, notice)}
${stage === "completed" && score ? proofHtml(c, score) : ""}<div class="actions">${actions.join("")}</div>${draftList}`;
  return shell(c, tr(c, "heading"), main, sideSheet(c, d, nowMs));
}

// Local review page for one draft: the human sees question and key here, the chat never does.
export function renderDraft(c: UiCtx, d: Topic, it: Item, nowMs: number): string {
  const a = it.answer;
  const key = it.options.length ? (a.correct || []).map((k) => it.options[k]).join(" / ")
    : it.format === "number" ? `${a.value}${a.tolerance && String(a.tolerance) !== "0" ? ` ± ${a.tolerance}` : ""}` : (a.accepted || []).join(" / ");
  const opts = it.options.length ? `<ul>${it.options.map((o) => `<li>${esc(o)}</li>`).join("")}</ul>` : "";
  const expl = it.explanation ? `<dt>${esc(tr(c, "draft_explanation"))}</dt><dd>${esc(it.explanation)}</dd>` : "";
  const decide = (v: string, k: Key, cls: string): string => `<button class="${cls}" type="submit" name="decision" value="${v}">${esc(tr(c, k))}</button>`;
  const main = `${honesty(c, d)}<h1>${esc(tr(c, "draft_title"))}</h1><section class="section"><p class="lead">${esc(it.prompt)}</p>${opts}
<dl class="facts"><dt>${esc(tr(c, "draft_answer"))}</dt><dd>${esc(key)}</dd>${expl}</dl></section>
${form(c, { action: "draft_approve", item_id: it.id }, `<div class="actions">${decide("approve", "draft_approve", "button button-primary")}${decide("reject", "draft_reject", "button")}</div>`)}
<div class="actions">${actionButton(c, "view", "overview")}</div>`;
  return shell(c, tr(c, "draft_title"), main, sideSheet(c, d, nowMs));
}

function question(c: UiCtx, d: Topic, a: TestRun["items"][number], n: number): string {
  const it = d.items.find((i) => i.id === a.item_id);
  if (!it) return "";
  const name = `r_${n}`;
  if (it.format === "short_exact" || it.format === "number") {
    return `<label class="field"><span>${n + 1}. ${esc(it.prompt)}</span><input type="text" name="${name}" autocomplete="off" maxlength="300"${it.format === "number" ? ' inputmode="decimal"' : ""}></label>`;
  }
  const type = it.format === "multiple_choice" ? "checkbox" : "radio";
  const opts = a.order.map((orig, k) => `<label class="choice"><input type="${type}" name="${name}" value="${k}"><span class="choice-text"><span class="choice-title">${esc(it.options[orig])}</span></span></label>`).join("");
  const many = it.format === "multiple_choice" ? ` <span class="hint">(${esc(tr(c, "choose_many"))})</span>` : "";
  return `<fieldset class="choice-group"><legend>${n + 1}. ${esc(it.prompt)}${many}</legend>${opts}</fieldset>`;
}

// Test pages show prompts and shuffled options only: no answer keys, no solutions, no explanations.
export function renderTest(c: UiCtx, d: Topic, which: "pre" | "post", nowMs: number): string {
  const run = which === "pre" ? d.pretest : d.posttest;
  const title = tr(c, which === "pre" ? "pre_title" : "post_title");
  const body = (run?.items || []).map((a, n) => question(c, d, a, n)).join("");
  const main = `${honesty(c, d)}<h1>${esc(title)}</h1><p class="lead">${esc(tr(c, "test_hint"))}</p>
${form(c, { action: which === "pre" ? "pretest_submit" : "posttest_submit" }, `<section class="section">${body}</section><div class="actions">${button(tr(c, "submit"), "button button-primary")}</div>`)}`;
  return shell(c, title, main, sideSheet(c, d, nowMs));
}

export function renderPractice(c: UiCtx, d: Topic, nowMs: number, shown: Card | null, notice = ""): string {
  const card = shown ?? dueCards(d, nowMs)[0] ?? null;
  let inner = `<p class="lead">${esc(tr(c, "no_due"))}</p>`;
  if (card) {
    const back = shown ? `<p>${esc(card.back)}</p>` : "";
    const rate = ([1, 2, 3, 4] as const).map((r) => `<button class="button" type="submit" name="rating" value="${r}">${esc(tr(c, `rate_${r}` as Key))}</button>`).join("");
    const next = shown
      ? form(c, { action: "practice_rate", card_id: card.id }, `<fieldset class="choice-group"><legend>${esc(tr(c, "rate_legend"))}</legend><div class="actions">${rate}</div></fieldset>`)
      : actionButton(c, "practice_show", "show", "button button-primary", { card_id: card.id });
    inner = `<section class="section"><div class="roadmap-box"><p class="lead">${esc(card.front)}</p>${back}</div></section>${next}`;
  }
  const main = `<p class="badge badge-unchecked">${esc(tr(c, "practice_banner"))}</p>${honesty(c, d)}<h1>${esc(tr(c, "practice"))}</h1>${noticeHtml(c, notice)}
${inner}<div class="actions">${actionButton(c, "view", "overview")}</div>`;
  return shell(c, tr(c, "practice"), main, sideSheet(c, d, nowMs));
}

export function renderNotice(c: UiCtx, code: string): string {
  return shell(c, tr(c, "heading"), `<h1>${esc(tr(c, "heading"))}</h1>${noticeHtml(c, code)}`, "");
}
