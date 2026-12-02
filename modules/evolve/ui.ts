import type { diffStates } from "./diff.js";
import type { listStates } from "./store.js";

export interface UiCtx { lang: "de" | "en"; theme: string; token: string }
type Timeline = ReturnType<typeof listStates>;
type Diff = ReturnType<typeof diffStates>;
const COPY = {
  de: {
    title: "Projektverlauf", skip: "Zum Inhalt springen", overview: "Übersicht", finish: "Fertig und zurück zum Chat",
    state: "Stand", states: "Gespeicherte Stände", current: "Aktueller Stand", rescue: "Rettungspunkt", snapshot: "Gespeichert", rollback: "Wiederhergestellt",
    restore: "Diesen Stand wiederherstellen", compare: "Vorher und nachher ansehen", compareCurrent: "Mit den aktuellen Dateien vergleichen",
    diff: "Vorher und nachher", empty: "Es gibt noch keinen gespeicherten Stand.", unchanged: "Die Dateien sind gleich.",
    binary: "Für diese Datei gibt es keine Textansicht.", too_large: "Diese Datei ist zu groß für die Textansicht.", too_complex: "Diese Änderungen sind zu umfangreich für die Textansicht.",
    truncated: "Die Ansicht zeigt einen Ausschnitt.", unsaved: "Seit dem letzten Speichern wurden Dateien geändert.",
    keptExtra: "Zusätzliche eigene Dateien, die nicht zu diesem Stand gehörten, wurden bewusst behalten. Dein Agent kann sie im Chat als neuen Stand speichern.",
    limitExceeded: "Eine Datei im Ordner app ist größer als 2 MB oder es sind zu viele Dateien vorhanden. Verschiebe große Dateien aus app heraus und lade die Seite neu.",
    fallback: "Es gibt keine speicherbaren Projektdateien. Hier findest du Sicherungen der Projektdokumente.",
    undo: "Sicherung", noUndo: "Es gibt noch keine Sicherung der Projektdokumente.",
    restored: "Der gewählte Stand wurde wiederhergestellt.", undoRestored: "Die Projektdokumente wurden wiederhergestellt.",
    failed: "Die Wiederherstellung wurde abgebrochen.", incomplete: "Die Wiederherstellung ist unvollständig. Prüfe die Dateien vor dem Weiterarbeiten.",
    rescueSaved: "Ein Rettungspunkt enthält die Dateien von vor der Wiederherstellung.", error: "Der Vorgang konnte nicht abgeschlossen werden.",
    unavailable: "Dieser Projektordner kann hier nicht verwendet werden.", tech: "Technische Details", id: "Kennung", hashes: "Dateiprüfsummen", chain: "Prüfung der Projektentscheidungen",
    chainOk: "Bestanden", chainTimelineOnly: "Verlauf geprüft (kein Steckbrief in diesem Ordner)", chainFailed: "Offen oder fehlgeschlagen",
    skipped: (n: number) => n === 1 ? "1 geschützte oder ausgeschlossene Datei wurde übersprungen." : `${n} geschützte oder ausgeschlossene Dateien wurden übersprungen.`,
  },
  en: {
    title: "Project timeline", skip: "Skip to main content", overview: "Overview", finish: "Done, back to the chat",
    state: "State", states: "Saved states", current: "Current state", rescue: "Rescue point", snapshot: "Saved", rollback: "Restored",
    restore: "Restore this state", compare: "View before and after", compareCurrent: "Compare with current files",
    diff: "Before and after", empty: "There are no saved states yet.", unchanged: "The files are the same.",
    binary: "A text view is unavailable for this file.", too_large: "This file is too large for the text view.", too_complex: "These changes are too extensive for the text view.",
    truncated: "This view shows an excerpt.", unsaved: "Files have changed since the last save.",
    keptExtra: "Extra files that were not part of this state were intentionally kept. Your agent can save them as a new state in chat.",
    limitExceeded: "A file in the app folder exceeds 2 MB or the project limit was reached. Move large files out of app and reload this page.",
    fallback: "There are no project files to save. You can find backups of the project documents here.",
    undo: "Backup", noUndo: "There are no backups of the project documents yet.",
    restored: "The selected state was restored.", undoRestored: "The project documents were restored.",
    failed: "The restore was stopped.", incomplete: "The restore is incomplete. Check your files before continuing.",
    rescueSaved: "A rescue point holds your files from before the restore.", error: "The action could not be completed.",
    unavailable: "This project folder is unavailable here.", tech: "Technical details", id: "ID", hashes: "File checksums", chain: "Project decision check",
    chainOk: "Passed", chainTimelineOnly: "Timeline verified (no brief in this folder)", chainFailed: "Pending or failed",
    skipped: (n: number) => n === 1 ? "1 protected or excluded file was skipped." : `${n} protected or excluded files were skipped.`,
  },
};

