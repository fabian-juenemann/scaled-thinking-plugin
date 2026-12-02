import { HOUR_MS, iso, type Card, type ReviewLogEntry } from "./store.js";

// Three boxes: 1 -> next day, 2 -> in 3 days, 3 -> in 7 days.
export const BOX_HOURS: Record<1 | 2 | 3, number> = { 1: 24, 2: 72, 3: 168 };
export type Rating = 1 | 2 | 3 | 4;

export function parseRating(raw: unknown): Rating {
  const n = Number(raw);
  if (n !== 1 && n !== 2 && n !== 3 && n !== 4) throw new Error("invalid_rating: use 1 (again), 2 (hard), 3 (good) or 4 (easy)");
  return n as Rating;
}

// 1 again and 2 hard -> box 1, 3 good -> one box up, 4 easy -> box 3.
export function nextBox(box: 1 | 2 | 3, rating: Rating): 1 | 2 | 3 {
  if (rating <= 2) return 1;
  if (rating === 4) return 3;
  return Math.min(box + 1, 3) as 1 | 2 | 3;
}

// The log keeps card_id, ts_utc, rating and due date so a later move to a spaced repetition scheduler can replay it.
export function rateCard(card: Card, rating: Rating, nowMs: number): ReviewLogEntry {
  const before = card.box;
  const after = nextBox(before, rating);
  card.box = after;
  card.due_utc = iso(nowMs + BOX_HOURS[after] * HOUR_MS);
  return { card_id: card.id, ts_utc: iso(nowMs), rating, box_before: before, box_after: after, due_utc: card.due_utc };
}
