import type { Item } from "./store.js";

// Deterministic scoring thresholds and verdict precedence for paired pre/post study checks.
export const DEFAULT_SCORING_CONFIG = {
  known_threshold: 70, pass_threshold: 70, min_gain_points: 20, small_basis_pairs: 10 as number | null,
  decline_points: 15, decline_min_pairs: 10, posttest_delay_hours: 168,
};
export type ScoringConfig = typeof DEFAULT_SCORING_CONFIG;
export type Verdict = "not_scorable" | "not_retained" | "known_before" | "learned" | "not_yet";
export interface PairedScore {
  pre: number | null; post: number | null; gain: number | null; groups: string[]; verdict: Verdict; pairs: number; declined: boolean; small_basis: boolean;
}

// Same result as Python str.casefold() for German text: NFKC folds ligatures, sharp s becomes "ss", final sigma becomes sigma.
export function normalizeAnswer(s: string): string {
  return String(s).normalize("NFKC").replace(/[ßẞ]/g, "ss").toLowerCase().replace(/ς/g, "σ").replace(/\s+/g, " ").trim();
}

// Exact decimal as [scaled integer, scale]; rejects NaN, Infinity, empty and absurd exponents.
function decimal(raw: unknown): [bigint, number] | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const m = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d{1,3}))?$/.exec(String(raw).trim());
  if (!m || !(m[2] + (m[3] ?? "")).length) return null;
  const frac = m[3] ?? "";
  let scale = frac.length - Number(m[4] ?? 0);
  let n = BigInt((m[2] + frac) || "0");
  if (scale < 0) { n *= 10n ** BigInt(-scale); scale = 0; }
  return [m[1] === "-" ? -n : n, scale];
}

export const isDecimal = (raw: unknown): boolean => decimal(raw) !== null;

function withinTolerance(value: unknown, target: unknown, tolerance: unknown): boolean {
  const v = decimal(value);
  const t = decimal(target);
  const tol = decimal(tolerance ?? "0");
  if (!v || !t || !tol || tol[0] < 0n) return false;
  const scale = Math.max(v[1], t[1], tol[1]);
  const up = (d: [bigint, number]): bigint => d[0] * 10n ** BigInt(scale - d[1]);
  const diff = up(v) - up(t);
  return (diff < 0n ? -diff : diff) <= up(tol);
}

function choiceIndices(response: string[], size: number): number[] | null {
  const out: number[] = [];
  for (const raw of response) {
    const s = String(raw).trim();
    if (!/^[+-]?\d{1,6}$/.test(s)) return null;
    const i = Number(s);
    if (i < 0 || i >= size || out.includes(i)) return null;
    out.push(i);
  }
  return out;
}

const sameSet = (a: number[], b: number[]): boolean => a.length === b.length && a.every((x) => b.includes(x));

// response holds display indices; order maps display index -> original option index.
export function gradeItem(item: Pick<Item, "format" | "answer">, response: string[], order: number[]): boolean {
  if (!Array.isArray(response)) return false;
  const ans = item.answer || {};
  if (item.format === "single_choice" || item.format === "multiple_choice") {
    const picked = choiceIndices(response, order.length);
    if (!picked) return false;
    const correct = Array.from(new Set(ans.correct || []));
    return correct.length > 0 && sameSet(picked.map((i) => order[i]), correct);
  }
  if (response.length !== 1) return false;
  if (item.format === "short_exact") return (ans.accepted || []).map(normalizeAnswer).includes(normalizeAnswer(response[0]));
  if (item.format === "number") return withinTolerance(response[0], ans.value, ans.tolerance);
  return false;
}

export function computePairedScore(pre: Record<string, boolean>, post: Record<string, boolean>, cfg: ScoringConfig = DEFAULT_SCORING_CONFIG): PairedScore {
  const groups = Object.keys(pre).filter((g) => Object.prototype.hasOwnProperty.call(post, g)).sort();
  const pairs = groups.length;
  if (pairs === 0) {
    return { pre: null, post: null, gain: null, groups: [], verdict: "not_scorable", pairs: 0, declined: false, small_basis: cfg.small_basis_pairs !== null };
  }
  const preCorrect = groups.filter((g) => pre[g] === true).length;
  const postCorrect = groups.filter((g) => post[g] === true).length;
  const before = (100 * preCorrect) / pairs;
  const after = (100 * postCorrect) / pairs;
  const gain = after - before;
  let verdict: Verdict = "not_yet";
  if (pairs >= cfg.decline_min_pairs && (100 * (preCorrect - postCorrect)) / pairs >= cfg.decline_points) verdict = "not_retained";
  else if (before >= cfg.known_threshold) verdict = "known_before";
  else if (after >= cfg.pass_threshold && gain >= cfg.min_gain_points) verdict = "learned";
  return {
    pre: before, post: after, gain, groups, verdict, pairs, declined: gain < 0,
    small_basis: cfg.small_basis_pairs !== null && pairs < cfg.small_basis_pairs,
  };
}
