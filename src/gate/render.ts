import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BRAND_FOOTER_TEXT, sha256Hex } from "../store/canonical.js";
import { getAssetsRoot } from "../store/paths.js";
import type { GateSession } from "./tokens.js";

type I18nMap = Record<string, string>;

const i18nCache = new Map<string, I18nMap>();

export function loadI18n(lang: "de" | "en"): I18nMap {
  const cached = i18nCache.get(lang);
  if (cached) return cached;
  const root = getAssetsRoot();
  const preferred = join(root, "ui", "i18n", `${lang}.json`);
  const fallback = join(root, "ui", "i18n", "en.json");
  const file = existsSync(preferred) ? preferred : fallback;
  const parsed = JSON.parse(readFileSync(file, "utf8")) as I18nMap;
  i18nCache.set(lang, parsed);
  return parsed;
}

export function esc(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function brandSvg(): string {
  return `<svg class="mark" viewBox="0 0 100 100" aria-hidden="true"><path class="mk-agent" fill-rule="evenodd" d="M10 50a40 40 0 1 0 80 0a40 40 0 1 0 -80 0ZM13.203 53.147a33.65 33.65 0 1 0 67.3 0a33.65 33.65 0 1 0 -67.3 0Z"/><path class="mk-route" fill-rule="evenodd" d="M15.419 63.081a21.5 21.5 0 1 0 43 0a21.5 21.5 0 1 0 -43 0ZM18.622 66.228a15.15 15.15 0 1 0 30.3 0a15.15 15.15 0 1 0 -30.3 0Z"/><path class="mk-you" fill-rule="evenodd" d="M18.992 71.708a9.3 9.3 0 1 0 18.6 0a9.3 9.3 0 1 0 -18.6 0Z"/></svg>`;
}

function prefsForm(t: I18nMap, session: GateSession): string {
  const btn = (field: string, val: string, label: string, active: boolean) =>
    `<button class="switch-button" type="submit" name="${field}" value="${val}" aria-pressed="${active ? "true" : "false"}">${esc(label)}</button>`;
  return `<form class="prefs" method="POST" action="/prefs">
    <input type="hidden" name="gate_token" value="${esc(session.form_token)}">
    <fieldset class="switch"><legend>${esc(t.switch_speed_legend || "Speed")}</legend><div class="switch-options">
      ${btn("speed", "guided", t.speed_guided, session.speed === "guided")}
      ${btn("speed", "compact", t.speed_compact, session.speed === "compact")}
    </div></fieldset>
    <fieldset class="switch"><legend>${esc(t.switch_theme_legend || "Theme")}</legend><div class="switch-options">
      ${btn("theme", "auto", t.theme_auto, session.theme === "auto")}
      ${btn("theme", "light", t.theme_light, session.theme === "light")}
      ${btn("theme", "dark", t.theme_dark, session.theme === "dark")}
    </div></fieldset>
  </form>`;
}

function shell(
  t: I18nMap,
  theme: string,
  title: string,
  bodyHtml: string,
  controlsHtml: string,
  footActionsHtml: string
): string {
  return `<!doctype html>
<html lang="${esc(t.lang || "en")}" translate="no" data-theme="${esc(theme)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="google" content="notranslate">
  <title>${esc(title)} | ${esc(t.app_name)}</title>
  <link rel="icon" type="image/svg+xml" href="/assets/favicon.svg">
  <link rel="stylesheet" href="/assets/gate.css">
</head>
<body>
  <a class="skip-link" href="#main">${esc(t.skip_to_main || "Skip to main content")}</a>
  <div class="ink-bar" aria-hidden="true"><span class="i-you"></span><span class="i-agent"></span><span class="i-route"></span></div>
  <header class="masthead"><div class="wrap mast-inner">
    <p class="brand">${brandSvg()}<span>${esc(t.app_name)}</span></p>
    <div class="mast-controls">${controlsHtml}</div>
  </div></header>
  <div class="wrap gate-wrap">${bodyHtml}</div>
  <footer class="footbar"><div class="wrap footbar-inner">
    <div class="foot-info">
      <p><strong>${esc(t.bar_cost_label)}:</strong> ${esc(t.bar_cost_none)}</p>
      <p class="foot-note">${esc(t.bar_undo)} | ◌ ${esc(t.bar_unchecked)}</p>
      <p class="foot-brand">${brandSvg()}<span>${esc(BRAND_FOOTER_TEXT)}</span></p>
    </div>
    <div class="foot-actions">${footActionsHtml}</div>
  </div></footer>
</body>
</html>`;
}

function renderSpecSheet(t: I18nMap, session: GateSession): string {
  const isBuildTrack = session.kind === "gate_2_spec" || session.kind === "gate_3_build";
  const steps = [
    { num: "01", text: t.rail_step_register || t.gate_register_title },
    { num: "02", text: t.rail_step_challenge || t.hand_bridge_title },
    { num: "03", text: t.rail_step_brief || t.gate_brief_title },
    ...(isBuildTrack
      ? [
          { num: "04", text: t.rail_step_spec || t.gate_spec_title || t.gate_brief_title },
          { num: "05", text: t.rail_step_build || t.gate_build_title || t.gate_brief_title },
        ]
      : []),
  ];
  const stepIndex =
    session.kind === "project_register"
      ? 1
      : session.kind === "hand_bridge_import"
        ? 2
        : session.kind === "gate_1_brief"
          ? 3
          : session.kind === "gate_2_spec"
            ? 4
            : 5;
  const total = steps.length;
  const items = steps
    .map((s, idx) => {
      const pos = idx + 1;
      const cls = pos < stepIndex ? "is-done" : pos === stepIndex ? "is-current" : "is-upcoming";
      const mark = pos < stepIndex ? "✓" : pos === stepIndex ? "●" : "◌";
      return `<li class="${cls}"><span class="step-mark" aria-hidden="true">${mark}</span><span class="step-num">${s.num}</span><span class="step-text">${esc(s.text)}</span></li>`;
    })
    .join("");

  return `<aside class="spec-sheet" aria-label="${esc(t.rail_title)}">
    <div class="spec-row">
      <div class="progress-row"><span class="progress-label">${esc(t.rail_where)}</span><span class="progress-count">${stepIndex} / ${total}</span></div>
      <progress class="progress-bar" max="${total}" value="${stepIndex}"></progress>
    </div>
    <div class="spec-row">
      <h2 class="side-heading">${esc(t.rail_title)}</h2>
      <ol class="journey-list">${items}</ol>
    </div>
    <div class="spec-row">
      <ul class="legend-list">
        <li class="key-you"><span class="role-you">●</span><span>${esc(t.role_you)}</span></li>
        <li class="key-agent"><span class="role-agent">☐</span><span>${esc(t.role_agent)}</span></li>
        <li class="key-route"><span class="role-route">✓</span><span>${esc(t.role_route)}</span></li>
        <li class="key-fact"><span class="role-fact">◌</span><span>${esc(t.role_fact)}</span></li>
      </ul>
    </div>
  </aside>`;
}

export function renderGatePage(
  session: GateSession,
  errorMsg?: string
): { html: string; renderedSha256: string } {
  const t = loadI18n(session.lang);
  const titleMap: Record<string, string> = {
    project_register: t.gate_register_title,
    hand_bridge_import: t.hand_bridge_title,
    gate_1_brief: t.gate_brief_title,
    gate_2_spec: t.gate_spec_title || t.gate_brief_title,
    gate_3_build: t.gate_build_title || t.gate_brief_title,
  };
  const introMap: Record<string, string> = {
    project_register: t.gate_register_intro,
    hand_bridge_import: t.hand_bridge_intro,
    gate_1_brief: t.gate_brief_intro,
    gate_2_spec: t.gate_spec_intro || t.gate_brief_intro,
    gate_3_build: t.gate_build_intro || t.gate_brief_intro,
  };
  const title = titleMap[session.kind];
  const intro = introMap[session.kind];

  const summaryHtml = session.summary_lines.length
    ? `<section class="section"><ul class="summary-list">${session.summary_lines
        .map((line) => `<li>${esc(line)}</li>`)
        .join("")}</ul></section>`
    : "";

  const analogyHtml =
    session.speed === "guided" && session.analogy
      ? `<section class="section"><div class="roadmap-box"><span class="role role-fact">${esc(t.role_fact)}</span><p>${esc(session.analogy)}</p></div></section>`
      : "";

  const proposalHtml = session.recommendation
    ? `<div class="proposal"><span class="role role-agent">${esc(t.recommendation_label)}</span><p>${esc(session.recommendation)}</p></div>`
    : "";

  const errHtml = errorMsg
    ? `<div class="notice" role="alert"><span class="mark-problem">▲ ${esc(t.status_problem)}:</span> ${esc(errorMsg)}</div>`
    : "";

  let mainForm = "";
  let footStop = "";

  if (session.kind === "project_register") {
    mainForm = `<section class="section">
      <dl class="facts"><dt>${esc(t.gate_register_path_label)}</dt><dd><code>${esc(session.project_realpath || "")}</code></dd></dl>
      ${proposalHtml}
      <form method="POST" action="/decide">
        <input type="hidden" name="gate_token" value="${esc(session.form_token)}">
        <fieldset class="choice-group">
          <legend><span class="role role-you">${esc(t.role_you)}</span></legend>
          <div class="actions">
            <button class="button" type="submit" name="decision" value="approve">${esc(t.gate_register_approve)}</button>
            <button class="button" type="submit" name="decision" value="reject">${esc(t.gate_register_reject)}</button>
          </div>
        </fieldset>
      </form>
    </section>`;
    footStop = `<form method="POST" action="/decide"><input type="hidden" name="gate_token" value="${esc(session.form_token)}"><button class="button button-quiet button-compact" type="submit" name="decision" value="reject">${esc(t.bar_stop)}</button></form>`;
  } else if (session.kind === "hand_bridge_import") {
    mainForm = `<section class="section">
      <label class="field"><span>${esc(t.hand_bridge_export_label)}</span><textarea readonly rows="10">${esc(session.export_text || "")}</textarea></label>
      <form method="POST" action="/hand-bridge">
        <input type="hidden" name="gate_token" value="${esc(session.form_token)}">
        <label class="field"><span>${esc(t.hand_bridge_vendor_label)}</span><input type="text" name="stated_vendor" required placeholder="${esc(t.hand_bridge_vendor_placeholder || "Second AI App")}"></label>
        <label class="field"><span>${esc(t.hand_bridge_paste_label)}</span><textarea name="critique_json" rows="8" required></textarea></label>
        <div class="actions"><button class="button button-primary" type="submit">${esc(t.hand_bridge_submit)}</button></div>
      </form>
    </section>`;
    footStop = `<form method="POST" action="/decide"><input type="hidden" name="gate_token" value="${esc(session.form_token)}"><button class="button button-quiet button-compact" type="submit" name="decision" value="stop">${esc(t.bar_stop)}</button></form>`;
  } else {
    const needNote = session.open_high_findings > 0;
    mainForm = `<section class="section">
      ${proposalHtml}
      <form method="POST" action="/decide">
        <input type="hidden" name="gate_token" value="${esc(session.form_token)}">
        <fieldset class="choice-group">
          <legend><span class="role role-you">${esc(t.role_you)}</span></legend>
          <label class="choice"><input type="radio" name="decision" value="approve" required><span class="choice-text"><span class="choice-title">${esc(t.gate_brief_approve)}</span></span></label>
          <label class="choice"><input type="radio" name="decision" value="revise" required><span class="choice-text"><span class="choice-title">${esc(t.gate_brief_revise)}</span></span></label>
          <label class="choice"><input type="radio" name="decision" value="stop" required><span class="choice-text"><span class="choice-title">${esc(t.gate_brief_stop)}</span></span></label>
        </fieldset>
        <label class="field"><span>${esc(t.gate_consequence_label)}${needNote ? ` (${esc(t.open_high_findings_label || "open high findings")}: ${session.open_high_findings})` : ""}</span><textarea name="consequence_note" rows="3"></textarea></label>
        ${t.note_third_party_privacy ? `<p class="hint">${esc(t.note_third_party_privacy)}</p>` : ""}
        <div class="actions"><button class="button button-primary" type="submit">${esc(t.gate_submit || "Confirm selection")}</button></div>
      </form>
    </section>`;
    footStop = `<form method="POST" action="/decide"><input type="hidden" name="gate_token" value="${esc(session.form_token)}"><button class="button button-quiet button-compact" type="submit" name="decision" value="stop">${esc(t.bar_stop)}</button></form>`;
  }

  const layer2Html = session.detail_lines.length
    ? `<details class="bounds"${session.speed === "compact" ? " open" : ""}><summary>${esc(t.layer2_toggle)}</summary><ul class="notes">${session.detail_lines
        .map((line) => `<li>${esc(line)}</li>`)
        .join("")}</ul></details>`
    : "";

  const techLines = [
    `gate_id: ${session.gate_id}`,
    `kind: ${session.kind}`,
    session.project_ref ? `project_ref: ${session.project_ref}` : "",
    session.project_realpath ? `project_path: ${session.project_realpath}` : "",
    session.brief_sha256 ? `brief_sha256: ${session.brief_sha256}` : "",
    session.critique_sha256 ? `critique_sha256: ${session.critique_sha256}` : "",
    session.spec_sha256 ? `spec_sha256: ${session.spec_sha256}` : "",
    session.build_report_sha256 ? `build_report_sha256: ${session.build_report_sha256}` : "",
    session.build_output_sha256 ? `build_output_sha256: ${session.build_output_sha256}` : "",
    `open_high_findings: ${session.open_high_findings}`,
  ].filter(Boolean);

  const layer3Html = `<details class="tech"><summary>${esc(t.layer3_toggle)}</summary><div class="tech-body"><pre>${esc(techLines.join("\n"))}</pre></div></details>`;

  const body = `
    <div class="folio">
      <p class="folio-label">${esc(t.app_name)} <span class="folio-sep">/</span> <span class="folio-step">${esc(title)}</span></p>
      <p class="badge badge-unchecked">◌ ${esc(t.status_unchecked)}</p>
    </div>
    <div class="spread-gate">
      <main id="main" class="page">
        <h1>${esc(title)}</h1>
        <p class="lead">${esc(intro)}</p>
        ${errHtml}
        ${summaryHtml}
        ${analogyHtml}
        ${mainForm}
        ${layer2Html}
        ${layer3Html}
      </main>
      ${renderSpecSheet(t, session)}
    </div>`;

  const renderedCanonical = JSON.stringify({
    kind: session.kind,
    title,
    summary_lines: session.summary_lines,
    detail_lines: session.detail_lines,
    recommendation: session.kind !== "hand_bridge_import" && session.recommendation ? session.recommendation : null,
    analogy: session.speed === "guided" && session.analogy ? session.analogy : null,
    project_realpath: session.project_realpath || null,
    brief_sha256: session.brief_sha256 || null,
    critique_sha256: session.critique_sha256 || null,
    spec_sha256: session.spec_sha256 || null,
    build_report_sha256: session.build_report_sha256 || null,
    build_output_sha256: session.build_output_sha256 || null,
    open_high_findings: session.open_high_findings,
    export_text: session.kind === "hand_bridge_import" ? (session.export_text || null) : null,
  });

  return {
    html: shell(t, session.theme, title, body, prefsForm(t, session), footStop),
    renderedSha256: sha256Hex(renderedCanonical),
  };
}

export function renderDonePage(lang: "de" | "en", theme: string, detail?: string): string {
  const t = loadI18n(lang);
  const body = `<div class="status-page"><main id="main" class="page">
    <div class="kept"><span class="role role-route">✓ ${esc(t.status_ok)}</span><h1>${esc(t.done_title)}</h1><p>${esc(t.done_body)}</p>${detail ? `<p class="hint">${esc(detail)}</p>` : ""}</div>
  </main></div>`;
  return shell(t, theme, t.done_title, body, "", "");
}

export function renderExpiredPage(lang: "de" | "en"): string {
  const t = loadI18n(lang);
  const body = `<div class="status-page"><main id="main" class="page">
    <div class="notice"><span class="mark-problem">▲ ${esc(t.status_problem)}</span><h1>${esc(t.expired_title)}</h1><p>${esc(t.expired_body)}</p></div>
  </main></div>`;
  return shell(t, "auto", t.expired_title, body, "", "");
}
