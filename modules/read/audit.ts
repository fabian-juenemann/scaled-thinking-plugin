import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { checkPath, checkedDirectory, isExists, readRegularFile, writeNewFiles } from "./files.js";
import { evidenceId, ingest, loadSource, unitOffset } from "./provenance.js";

type Confidence = "supported" | "unsure" | "open";
type Verdict = "supported" | "altered" | "missing" | "unchecked";
interface ClaimInput { id: string; claim: string; quote?: string; expected_page?: string; user_confidence: Confidence; }
interface LoadedSection { id: string; label_de: string; label_en: string; text: string; evidence_id: string; }
interface LoadedDoc {
  source_dir: string; source_name: string; source_sha256: string;
  status: "ok" | "no_text_layer" | "input_encrypted"; metadata: { title?: string; author?: string; year?: string };
  sections: LoadedSection[];
}
interface BestHit {
  kind: "exact_quote" | "normalized_quote" | "partial_quote" | "sentence" | "passage";
  score: number; tokenRecall: number; doc: LoadedDoc; section: LoadedSection;
  excerpt: string; missingNums: string[]; passageNums: string[];
}

const STOPWORDS = new Set((
  "aber alle als also auch auf aus bei beim bis das dass dem den der des die dies diese dieser dieses doch durch " +
  "ein eine einem einen einer eines für hat haben hier ich ihr ihre ist kann kein keine mit nach nicht noch nur " +
  "oder sehr sein seine sich sie sind über und uns unter vom von vor war waren was weil wenn werden wie wir wird zum zur " +
  "about after all also and any are been before between both but can could did does for from had has have her here " +
  "his how into its more most not only other our out over same she should some such than that the their them then " +
  "there these they this those through under very was were what when where which while who will with would your"
).split(" "));

const dehyphenate = (text: string): string => text.replace(/([\p{L}])-\s+(?!und\b|oder\b|bzw\b|sowie\b|and\b|or\b)([\p{Ll}])/gu, "$1$2");
const normText = (text: string): string =>
  dehyphenate(text).replace(/[\u201E\u201C\u201D\u00AB\u00BB]/g, '"').replace(/[\u201A\u2018\u2019]/g, "'").replace(/[\u2013\u2014]/g, "-").replace(/\s+/g, " ").trim();

function extractNumbers(text: string): string[] {
  const out = new Set<string>();
  const re = /(?:^|[^\p{L}\d])(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)(?:\s*(%))?(?=$|[^\p{L}\d])/gu;
  for (const m of normText(text).matchAll(re)) {
    let raw = m[1];
    if (/^\d{1,3}(?:\.\d{3})+$/.test(raw) || /^\d{1,3}(?:,\d{3})+$/.test(raw)) raw = raw.replace(/[.,]/g, "");
    else if (/^\d+,\d+$/.test(raw)) raw = raw.replace(",", ".");
    const num = Number(raw);
    if (Number.isFinite(num)) out.add(m[2] ? `${num}%` : String(num));
  }
  return [...out];
}

function extractTokens(text: string): string[] {
  const out = new Set<string>();
  for (const m of normText(text).toLowerCase().matchAll(/[\p{L}\d]{3,}/gu)) {
    if (!STOPWORDS.has(m[0]) && !/^\d+$/.test(m[0])) out.add(m[0]);
  }
  return [...out];
}

function extractInlineQuote(claim: string): string | undefined {
  const m = /[\u201E\u201C"]([^\u201E\u201C\u201D"]{12,400})[\u201C\u201D"]/.exec(claim);
  return m ? m[1].trim() : undefined;
}

function parseConfidence(raw: unknown): Confidence {
  const s = String(raw ?? "").trim().toLowerCase();
  if (["belegt", "supported", "sicher", "sure", "confident", "yes", "ja"].includes(s)) return "supported";
  if (["unsicher", "unsure", "doubt", "uncertain", "fraglich", "maybe"].includes(s)) return "unsure";
  return "open";
}

