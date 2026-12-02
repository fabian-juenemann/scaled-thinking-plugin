import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { atomicWriteJson } from "../../src/store/config.js";
import { withStateLock } from "../../src/store/lock.js";
import { getStatePath } from "../../src/store/paths.js";
import { computePairedScore, DEFAULT_SCORING_CONFIG, normalizeAnswer } from "./scoring.js";

export const TOPIC_SCHEMA = "scaled-thinking/learn-topic/v1";
export type Format = "single_choice" | "multiple_choice" | "short_exact" | "number";
export interface Answer { correct?: number[]; accepted?: string[]; value?: string | number; tolerance?: string | number }
export interface Item {
  id: string; concept_id: string; parallel_group: string; format: Format; prompt: string; options: string[]; answer: Answer;
  explanation?: string; review: "draft" | "checked"; seen_at: string | null; assigned_to: null | "pre" | "post";
}
export interface Card { id: string; concept_id: string; front: string; back: string; source_ref?: string; box: 1 | 2 | 3; due_utc: string }
export interface TestRun {
  seed: number; started_at_utc: string; completed_at_utc: string | null;
  items: Array<{ item_id: string; parallel_group: string; order: number[] }>;
  responses: Record<string, string[]>; results: Record<string, boolean>;
}
export interface ReviewLogEntry { card_id: string; ts_utc: string; rating: 1 | 2 | 3 | 4; box_before: number; box_after: number; due_utc: string }
export interface Topic {
  schema: typeof TOPIC_SCHEMA; topic: { id: string; title: string; language: string }; ai_authored: boolean; created_at_utc: string;
  cards: Card[]; items: Item[]; pretest: TestRun | null; posttest: TestRun | null; review_log: ReviewLogEntry[];
}

const TOPIC_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const HOUR_MS = 3600 * 1000;
export const iso = (ms: number): string => new Date(ms).toISOString();

export function checkTopicId(id: unknown): string {
  if (typeof id !== "string" || id.length > 80 || !TOPIC_RE.test(id)) throw new Error("invalid_topic_id: use lowercase letters, digits and single hyphens (max 80)");
  return id;
}

// All learner data lives only in the private state folder, never in the project.
export function learnDir(): string {
  const dir = getStatePath("privat", "learn");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}
const topicFile = (id: string): string => join(learnDir(), `${checkTopicId(id)}.json`);

export function nowUtcMs(overrideUtc?: string): number {
  const raw = overrideUtc ?? process.env.SCALED_THINKING_LEARN_NOW_UTC;
  if (!raw) return Date.now();
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) throw new Error("invalid_learn_clock");
  return ms;
}

export function topicExists(id: string): boolean { return existsSync(topicFile(id)); }

export function listTopicIds(): string[] {
  return readdirSync(learnDir()).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).filter((id) => TOPIC_RE.test(id)).sort();
}

export function loadTopic(id: string): Topic {
  const file = topicFile(id);
  if (!existsSync(file)) throw new Error(`unknown_topic: ${id}`);
  const data = JSON.parse(readFileSync(file, "utf8")) as Topic;
  if (data?.schema !== TOPIC_SCHEMA || data.topic?.id !== id) throw new Error("invalid_topic_file");
  return data;
}

export function saveTopic(data: Topic): void { atomicWriteJson(topicFile(data.topic.id), data); }

// Every mutation runs read-modify-write under the shared state lock, so concurrent calls never double-assign.
export function mutateTopic<T>(id: string, fn: (data: Topic) => T): T {
  return withStateLock(() => {
    const data = loadTopic(id);
    const out = fn(data);
    saveTopic(data);
    return out;
  });
}

export function createOrMutateTopic<T>(id: string, init: () => Topic, fn: (data: Topic) => T): T {
  return withStateLock(() => {
    const data = topicExists(id) ? loadTopic(id) : init();
    const out = fn(data);
    saveTopic(data);
    return out;
  });
}

