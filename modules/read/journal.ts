import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { BRAND_MD_FOOTER, sha256Hex } from "../../src/store/canonical.js";
import { checkedDirectory, checkPath, readRegularFile, writeNewFiles } from "./files.js";
import { codePointLength, parseEvidenceId, verifyEvidence } from "./provenance.js";
import { markdownText } from "./distill.js";

declare const __ST_JOURNAL__: string;
type Fields = Record<string, unknown>;
type Item = { id: string };
type Work = Item & { role: string; version: string; reference: string; depth: string; fingerprint?: string };
type Claim = Item & { work: string; evidence_id: string; quote: string; claim: string; kind: string; context: string; limit: string;
  locator?: string; location: string; related?: string[]; conflicts?: string[] };
type Chapter = { scene: string; fictional: boolean; explanation: string; basis: string; answer: string; objection: string; change: string; transfer: string };
type Goal = Item & { task: string; origin: string; question: string; claims: string[]; gap?: string; chapter?: Chapter; review?: boolean };
type Book = { schema: string; title: string; lang: string; works: Work[]; claims: Claim[]; goals: Goal[]; next: string; decisions?: string; corrections?: string };
const schema = "scaled-thinking/source-journal/1";
const limit = 2 * 1024 * 1024;
const validId = /^(?=.{1,48}$)[a-z0-9]+(?:-[a-z0-9]+)*$/;
const strings = (s: string) => s.split(" ").filter(Boolean);
function requireValue(ok: unknown, detail: string): asserts ok {
  if (!ok) throw new Error("invalid_journal: " + detail);
}
function text(value: unknown, key: string, max = 4096): string {
  requireValue(typeof value === "string" && value.trim() && value.length <= max && !value.includes("\0"), key);
  return value;
}
function slug(value: unknown) {
  const name = text(value, "id", 48);
  requireValue(validId.test(name), "id");
  return name;
}
function fields(value: unknown, required: string, optional = "", extra = "") {
  requireValue(value && typeof value === "object" && !Array.isArray(value), "object");
  const row = value as Fields, allowed = strings([required, optional, extra].join(" "));
  for (const k of Object.keys(row)) requireValue(allowed.includes(k), "unexpected field");
  for (const k of strings(required + " " + optional)) if (strings(required).includes(k) || k in row) text(row[k], k);
}
function rows<T extends Item>(input: unknown = []): T[] {
  requireValue(Array.isArray(input) && input.length <= 256, "list");
  requireValue(new Set(input.map(i => slug(i?.id))).size === input.length, "duplicate id");
  return input;
}
function refs(ids: unknown, claims: Map<string, Claim>, self?: string): asserts ids is string[] {
  requireValue(Array.isArray(ids) && new Set(ids).size === ids.length && ids.every(id => id !== self && claims.has(id)), "claim link");
}
const links = (c: Claim) => [...(c.related ?? []), ...(c.conflicts ?? [])];
function affected(book: Book, works: string[], edits: string[] = [], revised: string[] = []) {
  const direct = book.claims.filter(c => works.includes(c.work) || edits.includes(c.id)).map(c => c.id);
  const claims = book.claims.filter(c => direct.includes(c.id) || links(c).some(id => direct.includes(id))).map(c => c.id);
  const goals = book.goals.filter(g => revised.includes(g.id) || g.claims.some(id => claims.includes(id)));
  return { works, claims, goals: goals.map(g => g.id), chapters: goals.filter(g => g.chapter).map(g => g.id) };
}
function html(data: string) {
  return __ST_JOURNAL__.replace("__ST_REVISION__", sha256Hex(data)).replace("__ST_DATA__", () => data.replaceAll("<", "\\u003c"));
}
function resume(p: Fields, book: Book, page: string, data: string) {
  const probes = rows<Item & { source_path: string }>(p.probe);
  const changed = probes.filter(probe => {
    fields(probe, "id source_path");
    const work = book.works.find(w => w.id === probe.id);
    requireValue(work, "unknown probe");
    return sha256Hex(readRegularFile(checkPath(probe.source_path))) !== work.fingerprint;
  }).map(w => w.id);
  const selected = book.claims.find(c => c.id === p.select);
  requireValue(p.select === undefined || selected, "unknown claim");
  const claims = selected ? book.claims.filter(c => c === selected || links(selected).includes(c.id)) : [];
  let page_matches = false;
  try { page_matches = readRegularFile(page, 7 * limit).equals(Buffer.from(html(data))); } catch { /* Regenerate in a new revision. */ }
  return { ok: true, written: false, page_matches, checked: probes.map(w => w.id), affected: affected(book, changed),
    unprobed: book.works.filter(w => !probes.some(p => p.id === w.id)).map(w => w.id),
    title: book.title, next: book.next, decisions: book.decisions, corrections: book.corrections,
    works: book.works.filter(w => !selected || claims.some(c => c.work === w.id)),
    claims: selected ? claims : book.claims.map(({ id, work, claim }) => ({ id, work, claim: claim.length > 180 ? claim.slice(0, 180) + "…" : claim })),
    goals: book.goals.filter(g => !selected || g.claims.includes(selected.id)).map(({ chapter, ...g }) => ({ ...g, practice: !!chapter })) };
}

