import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { atomicWriteJson } from "../../store/config.js";
import { withStateLock } from "../../store/lock.js";
import { getStatePath, isSameLocalPath } from "../../store/paths.js";

const PRESERVE_FILE = "preserved-client-opts.json";

function readPreservedAll(): Record<string, unknown> {
  try {
    const all = JSON.parse(readFileSync(getStatePath(PRESERVE_FILE), "utf8")) as unknown;
    return all && typeof all === "object" && !Array.isArray(all) ? (all as Record<string, unknown>) : {};
  } catch { return {}; }
}

// Windows paths are case-insensitive, so Config.toml and config.toml share one preserved entry.
export function makePreserveKey(prefix: string, configPath: string): string {
  const abs = resolve(configPath);
  return `${prefix}:${process.platform === "win32" ? abs.toLowerCase() : abs}`;
}

// Legacy keys were stored as raw `${prefix}:${resolve(path)}` (any case on Windows).
const legacyKeys = (all: Record<string, unknown>, key: string): string[] =>
  Object.keys(all).filter((k) => k !== key && (process.platform === "win32" ? k.toLowerCase() : k) === key);

export const sameLocalArg = (arg: string, launcherPath: string): boolean => {
  try { return isSameLocalPath(arg, launcherPath); } catch { return false; }
};

// User-added client options removed on uninstall live in state/ and return on the next apply.
export const readPreserved = (prefix: string, configPath: string): unknown => withStateLock(() => {
  const all = readPreservedAll();
  const key = makePreserveKey(prefix, configPath);
  return key in all ? all[key] : legacyKeys(all, key).map((k) => all[k])[0];
});

export function savePreserved(prefix: string, configPath: string, value: unknown): void {
  withStateLock(() => {
    const all = readPreservedAll();
    const key = makePreserveKey(prefix, configPath);
    const legacy = legacyKeys(all, key);
    if (value === undefined && !(key in all) && !legacy.length) return;
    for (const k of legacy) delete all[k];
    if (value === undefined) delete all[key];
    else all[key] = value;
    const file = getStatePath(PRESERVE_FILE);
    if (Object.keys(all).length) atomicWriteJson(file, all);
    else rmSync(file, { force: true });
  });
}

export interface McpEntry {
  command: string;
  args: string[];
}

export function defaultJsonConfigPath(client: "antigravity" | "cursor" | "json-mcp", customPath?: string): string {
  if (customPath) return customPath;
  if (client === "cursor") return join(homedir(), ".cursor", "mcp.json");
  if (client === "antigravity") return join(homedir(), ".gemini", "config", "mcp_config.json");
  return join(homedir(), ".config", "scaled-thinking", "mcp.json");
}

export function buildMcpEntry(nodePath: string, launcherPath: string): McpEntry {
  return { command: nodePath, args: [launcherPath] };
}

export function formatGenericSnippet(nodePath: string, launcherPath: string): string {
  return JSON.stringify({ mcpServers: { "scaled-thinking": buildMcpEntry(nodePath, launcherPath) } }, null, 2);
}

function parseConfigObject(raw: string): Record<string, unknown> {
  const clean = raw.replace(/^\uFEFF/, "");
  if (!clean.trim()) return {};
  const parsed = JSON.parse(clean) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("config_parse_error: target MCP JSON must be an object");
  }
  return parsed as Record<string, unknown>;
}