// Groups with at least two checked, never seen, never assigned items with different prompts keep an unseen twin for day 7.
export function eligibleGroups(data: Topic): Map<string, Item[]> {
  const groups = new Map<string, Item[]>();
  for (const it of data.items) {
    if (it.review !== "checked" || it.seen_at !== null || it.assigned_to !== null) continue;
    groups.set(it.parallel_group, [...(groups.get(it.parallel_group) || []), it]);
  }
  for (const [g, list] of groups) if (new Set(list.map((i) => normalizeAnswer(i.prompt))).size < 2) groups.delete(g);
  return groups;
}

export function pairedResult(data: Topic): ReturnType<typeof computePairedScore> {
  const byGroup = (run: TestRun | null): Record<string, boolean> => Object.fromEntries((run?.items || [])
    .filter((a) => a.item_id in run!.results).map((a) => [a.parallel_group, run!.results[a.item_id]]));
  return computePairedScore(byGroup(data.pretest), byGroup(data.posttest));
}

export const HONESTY = {
  ai: ["◌ KI kennt Fragen / Fremdprüfung ungeprüft", "◌ AI knows questions / external check unchecked"],
  file: ["◌ Fragen aus eigener Datei / Prüfung ungeprüft", "◌ Questions from your own file / check unchecked"],
};

export function stageOf(data: Topic, nowMs: number): string {
  const pre = data.pretest;
  const post = data.posttest;
  if (!pre) return eligibleGroups(data).size > 0 ? "pretest_ready" : "needs_checked_items";
  if (!pre.completed_at_utc) return "pretest_in_progress";
  if (!post) return nowMs >= unlockMs(data)! ? "posttest_ready" : "practice_waiting_posttest";
  return post.completed_at_utc ? "completed" : "posttest_in_progress";
}

export function unlockMs(data: Topic): number | null {
  const done = data.pretest?.completed_at_utc;
  return done ? Date.parse(done) + DEFAULT_SCORING_CONFIG.posttest_delay_hours * HOUR_MS : null;
}

export const dueCards = (data: Topic, nowMs: number): Card[] => data.pretest?.completed_at_utc
  ? data.cards.filter((c) => Date.parse(c.due_utc) <= nowMs).sort((a, b) => Date.parse(a.due_utc) - Date.parse(b.due_utc) || a.id.localeCompare(b.id))
  : [];

// Aggregate telemetry only: no answers, no answer keys, no per-item results, no prompts.
// Below two pairs any percentage equals a single answer's correctness, so the outcome stays in the browser.
export function buildSafeSummary(data: Topic, nowMs: number): Record<string, unknown> {
  const unlock = unlockMs(data);
  const postDone = !!data.posttest?.completed_at_utc;
  const score = postDone ? pairedResult(data) : null;
  const label = data.ai_authored ? HONESTY.ai : HONESTY.file;
  const proof = !score ? null : score.pairs < 2 ? { pairs: score.pairs, small_basis: true, browser_only: true }
    : { verdict: score.verdict, pairs: score.pairs, pre_pct: score.pre, post_pct: score.post, gain_pct: score.gain, small_basis: score.small_basis, declined: score.declined };
  return {
    topic_id: data.topic.id, title: data.topic.title, language: data.topic.language, ai_authored: data.ai_authored,
    honesty_label_de: label[0], honesty_label_en: label[1], stage: stageOf(data, nowMs),
    card_count: data.cards.length, due_cards: dueCards(data, nowMs).length,
    draft_count: data.items.filter((i) => i.review === "draft").length, checked_count: data.items.filter((i) => i.review === "checked").length,
    pretest_done: !!data.pretest?.completed_at_utc, posttest_unlock_utc: unlock === null ? null : iso(unlock),
    hours_until_posttest: unlock === null ? null : Math.max(0, Math.ceil((unlock - nowMs) / HOUR_MS)), posttest_done: postDone,
    proof,
  };
}

export function moduleSummary(data: Topic, nowMs: number): Record<string, unknown> {
  const s = buildSafeSummary(data, nowMs);
  const proof = s.proof as { verdict?: string; pairs: number; small_basis: boolean; browser_only?: true } | null;
  const verdict = proof?.browser_only ? { browser_only: true } : { verdict: proof?.verdict ?? null };
  return { topic_id: s.topic_id, stage: s.stage, due_count: s.due_cards, ...verdict, pairs: proof?.pairs ?? 0, small_basis: proof?.small_basis ?? null, ai_authored: s.ai_authored };
}
