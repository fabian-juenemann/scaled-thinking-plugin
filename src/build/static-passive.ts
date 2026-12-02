import { writeFileSync } from "node:fs";
import { brandSvg, esc } from "../gate/render.js";
import { BRAND_FOOTER_TEXT, sha256Hex } from "../store/canonical.js";
import { assertOwnedOrAbsent } from "../store/paths.js";
import type { BuildReportBody } from "./runner.js";

const RAW_HTML_OR_ACTIVE_RE = /(<\/?[a-z!][^>]*>|<\/?(?:script|iframe|form|a|meta|object|embed|svg|link|style|base)\b|\b(?:javascript|vbscript|data)\s*:|\bon[a-z]+\s*=|http-equiv)/i;

export interface StaticPassiveSection {
  heading: string;
  paragraphs?: string[];
  items?: string[];
}

export interface StaticPassiveInput {
  specSha256: string;
  title: string;
  summary: string;
  sections: StaticPassiveSection[];
  callout?: string;
  lang?: "de" | "en";
}

function checkSafeText(value: unknown, field: string, errs: string[], flags: { unsafe: boolean }): string {
  if (typeof value !== "string" || !value.trim()) {
    errs.push(`missing "${field}"`);
    return "";
  }
  const text = value.trim();
  if (RAW_HTML_OR_ACTIVE_RE.test(text)) {
    flags.unsafe = true;
    errs.push(`raw HTML, scripts, links, forms or redirects are forbidden in "${field}"`);
    return "";
  }
  return text;
}

export function renderStaticPassiveHtml(input: StaticPassiveInput): { html: string; sha256: string } {
  const errs: string[] = [];
  const flags = { unsafe: false };
  const title = checkSafeText(input.title, "title", errs, flags);
  const summary = checkSafeText(input.summary, "summary", errs, flags);
  const callout = input.callout ? checkSafeText(input.callout, "callout", errs, flags) : undefined;

  let sectionsHtml = "";
  if (!Array.isArray(input.sections) || input.sections.length === 0) {
    errs.push('sections (non-empty array of {heading, paragraphs?, items?})');
  } else {
    sectionsHtml = input.sections
      .map((sec, idx) => {
        const heading = checkSafeText(sec?.heading, `sections[${idx}].heading`, errs, flags);
        const paras = Array.isArray(sec?.paragraphs)
          ? sec.paragraphs.map((p, pi) => `<p>${esc(checkSafeText(p, `sections[${idx}].paragraphs[${pi}]`, errs, flags))}</p>`).join("")
          : "";
        const items = Array.isArray(sec?.items) && sec.items.length > 0
          ? `<ul>${sec.items.map((it, ii) => `<li>${esc(checkSafeText(it, `sections[${idx}].items[${ii}]`, errs, flags))}</li>`).join("")}</ul>`
          : "";
        return `<section><h2>${esc(heading)}</h2>${paras}${items}</section>`;
      })
      .join("\n");
  }
  if (errs.length > 0) {
    throw new Error(`${flags.unsafe ? "static_passive_unsafe_input" : "static_passive_invalid"}: ${errs.join("; ")}`);
  }

  const badge =
    input.lang === "de"
      ? "◌ Statisch geprüft, Verhalten ungeprüft (passive Vorschau ohne Skripte oder Netzwerk)"
      : "◌ Statically checked, behaviour unchecked (passive preview without scripts or network)";

  const html = `<!doctype html>
<!-- scaled-thinking:static_passive/v1 -->
<html lang="${input.lang === "de" ? "de" : "en"}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <title>${esc(title)}</title>
  <style>
    body { margin: 0 auto; max-width: 48rem; padding: 2rem 1.25rem; background: #ffffff; color: #111317; font-family: system-ui, sans-serif; font-size: 1rem; line-height: 1.6; }
    .status { margin: 0 0 1.5rem; padding: 0.75rem 1rem; border-left: 3px solid #59636e; background: #f4f5f6; color: #2e333d; font-size: 0.9375rem; }
    h1 { margin: 0 0 0.75rem; font-size: 1.875rem; line-height: 1.15; }
    h2 { margin: 1.75rem 0 0.5rem; padding-top: 1rem; border-top: 1px solid #d4d8df; font-size: 1.25rem; }
    .callout { margin: 1.5rem 0; padding: 1rem; border-left: 3px solid #0e7c7b; background: #eef7f6; }
    .st-foot { display: flex; align-items: center; gap: 0.6rem; margin-top: 2.25rem; padding-top: 0.875rem; border-top: 1px solid #d4d8df; color: #555d6b; font-size: 0.875rem; }
    .st-foot .mark { width: 1.25rem; height: 1.25rem; flex: 0 0 auto; }
    .mk-agent { fill: #2f5bea; }
    .mk-route { fill: #0e7c7b; }
    .mk-you { fill: #b51f33; }
    @media print {
      @page { margin: 14mm; }
      body { max-width: none; padding: 0; background: #ffffff; color: #000000; font-size: 13pt; line-height: 1.5; }
      h1 { font-size: 20pt; }
      h2 { font-size: 14pt; border-top-color: #000000; break-after: avoid; }
      section, .callout, .st-foot { break-inside: avoid; page-break-inside: avoid; }
      .status { background: #ffffff; color: #000000; border-left: 2pt solid #000000; font-size: 10pt; }
      .callout { background: #ffffff; border-left: 2.5pt solid #000000; }
      .st-foot { color: #000000; border-top-color: #000000; font-size: 9.5pt; }
    }
  </style>
</head>
<body>
  <p class="status">${esc(badge)}</p>
  <main>
    <h1>${esc(title)}</h1>
    <p>${esc(summary)}</p>
    ${callout ? `<div class="callout"><p>${esc(callout)}</p></div>` : ""}
    ${sectionsHtml}
  </main>
  <footer class="st-foot">${brandSvg()}<span>${esc(BRAND_FOOTER_TEXT)}</span></footer>
</body>
</html>
`;

  // Final defense-in-depth invariant check on emitted passive HTML
  if (/<script\b|<form\b|<a\b|<iframe\b|http-equiv\s*=\s*["']?refresh/i.test(html)) {
    throw new Error("static_passive_invariant_breach: forbidden active element detected");
  }

  return { html, sha256: sha256Hex(html) };
}

export function prepareStaticPassivePreview(
  input: StaticPassiveInput
): { file: "PREVIEW-PASSIVE.html"; sha256: string; html: string; report: BuildReportBody } {
  const { html, sha256 } = renderStaticPassiveHtml(input);
  return {
    file: "PREVIEW-PASSIVE.html",
    sha256,
    html,
    report: {
      spec_sha256: input.specSha256,
      mode: "static_passive",
      status: "static_checked_behavior_unchecked",
      isolation_verified: false,
      output_artifact: "PREVIEW-PASSIVE.html",
      output_sha256: sha256,
      summary: "Rendered passive static preview from allowlisted structured data. Never served on the gate origin and never auto-opened.",
    },
  };
}

export function writeStaticPassivePreview(
  projectRealpath: string,
  input: StaticPassiveInput
): { file: "PREVIEW-PASSIVE.html"; sha256: string; html: string; report: BuildReportBody } {
  const prepared = prepareStaticPassivePreview(input);
  const target = assertOwnedOrAbsent(projectRealpath, "PREVIEW-PASSIVE.html");
  writeFileSync(target, prepared.html, "utf8");
  return prepared;
}