export function atomicWrite(targetPath: string, text: string): void {
  mkdirSync(dirname(targetPath), { recursive: true });
  const tmp = `${targetPath}.st-tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, text, { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, targetPath);
}

export function backupConfigFile(configPath: string, backupDir: string): string | null {
  if (!existsSync(configPath)) return null;
  mkdirSync(backupDir, { recursive: true });
  const backupPath = join(backupDir, `config-${Date.now()}.bak`);
  copyFileSync(configPath, backupPath);
  return backupPath;
}

export function applyJsonMcpConfig(
  configPath: string,
  nodePath: string,
  launcherPath: string,
  backupDir: string
): { backup_path: string | null; config_path: string } {
  const desired = buildMcpEntry(nodePath, launcherPath);
  // Re-read immediately before atomic swap so concurrent foreign MCP entries survive (DF-10)
  const existingRaw = existsSync(configPath) ? readFileSync(configPath, "utf8") : "";
  const root = parseConfigObject(existingRaw);
  if (root.mcpServers !== undefined && (typeof root.mcpServers !== "object" || root.mcpServers === null || Array.isArray(root.mcpServers))) {
    throw new Error("config_parse_error: existing mcpServers field is not a JSON object");
  }
  const servers = root.mcpServers ? { ...(root.mcpServers as Record<string, unknown>) } : {};

  const prev = servers["scaled-thinking"] as Partial<McpEntry> | undefined;
  if (prev && (prev.command !== desired.command || JSON.stringify(prev.args) !== JSON.stringify(desired.args))) {
    const prevArgs = Array.isArray(prev.args) ? prev.args.map(String) : [];
    if (!prevArgs.some((a) => sameLocalArg(a, launcherPath))) {
      throw new Error("config_conflict: existing non-matching scaled-thinking entry found; refusing to overwrite");
    }
  }

  const kept = prev ? undefined : readPreserved("json", configPath);
  const keptObj = kept && typeof kept === "object" && !Array.isArray(kept) ? (kept as Record<string, unknown>) : {};
  servers["scaled-thinking"] = prev && typeof prev === "object"
    ? { ...prev, command: desired.command, args: desired.args }
    : { command: desired.command, args: desired.args, ...keptObj };
  const next = { ...root, mcpServers: servers };
  const serialized = JSON.stringify(next, null, 2) + "\n";
  if (serialized === existingRaw) return { backup_path: null, config_path: configPath };
  // Parse roundtrip guard before swap
  parseConfigObject(serialized);
  const backupPath = backupConfigFile(configPath, backupDir);
  atomicWrite(configPath, serialized);
  if (kept !== undefined) savePreserved("json", configPath, undefined);
  return { backup_path: backupPath, config_path: configPath };
}

export function removeJsonMcpConfig(
  configPath: string,
  expectedLauncherPath?: string
): { removed: boolean; skipped_modified: boolean } {
  if (!existsSync(configPath)) return { removed: false, skipped_modified: false };
  const root = parseConfigObject(readFileSync(configPath, "utf8"));
  if (!root.mcpServers || typeof root.mcpServers !== "object" || Array.isArray(root.mcpServers)) {
    return { removed: false, skipped_modified: false };
  }
  const servers = { ...(root.mcpServers as Record<string, unknown>) };
  const entry = servers["scaled-thinking"] as Partial<McpEntry> | undefined;
  if (!entry) return { removed: false, skipped_modified: false };

  if (expectedLauncherPath) {
    const args = Array.isArray(entry.args) ? entry.args.map(String) : [];
    if (!args.some((a) => sameLocalArg(a, expectedLauncherPath))) return { removed: false, skipped_modified: true };
  }
  const extra = Object.fromEntries(Object.entries(entry).filter(([k]) => k !== "command" && k !== "args"));
  if (Object.keys(extra).length) savePreserved("json", configPath, extra);
  delete servers["scaled-thinking"];
  const next = { ...root, mcpServers: servers };
  atomicWrite(configPath, JSON.stringify(next, null, 2) + "\n");
  return { removed: true, skipped_modified: false };
}

export function verifyJsonMcpConfig(configPath: string, expectedLauncherPath: string): boolean {
  if (!existsSync(configPath)) return false;
  try {
    const root = parseConfigObject(readFileSync(configPath, "utf8"));
    const servers = root.mcpServers as Record<string, Partial<McpEntry>> | undefined;
    const entry = servers?.["scaled-thinking"];
    return Boolean(entry && Array.isArray(entry.args) && entry.args.some((a) => sameLocalArg(String(a), expectedLauncherPath)));
  } catch {
    return false;
  }
}
