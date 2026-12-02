import { closeSync, existsSync, fsyncSync, openSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import { normalize } from "node:path";
import { canonicalJson, canonicalSha256 } from "./canonical.js";
import { readMetaStrict, withStateLock } from "./lock.js";
import { getStatePath } from "./paths.js";

export {
  verifyProjectByRefOrDir,
  verifyProjectChain,
  type ChainVerifyReport,
} from "./chain-verify.js";

export const GENESIS_HASH = "0".repeat(64);
export const normPath = (p: string): string => {
  const n = normalize(p).replace(/[\\/]+$/, "");
  return process.platform === "win32" ? n.toLowerCase() : n;
};

export interface DecisionRecord {
  schema: "scaled-thinking/decision/v1";
  gate_id: string;
  kind: "project_register" | "gate_1_brief" | "hand_bridge_import" | "gate_2_spec" | "gate_3_build" | "container_run";
  decision: "approve" | "revise" | "stop" | "reject" | "import" | "recorded";
  project_ref?: string;
  project_realpath?: string;
  brief_sha256?: string;
  critique_sha256?: string;
  spec_sha256?: string;
  build_report_sha256?: string;
  build_output_sha256?: string;
  open_high_findings?: number;
  consequence_note?: string;
  rendered_sha256: string;
  ts: string;
  prev_sha256: string;
  entry_sha256: string;
}

export type NewDecisionInput = Omit<DecisionRecord, "schema" | "ts" | "prev_sha256" | "entry_sha256">;

export interface ParsedLedger {
  entries: DecisionRecord[];
  torn_tail: boolean;
  missing_trailing_newline: boolean;
  valid_lines: string[];
}

export function readLedger(): ParsedLedger {
  const file = getStatePath("decisions.jsonl");
  if (!existsSync(file)) {
    return { entries: [], torn_tail: false, missing_trailing_newline: false, valid_lines: [] };
  }
  const raw = readFileSync(file, "utf8");
  if (raw.length === 0) {
    return { entries: [], torn_tail: false, missing_trailing_newline: false, valid_lines: [] };
  }

  const endsWithNewline = raw.endsWith("\n");
  const rawLines = raw.split(/\r?\n/);
  if (endsWithNewline) rawLines.pop();

  const entries: DecisionRecord[] = [];
  const valid_lines: string[] = [];
  let torn_tail = false;

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (line.trim().length === 0) continue;
    const isTerminated = i < rawLines.length - 1 || endsWithNewline;
    try {
      const parsed = JSON.parse(line) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("not_an_object");
      }
      entries.push(parsed as DecisionRecord);
      valid_lines.push(line);
    } catch {
      if (!isTerminated && i === rawLines.length - 1) {
        torn_tail = true;
      } else {
        throw new Error(`ledger_corrupt: invalid JSON at line ${i + 1}`);
      }
    }
  }

  const missing_trailing_newline = !endsWithNewline && !torn_tail && valid_lines.length > 0;
  return { entries, torn_tail, missing_trailing_newline, valid_lines };
}

export function appendDecisionUnlocked(input: NewDecisionInput): DecisionRecord {
  readMetaStrict();
  const file = getStatePath("decisions.jsonl");
  const parsed = readLedger();
  if (parsed.torn_tail) {
    writeFileSync(file, parsed.valid_lines.join("\n") + (parsed.valid_lines.length ? "\n" : ""), "utf8");
  }
  const prev = parsed.entries.length > 0 ? parsed.entries[parsed.entries.length - 1].entry_sha256 : GENESIS_HASH;
  const base: Omit<DecisionRecord, "entry_sha256"> = {
    schema: "scaled-thinking/decision/v1",
    ...input,
    ts: new Date().toISOString(),
    prev_sha256: prev,
  };
  const entry_sha256 = canonicalSha256(base);
  const full: DecisionRecord = { ...base, entry_sha256 };
  const prefix = !parsed.torn_tail && parsed.missing_trailing_newline ? "\n" : "";
  const line = prefix + canonicalJson(full) + "\n";

  const fd = openSync(file, "a", 0o600);
  try {
    writeSync(fd, line, undefined, "utf8");
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return full;
}

export function appendDecision(input: NewDecisionInput): DecisionRecord {
  return withStateLock(() => appendDecisionUnlocked(input));
}

export interface LedgerVerificationResult {
  valid: boolean;
  count: number;
  torn_tail: boolean;
  issues: string[];
  verified_prefix: DecisionRecord[];
}

export function verifyLedgerChain(): LedgerVerificationResult {
  let parsed: ParsedLedger;
  try {
    parsed = readLedger();
  } catch (err: unknown) {
    return {
      valid: false,
      count: 0,
      torn_tail: false,
      issues: [err instanceof Error ? err.message : String(err)],
      verified_prefix: [],
    };
  }
  const { entries, torn_tail } = parsed;
  const issues: string[] = [];
  if (torn_tail) issues.push("torn_tail_line_detected");
  let expectedPrev = GENESIS_HASH;
  let broken = false;
  const verified_prefix: DecisionRecord[] = [];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    let entryBad = false;
    if (entry.prev_sha256 !== expectedPrev) {
      issues.push(`chain_break_at_index_${i}`);
      entryBad = true;
    }
    const { entry_sha256, ...rest } = entry;
    const recomputed = canonicalSha256(rest);
    if (recomputed !== entry_sha256) {
      issues.push(`entry_hash_mismatch_at_index_${i}`);
      entryBad = true;
    }
    if (entryBad) broken = true;
    if (!broken) verified_prefix.push(entry);
    expectedPrev = entry.entry_sha256;
  }
  return { valid: issues.length === 0, count: entries.length, torn_tail, issues, verified_prefix };
}

export function resolveRegisteredProject(projectRef: string): { project_ref: string; project_realpath: string } | null {
  const check = verifyLedgerChain();
  if (!check.valid) return null;
  for (let i = check.verified_prefix.length - 1; i >= 0; i--) {
    const e = check.verified_prefix[i];
    if (e.kind === "project_register" && e.decision === "approve" && e.project_ref === projectRef && e.project_realpath) {
      return { project_ref: e.project_ref, project_realpath: e.project_realpath };
    }
  }
  return null;
}

export function findRegisteredProjectByRealpath(projectRealpath: string): string | null {
  const check = verifyLedgerChain();
  if (!check.valid) return null;
  const target = normPath(projectRealpath);
  for (let i = check.verified_prefix.length - 1; i >= 0; i--) {
    const e = check.verified_prefix[i];
    if (e.kind === "project_register" && e.decision === "approve" && e.project_ref && e.project_realpath) {
      if (normPath(e.project_realpath) === target) return e.project_ref;
    }
  }
  return null;
}

export function hasVerifiedContainerRunReceipt(
  projectRef: string,
  specSha256: string,
  buildReportSha256: string
): boolean {
  const check = verifyLedgerChain();
  if (!check.valid) return false;
  return check.verified_prefix.some(
    (e) =>
      e.kind === "container_run" &&
      e.decision === "recorded" &&
      e.project_ref === projectRef &&
      e.spec_sha256 === specSha256 &&
      e.build_report_sha256 === buildReportSha256
  );
}
