import { readFileSync } from "node:fs";
import { BUNDLED_RULE_IDS, getCatalogStatus, importCatalog, loadActiveGitleaks, loadOsvIndex, loadPromptGuard, osvStatus, PROMPT_GUARD_RULE_IDS } from "./catalogs.js";
import { checkDeps } from "./deps.js";
import { buildReport, loadReport, renderMarkdown, saveReport, summarize, writeReportMd, type Lang, type SecureReport } from "./report.js";
import { scanSecrets } from "./secrets.js";
import { renderPage, type UiCtx } from "./ui.js";

const REPORT_FILE = "secure/BERICHT.md";
// Closed list: only these fixed codes leave the process, never a detail, path or library message.
const ERROR_CODES = new Set(["missing_project_ref", "missing_project_dir", "missing_source_path", "unknown_secure_command", "invalid_http_method",
  "invalid_project_ref", "private_path_forbidden", "invalid_catalog_source", "unsupported_catalog_kind", "catalog_too_large", "catalog_parse_failed",
  "catalog_downgrade_refused", "osv_catalog_empty", "zip_invalid", "zip_too_large", "zip_too_many_entries", "zip_entry_too_large",
  "secure_dir_refused", "foreign_file_conflict"]);

function required(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`missing_${field}`);
  return value;
}

function safeError(error: unknown): string {
  const code = (error instanceof Error ? error.message : "").split(":")[0];
  return ERROR_CODES.has(code) ? code : "secure_tool_failed";
}

function scan(ref: string, dir: string, lang: Lang): { report: SecureReport; report_file: string | null; report_file_error?: string } {
  const cat = loadActiveGitleaks(), pg = loadPromptGuard();
  const report = buildReport(ref, cat, pg, osvStatus(), scanSecrets(dir, cat, pg), checkDeps(dir, loadOsvIndex));
  saveReport(report);
  try {
    writeReportMd(dir, renderMarkdown(report, lang));
    return { report, report_file: REPORT_FILE };
  } catch (error) {
    return { report, report_file: null, report_file_error: safeError(error) };
  }
}

// What goes to the chat: fixed fields, counts and rule ids only. No file names, paths, package names or catalog texts.
function chatResult(out: ReturnType<typeof scan>): Record<string, unknown> {
  const r = out.report, osv = r.coverage.osv;
  return {
    ok: true, report_file: out.report_file, ...(out.report_file_error ? { report_file_error: out.report_file_error } : {}), summary: summarize(r),
    catalog: { source: r.coverage.catalog.source, version: r.coverage.catalog.version, date_utc: r.coverage.catalog.date_utc, stale: r.coverage.catalog.stale },
    osv: { present: osv.present, checked: osv.checked, ...(osv.present ? { imported_at_utc: osv.imported_at_utc, stale: osv.stale } : {}) },
    classes: r.classes.map((c) => ({ kind: c.kind, rule_id: c.kind === "secret" ? (c.key === "filename-secret" || BUNDLED_RULE_IDS.has(c.key) ? c.key : "imported_rule") : c.kind === "prompt_guard" ? (PROMPT_GUARD_RULE_IDS.has(c.key) ? c.key : "imported_rule") : undefined, count: c.count })),
    hidden_classes: r.hidden_classes, unchecked_keys: r.unchecked.map((u) => u.key),
    next_step: 'Open gate_open(kind="secure", project_ref=...) to inspect masked locations locally.',
  };
}

function http(input: Record<string, unknown>, ref: string, dir: string): Record<string, unknown> {
  const ctx: UiCtx = { lang: input.lang === "de" ? "de" : "en", theme: String(input.theme || "auto"), token: String(input.form_token || "") };
  if (input.method !== "GET" && input.method !== "POST") throw new Error("invalid_http_method");
  const form = new URLSearchParams(input.method === "POST" && Array.isArray(input.form) ? input.form : []);
  const rescan = input.method === "POST" && form.get("action") === "rescan";
  let report: SecureReport | null = null;
  try { report = (!rescan && loadReport(ref)) || scan(ref, dir, ctx.lang).report; } catch { /* shown as a calm notice */ }
  if (input.method === "POST" && form.get("action") === "finish") return { done: true, module_summary: report ? summarize(report) : {} };
  return { html: renderPage(ctx, report) };
}

async function main(): Promise<unknown> {
  const cmd = process.argv[2];
  const input = JSON.parse(readFileSync(0, "utf8") || "{}") as Record<string, unknown>;
  const lang: Lang = input.lang === "de" ? "de" : "en";
  if (cmd === "catalog_import") {
    return importCatalog(required(input.source_path, "source_path"), typeof input.catalog_kind === "string" ? input.catalog_kind : undefined);
  }
  if (cmd === "status") {
    const last = typeof input.project_ref === "string" ? loadReport(input.project_ref) : null;
    return { ok: true, catalogs: getCatalogStatus(), last_report: last ? { created_at_utc: last.created_at_utc, ...summarize(last) } : null };
  }
  const ref = required(input.project_ref, "project_ref"), dir = required(input.project_dir, "project_dir");
  if (cmd === "scan") return chatResult(scan(ref, dir, lang));
  if (cmd === "http") return http(input, ref, dir);
  throw new Error("unknown_secure_command");
}

main().then(
  (out) => { process.stdout.write(JSON.stringify(out) + "\n"); },
  (error: unknown) => {
    process.stdout.write(JSON.stringify({ ok: false, error: safeError(error) }) + "\n");
    process.exitCode = 1;
  },
);
