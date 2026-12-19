import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { assertNotPrivatePath } from "../../src/store/privacy.js";
import { isDecimal } from "./scoring.js";
import { buildSafeSummary, checkTopicId, createOrMutateTopic, iso, TOPIC_SCHEMA, type Answer, type Card, type Format, type Item, type Topic } from "./store.js";

const MAX_BYTES = 1024 * 1024;
const MAX_CSV_ROWS = 500;
const FORMATS = new Set(["single_choice", "multiple_choice", "short_exact", "number"]);
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
type Raw = Record<string, unknown>;

export function readLocalText(path: unknown): string {
  if (typeof path !== "string" || !isAbsolute(path)) throw new Error("invalid_source_path: expected an absolute file path");
  assertNotPrivatePath(path);
  const st = lstatSync(path);
  if (!st.isFile()) throw new Error("invalid_source_path: expected a regular file without links");
  if (st.size > MAX_BYTES) throw new Error("learn_file_too_large: max 1 MiB");
  return readFileSync(path, "utf8").replace(/^﻿/, "");
}

// A fixed error code: a parser message could quote unseen question or answer text from the file.
function parseJsonFile(path: unknown): Raw {
  const raw = readLocalText(path);
  try { return JSON.parse(raw) as Raw; } catch { throw new Error("invalid_learn_json"); }
}

function text(v: unknown, field: string, max = 2000): string {
  if (typeof v !== "string" || !v.trim() || v.length > max) throw new Error(`invalid_learn_field: ${field}`);
  return v.trim();
}

function idOf(v: unknown, field: string): string {
  if (typeof v !== "string" || !ID_RE.test(v)) throw new Error(`invalid_learn_field: ${field}`);
  return v;
}

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]);

function parseItem(raw: Raw, n: number): Item {
  const at = `items[${n}]`;
  const format = raw?.format as Format;
  if (!FORMATS.has(format)) throw new Error(`invalid_learn_field: ${at}.format`);
  const choice = format === "single_choice" || format === "multiple_choice";
  const options = choice ? list(raw.options).map((o, k) => text(o, `${at}.options[${k}]`, 500)) : [];
  if (choice && (options.length < 2 || options.length > 12)) throw new Error(`invalid_learn_field: ${at}.options`);
  const a = (raw.answer || {}) as Raw;
  let answer: Answer;
  if (choice) {
    const correct = Array.from(new Set(list(a.correct).map(Number)));
    if (!correct.length || correct.some((c) => !Number.isInteger(c) || c < 0 || c >= options.length) || (format === "single_choice" && correct.length !== 1)) throw new Error(`invalid_learn_field: ${at}.answer.correct`);
    answer = { correct };
  } else if (format === "short_exact") {
    const accepted = list(a.accepted).map((s, k) => text(s, `${at}.answer.accepted[${k}]`, 200));
    if (!accepted.length) throw new Error(`invalid_learn_field: ${at}.answer.accepted`);
    answer = { accepted };
  } else {
    if (!isDecimal(a.value) || !isDecimal(a.tolerance ?? "0")) throw new Error(`invalid_learn_field: ${at}.answer.value`);
    answer = { value: String(a.value), tolerance: String(a.tolerance ?? "0") };
  }
  const id = idOf(raw.id, `${at}.id`);
  const concept = idOf(raw.concept_id ?? id, `${at}.concept_id`);
  const explanation = typeof raw.explanation === "string" && raw.explanation.trim() ? { explanation: raw.explanation.trim().slice(0, 2000) } : {};
  return {
    id, concept_id: concept, parallel_group: idOf(raw.parallel_group ?? concept, `${at}.parallel_group`), format, prompt: text(raw.prompt, `${at}.prompt`),
    options, answer, ...explanation, review: raw.review === "checked" ? "checked" : "draft", seen_at: null, assigned_to: null,
  };
}

function parseCard(raw: Raw, n: number, id: string, nowMs: number): Card {
  const at = `cards[${n}]`;
  const ref = typeof raw?.source_ref === "string" && raw.source_ref.trim() ? { source_ref: raw.source_ref.trim().slice(0, 300) } : {};
  return { id, concept_id: idOf(raw.concept_id ?? id, `${at}.concept_id`), front: text(raw?.front, `${at}.front`), back: text(raw?.back, `${at}.back`), ...ref, box: 1, due_utc: iso(nowMs) };
}

