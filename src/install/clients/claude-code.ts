import { spawnSync } from "node:child_process";
import { applyJsonMcpConfig, removeJsonMcpConfig, verifyJsonMcpConfig } from "./json-mcp.js";

export function claudeCodeAddArgs(nodePath: string, launcherPath: string): string[] {
  return ["mcp", "add", "--scope", "user", "--transport", "stdio", "scaled-thinking", "--", nodePath, launcherPath];
}

export function claudeCodeRemoveArgs(): string[] {
  return ["mcp", "remove", "--scope", "user", "scaled-thinking"];
}

export function applyClaudeCodeConfig(
  nodePath: string,
  launcherPath: string,
  backupDir: string,
  configPath?: string
): { mode: "cli" | "json"; backup_path: string | null; detail: string } {
  if (configPath) {
    const res = applyJsonMcpConfig(configPath, nodePath, launcherPath, backupDir);
    return { mode: "json", backup_path: res.backup_path, detail: res.config_path };
  }
  const args = claudeCodeAddArgs(nodePath, launcherPath);
  const res = spawnSync("claude", args, { encoding: "utf8", windowsHide: true });
  if (res.status !== 0) {
    throw new Error(`claude_cli_failed: ${(res.stderr || res.stdout || "claude command not available").trim()}`);
  }
  return { mode: "cli", backup_path: null, detail: `claude ${args.join(" ")}` };
}

export function removeClaudeCodeConfig(
  expectedLauncherPath: string,
  configPath?: string
): { removed: boolean; skipped_modified: boolean } {
  if (configPath) {
    return removeJsonMcpConfig(configPath, expectedLauncherPath);
  }
  const res = spawnSync("claude", claudeCodeRemoveArgs(), { encoding: "utf8", windowsHide: true });
  return { removed: res.status === 0, skipped_modified: false };
}

export function verifyClaudeCodeConfig(expectedLauncherPath: string, configPath?: string): boolean {
  if (configPath) {
    return verifyJsonMcpConfig(configPath, expectedLauncherPath);
  }
  const res = spawnSync("claude", ["mcp", "get", "scaled-thinking"], { encoding: "utf8", windowsHide: true });
  return res.status === 0 && (res.stdout || "").includes(expectedLauncherPath);
}
