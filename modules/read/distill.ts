import { join } from "node:path";
import { writeNewFiles } from "./files.js";
import { verifyEvidence } from "./provenance.js";

export function markdownText(text: string): string {
  return text.replace(/\s+/g, " ").trim().replace(/[\\`*_{}\[\]()<>#&]/g, "\\$&");
}

function quoteBlock(quote: string): string {
  let width = 2;
  for (const match of quote.matchAll(/`+/g)) width = Math.max(width, match[0].length);
  const fence = "`".repeat(width + 1);
  return `${fence}\n${quote}\n${fence}`;
}

export function validateDistillPayload(sourceDir: string | undefined, payload: Record<string, unknown>, sourceDirErr?: string): void {
  const { claims, concepts, output_name } = payload;
  const errs: string[] = [];
  if (!sourceDir) errs.push(sourceDirErr || "missing_source_dir: source_dir (directory returned by read_ingest)");
  if (!Array.isArray(claims)) errs.push("invalid_claims: claims (required array of {evidence_id})");
  if (concepts !== undefined && !Array.isArray(concepts)) errs.push("invalid_concepts: concepts (optional array of {term, definition, evidence_id})");
  if (output_name !== undefined && (typeof output_name !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(output_name) || output_name.length > 64 || output_name.endsWith("\n"))) {
    errs.push("invalid_notes_output_name: output_name (kebab-case <=64 chars)");
  }
  if (errs.length > 0) throw new Error(`invalid_read_distill: ${errs.join("; ")}`);
}

export async function distill(sourceDir: string, payload: Record<string, unknown>) {
  validateDistillPayload(sourceDir, payload);
  const { claims, concepts, output_name, source_path } = payload;
  const claimItems = claims as Array<Record<string, unknown>>;
  const conceptItems = (concepts ?? []) as Array<Record<string, unknown>>;
  const verification = await verifyEvidence(sourceDir, [...claimItems, ...conceptItems].map((item) => ({ evidence_id: item?.evidence_id })), source_path);
  const german = typeof payload.lang === "string" && /^de(?:[-_]|$)/i.test(payload.lang);
  const title = typeof payload.title === "string" && payload.title.trim() ? markdownText(payload.title) : german ? "Notizen" : "Notes";
  const lines = [`# ${title}`, ""];
  for (const result of verification.results.slice(0, claimItems.length)) {
    if (result.ok) {
      lines.push(`**✓ ${markdownText(german ? result.label_de : result.label_en)}**`, "", quoteBlock(result.quote), "", `\`${result.evidence_id}\``, "");
    } else {
      lines.push(german ? "**▲ nicht belegt**" : "**▲ unverified**", "");
    }
  }
  const { metadata, source_name } = verification.source;
  const date = metadata.year || "n.d.";
  const name = markdownText(metadata.author ?? "");
  const author = name ? `${name}${name.endsWith(".") ? "" : "."} ` : "";
  const citedTitle = metadata.title ? `*${markdownText(metadata.title)}*.` : `[${markdownText(source_name)}].`;
  lines.push(german ? "## Quelle (APA 7)" : "## Reference (APA 7)", "", author ? `${author}(${date}). ${citedTitle}` : `${citedTitle} (${date}).`, "", "---", "", "*scaled-thinking · scaled-thinking.com · Competence-enhancing AI for everyone · Don't outsource your thinking. Scale it.*", "");
  const notes_path = join(sourceDir, output_name ? `NOTES-${output_name}.md` : "NOTES.md");
  const verifiedConcepts = verification.results.slice(claimItems.length).flatMap((result, index) => {
    const item = conceptItems[index];
    if (!result.ok || typeof item?.term !== "string" || !item.term.trim() || typeof item?.definition !== "string" || !item.definition.trim()) return [];
    return [{ term: item.term, definition: item.definition, evidence_id: result.evidence_id, quote: result.quote }];
  });
  const files: [string, string][] = [[notes_path, lines.join("\n")]];
  const concept_handoff_path = concepts === undefined ? null : join(sourceDir, output_name ? `concept-handoff-${output_name}.json` : "concept-handoff.json");
  if (concept_handoff_path) files.push([concept_handoff_path, JSON.stringify({
    schema: "scaled-thinking/concept-handoff/v1", source: verification.source, concepts: verifiedConcepts,
  }, null, 2) + "\n"]);
  writeNewFiles(files, "notes_already_exists");
  return { ok: true, notes_path, concept_handoff_path, concepts_written: verifiedConcepts.length,
    verified_all: verification.results.slice(0, claimItems.length).every((result) => result.ok) && verifiedConcepts.length === conceptItems.length,
    source_rechecked: verification.source_rechecked };
}
