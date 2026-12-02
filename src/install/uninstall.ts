import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getStatePath, getStateRoot, resolveRealPathBestEffort } from "../store/paths.js";
import type { InstallReceipt } from "./apply.js";
import { removeClaudeCodeConfig } from "./clients/claude-code.js";
import { defaultCodexConfigPath, removeCodexConfig } from "./clients/codex.js";
import { defaultJsonConfigPath, removeJsonMcpConfig } from "./clients/json-mcp.js";
import type { SupportedClient } from "./plan.js";

function sleepSync(ms: number): void {
  const arr = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(arr, 0, 0, ms);
}

function readProcessArgvLinux(pid: number): string[] | null {
  try {
    const raw = readFileSync(`/proc/${pid}/cmdline`, "utf8");
    return raw ? raw.replace(/\0$/, "").split("\0") : null;
  } catch {
    return null;
  }
}

function readProcessCommandLine(pid: number): string | null {
  if (process.platform === "darwin") {
    const res = spawnSync("ps", ["-p", String(pid), "-o", "args="], { encoding: "utf8", timeout: 2000 });
    return res.status === 0 ? (res.stdout || "").trim() : null;
  }
  if (process.platform === "win32") {
    const res = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; (Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`,
      ],
      { encoding: "utf8", timeout: 3000, windowsHide: true }
    );
    return res.status === 0 ? (res.stdout || "").trim() : null;
  }
  return null;
}

function normCmd(s: string, platform: NodeJS.Platform = process.platform): string {
  const slash = s.replace(/\\/g, "/").replace(/\/+/g, "/");
  return platform === "win32" ? slash.toLowerCase() : slash;
}

const SAFE_NODE_BOOL_FLAGS = new Set([
  "--no-warnings",
  "--no-deprecation",
  "--trace-warnings",
  "--trace-deprecation",
  "--enable-source-maps",
  "--preserve-symlinks",
  "--preserve-symlinks-main",
  "--expose-gc",
  "--no-addons",
  "--use-system-ca",
  "--use-openssl-ca",
  "--experimental-strip-types",
  "--experimental-transform-types",
]);

const SAFE_NODE_VALUE_FLAGS = new Map<string, RegExp>([
  ["--max-old-space-size", /^\d+$/],
  ["--max-semi-space-size", /^\d+$/],
  ["--max-http-header-size", /^\d+$/],
  ["--title", /^(?!')[^\s"\\]+(?<!')$/],
  ["--dns-result-order", /^(?:ipv4first|verbatim|ipv6first)$/],
  ["--disable-warning", /^[A-Za-z0-9_.-]+$/],
  ["--unhandled-rejections", /^(?:strict|throw|warn|warn-with-error-code|none)$/],
]);

function classifyNodeFlag(flag: string): "break" | "skip" | "reject" {
  if (flag === "--") return "break";
  if (SAFE_NODE_BOOL_FLAGS.has(flag)) return "skip";
  const eq = flag.indexOf("=");
  if (eq > 2) {
    const valRe = SAFE_NODE_VALUE_FLAGS.get(flag.slice(0, eq));
    if (valRe && valRe.test(flag.slice(eq + 1))) return "skip";
  }
  return "reject";
}

function isNodeExecutable(token: string, platform: NodeJS.Platform): boolean {
  return platform === "win32" ? /(?:^|\/)node(?:\.exe)?$/.test(token) : /(?:^|\/)node$/.test(token);
}

function resolveAppDirs(stateRoot: string, platform: NodeJS.Platform): Set<string> {
  const appDirs = new Set([normCmd(join(stateRoot, "app"), platform)]);
  if (platform === process.platform) {
    try {
      appDirs.add(normCmd(join(resolveRealPathBestEffort(stateRoot), "app"), platform));
    } catch { /* ignore */ }
  }
  return appDirs;
}

function ownScriptPattern(appDir: string): string {
  const escapedApp = appDir.replace(/\/+$/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return `${escapedApp}/(?:launcher\\.mjs|v[0-9A-Za-z._-]+/server\\.mjs)`;
}

function consumeToken(s: string, platform: NodeJS.Platform): { token: string; rest: string } | null {
  const t = s.trimStart();
  if (!t) return null;
  if (t[0] === '"' || (platform !== "win32" && t[0] === "'")) {
    const q = t[0];
    const end = t.indexOf(q, 1);
    if (end <= 1) return null;
    if (q === '"' && t[end - 1] === "\\") return null;
    const rest = t.slice(end + 1);
    if (rest && !/^\s/.test(rest)) return null;
    return { token: t.slice(1, end), rest: rest.trimStart() };
  }
  const m = /^(\S+)(?:\s+([\s\S]*))?$/.exec(t);
  return m && !m[1].includes('"') ? { token: m[1], rest: m[2] ?? "" } : null;
}

export function matchesOwnScriptArgv(
  argv: string[],
  stateRoot: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  if (!Array.isArray(argv) || argv.length < 2 || typeof argv[0] !== "string") return false;
  if (!isNodeExecutable(normCmd(argv[0], platform), platform)) return false;
  let i = 1;
  while (i < argv.length && typeof argv[i] === "string" && argv[i].startsWith("-")) {
    const cls = classifyNodeFlag(argv[i]);
    i++;
    if (cls === "break") break;
    if (cls === "reject") return false;
  }
  if (i >= argv.length || typeof argv[i] !== "string" || !argv[i]) return false;
  const scriptArg = normCmd(argv[i], platform);
  for (const appDir of resolveAppDirs(stateRoot, platform)) {
    if (new RegExp(`^${ownScriptPattern(appDir)}$`).test(scriptArg)) return true;
  }
  return false;
}

export function matchesOwnScriptCommandLine(
  cmd: string,
  stateRoot: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  if (!cmd) return false;
  const first = consumeToken(cmd, platform);
  if (!first || !first.rest) return false;
  if (!isNodeExecutable(normCmd(first.token, platform), platform)) return false;

  let rest = first.rest;
  while (rest.startsWith("-")) {
    const next = consumeToken(rest, platform);
    if (!next) return false;
    const cls = classifyNodeFlag(next.token);
    rest = next.rest;
    if (cls === "break") break;
    if (cls === "reject") return false;
  }
  if (!rest) return false;

  const restNorm = normCmd(rest, platform);
  for (const appDir of resolveAppDirs(stateRoot, platform)) {
    const script = ownScriptPattern(appDir);
    const quoted = platform === "win32" ? `"${script}"|${script}` : `"${script}"|'${script}'|${script}`;
    const ownScriptRe = new RegExp(`^(?:${quoted})\\s*$`);
    if (ownScriptRe.test(restNorm)) return true;
  }
  return false;
}

function isOwnScaledThinkingProcess(pid: number, stateRoot: string): boolean {
  if (process.platform === "linux") {
    const argv = readProcessArgvLinux(pid);
    return argv ? matchesOwnScriptArgv(argv, stateRoot, "linux") : false;
  }
  const cmd = readProcessCommandLine(pid);
  return cmd ? matchesOwnScriptCommandLine(cmd, stateRoot) : false;
}

function stopOwnProcesses(stateRoot: string): number[] {
  const pidFile = getStatePath("server-pids.json");
  if (!existsSync(pidFile)) return [];
  let pids: number[] = [];
  try {
    pids = JSON.parse(readFileSync(pidFile, "utf8")) as number[];
  } catch {
    return [];
  }
  const stopped: number[] = [];
  for (const pid of pids) {
    if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) continue;
    try {
      process.kill(pid, 0);
    } catch {
      continue;
    }
    if (!isOwnScaledThinkingProcess(pid, stateRoot)) continue;
    try {
      process.kill(pid, "SIGTERM");
      stopped.push(pid);
    } catch {
      // Already exited
    }
  }
  if (stopped.length > 0) {
    sleepSync(150);
    for (const pid of stopped) {
      try {
        process.kill(pid, 0);
        if (isOwnScaledThinkingProcess(pid, stateRoot)) process.kill(pid, "SIGKILL");
      } catch {
        // Already gone
      }
    }
  }
  try { writeFileSync(pidFile, "[]\n", "utf8"); } catch { /* ignore */ }
  return stopped;
}

export interface UninstallInput {
  client?: SupportedClient;
  configPath?: string;
  purgeState?: boolean;
}

export function runUninstall(input: UninstallInput): {
  ok: true;
  stopped_pids: number[];
  config_removed: boolean;
  config_skipped_modified: boolean;
  app_removed: boolean;
  purged_state?: true;
  purged_note?: string;
} {
  const stateRoot = getStateRoot();
  const launcherPath = join(stateRoot, "app", "launcher.mjs");
  const receiptPath = join(stateRoot, "install-receipt.json");
  let receipt: Partial<InstallReceipt> = {};
  if (existsSync(receiptPath)) {
    try { receipt = JSON.parse(readFileSync(receiptPath, "utf8")); } catch { /* ignore */ }
  }

  const stoppedPids = stopOwnProcesses(stateRoot);

  const client = (input.client || receipt.client) as SupportedClient | undefined;
  const configPath = input.configPath || receipt.config_path || undefined;
  let configResult = { removed: false, skipped_modified: false };

  if (client === "codex") {
    configResult = removeCodexConfig(defaultCodexConfigPath(configPath), launcherPath);
  } else if (client === "claude-code") {
    configResult = removeClaudeCodeConfig(launcherPath, configPath);
  } else if (client === "antigravity" || client === "cursor" || client === "json-mcp") {
    configResult = removeJsonMcpConfig(defaultJsonConfigPath(client, configPath), launcherPath);
  }

  const appDir = join(stateRoot, "app");
  let appRemoved = false;
  if (existsSync(appDir)) {
    rmSync(appDir, { recursive: true, force: true });
    appRemoved = true;
  }
  if (existsSync(receiptPath)) rmSync(receiptPath, { force: true });
  if (input.purgeState) {
    const stateDir = join(stateRoot, "state");
    if (existsSync(stateDir)) rmSync(stateDir, { recursive: true, force: true });
  }

  return {
    ok: true,
    stopped_pids: stoppedPids,
    config_removed: configResult.removed,
    config_skipped_modified: configResult.skipped_modified,
    app_removed: appRemoved,
    ...(input.purgeState ? { purged_state: true, purged_note: "Deleted saved decision logs, private study records and project timelines." } : {}),
  };
}