function parseClaimsLine(line: string, index: number): ClaimInput | null {
  let clean = line.trim().replace(/^[-*+]\s+/, "").replace(/^\d+[.)]\s+/, "").trim();
  if (!clean || clean.startsWith("#")) return null;
  let user_confidence: Confidence = "open";
  let expected_page: string | undefined;
  clean = clean.replace(/\[(belegt|unsicher|offen|supported|unsure|open)\]/gi, (_, tag) => { user_confidence = parseConfidence(tag); return ""; });
  clean = clean.replace(/\[(?:S\.|Seite|p\.|page|Folie|slide)\s*([a-z0-9_]+)\]/gi, (_, pg) => { expected_page = pg.trim(); return ""; });
  clean = clean.replace(/\s+/g, " ").trim();
  return clean ? { id: `C${index + 1}`, claim: clean, quote: extractInlineQuote(clean), expected_page, user_confidence } : null;
}

function parseClaims(payload: Record<string, unknown>): ClaimInput[] {
  const out: ClaimInput[] = [];
  if (typeof payload.claims_file === "string" && payload.claims_file.trim()) {
    const text = readRegularFile(checkPath(payload.claims_file), 2 * 1024 * 1024).toString("utf8");
    for (const line of text.split(/\r?\n/)) { const p = parseClaimsLine(line, out.length); if (p) out.push(p); }
  }
  if (payload.claims !== undefined) {
    if (!Array.isArray(payload.claims)) throw new Error("invalid_claims: expected an array of claim strings or objects");
    for (const entry of payload.claims) {
      if (typeof entry === "string" && entry.trim()) { const p = parseClaimsLine(entry, out.length); if (p) out.push(p); continue; }
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error("invalid_claim_item: expected string or object");
      const obj = entry as Record<string, unknown>;
      const text = String(obj.claim ?? obj.text ?? obj.quote ?? "").trim();
      if (!text) throw new Error("invalid_claim_item: claim text is required");
      const quote = typeof obj.quote === "string" && obj.quote.trim() ? obj.quote.trim() : extractInlineQuote(text);
      const expected_page = obj.expected_page !== undefined && String(obj.expected_page).trim() ? String(obj.expected_page).trim() : undefined;
      const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : `C${out.length + 1}`;
      out.push({ id, claim: text, quote, expected_page, user_confidence: parseConfidence(obj.user_confidence ?? obj.confidence) });
    }
  }
  if (out.length === 0) throw new Error("missing_claims: provide claims (array of strings or {claim, quote?, expected_page?, user_confidence?}) or claims_file");
  return out;
}

function pageMatches(expected: string, section: LoadedSection): boolean {
  const norm = expected.toLowerCase().replace(/^(?:seite|s\.|page|p\.|folie|slide|abschnitt|sec)\s*/i, "").trim();
  const cands = [section.id, section.label_de, section.label_en].map((s) => s.toLowerCase());
  if (cands.some((c) => c === expected.toLowerCase() || c === norm)) return true;
  return /^\d+$/.test(norm) ? cands.some((c) => new RegExp(`(?:^|[_\\s])${norm}$`).test(c)) : cands.some((c) => c.includes(norm));
}

function buildWindows(text: string, winLen = 360, stride = 140): string[] {
  const clean = normText(text);
  if (clean.length <= winLen) return [clean];
  const wins: string[] = [];
  for (let i = 0; i < clean.length; i += stride) {
    wins.push(clean.slice(i, i + winLen));
    if (i + winLen >= clean.length) break;
  }
  return wins;
}

