import { classText, COPY, facts, scannedAt, uncheckedLines, type Lang, type SecureReport } from "./report.js";

export interface UiCtx { lang: Lang; theme: string; token: string }

const esc = (value: unknown): string => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] ?? ch));
const BRAND_SVG = `<svg class="mark" viewBox="0 0 100 100" aria-hidden="true"><path class="mk-agent" fill-rule="evenodd" d="M10 50a40 40 0 1 0 80 0a40 40 0 1 0 -80 0ZM13.203 53.147a33.65 33.65 0 1 0 67.3 0a33.65 33.65 0 1 0 -67.3 0Z"/><path class="mk-route" fill-rule="evenodd" d="M15.419 63.081a21.5 21.5 0 1 0 43 0a21.5 21.5 0 1 0 -43 0ZM18.622 66.228a15.15 15.15 0 1 0 30.3 0a15.15 15.15 0 1 0 -30.3 0Z"/><path class="mk-you" fill-rule="evenodd" d="M18.992 71.708a9.3 9.3 0 1 0 18.6 0a9.3 9.3 0 1 0 -18.6 0Z"/></svg>`;
const BRAND_LINE = "scaled-thinking · scaled-thinking.com · Competence-enhancing AI for everyone · Don't outsource your thinking. Scale it.";
const dl = (rows: [string, string][]): string => `<dl class="facts">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`;

function renderClasses(c: UiCtx, r: SecureReport): string {
  const t = COPY[c.lang];
  if (!r.classes.length) return `<p>${esc(t.none)}</p>`;
  const block = (cls: SecureReport["classes"][number], tag: "h3" | "h4"): string => {
    const k = classText(cls, c.lang);
    const more = cls.count > cls.samples.length ? `<li>${esc(t.more(cls.count - cls.samples.length))}</li>` : "";
    return `<section class="section"><${tag}>${esc(k.title)} <span class="badge">${cls.count}</span></${tag}><p>${esc(k.impact)}</p>
${cls.detail ? `<p class="hint">${esc(t.rule)}: ${esc(cls.detail)}</p>` : ""}<ul class="notes">${cls.samples.map((s) => `<li><code>${esc(s)}</code></li>`).join("")}${more}</ul>
<p>${esc(t.options)}:</p><ol>${k.options.map((o) => `<li>${esc(o)}</li>`).join("")}</ol><p>${esc(t.recheck)}: ${esc(k.check)}</p></section>`;
  };
  const primary = r.classes.filter((cls) => cls.kind !== "prompt_guard");
  const pg = r.classes.filter((cls) => cls.kind === "prompt_guard");
  const pgHtml = pg.length ? `<section class="section"><h3>${esc(t.pgHeading)}</h3><p class="hint">${esc(t.pgNote)}</p>${pg.map((cls) => block(cls, "h4")).join("")}</section>` : "";
  return primary.map((cls) => block(cls, "h3")).join("") + pgHtml + (r.hidden_classes ? `<p class="hint">${esc(t.hidden(r.hidden_classes))}</p>` : "");
}

export function renderPage(c: UiCtx, r: SecureReport | null): string {
  const t = COPY[c.lang];
  const main = r ? `<p class="lead">${esc(t.intro)}</p>
<section class="section"><h2>${esc(t.h1)}</h2>${dl(facts(r, c.lang))}
<h3>${esc(t.unchecked)}</h3><ul class="notes">${uncheckedLines(r, c.lang).map((l) => `<li>◌ ${esc(l)}</li>`).join("")}</ul></section>
<section class="section"><h2>${esc(t.h2)}</h2><p>${esc(t.total)}: ${r.total_hits} · ${esc(t.classes)}: ${r.total_classes}</p>${renderClasses(c, r)}</section>
<section class="section"><h2>${esc(t.h3)}</h2><p>${esc(t.after)}</p></section>` : `<div class="notice" role="status"><p>${esc(t.error)}</p></div>`;
  const when = r ? `<p class="hint">${esc(t.scanned)}: <time datetime="${esc(r.created_at_utc)}">${esc(scannedAt(r))}</time></p>` : "";
  const button = (action: string, label: string): string => `<form method="POST" action="/m/secure/action">
<input type="hidden" name="gate_token" value="${esc(c.token)}"><input type="hidden" name="action" value="${action}">
<button class="button button-quiet button-compact" type="submit">${esc(label)}</button></form>`;
  const side = r ? dl([
    [t.scanned, scannedAt(r)], [t.total, String(r.total_hits)], [t.classes, String(r.total_classes)],
    [t.rules, `${r.coverage.rules_active}/${r.coverage.rules_total}`],
    ...(r.coverage.prompt_rules_total ? [[t.promptRules, `${r.coverage.prompt_rules_active ?? 0}/${r.coverage.prompt_rules_total}`] as [string, string]] : []),
    [t.unchecked, String(r.unchecked.length)],
  ]) : "";
  return `<!doctype html>
<html lang="${c.lang}" translate="no" data-theme="${esc(c.theme)}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(t.title)} | scaled-thinking</title>
<link rel="icon" type="image/svg+xml" href="/assets/favicon.svg"><link rel="stylesheet" href="/assets/gate.css"></head>
<body><a class="skip-link" href="#main">${esc(t.skip)}</a>
<div class="ink-bar" aria-hidden="true"><span class="i-you"></span><span class="i-agent"></span><span class="i-route"></span></div>
<header class="masthead"><div class="wrap mast-inner"><p class="brand">${BRAND_SVG}<span>scaled-thinking</span></p></div></header>
<div class="wrap gate-wrap"><div class="spread-gate"><main id="main" class="page"><h1>${esc(t.title)}</h1>${when}${main}</main>
<aside class="spec-sheet" aria-label="${esc(t.overview)}"><div class="spec-row"><h2 class="side-heading">${esc(t.overview)}</h2>${side}</div></aside></div></div>
<footer class="footbar"><div class="wrap footbar-inner"><div class="foot-info"><p class="foot-brand">${BRAND_SVG}<span>${esc(BRAND_LINE)}</span></p></div><div class="foot-actions">${button("rescan", t.rescan)}${button("finish", t.finish)}</div></div></footer></body></html>`;
}
