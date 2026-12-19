import { isDeepStrictEqual } from "node:util";
import { mkdirSync, rmdirSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { sha256Hex } from "../../src/store/canonical.js";
import { checkPath, checkedDirectory, isExists, readRegularFile, writeNewFiles } from "./files.js";
import { extractOoxml } from "./ooxml.js";
import { extractPdf } from "./pdf.js";

export type Metadata = { title?: string; author?: string; year?: string };
type DocType = "pdf" | "docx" | "pptx" | "md" | "txt";
export type DocumentText = {
  doc_type: DocType;
  status: "ok" | "no_text_layer" | "input_encrypted";
  sections: { id: string; label_de: string; label_en: string; text: string }[];
  metadata: Metadata;
};
type Anchor = Omit<DocumentText["sections"][number], "text"> & { start_cp: number; end_cp: number };
type Provenance = {
  schema: "scaled-thinking/read-provenance/v1";
  source_name: string;
  source_sha256: string;
  markdown_sha256: string;
  doc_type: DocType;
  status: DocumentText["status"];
  recheck_mode: "same-parser" | "direct-xml" | "utf8";
  metadata: Metadata;
  anchors: Anchor[];
};

const RECHECK = { pdf: "same-parser", docx: "direct-xml", pptx: "direct-xml", md: "utf8", txt: "utf8" } as const;
const SHA256 = /^[a-f\d]{64}$/;
const HEADER = "# Document\n\n";
const heading = (id: string): string => `## ${id}\n\n`;
const lf = (text: string): string => text.replace(/\r\n?/g, "\n");
export const toCodePoints = (text: string): string[] => Array.from(text);

export function unitOffset(text: string, offset: number, count: number): number {
  for (let i = 0; i < count && offset < text.length; i++) offset += text.codePointAt(offset)! > 0xffff ? 2 : 1;
  return offset;
}

export function sliceCodePoints(text: string, start: number, end: number): string {
  const from = unitOffset(text, 0, start);
  return text.slice(from, unitOffset(text, from, end - start));
}

export function codePointLength(text: string): number {
  let length = 0;
  for (const _point of text) length++;
  return length;
}

async function extract(path: string, bytes: Buffer): Promise<{ markdown: string; provenance: Provenance }> {
  const doc_type = extname(path).slice(1).toLowerCase() as DocType;
  if (!Object.hasOwn(RECHECK, doc_type)) throw new Error("unsupported_read_extension");
  let doc: DocumentText;
  if (doc_type === "pdf") doc = await extractPdf(new Uint8Array(bytes));
  else if (doc_type === "docx" || doc_type === "pptx") doc = extractOoxml(bytes, doc_type);
  else {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const sections = /\S/.test(text) ? [{ id: "sec_1", label_de: "Abschnitt 1", label_en: "Section 1", text }] : [];
    doc = { status: sections.length ? "ok" : "no_text_layer", doc_type, sections, metadata: {} };
  }
  const parts = [HEADER];
  const anchors: Anchor[] = [];
  let cp = HEADER.length;
  for (const { text, ...labels } of doc.sections) {
    const head = heading(labels.id);
    const body = lf(text);
    const start_cp = cp + head.length;
    const end_cp = start_cp + codePointLength(body);
    parts.push(head, body, "\n\n");
    anchors.push({ ...labels, start_cp, end_cp });
    cp = end_cp + 2;
  }
  const markdown = parts.join("");
  return { markdown, provenance: {
    schema: "scaled-thinking/read-provenance/v1", source_name: basename(path), source_sha256: sha256Hex(bytes),
    markdown_sha256: sha256Hex(markdown), doc_type, status: doc.status, recheck_mode: RECHECK[doc_type], metadata: doc.metadata, anchors,
  } };
}

export function evidenceId(anchor: Anchor, provenance: Provenance): string {
  return `rt1:${anchor.id}:${provenance.source_sha256}:${provenance.markdown_sha256}:${anchor.start_cp}-${anchor.end_cp}`;
}

export function parseEvidenceId(id: unknown) {
  const match = typeof id === "string" && /^rt1:([a-z][a-z\d_]*):([a-f\d]{64}):([a-f\d]{64}):(0|[1-9]\d*)-(0|[1-9]\d*)$/.exec(id);
  if (!match || match[0] !== id) return null;
  const [, anchor_id, source_sha256, markdown_sha256, start, end] = match;
  const start_cp = Number(start);
  const end_cp = Number(end);
  if (!Number.isSafeInteger(start_cp) || !Number.isSafeInteger(end_cp) || start_cp >= end_cp) return null;
  return { anchor_id, source_sha256, markdown_sha256, start_cp, end_cp };
}

export function loadSource(sourceDir: string) {
  const provenance = JSON.parse(readRegularFile(join(sourceDir, "provenance.json")).toString("utf8")) as Provenance;
  const bytes = readRegularFile(join(sourceDir, "document.md"), 512 * 1024 * 1024);
  if (provenance?.schema !== "scaled-thinking/read-provenance/v1" ||
      typeof provenance.source_name !== "string" || basename(provenance.source_name) !== provenance.source_name ||
      !Object.hasOwn(RECHECK, provenance.doc_type) || provenance.recheck_mode !== RECHECK[provenance.doc_type] ||
      !["ok", "no_text_layer", "input_encrypted"].includes(provenance.status) ||
      typeof provenance.source_sha256 !== "string" || !SHA256.test(provenance.source_sha256) ||
      !provenance.metadata || typeof provenance.metadata !== "object" || Array.isArray(provenance.metadata) ||
      Object.entries(provenance.metadata).some(([key, val]) => !["title", "author", "year"].includes(key) || typeof val !== "string") ||
      (provenance.metadata.year !== undefined && !/^\d{4}$/.test(provenance.metadata.year)) ||
      !Array.isArray(provenance.anchors) || (provenance.status === "ok") !== Boolean(provenance.anchors.length)) throw new Error("invalid_read_provenance");
  if (sha256Hex(bytes) !== provenance.markdown_sha256) throw new Error("markdown_sha256_mismatch");
  const markdown = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  if (!markdown.startsWith(HEADER)) throw new Error("invalid_anchor_layout");
  let cp = HEADER.length;
  let unit = HEADER.length;
  const anchors = new Map<string, { anchor: Anchor; unit: number }>();
  for (const anchor of provenance.anchors) {
    if (!anchor || typeof anchor.id !== "string" || !/^[a-z][a-z\d_]*$/.test(anchor.id) || anchors.has(anchor.id) ||
        typeof anchor.label_de !== "string" || typeof anchor.label_en !== "string") throw new Error("invalid_anchor_layout");
    const head = heading(anchor.id);
    if (!markdown.startsWith(head, unit) || anchor.start_cp !== cp + head.length ||
        !Number.isSafeInteger(anchor.end_cp) || anchor.end_cp < anchor.start_cp) throw new Error("invalid_anchor_layout");
    unit += head.length;
    const end = unitOffset(markdown, unit, anchor.end_cp - anchor.start_cp);
    if (!markdown.startsWith("\n\n", end)) throw new Error("invalid_anchor_layout");
    anchors.set(anchor.id, { anchor, unit });
    cp = anchor.end_cp + 2;
    unit = end + 2;
  }
  if (unit !== markdown.length) throw new Error("invalid_anchor_layout");
  return { provenance, markdown, anchors };
}

export async function ingest(sourcePath: unknown, projectDir: unknown) {
  const path = checkPath(sourcePath);
  const project = checkedDirectory(projectDir);
  const { markdown, provenance } = await extract(path, readRegularFile(path));
  const { source_name, source_sha256, markdown_sha256, doc_type, status, metadata, recheck_mode, anchors } = provenance;
  const stem = basename(path, extname(path)).normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^a-z\d]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "source";
  const root = join(project, "read");
  try { mkdirSync(root); } catch (error) { if (!isExists(error)) throw error; }
  checkedDirectory(root, project);
  const source_dir = join(root, `${stem}-${source_sha256.slice(0, 12)}`);
  const result = { ok: true, source_dir, source_name, source_sha256, markdown_sha256, doc_type, status, metadata, recheck_mode,
    anchors: anchors.map((anchor) => ({ ...anchor, evidence_id: anchor.start_cp < anchor.end_cp ? evidenceId(anchor, provenance) : null })) };
  try {
    mkdirSync(source_dir);
  } catch (error) {
    if (!isExists(error)) throw error;
    try {
      const savedDir = checkedDirectory(source_dir, project);
      const saved = loadSource(savedDir).provenance;
      readRegularFile(join(savedDir, "report.md"));
      const expected = { ...provenance, source_name: saved.source_name };
      if (isDeepStrictEqual(saved, expected)) return { ...result, source_name: saved.source_name, reused: true };
    } catch { /* An incomplete or altered directory is a create-only conflict. */ }
    throw new Error("output_exists_create_only");
  }
  const summaries = {
    ok: "Text übernommen / Text extracted",
    no_text_layer: "Keine Textebene gefunden / No text layer found",
    input_encrypted: "Quelle passwortgeschützt / Source is password protected",
  };
  const report = `# Lesebericht / Reading report\n\n${summaries[status]}\n\nAbschnitte / Sections: ${anchors.length}\n\n<!-- scaled-thinking:read_report/v1 -->\n`;
  try {
    writeNewFiles([
      [join(source_dir, "document.md"), markdown], [join(source_dir, "report.md"), report],
      [join(source_dir, "provenance.json"), JSON.stringify(provenance, null, 2) + "\n"],
    ], "output_exists_create_only");
  } catch (error) {
    try { rmdirSync(source_dir); } catch { /* Preserve any concurrently added files. */ }
    throw error;
  }
  return { ...result, reused: false };
}