function evaluateClaim(item: ClaimInput, docs: LoadedDoc[]) {
  const readable = docs.filter((d) => d.status === "ok" && d.sections.length > 0);
  const unreadable = docs.filter((d) => d.status !== "ok");
  const sentence = (s: string) => normText(s).replace(/\.$/, "");
  const target = sentence(item.claim);
  const claimTokens = extractTokens(item.claim);
  const claimNums = extractNumbers(item.claim);
  const quoteNorm = item.quote ? normText(item.quote).toLowerCase() : "";
  const quoteTokens = item.quote ? extractTokens(item.quote) : [];

  if (readable.length === 0) {
    return {
      id: item.id, claim: item.claim, verdict: "unchecked" as Verdict, user_confidence: item.user_confidence,
      matched_scope: "none", mismatch_reasons: ["source_unreadable"], source_name: unreadable[0]?.source_name ?? null,
      location_de: null, location_en: null, evidence_id: null, matched_excerpt: null, missing_numbers: claimNums, passage_numbers: [] as string[],
    };
  }

  let best: BestHit | null = null;
  const consider = (cand: BestHit) => { if (!best || cand.score > best.score) best = cand; };

  for (const doc of readable) {
    for (const sec of doc.sections) {
      // Matching words across a window can reverse a negation or assign a
      // number to the wrong event. Only a whole sentence confirms the text.
      if (!item.quote && target) {
        const match = normText(sec.text).split(/(?<=[.!?])\s+/u).find(s => s.replace(/\.$/, "") === target);
        if (match) {
          const page = !item.expected_page || pageMatches(item.expected_page, sec);
          consider({ kind: "sentence", score: page ? 1.8 : 1.7, tokenRecall: 1, doc, section: sec, excerpt: match, missingNums: [], passageNums: claimNums });
          continue;
        }
      }
      if (item.quote) {
        const rawIdx = sec.text.indexOf(item.quote);
        if (rawIdx >= 0) {
          const excerpt = normText(sec.text.slice(Math.max(0, rawIdx - 80), Math.min(sec.text.length, rawIdx + item.quote.length + 80)));
          const pNums = extractNumbers(excerpt);
          const missingNums = claimNums.filter((n) => !pNums.includes(n));
          consider({ kind: "exact_quote", score: 2.0 - missingNums.length * 0.05, tokenRecall: 1, doc, section: sec, excerpt, missingNums, passageNums: pNums });
          continue;
        }
        const secNorm = normText(sec.text);
        const normIdx = secNorm.toLowerCase().indexOf(quoteNorm);
        if (normIdx >= 0) {
          const excerpt = secNorm.slice(Math.max(0, normIdx - 80), Math.min(secNorm.length, normIdx + quoteNorm.length + 80)).trim();
          const pNums = extractNumbers(excerpt);
          const missingNums = claimNums.filter((n) => !pNums.includes(n));
          consider({ kind: "normalized_quote", score: 1.9 - missingNums.length * 0.05, tokenRecall: 1, doc, section: sec, excerpt, missingNums, passageNums: pNums });
          continue;
        }
      }
      const winLen = Math.max(360, quoteNorm ? Math.min(800, quoteNorm.length * 2) : 360);
      for (const win of buildWindows(sec.text, winLen, 140)) {
        const wTokens = new Set(extractTokens(win));
        const pNums = extractNumbers(win);
        const missingNums = claimNums.filter((n) => !pNums.includes(n));
        const qRec = quoteTokens.length ? quoteTokens.filter((t) => wTokens.has(t)).length / quoteTokens.length : 0;
        const cRec = claimTokens.length ? claimTokens.filter((t) => wTokens.has(t)).length / claimTokens.length : (claimNums.length ? (claimNums.length - missingNums.length) / claimNums.length : 0);
        const numRatio = claimNums.length ? (claimNums.length - missingNums.length) / claimNums.length : 1;
        if (item.quote && qRec >= 0.5) {
          consider({ kind: "partial_quote", score: 1.0 + qRec * 0.6 + numRatio * 0.2, tokenRecall: cRec, doc, section: sec, excerpt: win, missingNums, passageNums: pNums });
        } else if (cRec >= 0.35 || (claimTokens.length === 0 && claimNums.length > 0 && missingNums.length === 0)) {
          consider({ kind: "passage", score: cRec * 0.75 + numRatio * 0.25, tokenRecall: cRec, doc, section: sec, excerpt: win, missingNums, passageNums: pNums });
        }
      }
    }
  }

  const hit = best as BestHit | null;
  const reasons: string[] = [];
  let verdict: Verdict = "missing";
  if (hit) {
    const pageWrong = Boolean(item.expected_page && !pageMatches(item.expected_page, hit.section));
    if (hit.kind === "sentence" || hit.kind === "exact_quote" || hit.kind === "normalized_quote") {
      if (hit.missingNums.length > 0) reasons.push("number_mismatch");
      if (pageWrong) reasons.push("page_mismatch");
      verdict = reasons.length === 0 ? "supported" : "altered";
    } else if (hit.kind === "partial_quote") {
      reasons.push("quote_mismatch");
      if (hit.missingNums.length > 0) reasons.push("number_mismatch");
      if (pageWrong) reasons.push("page_mismatch");
      verdict = "altered";
    } else if (item.quote) {
      reasons.push("quote_not_found");
      if (hit.missingNums.length > 0) reasons.push("number_mismatch");
      if (pageWrong) reasons.push("page_mismatch");
      verdict = hit.tokenRecall >= 0.45 ? "altered" : "missing";
    } else if (hit.tokenRecall >= 0.65 && hit.missingNums.length === 0) {
      if (pageWrong) { reasons.push("page_mismatch"); verdict = "altered"; }
      else { reasons.push("passage_requires_review"); verdict = "unchecked"; }
    } else if (hit.tokenRecall >= 0.42 || (hit.tokenRecall >= 0.35 && hit.missingNums.length > 0)) {
      if (hit.missingNums.length > 0) reasons.push("number_mismatch");
      if (hit.tokenRecall < 0.65) reasons.push("partial_match");
      if (pageWrong) reasons.push("page_mismatch");
      verdict = "altered";
    }
  } else if (item.quote) reasons.push("quote_not_found");
  if (verdict === "missing" && unreadable.length > 0) { verdict = "unchecked"; reasons.push("unreadable_source_present"); }

  const showHit = hit && verdict !== "missing";
  return {
    id: item.id, claim: item.claim, ...(item.quote ? { quote: item.quote } : {}), ...(item.expected_page ? { expected_page: item.expected_page } : {}),
    verdict, user_confidence: item.user_confidence, mismatch_reasons: reasons,
    matched_scope: item.quote ? "quoted_text" : hit?.kind === "sentence" ? "whole_sentence" : "candidate",
    source_name: showHit ? hit.doc.source_name : null, location_de: showHit ? hit.section.label_de : null,
    location_en: showHit ? hit.section.label_en : null, evidence_id: showHit ? hit.section.evidence_id : null,
    matched_excerpt: showHit ? hit.excerpt.slice(0, 320) : null, missing_numbers: showHit ? hit.missingNums : claimNums,
    passage_numbers: showHit ? hit.passageNums : [],
  };
}

