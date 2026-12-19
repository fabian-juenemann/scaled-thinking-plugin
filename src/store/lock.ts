import { randomBytes, randomUUID } from "node:crypto";
import { closeSync, existsSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getStatePath, getStateRoot } from "./paths.js";

export const SUPPORTED_STATE_SCHEMA_VERSION = 1;

export interface StateMeta {
  state_id: string;
  state_schema_version: number;
}

function parseMetaVersion(raw: unknown): number {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("invalid_state_meta: meta.json must be a JSON object");
  }
  const rec = raw as { state_schema_version?: unknown };
  if (rec.state_schema_version === undefined) return 1;
  if (typeof rec.state_schema_version !== "number" || !Number.isInteger(rec.state_schema_version) || rec.state_schema_version < 1) {
    throw new Error("invalid_state_meta: state_schema_version must be a positive integer");
  }
  if (rec.state_schema_version > SUPPORTED_STATE_SCHEMA_VERSION) {
    throw new Error(`state_newer_than_app: state schema v${rec.state_schema_version} exceeds supported v${SUPPORTED_STATE_SCHEMA_VERSION}`);
  }
  return rec.state_schema_version;
}

export function assertStateSchemaCompatible(): void {
  const metaPath = join(getStateRoot(), "state", "meta.json");
  if (!existsSync(metaPath)) return;
  parseMetaVersion(JSON.parse(readFileSync(metaPath, "utf8")));
}

export function readMetaStrict(): StateMeta {
  const metaPath = getStatePath("meta.json");
  if (!existsSync(metaPath)) {
    const meta: StateMeta = { state_id: randomUUID(), state_schema_version: SUPPORTED_STATE_SCHEMA_VERSION };
    writeFileSync(metaPath, JSON.stringify(meta, null, 2) + "\n", "utf8");
    return meta;
  }
  const parsed = JSON.parse(readFileSync(metaPath, "utf8")) as Partial<StateMeta>;
  const version = parseMetaVersion(parsed);
  if (typeof parsed.state_id !== "string" || !parsed.state_id.trim()) {
    const repaired: StateMeta = { state_id: randomUUID(), state_schema_version: version };
    writeFileSync(metaPath, JSON.stringify(repaired, null, 2) + "\n", "utf8");
    return repaired;
  }
  return { state_id: parsed.state_id, state_schema_version: version };
}

function sleepSync(ms: number): void {
  const arr = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(arr, 0, 0, ms);
}

export interface LockOptions {
  staleMs?: number;
  timeoutMs?: number;
}

export function withStateLock<T>(fn: () => T, opts: LockOptions = {}): T {
  const staleMs = opts.staleMs ?? 15_000;
  const timeoutMs = opts.timeoutMs ?? 5_000;
  const lockPath = getStatePath("state.lock");
  const token = randomBytes(16).toString("hex");
  const deadline = Date.now() + timeoutMs;

  let acquired = false, openRetries = 0;
  while (!acquired) {
    try {
      const fd = openSync(lockPath, "wx", 0o600);
      try {
        writeFileSync(fd, JSON.stringify({ token, acquired_at_ms: Date.now() }) + "\n", "utf8");
      } finally {
        closeSync(fd);
      }
      acquired = true;
    } catch (err: unknown) {
      const { code, syscall } = err as NodeJS.ErrnoException;
      // Windows can briefly reject exclusive creation while the previous lock is being deleted.
      if (process.platform === "win32" && code === "EPERM" && syscall === "open" && openRetries < 3 && Date.now() < deadline) {
        sleepSync(10 * ++openRetries);
        continue;
      }
      if (code !== "EEXIST") throw err;
      try {
        const st = statSync(lockPath);
        let acquiredAt = st.mtimeMs;
        try {
          const raw = JSON.parse(readFileSync(lockPath, "utf8")) as { acquired_at_ms?: number };
          if (typeof raw.acquired_at_ms === "number") acquiredAt = raw.acquired_at_ms;
        } catch {
          // Incomplete lock file; fall back to mtimeMs
        }
        if (Date.now() - acquiredAt > staleMs) {
          try { unlinkSync(lockPath); } catch { /* raced */ }
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error("state_lock_timeout: could not acquire state.lock in time");
      }
      sleepSync(15 + Math.floor(Math.random() * 20));
    }
  }

  try {
    return fn();
  } finally {
    try {
      const current = JSON.parse(readFileSync(lockPath, "utf8")) as { token?: string };
      if (current.token === token) unlinkSync(lockPath);
    } catch {
      // Already cleaned or unreadable
    }
  }
}