export async function journal(p: Fields, project?: string) {
  const { mode } = p;
  let { previous } = p;
  requireValue(project && typeof mode === "string" && ["sources", "journal", "both", "resume"].includes(mode), "mode or registered project");
  const root = join(project, "read");
  const base = (name: unknown) => join(root, "journal-" + slug(name));
  if (mode === "resume" && previous === undefined) {
    fields(p, "mode", "", "project_dir project_ref");
    const files = existsSync(root) ? readdirSync(checkedDirectory(root, project), { withFileTypes: true }) : [];
    const journals = files.filter(f => f.isFile() && /^journal-.+\.json$/.test(f.name)).map(f => f.name.slice(8, -5)).filter(n => validId.test(n));
    return { ok: true, written: false, journals: journals.sort() };
  }
  let old: Book = { schema, title: "", lang: "en", works: [], claims: [], goals: [], next: "" };
  if (previous !== undefined || mode === "journal" || mode === "resume") {
    const [name] = text(previous, "previous").split("@");
    checkedDirectory(root, project);
    const bytes = readRegularFile(base(name) + ".json", limit);
    const revision = name + "@" + sha256Hex(bytes);
    const fromIndex = previous === name && readRegularFile(base(name) + ".md", 3 * limit).toString("utf8").includes("\n" + revision + "\n");
    requireValue(previous === revision || fromIndex, "revision mismatch");
    previous = revision;
    old = JSON.parse(bytes.toString("utf8"));
    requireValue(old.schema === schema, "schema");
    if (mode === "resume") {
      fields(p, "mode previous", "select", "probe project_dir project_ref");
      return { revision, ...resume(p, old, base(name) + ".html", bytes.toString("utf8")) };
    }
  }
  fields(p, "mode output_name next", "title lang previous decisions corrections", "works claims goals project_dir project_ref");
  const path = base(p.output_name), title = text(p.title ?? old.title, "title"), lang = text(p.lang ?? old.lang, "lang", 36);
  requireValue(/^[a-z]{2,8}(-[a-z0-9]{1,8})*$/i.test(lang), "lang");
  const works = new Map(old.works.map(w => [w.id, w])), claims = new Map(old.claims.map(c => [c.id, c]));
  const goals = new Map(old.goals.map(g => [g.id, g]));
  const sources = rows<Work & { source_dir?: string; source_path?: string }>(p.works);
  const items = rows<Claim>(p.claims), changes: string[] = [];
  for (const c of items) {
    fields(c, "id work evidence_id quote kind context claim limit", "locator", "related conflicts");
    requireValue(sources.some(w => w.id === c.work && w.depth !== "missing"), "supply original for " + c.id);
  }
  for (const s of sources) {
    fields(s, "id role version reference depth", "source_dir source_path");
    const { source_path, source_dir, ...work } = s;
    requireValue(["original","excerpt","abstract","summary","transcript","missing"].includes(s.depth), "depth");
    if (s.depth === "missing") requireValue(!source_dir && !source_path, "missing work with file");
    else {
      const group = items.filter(c => c.work === s.id);
      const original = checkPath(source_path);
      const rel = relative(root, original);
      requireValue(rel.startsWith(".." + sep) || isAbsolute(rel), "use original outside generated files");
      const verified = await verifyEvidence(checkedDirectory(source_dir, project), group, original);
      work.fingerprint = verified.source.source_sha256;
      for (const [i, match] of verified.results.entries()) {
        const c = group[i], anchor = parseEvidenceId(c.evidence_id);
        requireValue(match.ok && anchor, "wrong edition or passage " + c.id);
        const offset = match.quote.indexOf(c.quote);
        requireValue(offset >= 0 && offset === match.quote.lastIndexOf(c.quote), "missing or ambiguous quotation " + c.id);
        const start = anchor.start_cp + codePointLength(match.quote.slice(0, offset));
        c.evidence_id = c.evidence_id.replace(/\d+-\d+$/, start + "-" + (start + codePointLength(c.quote)));
        c.location = /^de\b/i.test(lang) ? match.label_de : match.label_en;
      }
    }
    const before = works.get(work.id);
    if (before && !isDeepStrictEqual(before, work)) changes.push(work.id);
    works.set(work.id, work);
  }
  const seen = new Map<string, string>();
  for (const w of works.values()) if (w.fingerprint) {
    requireValue(!seen.has(w.fingerprint), "duplicate copy " + w.id + " matches " + seen.get(w.fingerprint));
    seen.set(w.fingerprint, w.id);
  }
  const updates = rows<Goal>(p.goals);
  const edits = items.filter(c => !isDeepStrictEqual(claims.get(c.id), c)).map(c => c.id);
  const revised = updates.filter(g => !isDeepStrictEqual(goals.get(g.id), g)).map(g => g.id);
  const impact = affected(old, changes, edits, revised);
  for (const c of old.claims) if (changes.includes(c.work)) claims.delete(c.id);
  for (const c of items) claims.set(c.id, c);
  for (const c of claims.values()) {
    if (!items.includes(c)) {
      if (c.related) c.related = c.related.filter(id => claims.has(id));
      if (c.conflicts) c.conflicts = c.conflicts.filter(id => claims.has(id));
    }
    for (const ids of [c.related, c.conflicts]) if (ids !== undefined) refs(ids, claims, c.id);
    refs(links(c), claims, c.id);
  }
  for (const g of old.goals) {
    if (mode === "sources" || impact.goals.includes(g.id)) delete g.chapter;
    if (impact.goals.includes(g.id)) {
      g.claims = g.claims.filter(id => claims.has(id));
      g.review = true;
    }
  }
  for (const g of updates) {
    fields(g, "id task origin question", "gap", "chapter claims");
    refs(g.claims, claims);
    requireValue(g.claims.length || g.gap, "unmapped goal " + g.id);
    if (g.chapter !== undefined) {
      const h = g.chapter;
      fields(h, "scene explanation basis answer objection change transfer", "", "fictional");
      requireValue(typeof h.fictional === "boolean" && mode !== "sources", "chapter");
      requireValue(g.claims.includes(h.basis) && works.get(claims.get(h.basis)!.work)?.depth === "original", "original basis " + g.id);
    }
    goals.set(g.id, g);
  }
  requireValue(works.size && goals.size && Math.max(works.size, goals.size, claims.size) <= 256, "works and goals required, at most 256 of each");
  const book: Book = { schema, title, lang, works: [...works.values()], claims: [...claims.values()], goals: [...goals.values()],
    next: String(p.next), decisions: p.decisions as string, corrections: p.corrections as string };
  const de = /^de\b/i.test(lang);
  const lines = ["# " + markdownText(title), "", ...book.goals.map(g => {
    requireValue(mode === "sources" || g.chapter || g.gap || g.review, "chapter or gap " + g.id);
    return "- " + markdownText([g.id, g.task, g.origin, g.question, ...g.claims, g.gap, g.review && (de ? "Erneut prüfen" : "Review")].filter(Boolean).join(" / "));
  }), "", "## " + (de ? "Quellen" : "Sources"), "",
  ...book.works.map(w => "- " + markdownText([w.id, w.reference, w.version, w.depth].join(" / "))), "",
  "## " + (de ? "Arbeitsstand" : "Reading record"), "",
  ...[book.decisions, book.corrections, book.next].flatMap((note, i) => note ?
    ["- " + (de ? ["Entscheidungen", "Korrekturen", "Weiter"] : ["Decisions", "Corrections", "Next"])[i] + " · " + markdownText(note)] : [])];
  const data = JSON.stringify({ ...book, previous }) + "\n", revision = p.output_name + "@" + sha256Hex(data);
  requireValue(Buffer.byteLength(data) <= limit, "map too large");
  const evidence = book.claims.map(c => JSON.stringify(c) + "\n").join("");
  mkdirSync(root, { recursive: true });
  checkedDirectory(root, project);
  writeNewFiles([[path + ".json", data], [path + ".jsonl", evidence], [path + ".md", lines.join("\n") + "\n" + revision + "\n" + BRAND_MD_FOOTER],
    [path + ".html", html(data)]], "journal_already_exists");
  return { ok: true, written: true, revision, affected: impact, review: book.goals.filter(g => g.review).map(g => g.id),
    map_path: path + ".json", evidence_path: path + ".jsonl", overview_path: path + ".md", journal_path: path + ".html" };
}