function loadDocs(sourceDirs: string[]): LoadedDoc[] {
  return sourceDirs.map((dir) => {
    const { provenance, markdown, anchors } = loadSource(dir);
    const sections = [...anchors.values()].map(({ anchor, unit }) => ({
      id: anchor.id, label_de: anchor.label_de, label_en: anchor.label_en,
      text: markdown.slice(unit, unitOffset(markdown, unit, anchor.end_cp - anchor.start_cp)),
      evidence_id: evidenceId(anchor, provenance),
    }));
    return { source_dir: dir, source_name: provenance.source_name, source_sha256: provenance.source_sha256, status: provenance.status, metadata: provenance.metadata, sections };
  });
}

function renderReportMd(
  title: string, de: boolean, docs: LoadedDoc[], results: ReturnType<typeof evaluateClaim>[],
  summary: Record<string, number>, calibration: Record<string, number>,
): string {
  const labels: Record<Verdict, [string, string]> = {
    supported: ["✓ belegt", "✓ supported"], altered: ["~ abweichend", "~ altered"],
    missing: ["✗ nicht gefunden", "✗ not found"], unchecked: ["◌ ungeprüft", "◌ unchecked"],
  };
  const lines = [
    `# ${title}`, "",
    de
      ? `Geprüfte Behauptungen: ${results.length} | Belegt: ${summary.supported} | Abweichend: ${summary.altered} | Nicht gefunden: ${summary.missing} | Ungeprüft: ${summary.unchecked}`
      : `Checked claims: ${results.length} | Supported: ${summary.supported} | Altered: ${summary.altered} | Not found: ${summary.missing} | Unchecked: ${summary.unchecked}`,
    "",
  ];
  lines.push(de
    ? "Textabgleich. Ein Treffer bestätigt nur den Wortlaut eines Zitats oder Satzes. Bedeutung, Zuordnung und Kontext bleiben ungeprüft."
    : "A match checks the wording of a quotation or sentence. Meaning, attribution and context remain unchecked.", "");
  if (calibration.rated_total > 0) {
    lines.push(de
      ? `Selbsteinschätzung (${calibration.rated_total} markiert): Übersehen (als belegt markiert): ${calibration.blindspots} | Berechtigte Zweifel: ${calibration.confirmed_doubts} | Unnötig unsicher: ${calibration.overcautious}`
      : `Self-check (${calibration.rated_total} rated): Missed (marked supported): ${calibration.blindspots} | Confirmed doubts: ${calibration.confirmed_doubts} | Overcautious: ${calibration.overcautious}`, "");
  }
  lines.push(de ? "| ID | Status | Fundstelle | Hinweis | Behauptung |" : "| ID | Status | Location | Note | Claim |", "|---|---|---|---|---|");
  for (const r of results) {
    const loc = r.source_name ? `${r.source_name} (${de ? r.location_de : r.location_en})` : "-";
    lines.push(`| ${r.id} | ${labels[r.verdict][de ? 0 : 1]} | ${loc.replace(/\|/g, "/")} | ${r.mismatch_reasons.join(", ") || "-"} | ${r.claim.replace(/\|/g, "/").replace(/\s+/g, " ").slice(0, 120)} |`);
  }
  const flagged = results.filter((r) => r.verdict !== "supported");
  if (flagged.length > 0) {
    lines.push("", de ? "## Auffällige Stellen im Detail" : "## Flagged items in detail", "");
    for (const r of flagged) {
      lines.push(`### ${r.id}: ${labels[r.verdict][de ? 0 : 1]}`, "", `- ${de ? "Behauptung" : "Claim"}: ${r.claim}`);
      if (r.mismatch_reasons.length) lines.push(`- ${de ? "Grund" : "Reason"}: ${r.mismatch_reasons.join(", ")}`);
      if (r.missing_numbers.length) lines.push(`- ${de ? "Fehlende Zahlen" : "Missing numbers"}: ${r.missing_numbers.join(", ")}`);
      if (r.matched_excerpt) lines.push(`- ${de ? "Nächste Fundstelle" : "Closest passage"} (${r.source_name}, ${de ? r.location_de : r.location_en}): "${r.matched_excerpt}"`);
      lines.push("");
    }
  }
  lines.push(de ? "## Geprüfte Quellen" : "## Checked sources", "");
  for (const d of docs) lines.push(`- ${d.source_name} (${d.status === "ok" ? (de ? "Textebene geprüft" : "text layer checked") : `◌ ${d.status}`})`);
  lines.push("", "---", "", "*scaled-thinking · scaled-thinking.com · Competence-enhancing AI for everyone · Don't outsource your thinking. Scale it.*", "");
  return lines.join("\n");
}