const esc = (value: unknown): string => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] ?? ch));
const BRAND_SVG = `<svg class="mark" viewBox="0 0 100 100" aria-hidden="true"><path class="mk-agent" fill-rule="evenodd" d="M10 50a40 40 0 1 0 80 0a40 40 0 1 0 -80 0ZM13.203 53.147a33.65 33.65 0 1 0 67.3 0a33.65 33.65 0 1 0 -67.3 0Z"/><path class="mk-route" fill-rule="evenodd" d="M15.419 63.081a21.5 21.5 0 1 0 43 0a21.5 21.5 0 1 0 -43 0ZM18.622 66.228a15.15 15.15 0 1 0 30.3 0a15.15 15.15 0 1 0 -30.3 0Z"/><path class="mk-you" fill-rule="evenodd" d="M18.992 71.708a9.3 9.3 0 1 0 18.6 0a9.3 9.3 0 1 0 -18.6 0Z"/></svg>`;
const BRAND_LINE = "scaled-thinking · scaled-thinking.com · Competence-enhancing AI for everyone · Don't outsource your thinking. Scale it.";
const date = (ctx: UiCtx, value: string): string => new Date(value).toLocaleString(ctx.lang === "de" ? "de-DE" : "en-US", { dateStyle: "medium", timeStyle: "short" });
const time = (ctx: UiCtx, value: string): string => `<time datetime="${esc(value)}">${esc(date(ctx, value))}</time>`;

function button(c: UiCtx, action: string, label: string, fields: Record<string, string> = {}, cls = "button"): string {
  const hidden = Object.entries({ gate_token: c.token, action, ...fields }).map(([name, value]) => `<input type="hidden" name="${esc(name)}" value="${esc(value)}">`).join("");
  return `<form method="POST" action="/m/evolve/action">${hidden}<button class="${cls}" type="submit">${esc(label)}</button></form>`;
}

