import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { verifyToolBundles } from "../modules.js";
import { sha256Hex } from "../store/canonical.js";
import { readMetaStrict } from "../store/lock.js";
import { getStateRoot } from "../store/paths.js";
import type { InstallReceipt } from "./apply.js";
import { verifyClaudeCodeConfig } from "./clients/claude-code.js";
import { defaultCodexConfigPath, verifyCodexConfig } from "./clients/codex.js";
import { defaultJsonConfigPath, verifyJsonMcpConfig } from "./clients/json-mcp.js";
import type { SupportedClient } from "./plan.js";

export interface InstallVerifyResult {
  ok: boolean;
  active: string | null;
  state_id: string | null;
  launcher_present: boolean;
  server_hash_ok: boolean;
  client_config_ok: boolean;
  issues: string[];
  warnings: string[];
}

function detectStaleCodexPluginCache(codexConfigPath: string, activeVersion: string | null): string[] {
  const warnings: string[] = [];
  const cacheRoot = join(dirname(codexConfigPath), "plugins", "cache");
  if (!existsSync(cacheRoot)) return warnings;
  const activeClean = (activeVersion || "").replace(/^v/, "");
  try {
    for (const market of readdirSync(cacheRoot)) {
      const stDir = join(cacheRoot, market, "scaled-thinking");
      if (!existsSync(stDir) || !statSync(stDir).isDirectory()) continue;
      for (const ver of readdirSync(stDir)) {
        const verClean = ver.replace(/^v/, "");
        if (!activeClean || verClean !== activeClean) {
          warnings.push(`stale_codex_plugin_cache:${market}/scaled-thinking/${ver} (remove cached plugin so it does not shadow local MCP)`);
        } else {
          warnings.push(`codex_plugin_cache_present:${market}/scaled-thinking/${ver} (duplicate plugin cache alongside local MCP)`);
        }
      }
    }
  } catch { /* ignore unreadable cache dirs */ }
  return warnings;
}

export function runInstallVerify(opts: { client?: SupportedClient; configPath?: string } = {}): InstallVerifyResult {
  const stateRoot = getStateRoot();
  const appDir = join(stateRoot, "app");
  const launcherPath = join(appDir, "launcher.mjs");
  const currentPath = join(appDir, "current.json");
  const receiptPath = join(stateRoot, "install-receipt.json");
  const issues: string[] = [];

  const launcherPresent = existsSync(launcherPath);
  if (!launcherPresent) issues.push("missing_launcher_mjs");

  let active: string | null = null;
  let serverHashOk = false;
  let receipt: Partial<InstallReceipt> = {};

  if (!existsSync(currentPath) || !existsSync(receiptPath)) {
    issues.push("missing_current_or_receipt");
  } else {
    const current = JSON.parse(readFileSync(currentPath, "utf8")) as { active?: string };
    receipt = JSON.parse(readFileSync(receiptPath, "utf8")) as InstallReceipt;
    active = current.active || null;
    if (active) issues.push(...verifyToolBundles(appDir, active, receipt.versions?.[active]?.tools_sha256));
    const expected = active ? receipt.versions?.[active]?.server_sha256 : undefined;
    const serverPath = active ? join(appDir, active, "server.mjs") : "";
    if (!active || !expected || !existsSync(serverPath)) {
      issues.push("missing_active_server_bundle");
    } else {
      const actual = sha256Hex(readFileSync(serverPath));
      if (actual === expected.toLowerCase()) serverHashOk = true;
      else issues.push("server_sha256_mismatch");
    }
  }

  let stateId: string | null = null;
  try {
    stateId = readMetaStrict().state_id;
  } catch (err: unknown) {
    issues.push(err instanceof Error ? err.message : String(err));
  }

  const client = (opts.client || receipt.client) as SupportedClient | undefined;
  const configPath = opts.configPath || (opts.client && receipt.client && opts.client !== receipt.client ? undefined : receipt.config_path) || undefined;
  let clientConfigOk = false;
  const warnings: string[] = [];
  if (client === "codex") {
    const codexCfg = defaultCodexConfigPath(configPath);
    clientConfigOk = verifyCodexConfig(codexCfg, launcherPath);
    warnings.push(...detectStaleCodexPluginCache(codexCfg, active));
  } else if (client === "claude-code") {
    clientConfigOk = verifyClaudeCodeConfig(launcherPath, configPath);
  } else if (client === "antigravity" || client === "cursor" || client === "json-mcp") {
    clientConfigOk = verifyJsonMcpConfig(defaultJsonConfigPath(client, configPath), launcherPath);
  }
  if (!clientConfigOk) issues.push("client_config_missing_or_mismatch");

  return {
    ok: issues.length === 0,
    active,
    state_id: stateId,
    launcher_present: launcherPresent,
    server_hash_ok: serverHashOk,
    client_config_ok: clientConfigOk,
    issues,
    warnings,
  };
}