export async function checkClaims(payload: Record<string, unknown>, projectDir?: string, outDir?: string) {
  const claims = parseClaims(payload);
  const targetRoot = outDir ?? projectDir;
  const dirSet = new Set<string>();
  const rawDirs = [...(typeof payload.source_dir === "string" && payload.source_dir.trim() ? [payload.source_dir] : []), ...(Array.isArray(payload.source_dirs) ? payload.source_dirs : [])];
  for (const d of rawDirs) dirSet.add(checkedDirectory(d, projectDir));
  const rawPaths = [...(typeof payload.source_path === "string" && payload.source_path.trim() ? [payload.source_path] : []), ...(Array.isArray(payload.source_paths) ? payload.source_paths : [])];
  for (const p of rawPaths) {
    if (!targetRoot) throw new Error("missing_project_or_out_dir: pass project_dir or --out to ingest source_path");
    dirSet.add((await ingest(checkPath(p), targetRoot)).source_dir);
  }
  if (dirSet.size === 0) throw new Error("missing_sources: provide source_path, source_paths, source_dir or source_dirs");

  const docs = loadDocs([...dirSet]);
  const results = claims.map((c) => evaluateClaim(c, docs));
  const count = (v: Verdict) => results.filter((r) => r.verdict === v).length;
  const summary = { total: results.length, supported: count("supported"), altered: count("altered"), missing: count("missing"), unchecked: count("unchecked") };
  const rated = results.filter((r) => r.user_confidence !== "open");
  const calibration = {
    rated_total: rated.length, unrated: results.length - rated.length,
    blindspots: rated.filter((r) => r.user_confidence === "supported" && (r.verdict === "altered" || r.verdict === "missing")).length,
    confirmed_doubts: rated.filter((r) => r.user_confidence === "unsure" && (r.verdict === "altered" || r.verdict === "missing")).length,
    accurate_confident: rated.filter((r) => r.user_confidence === "supported" && r.verdict === "supported").length,
    overcautious: rated.filter((r) => r.user_confidence === "unsure" && r.verdict === "supported").length,
  };
  const de = typeof payload.lang === "string" && /^de(?:[-_]|$)/i.test(payload.lang);
  const title = typeof payload.title === "string" && payload.title.trim() ? payload.title.trim() : de ? "Belegprüfung" : "Claim check";
  const outputName = payload.output_name;
  if (outputName !== undefined && (typeof outputName !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(outputName) || outputName.length > 64)) {
    throw new Error("invalid_output_name: expected kebab-case <=64 chars");
  }
  let report_path: string | null = null;
  let json_path: string | null = null;
  if (payload.save !== false && targetRoot) {
    const readRoot = join(targetRoot, "read");
    try { mkdirSync(readRoot, { recursive: true }); } catch (e) { if (!isExists(e)) throw e; }
    const suffix = outputName || createHash("sha256").update(JSON.stringify({ docs: docs.map((d) => d.source_sha256), claims })).digest("hex").slice(0, 10);
    report_path = join(readRoot, `CLAIM-CHECK-${suffix}.md`);
    json_path = join(readRoot, `claim-check-${suffix}.json`);
    const md = renderReportMd(title, de, docs, results, summary, calibration);
    const jsonDoc = { schema: "scaled-thinking/read-claim-check/v1", meaning_checked: false, title, lang: de ? "de" : "en", sources: docs.map((d) => ({ source_name: d.source_name, source_sha256: d.source_sha256, status: d.status, metadata: d.metadata })), summary, calibration, results };
    writeNewFiles([[report_path, md], [json_path, JSON.stringify(jsonDoc, null, 2) + "\n"]], "claim_check_already_exists");
  }
  return {
    ok: true, meaning_checked: false, verified_all: summary.supported === summary.total, summary, calibration,
    sources: docs.map((d) => ({ source_name: d.source_name, source_dir: d.source_dir, source_sha256: d.source_sha256, status: d.status })),
    results, report_path, json_path,
    optional_next_step: de
      ? "Wenn du möchtest, speichere das Gelernte als verknüpfte Konzept-Notiz (concept_note) oder erstelle daraus ein Lernpack (mit optionalem Anki-Export)."
      : "If you like, save what you learned as a linked concept note (concept_note) or create a study pack from it (with optional Anki export).",
  };
}