export function renderTimeline(c: UiCtx, timeline: Timeline | undefined, opts: {
  diff?: Diff; notice?: "restored" | "undoRestored" | "failed" | "incomplete" | "error" | "unavailable" | "limitExceeded"; rescued?: boolean; chainOk?: boolean; chainState?: "ok" | "timeline_only" | "failed";
} = {}): string {
  const t = COPY[c.lang], states = timeline?.states ?? [];
  const notices = opts.notice ? `<div class="notice" role="status"><p>${t[opts.notice]}</p>${opts.rescued ? `<p>${t.rescueSaved}</p>` : ""}</div>` : "";
  const skipped = timeline?.skipped_count ? `<p class="hint">${t.skipped(timeline.skipped_count)}</p>` : "";
  const fallback = timeline?.mode === "undo_fallback" ? renderUndo(c, timeline.undo_snapshots) : "";
  const unsavedLine = timeline?.has_unsaved_edits ? `<p class="lead">${opts.notice === "restored" ? t.keptExtra : t.unsaved}</p>` : "";
  const main = opts.diff ? renderDiff(c, opts.diff) : `${unsavedLine}${skipped}${fallback}${states.map((state, i) => {
    const fields = { state_id: state.id };
    const heading = `${t.state} ${state.seq}${state.label ? ` · ${esc(state.label)}` : ""}`;
    const status = [i === 0 ? t.current : "", i !== 0 || state.kind !== "snapshot" ? t[state.kind] : ""].filter(Boolean);
    return `<section class="section"><h2>${heading}</h2><p>${time(c, state.created_at_utc)}</p>
${status.map((label) => `<span class="badge">${label}</span>`).join(" ")}
<div class="actions">${button(c, "rollback", t.restore, fields)}${button(c, "diff", t.compare, { ...fields, compare_to: "previous" })}
${i === 0 && timeline?.has_unsaved_edits ? button(c, "diff", t.compareCurrent, { ...fields, compare_to: "current" }) : ""}</div>
<details class="tech"><summary>${t.tech}</summary><dl class="facts"><dt>${t.id}</dt><dd>${esc(state.id)}</dd><dt>${t.hashes}</dt><dd>${esc(state.hashes.join(", ") || "-")}</dd></dl></details></section>`;
  }).join("")}${timeline && !states.length && !fallback ? `<p>${t.empty}</p>` : ""}`;
  const chainLabel = opts.chainState === "timeline_only" ? t.chainTimelineOnly : (opts.chainState === "ok" || opts.chainOk) ? t.chainOk : t.chainFailed;
  const chain = opts.chainState === undefined && opts.chainOk === undefined ? "" : `<details class="tech"><summary>${t.tech}</summary><p>${t.chain} · ${chainLabel}</p></details>`;
  return `<!doctype html>
<html lang="${c.lang}" translate="no" data-theme="${esc(c.theme)}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${t.title} | scaled-thinking</title>
<link rel="icon" type="image/svg+xml" href="/assets/favicon.svg"><link rel="stylesheet" href="/assets/gate.css"></head>
<body><a class="skip-link" href="#main">${t.skip}</a>
<div class="ink-bar" aria-hidden="true"><span class="i-you"></span><span class="i-agent"></span><span class="i-route"></span></div>
<header class="masthead"><div class="wrap mast-inner"><p class="brand">${BRAND_SVG}<span>scaled-thinking</span></p></div></header>
<div class="wrap gate-wrap"><div class="spread-gate"><main id="main" class="page"><h1>${opts.diff ? t.diff : t.title}</h1>${notices}${main}</main>
<aside class="spec-sheet" aria-label="${t.overview}"><div class="spec-row"><h2 class="side-heading">${t.overview}</h2>
<dl class="facts"><dt>${t.states}</dt><dd>${states.length}</dd></dl>${chain}</div></aside></div></div>
<footer class="footbar"><div class="wrap footbar-inner"><div class="foot-info"><p class="foot-brand">${BRAND_SVG}<span>${esc(BRAND_LINE)}</span></p></div><div class="foot-actions">${button(c, "finish", t.finish, {}, "button button-quiet button-compact")}</div></div></footer></body></html>`;
}

function renderUndo(c: UiCtx, snapshots: Timeline["undo_snapshots"]): string {
  const t = COPY[c.lang];
  if (!snapshots.length) return `<p>${t.fallback}</p><p>${t.noUndo}</p>`;
  const latestId = snapshots.at(-1)!.id;
  return `<section class="section"><p>${t.fallback}</p><ul class="notes">${snapshots.slice().reverse().map((snapshot) => {
    const label = snapshot.reason === "evolve_undo_rescue" ? t.rescue : t.undo;
    return `<li>${label} · ${time(c, snapshot.ts)}
${button(c, "undo_restore", t.restore, { snapshot_id: snapshot.id, expected_head: latestId })}</li>`;
  }).join("")}</ul></section>`;
}

function renderDiff(c: UiCtx, diff: Diff): string {
  const t = COPY[c.lang];
  const body = diff.files.map((file) => {
    const patch = file.patch?.split("\n").map((line) => {
      const cls = line.startsWith("@@") ? " diff-hunk" : line[0] === "+" ? " diff-add" : line[0] === "-" ? " diff-del" : "";
      return `<div class="diff-line${cls}">${esc(line)}</div>`;
    }).join("");
    const note = file.status === "binary" ? t.binary : file.status === "too_large" ? t.too_large : file.status === "too_complex" ? t.too_complex : "";
    return `<section class="section"><h2>${esc(file.path)}</h2>${note ? `<p>${note}</p>` : ""}${patch ? `<div class="diff-block">${patch}</div>` : ""}</section>`;
  }).join("");
  return `${diff.truncated ? `<p class="hint">${t.truncated}</p>` : ""}${body || `<p>${t.unchanged}</p>`}<div class="actions">${button(c, "view", t.overview)}</div>`;
}
