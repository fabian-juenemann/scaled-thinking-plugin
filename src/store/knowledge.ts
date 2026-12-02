import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const INDEX_MARKER = "<!-- scaled-thinking:concept_index/v1 -->";
const FOLDER_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function slugify(text: string): string {
  return text.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) || "concept";
}

function asCleanList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(new Set(raw.map((x) => String(x ?? "").trim()).filter(Boolean)));
}

function cleanWikiTarget(raw: string): string {
  return raw.replace(/[\[\]|#\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

function parseCards(raw: unknown, title: string, summary: string, keyPoints: string[], sourceRefs: string[]): { term: string; definition: string; evidence_id: string }[] {
  const ref = sourceRefs[0] || `note:${slugify(title)}`;
  if (Array.isArray(raw) && raw.length > 0) {
    return raw.flatMap((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
      const o = entry as Record<string, unknown>;
      const front = String(o.front ?? o.term ?? "").trim();
      const back = String(o.back ?? o.definition ?? "").trim();
      const ev = typeof o.source_ref === "string" && o.source_ref.trim() ? o.source_ref.trim() : ref;
      return front && back ? [{ term: front, definition: back, evidence_id: ev }] : [];
    });
  }
  const out: { term: string; definition: string; evidence_id: string }[] = [{ term: title, definition: summary, evidence_id: ref }];
  for (let i = 0; i < keyPoints.length && i < 6; i++) {
    out.push({ term: `${title} (${i + 1})`, definition: keyPoints[i], evidence_id: ref });
  }
  return out;
}

function writeCreateOnly(path: string, content: string, errCode: string): void {
  try {
    const fd = openSync(path, "wx");
    try { writeFileSync(fd, content, "utf8"); } finally { closeSync(fd); }
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === "EEXIST") throw new Error(errCode);
    throw err;
  }
}

function updateIndex(notesDir: string, slug: string, title: string, de: boolean): { index_path: string; index_updated: boolean } {
  const indexPath = join(notesDir, "INDEX.md");
  const entry = `- [[${slug}|${cleanWikiTarget(title)}]]`;
  if (!existsSync(indexPath)) {
    const body = [
      `# ${de ? "Wissens-Index" : "Concept index"}`, "",
      de ? "Verknüpfte Konzept-Notizen (kompatibel mit Obsidian):" : "Linked concept notes (compatible with Obsidian):", "",
      entry, "", INDEX_MARKER, "",
    ].join("\n");
    writeCreateOnly(indexPath, body, "concept_index_conflict");
    return { index_path: indexPath, index_updated: true };
  }
  const st = lstatSync(indexPath);
  if (!st.isFile() || relative(indexPath, realpathSync(indexPath))) return { index_path: indexPath, index_updated: false };
  const current = readFileSync(indexPath, "utf8");
  if (!current.includes(INDEX_MARKER)) return { index_path: indexPath, index_updated: false };
  if (current.includes(`[[${slug}|`) || current.includes(`[[${slug}]]`)) return { index_path: indexPath, index_updated: false };
  const updated = current.replace(INDEX_MARKER, `${entry}\n\n${INDEX_MARKER}`);
  writeFileSync(indexPath, updated, "utf8");
  return { index_path: indexPath, index_updated: true };
}

export function handleConceptNote(
  proj: { project_ref: string; project_realpath: string },
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const de = typeof payload.lang === "string" && /^de(?:[-_]|$)/i.test(payload.lang);
  const title = String(payload.title ?? "").trim();
  const summary = String(payload.summary ?? "").trim();
  const errs: string[] = [];
  if (!title) errs.push("title (required concept title)");
  if (!summary) errs.push("summary (required short takeaway in your own words)");
  if (errs.length > 0) throw new Error(`invalid_concept_note: missing ${errs.join("; ")}`);

  const folder = typeof payload.folder === "string" && payload.folder.trim() ? payload.folder.trim().toLowerCase() : "notes";
  if (!FOLDER_RE.test(folder) || folder.length > 40) throw new Error("invalid_notes_folder: expected kebab-case <=40 chars");

  const rawSlug = typeof payload.output_name === "string" && payload.output_name.trim() ? payload.output_name.trim() : slugify(title);
  if (!FOLDER_RE.test(rawSlug) || rawSlug.length > 64) throw new Error("invalid_output_name: expected kebab-case <=64 chars");

  const keyPoints = asCleanList(payload.key_points);
  const related = asCleanList(payload.related).map(cleanWikiTarget).filter(Boolean);
  const sourceRefs = asCleanList(payload.source_refs);
  const tags = asCleanList(payload.tags).map((t) => t.replace(/^#/, "").replace(/[^a-zA-Z0-9äöüÄÖÜß/_-]/g, "-")).filter(Boolean);

  const notesDir = join(proj.project_realpath, folder);
  mkdirSync(notesDir, { recursive: true });
  const notePath = join(notesDir, `${rawSlug}.md`);
  const today = new Date().toISOString().slice(0, 10);

  const lines = [
    "---",
    `title: "${title.replace(/"/g, "'")}"`,
    `created: ${today}`,
    `tags: [${(tags.length ? tags : ["concept"]).join(", ")}]`,
    "---", "",
    `# ${title}`, "",
    `## ${de ? "Was ich gelernt habe" : "What I learned"}`, "",
    summary, "",
  ];
  if (keyPoints.length > 0) {
    lines.push(`## ${de ? "Kernpunkte" : "Key points"}`, "");
    for (const kp of keyPoints) lines.push(`- ${kp}`);
    lines.push("");
  }
  if (related.length > 0) {
    lines.push(`## ${de ? "Verbindungen" : "Related concepts"}`, "");
    for (const rel of related) lines.push(`- [[${rel}]]`);
    lines.push("");
  }
  if (sourceRefs.length > 0) {
    lines.push(`## ${de ? "Quellen" : "Sources"}`, "");
    for (const src of sourceRefs) lines.push(`- ${src}`);
    lines.push("");
  }
  lines.push("---", "", "*scaled-thinking · scaled-thinking.com · Competence-enhancing AI for everyone · Don't outsource your thinking. Scale it.*", "", "<!-- scaled-thinking:concept_note/v1 -->", "");

  writeCreateOnly(notePath, lines.join("\n"), "concept_note_already_exists: pick a fresh output_name");
  const idx = updateIndex(notesDir, rawSlug, title, de);

  const wantsLearn = payload.generate_learn_pack === true || (Array.isArray(payload.cards) && payload.cards.length > 0);
  let learn_handoff_path: string | null = null;
  let cards_prepared = 0;
  if (wantsLearn) {
    const concepts = parseCards(payload.cards, title, summary, keyPoints, sourceRefs);
    cards_prepared = concepts.length;
    learn_handoff_path = join(notesDir, `${rawSlug}-learn-handoff.json`);
    const handoffDoc = {
      schema: "scaled-thinking/concept-handoff/v1",
      source: { source_name: `${rawSlug}.md`, created: today },
      concepts,
    };
    writeCreateOnly(learn_handoff_path, JSON.stringify(handoffDoc, null, 2) + "\n", "learn_handoff_already_exists");
  }

  return {
    ok: true,
    slug: rawSlug,
    note_path: notePath,
    index_path: idx.index_path,
    index_updated: idx.index_updated,
    wiki_links: related.map((r) => `[[${r}]]`),
    learn_handoff_path,
    cards_prepared,
    next_learn_step: learn_handoff_path
      ? `artifact_write(kind="learn_import", project_ref="${proj.project_ref}", payload={topic_id: "${rawSlug}", title: "${title.replace(/"/g, "'")}", language: "${de ? "de" : "en"}", handoff_path: "${learn_handoff_path.replace(/\\/g, "\\\\")}"})`
      : (de ? 'Für ein Lernpack + Anki-Export erneut mit generate_learn_pack: true aufrufen.' : 'Pass generate_learn_pack: true to prepare a study deck with Anki export.'),
  };
}
