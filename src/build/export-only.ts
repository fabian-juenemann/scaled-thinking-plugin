import { writeFileSync } from "node:fs";
import { extname } from "node:path";
import { BRAND_MD_FOOTER, sha256Hex } from "../store/canonical.js";
import { assertOwnedOrAbsent } from "../store/paths.js";
import type { BuildReportBody } from "./runner.js";

const ALLOWED_EXPORT_FILES = new Set(["BUILD-EXPORT.md", "BUILD-EXPORT.txt"]);
const NON_DEV_GUIDANCE =
  "No verified container runtime was available, so this bundle was exported as inert text and not executed. For safe testing, add a container runtime (Docker or Podman) or share this file with someone who can review code. Do not run unverified code directly on your main computer.";

export interface ExportFileEntry {
  path: string;
  content: string;
}

export interface ExportOnlyInput {
  specSha256: string;
  title: string;
  blueprint: string;
  files: ExportFileEntry[];
  testCommand: string;
  outputFilename?: string;
}

export function assertNoExportPromotion(report: Partial<BuildReportBody>): void {
  if (report.mode === "export_only") {
    if (report.status !== "export_only_unchecked" || report.isolation_verified === true) {
      throw new Error("export_promotion_forbidden: export_only bundles can never promote gate or test status");
    }
  }
}

function safeMarkdownFence(content: string): string {
  const matches = content.match(/`{3,}/g) || [];
  const maxLen = matches.reduce((m, s) => Math.max(m, s.length), 2);
  return "`".repeat(maxLen + 1);
}

function safeInlineCode(raw: string): string {
  const clean = raw.replace(/[\r\n]+/g, " ").trim();
  const runs = clean.match(/`+/g) || [];
  const maxTicks = runs.reduce((m, s) => Math.max(m, s.length), 0);
  const delim = "`".repeat(maxTicks + 1);
  const pad = clean.startsWith("`") || clean.endsWith("`") || clean.startsWith(" ") || clean.endsWith(" ") ? " " : "";
  return `${delim}${pad}${clean}${pad}${delim}`;
}

export function renderExportOnlyBundle(input: ExportOnlyInput): {
  file: string;
  text: string;
  sha256: string;
  status_promoted: false;
  report: BuildReportBody;
} {
  const rawOut = input.outputFilename;
  const filename = rawOut === undefined ? "BUILD-EXPORT.md" : typeof rawOut === "string" ? rawOut : "";
  const ext = filename ? extname(filename).toLowerCase() : "";
  const unsafeFilename = (rawOut !== undefined && typeof rawOut !== "string") || !ALLOWED_EXPORT_FILES.has(filename) || (ext !== ".md" && ext !== ".txt");
  const errs: string[] = [];
  if (unsafeFilename) errs.push(`"${String(rawOut ?? "")}" forbidden; only BUILD-EXPORT.md or BUILD-EXPORT.txt allowed`);
  if (typeof input.title !== "string" || !input.title.trim()) errs.push('missing "title"');
  if (typeof input.blueprint !== "string" || !input.blueprint.trim()) errs.push('missing "blueprint"');
  if (typeof input.testCommand !== "string" || !input.testCommand.trim()) errs.push('missing "testCommand"');
  if (!Array.isArray(input.files) || input.files.length === 0) errs.push('files (non-empty array of {path, content})');
  else input.files.forEach((f, i) => { if (!f || typeof f !== "object" || typeof f.path !== "string" || !f.path.trim() || typeof f.content !== "string") errs.push(`files[${i}] needs {path, content}`); });
  if (errs.length > 0) throw new Error(`${unsafeFilename ? "unsafe_export_filename" : "invalid_export_only"}: ${errs.join("; ")}`);

  const blueprint = input.blueprint.trim();
  const bpFence = safeMarkdownFence(blueprint);
  const parts = [
    `# Inert Build Export: ${safeInlineCode(input.title)}`,
    "",
    "> Status: `export_only_unchecked` (not executed, not verified in a container).",
    `> Guidance: ${NON_DEV_GUIDANCE}`,
    "> Agent boundary: A local shell agent must not execute this exported code without explicit human consent.",
    "",
    `- Spec SHA-256: ${safeInlineCode(input.specSha256)}`,
    "",
    "## Blueprint",
    `${bpFence}text`,
    blueprint,
    bpFence,
    "",
    "## Proposed Code (Inert Text Only, Zero Loose Executable Files)",
    "",
  ];

  for (const f of input.files) {
    const safeFence = safeMarkdownFence(f.content);
    parts.push(`### File: ${safeInlineCode(f.path)}`, `${safeFence}text`, f.content, safeFence, "");
  }

  const cmdFence = safeMarkdownFence(input.testCommand.trim());
  parts.push(
    "## Suggested Test Command (Run Inside Container Only)",
    `${cmdFence}text`,
    input.testCommand.trim(),
    cmdFence,
    BRAND_MD_FOOTER,
    "",
    "<!-- scaled-thinking:export_only/v1 -->",
    ""
  );
  const bundleText = parts.join("\n");
  const sha256 = sha256Hex(bundleText);

  const report: BuildReportBody = {
    spec_sha256: input.specSha256,
    mode: "export_only",
    status: "export_only_unchecked",
    isolation_verified: false,
    output_artifact: filename,
    output_sha256: sha256,
    summary: "Exported blueprint, proposed code and test command as a single inert text bundle without executing code.",
    non_developer_guidance: NON_DEV_GUIDANCE,
  };

  return { file: filename, text: bundleText, sha256, status_promoted: false, report };
}

export function createExportOnlyBundle(
  projectRealpath: string,
  input: ExportOnlyInput
): {
  file: string;
  sha256: string;
  status_promoted: false;
  report: BuildReportBody;
} {
  const rendered = renderExportOnlyBundle(input);
  const target = assertOwnedOrAbsent(projectRealpath, rendered.file);
  writeFileSync(target, rendered.text, "utf8");
  return {
    file: rendered.file,
    sha256: rendered.sha256,
    status_promoted: false,
    report: rendered.report,
  };
}
