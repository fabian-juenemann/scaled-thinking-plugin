import { join, normalize } from "node:path";
import { assertNotUncPath, getStateRoot, resolveRealPathBestEffort } from "./paths.js";

const PRIVATE_KEY_RE = /(^|_)(privat|private)(_|$)/i;

export function stripPrivateFields<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripPrivateFields(item)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (PRIVATE_KEY_RE.test(k)) continue;
    out[k] = stripPrivateFields(v);
  }
  return out as T;
}

export function assertNotPrivatePath(rawPath: string): void {
  assertNotUncPath(rawPath);
  const privatRoot = normalize(resolveRealPathBestEffort(join(getStateRoot(), "state", "privat"))).replace(/[\\/]+$/, "");
  const target = normalize(resolveRealPathBestEffort(rawPath)).replace(/[\\/]+$/, "");
  const cmpRoot = process.platform === "win32" ? privatRoot.toLowerCase() : privatRoot;
  const cmpTarget = process.platform === "win32" ? target.toLowerCase() : target;
  const sep = process.platform === "win32" ? "\\" : "/";
  if (cmpTarget === cmpRoot || cmpTarget.startsWith(cmpRoot + sep)) {
    throw new Error("private_path_forbidden: state/privat is never exposed through MCP tools");
  }
}

export function sanitizeMcpPayload<T>(payload: T, forbiddenSecrets: string[] = []): T {
  const cleaned = stripPrivateFields(payload);
  if (forbiddenSecrets.length > 0) {
    const serialized = JSON.stringify(cleaned);
    for (const secret of forbiddenSecrets) {
      if (secret && serialized.includes(secret)) {
        throw new Error("secret_leak_blocked: refused to emit gate secret over MCP");
      }
    }
  }
  return cleaned;
}