// RFC 4180: quoted fields may hold separators, doubled quotes and line breaks. Semicolon files (common in German spreadsheets) are detected.
export function parseCsv(input: string): string[][] {
  const first = input.split(/\r?\n/, 1)[0] || "";
  const sep = !first.includes(",") && first.includes(";") ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (input[i + 1] === '"') { field += '"'; i++; } else quoted = false;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === sep) { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && input[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (quoted) throw new Error("csv_unterminated_quote");
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

function csvCards(input: string): Raw[] {
  if (Buffer.byteLength(input, "utf8") > MAX_BYTES) throw new Error("learn_file_too_large: max 1 MiB");
  const rows = parseCsv(input);
  if (rows.length && /^(front|vorderseite)$/i.test(rows[0][0]?.trim() ?? "") && /^(back|r(ü|ue)ckseite)$/i.test(rows[0][1]?.trim() ?? "")) rows.shift();
  if (rows.length > MAX_CSV_ROWS) throw new Error(`csv_too_many_rows: max ${MAX_CSV_ROWS}`);
  return rows.map((r, n) => {
    if (r.length !== 2) throw new Error(`csv_expected_two_columns: row ${n + 1}`);
    return { front: r[0], back: r[1] };
  });
}

// Honesty rule: only a file loaded from disk and declared external_file counts as not written by the chat assistant.
export function importTopic(p: Raw, nowMs: number): Raw {
  const sources = ["handoff_path", "csv_path", "csv_text", "source_path", "data"].filter(key => p[key] !== undefined);
  if (sources.length !== 1) throw new Error("invalid_learn_import: provide exactly one source");
  let cards: unknown[] = [];
  let items: unknown[] = [];
  let meta: Raw = {};
  let fromFile = false;
  if (p.handoff_path !== undefined) {
    fromFile = true;
    const h = parseJsonFile(p.handoff_path);
    if (h?.schema !== "scaled-thinking/concept-handoff/v1" || !Array.isArray(h.concepts)) throw new Error("invalid_concept_handoff");
    cards = (h.concepts as Raw[]).map((c) => ({ front: c?.term, back: c?.definition, source_ref: c?.evidence_id }));
  } else if (p.csv_path !== undefined || p.csv_text !== undefined) {
    fromFile = p.csv_path !== undefined;
    cards = csvCards(fromFile ? readLocalText(p.csv_path) : String(p.csv_text));
  } else {
    fromFile = p.source_path !== undefined;
    if (!fromFile && JSON.stringify(p.data ?? null).length > MAX_BYTES) throw new Error("learn_file_too_large: max 1 MiB");
    const doc = (fromFile ? parseJsonFile(p.source_path) : p.data) as Raw;
    if (!doc || doc.schema_version !== 1) throw new Error("invalid_learn_import: expected schema_version 1");
    meta = (doc.topic || {}) as Raw;
    cards = list(doc.cards);
    items = list(doc.items);
  }
  const topicId = checkTopicId(p.topic_id ?? meta.id);
  const aiAuthored = !(fromFile && p.source_origin === "external_file");
  const language = String(meta.language ?? p.language ?? "en");
  if (!/^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/.test(language)) throw new Error("invalid_learn_field: topic.language");
  const init = (): Topic => ({
    schema: TOPIC_SCHEMA, topic: { id: topicId, title: text(meta.title ?? p.title ?? topicId, "topic.title", 200), language },
    ai_authored: aiAuthored, created_at_utc: iso(nowMs), cards: [], items: [], pretest: null, posttest: null, review_log: [],
  });
  return createOrMutateTopic(topicId, init, (d) => {
    const newItems = items.map((it, n) => parseItem(it as Raw, n));
    if (newItems.length && d.pretest) throw new Error("items_locked_after_pretest");
    const ids = new Set(d.cards.map((c) => c.id));
    let next = d.cards.length;
    const newCards = cards.map((c, n) => {
      const raw = (c || {}) as Raw;
      let id = raw.id === undefined ? "" : idOf(raw.id, `cards[${n}].id`);
      while (!id || ids.has(id)) { if (raw.id !== undefined) throw new Error(`duplicate_card_id: ${id}`); id = `card-${++next}`; }
      ids.add(id);
      return parseCard(raw, n, id, nowMs);
    });
    const itemIds = new Set(d.items.map((i) => i.id));
    for (const it of newItems) { if (itemIds.has(it.id)) throw new Error(`duplicate_item_id: ${it.id}`); itemIds.add(it.id); }
    if (d.cards.length + newCards.length > 5000 || d.items.length + newItems.length > 2000) throw new Error("learn_topic_too_large");
    if (newCards.length || newItems.length) d.ai_authored ||= aiAuthored;
    d.cards.push(...newCards);
    d.items.push(...newItems);
    return { ok: true, topic_id: topicId, cards_added: newCards.length, items_added: newItems.length, summary: buildSafeSummary(d, nowMs) };
  });
}

// Anki plain text import format: only card fronts and backs, never test items or answer keys.
// Create-only: an existing file is never replaced; a fresh output_name slug gives a second export.
export function exportAnki(d: Topic, projectDir: unknown, outputName?: unknown): Raw {
  if (typeof projectDir !== "string" || !isAbsolute(projectDir) || !lstatSync(projectDir).isDirectory()) throw new Error("project_not_registered");
  if (outputName !== undefined && (typeof outputName !== "string" || outputName.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(outputName))) throw new Error("invalid_export_output_name");
  const dir = join(projectDir, "learn");
  const st = lstatSync(dir, { throwIfNoEntry: false });
  if (!st) mkdirSync(dir);
  else if (!st.isDirectory()) throw new Error("invalid_learn_folder: expected a plain folder without links");
  const file = join(dir, outputName ? `${d.topic.id}-${outputName}-anki.txt` : `${d.topic.id}-anki.txt`);
  const clean = (s: string): string => s.replace(/[\t\r\n]+/g, " ").trim();
  const body = "#separator:Tab\n#html:false\n" + d.cards.map((c) => `${clean(c.front)}\t${clean(c.back)}\n`).join("");
  try {
    writeFileSync(file, body, { encoding: "utf8", flag: "wx" });
  } catch (err: unknown) {
    if ((err as { code?: string })?.code === "EEXIST") throw new Error("export_file_already_exists: pick a fresh output_name");
    throw err;
  }
  return { ok: true, topic_id: d.topic.id, file, cards_exported: d.cards.length };
}
