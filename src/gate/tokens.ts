import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { appendDecisionUnlocked, readLedger, type DecisionRecord, type NewDecisionInput } from "../store/ledger.js";
import { readMetaStrict, withStateLock } from "../store/lock.js";
import { getStatePath } from "../store/paths.js";

export type GateKind =
  | "project_register"
  | "gate_1_brief"
  | "hand_bridge_import"
  | "gate_2_spec"
  | "gate_3_build"
  | ModuleKind;
export type ModuleKind = "learn" | "evolve" | "secure";
export const isModuleKind = (kind: GateKind): kind is ModuleKind => kind === "learn" || kind === "evolve" || kind === "secure";

export interface GateSession {
  gate_id: string;
  kind: GateKind;
  nonce: string;
  form_token: string;
  port: number;
  lang: "de" | "en";
  speed: "guided" | "compact";
  theme: "auto" | "light" | "dark";
  status: "pending" | "decided" | "expired";
  decision?: "approve" | "revise" | "stop" | "reject" | "import";
  project_ref?: string;
  project_realpath?: string;
  brief_sha256?: string;
  critique_sha256?: string;
  spec_sha256?: string;
  build_report_sha256?: string;
  build_output_sha256?: string;
  open_high_findings: number;
  critique_preview?: Record<string, unknown>;
  consequence_note?: string;
  assignment_id?: string;
  topic_id?: string;
  module_summary?: Record<string, unknown>;
  export_text?: string;
  recommendation?: string;
  analogy?: string;
  summary_lines: string[];
  detail_lines: string[];
  rendered_sha256: string;
  last_activity_ms: number;
  inactivity_ms: number;
  waiters: Array<() => void>;
}

export function getInactivityMs(): number {
  const envVal = Number(process.env.SCALED_THINKING_GATE_TIMEOUT_MS);
  if (Number.isFinite(envVal) && envVal >= 100) return envVal;
  return 30 * 60 * 1000;
}

export function getIdleStopMs(): number {
  const envVal = Number(process.env.SCALED_THINKING_IDLE_STOP_MS);
  if (Number.isFinite(envVal) && envVal >= 50) return envVal;
  return 10 * 60 * 1000;
}

export function safeEq(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export function createGateTokens(): { gate_id: string; nonce: string; form_token: string } {
  return {
    gate_id: randomUUID(),
    nonce: randomBytes(16).toString("hex"),
    form_token: randomBytes(24).toString("hex"),
  };
}

export function mintProjectRef(): string {
  return "prj_" + randomBytes(8).toString("hex");
}

function activeGateFile(): string {
  return getStatePath("active-gate.json");
}

export function claimActiveGateRecord(gateId: string, ttlMs: number): void {
  withStateLock(() => {
    const file = activeGateFile();
    writeFileSync(file, JSON.stringify({ gate_id: gateId, expires_at_ms: Date.now() + ttlMs }) + "\n", "utf8");
  });
}

export function clearActiveGateRecord(gateId: string): void {
  withStateLock(() => {
    const file = activeGateFile();
    if (!existsSync(file)) return;
    try {
      const cur = JSON.parse(readFileSync(file, "utf8")) as { gate_id?: string };
      if (cur.gate_id === gateId) unlinkSync(file);
    } catch {
      try { unlinkSync(file); } catch { /* ignore */ }
    }
  });
}

function readActiveGateUnlocked(): { gate_id?: string; expires_at_ms?: number } | null {
  const file = activeGateFile();
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as { gate_id?: string; expires_at_ms?: number };
  } catch {
    return null;
  }
}

export function isActiveGateRecord(gateId: string): boolean {
  return withStateLock(() => {
    const cur = readActiveGateUnlocked();
    if (!cur || cur.gate_id !== gateId) return false;
    if (typeof cur.expires_at_ms === "number" && Date.now() > cur.expires_at_ms) return false;
    return true;
  });
}

export function touchActiveGateRecord(gateId: string, ttlMs: number): boolean {
  return withStateLock(() => {
    const cur = readActiveGateUnlocked();
    if (!cur || cur.gate_id !== gateId) return false;
    if (typeof cur.expires_at_ms === "number" && Date.now() > cur.expires_at_ms) {
      try { unlinkSync(activeGateFile()); } catch { /* ignore */ }
      return false;
    }
    writeFileSync(activeGateFile(), JSON.stringify({ gate_id: gateId, expires_at_ms: Date.now() + ttlMs }) + "\n", "utf8");
    return true;
  });
}

export function commitActiveGateDecision(
  gateId: string,
  input: NewDecisionInput,
  hooks?: { beforeCommit?: () => void; onCommitError?: () => void }
): DecisionRecord {
  return withStateLock(() => {
    const cur = readActiveGateUnlocked();
    if (!cur || cur.gate_id !== gateId) {
      throw new Error("gate_superseded: this decision page is no longer the active gate");
    }
    if (typeof cur.expires_at_ms === "number" && Date.now() > cur.expires_at_ms) {
      try { unlinkSync(activeGateFile()); } catch { /* ignore */ }
      throw new Error("gate_expired: active gate record expired");
    }
    if (hooks?.beforeCommit) {
      readMetaStrict();
      readLedger();
    }
    let rec: DecisionRecord;
    try {
      if (hooks?.beforeCommit) hooks.beforeCommit();
      rec = appendDecisionUnlocked(input);
    } catch (err: unknown) {
      if (hooks?.onCommitError) {
        try { hooks.onCommitError(); } catch { /* best-effort rollback */ }
      }
      throw err;
    }
    try { unlinkSync(activeGateFile()); } catch { /* ignore */ }
    return rec;
  });
}

export function isSessionExpired(session: GateSession): boolean {
  return session.status === "pending" && Date.now() - session.last_activity_ms > session.inactivity_ms;
}
