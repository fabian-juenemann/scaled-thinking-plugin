import { join, resolve } from "node:path";
import { canonicalSha256 } from "../store/canonical.js";
import { getStateRoot } from "../store/paths.js";
import { claudeCodeAddArgs } from "./clients/claude-code.js";
import { codexCliCommand, defaultCodexConfigPath, renderCodexSection } from "./clients/codex.js";
import { buildMcpEntry, defaultJsonConfigPath, formatGenericSnippet } from "./clients/json-mcp.js";

export type SupportedClient = "codex" | "claude-code" | "antigravity" | "cursor" | "json-mcp";

export interface InstallPlanInput {
  client: SupportedClient;
  version: string;
  nodePath?: string;
  configPath?: string;
  sourceDir?: string;
  task?: string;
}

export interface InstallPlan {
  schema: "scaled-thinking/install-plan/v1";
  client: SupportedClient;
  version: string;
  state_root: string;
  launcher_path: string;
  version_dir: string;
  node_path: string;
  config_path: string | null;
  backup_dir: string;
  config_preview: string;
  uninstall_command: string;
  plan_sha: string;
}

export function buildInstallPlan(input: InstallPlanInput): InstallPlan {
  const stateRoot = getStateRoot();
  const appDir = join(stateRoot, "app");
  const launcherPath = join(appDir, "launcher.mjs");
  const versionTag = input.version.startsWith("v") ? input.version : `v${input.version}`;
  const versionDir = join(appDir, versionTag);
  const nodePath = resolve(input.nodePath || process.execPath);
  const backupDir = join(stateRoot, "backups");

  let configPath: string | null = null;
  let configPreview = "";

  if (input.client === "codex") {
    configPath = defaultCodexConfigPath(input.configPath);
    configPreview = `${renderCodexSection(nodePath, launcherPath)}\n# Or CLI: ${codexCliCommand(nodePath, launcherPath).join(" ")}`;
  } else if (input.client === "claude-code") {
    configPath = input.configPath || null;
    configPreview = configPath
      ? formatGenericSnippet(nodePath, launcherPath)
      : `claude ${claudeCodeAddArgs(nodePath, launcherPath).join(" ")}`;
  } else {
    configPath = defaultJsonConfigPath(input.client, input.configPath);
    configPreview = JSON.stringify({ mcpServers: { "scaled-thinking": buildMcpEntry(nodePath, launcherPath) } }, null, 2);
  }

  const uninstallCommand = `"${nodePath}" "${join(versionDir, "install.mjs")}" uninstall --client ${input.client}${configPath ? ` --config "${configPath}"` : ""}`;

  const body = {
    schema: "scaled-thinking/install-plan/v1" as const,
    client: input.client,
    version: versionTag,
    state_root: stateRoot,
    launcher_path: launcherPath,
    version_dir: versionDir,
    node_path: nodePath,
    config_path: configPath,
    backup_dir: backupDir,
    config_preview: configPreview,
    uninstall_command: uninstallCommand,
  };

  return { ...body, plan_sha: canonicalSha256(body) };
}