export async function verifyEvidence(sourceDir: string, items: unknown, sourcePath?: unknown) {
  if (!Array.isArray(items)) throw new Error("invalid_evidence_items: expected a list");
  const { provenance, markdown, anchors } = loadSource(checkedDirectory(sourceDir));
  if (sourcePath !== undefined) {
    const path = checkPath(sourcePath);
    const bytes = readRegularFile(path);
    if (sha256Hex(bytes) !== provenance.source_sha256) throw new Error("source_sha256_mismatch");
    const reExtracted = (await extract(path, bytes)).provenance;
    if (reExtracted.markdown_sha256 !== provenance.markdown_sha256) throw new Error("reextracted_markdown_sha256_mismatch");
    if (!isDeepStrictEqual(reExtracted, provenance)) throw new Error("reextracted_provenance_mismatch");
  }
  const results = items.map((item) => {
    const evidence_id = typeof item?.evidence_id === "string" ? item.evidence_id : null;
    const evidence = parseEvidenceId(evidence_id);
    const fail = (error: string) => ({ evidence_id, ok: false as const, error });
    if (!evidence) return fail("invalid_evidence_id");
    if (evidence.source_sha256 !== provenance.source_sha256 || evidence.markdown_sha256 !== provenance.markdown_sha256) return fail("evidence_hash_mismatch");
    const found = anchors.get(evidence.anchor_id);
    if (!found || evidence.start_cp < found.anchor.start_cp || evidence.end_cp > found.anchor.end_cp) return fail("evidence_outside_anchor");
    const start = unitOffset(markdown, found.unit, evidence.start_cp - found.anchor.start_cp);
    const end = unitOffset(markdown, start, evidence.end_cp - evidence.start_cp);
    const quote = markdown.slice(start, end);
    if (Object.hasOwn(item, "expected_quote") && item.expected_quote !== quote) return fail("expected_quote_mismatch");
    return { evidence_id, ok: true as const, quote, anchor_id: found.anchor.id, label_de: found.anchor.label_de, label_en: found.anchor.label_en };
  });
  const verified_all = results.every((item) => item.ok);
  return { ok: verified_all, verified_all, recheck: provenance.recheck_mode, source_rechecked: sourcePath !== undefined, results,
    source: { source_name: provenance.source_name, source_sha256: provenance.source_sha256, metadata: provenance.metadata } };
}

export async function quoteFromSourceDir(sourceDir: string, evidenceId: unknown) {
  return (await verifyEvidence(sourceDir, [{ evidence_id: evidenceId }])).results[0];
}
