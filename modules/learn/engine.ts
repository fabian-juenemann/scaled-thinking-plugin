import { randomInt } from "node:crypto";
import { parseRating, rateCard } from "./leitner.js";
import { DEFAULT_SCORING_CONFIG, gradeItem, normalizeAnswer, type PairedScore } from "./scoring.js";
import { eligibleGroups, HOUR_MS, iso, mutateTopic, pairedResult, type Item, type ReviewLogEntry, type TestRun, type Topic } from "./store.js";

// Mulberry32: tiny seeded generator, so a stored seed always reproduces the same option order.
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(list: T[], rnd: () => number): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const byId = (a: Item, b: Item): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
// 50 questions keep one test page far below the 256 KiB form limit of the local page.
export const MAX_TEST_GROUPS = 50;
const isChoice = (it: Item): boolean => it.format === "single_choice" || it.format === "multiple_choice";

function assign(item: Item, to: "pre" | "post", rnd: () => number, nowMs: number): TestRun["items"][number] {
  item.assigned_to = to;
  item.seen_at = iso(nowMs);
  return { item_id: item.id, parallel_group: item.parallel_group, order: isChoice(item) ? shuffle(item.options.map((_, i) => i), rnd) : [] };
}

const newRun = (seed: number, nowMs: number, items: TestRun["items"]): TestRun =>
  ({ seed, started_at_utc: iso(nowMs), completed_at_utc: null, items, responses: {}, results: {} });

// Day 0: one unseen checked item per paired group; a second call returns the same assignment.
export function startOrGetPretest(topicId: string, nowMs: number): TestRun {
  return mutateTopic(topicId, (d) => {
    if (d.pretest) return d.pretest;
    const groups = eligibleGroups(d);
    if (!groups.size) throw new Error("pretest_needs_checked_pairs: import at least one group with two checked items");
    const seed = randomInt(1, 2 ** 31 - 1);
    const rnd = mulberry32(seed);
    const items = [...groups.keys()].sort().slice(0, MAX_TEST_GROUPS).map((g) => {
      const pool = groups.get(g)!.sort(byId);
      return assign(pool[Math.floor(rnd() * pool.length)], "pre", rnd, nowMs);
    });
    d.pretest = newRun(seed, nowMs, items);
    return d.pretest;
  });
}

export function cleanResponses(raw: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const values: unknown[] = Array.isArray(v) ? v : [v];
    out[k] = values.slice(0, 20).map((x) => String(x ?? "").slice(0, 500)).filter((x) => x.trim() !== "");
  }
  return out;
}

function gradeRun(d: Topic, run: TestRun | null, responses: Record<string, string[]>, nowMs: number, label: string): void {
  if (!run) throw new Error(`${label}_not_started`);
  if (run.completed_at_utc) throw new Error(`${label}_already_submitted`);
  for (const a of run.items) {
    const item = d.items.find((i) => i.id === a.item_id);
    // A German decimal comma ("0,3") is read as "0.3" before grading; the scoring rules stay unchanged.
    const r = (responses[a.item_id] || []).map((x) => (item?.format === "number" && /^\s*[+-]?\d+,\d+\s*$/.test(x) ? x.replace(",", ".") : x));
    run.responses[a.item_id] = r;
    run.results[a.item_id] = !!item && gradeItem(item, r, a.order);
  }
  run.completed_at_utc = iso(nowMs);
}

export function submitPretest(topicId: string, responses: unknown, nowMs: number): void {
  mutateTopic(topicId, (d) => {
    gradeRun(d, d.pretest, cleanResponses(responses), nowMs, "pretest");
    for (const c of d.cards) c.due_utc = iso(nowMs);
  });
}

// Day 7: hard 168 hour UTC lock, then only never seen, never assigned twins with a different prompt.
export function startOrGetPosttest(topicId: string, nowMs: number): TestRun {
  return mutateTopic(topicId, (d) => {
    if (d.posttest) return d.posttest;
    const pre = d.pretest;
    if (!pre?.completed_at_utc) throw new Error("pretest_not_completed");
    if (nowMs - Date.parse(pre.completed_at_utc) < DEFAULT_SCORING_CONFIG.posttest_delay_hours * HOUR_MS) throw new Error("posttest_locked_168h");
    const seed = randomInt(1, 2 ** 31 - 1);
    const rnd = mulberry32(seed);
    const items = pre.items.flatMap((p) => {
      const prompt = normalizeAnswer(d.items.find((i) => i.id === p.item_id)?.prompt ?? "");
      const pool = d.items.filter((i) => i.parallel_group === p.parallel_group && i.review === "checked" && i.seen_at === null && i.assigned_to === null && normalizeAnswer(i.prompt) !== prompt).sort(byId);
      return pool.length ? [assign(pool[Math.floor(rnd() * pool.length)], "post", rnd, nowMs)] : [];
    });
    if (!items.length) throw new Error("posttest_no_unseen_twins");
    d.posttest = newRun(seed, nowMs, items);
    return d.posttest;
  });
}

export function submitPosttest(topicId: string, responses: unknown, nowMs: number): PairedScore {
  return mutateTopic(topicId, (d) => {
    gradeRun(d, d.posttest, cleanResponses(responses), nowMs, "posttest");
    return pairedResult(d);
  });
}

// Looking at a draft burns it: seen_at is stamped at once, so it can never enter an unseen test pool.
// Returns review metadata only; the question text is shown on the local page, never in the chat.
export function viewOrReviewDraft(topicId: string, itemId: unknown, approve: boolean, nowMs: number): { id: string; review: Item["review"]; seen_at: string } {
  return mutateTopic(topicId, (d) => {
    const it = d.items.find((i) => i.id === itemId);
    if (!it) throw new Error("unknown_item");
    if (it.review !== "draft") throw new Error("item_not_draft: only draft items can be reviewed");
    const seen = (it.seen_at ??= iso(nowMs));
    if (approve) it.review = "checked";
    return { id: it.id, review: it.review, seen_at: seen };
  });
}

export function ratePracticeCard(topicId: string, cardId: unknown, rating: unknown, nowMs: number): ReviewLogEntry {
  const r = parseRating(rating);
  return mutateTopic(topicId, (d) => {
    if (!d.pretest?.completed_at_utc) throw new Error("practice_locked_until_pretest");
    if (d.posttest && !d.posttest.completed_at_utc) throw new Error("practice_paused_during_posttest");
    const card = d.cards.find((c) => c.id === cardId);
    if (!card) throw new Error("unknown_card");
    const entry = rateCard(card, r, nowMs);
    d.review_log.push(entry);
    return entry;
  });
}
