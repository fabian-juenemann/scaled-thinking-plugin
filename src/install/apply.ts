import { cpSync, copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { copyAndHashToolBundles, verifyToolBundles } from "../modules.js";
import { sha256Hex } from "../store/canonical.js";
import { atomicWriteJson } from "../store/config.js";
import { assertStateSchemaCompatible, readMetaStrict } from "../store/lock.js";
import { getAssetsRoot, getStatePath, isSameLocalPath } from "../store/paths.js";
import { applyClaudeCodeConfig } from "./clients/claude-code.js";
import { applyCodexConfig } from "./clients/codex.js";
import { applyJsonMcpConfig } from "./clients/json-mcp.js";
import { buildInstallPlan, type InstallPlanInput } from "./plan.js";

export interface InstallReceipt {
  schema: "scaled-thinking/receipt/v1";
  installed_at: string;
  client: string;
  config_path: string | null;
  versions: Record<string, { server_sha256: string; installed_at: string; tools_sha256?: Record<string, string> }>;
}

// An installed version is immutable: changed bytes under the same version tag must bump the version.
export function assertSameVersionBytes(srcServer: string, destServer: string, entry?: InstallReceipt["versions"][string]): void {
  const issue = [srcServer, destServer].flatMap((server) => verifyToolBundles(dirname(server), "", entry?.tools_sha256))[0];
  if (issue) throw new Error(`same_version_bundle_changed: ${issue}`);
  if (!existsSync(destServer)) return;
  const srcSha = sha256Hex(readFileSync(srcServer));
  // Receipt check first, so a same-path apply/update also refuses edited bytes in place.
  if ((entry && entry.server_sha256.toLowerCase() !== srcSha) || (!isSameLocalPath(srcServer, destServer) && srcSha !== sha256Hex(readFileSync(destServer)))) {
    throw new Error("same_version_bundle_changed: bump version instead of overwriting an installed version");
  }
}

function findBundleDir(sourceDir?: string): string {
  if (sourceDir) return resolve(sourceDir);
  return dirname(fileURLToPath(import.meta.url));
}

export function applyInstallPlan(
  input: InstallPlanInput & { planSha: string }
): { ok: true; plan_sha: string; version: string; launcher_path: string; backup_path: string | null } {
  const plan = buildInstallPlan(input);
  if (!input.planSha || input.planSha !== plan.plan_sha) {
    throw new Error(`plan_sha_mismatch: expected ${plan.plan_sha}, got ${input.planSha || "(empty)"}. Re-run plan before apply.`);
  }
  assertStateSchemaCompatible();

  const bundleDir = findBundleDir(input.sourceDir);
  const srcLauncher = join(bundleDir, "launcher.mjs");
  const srcServer = join(bundleDir, "server.mjs");
  if (!existsSync(srcLauncher) || !existsSync(srcServer)) {
    throw new Error(`missing_release_bundles: expected launcher.mjs and server.mjs in ${bundleDir}`);
  }

  const appDir = join(plan.state_root, "app");
  const destServer = join(plan.version_dir, "server.mjs");
  const receiptPath = join(plan.state_root, "install-receipt.json");
  const existingReceipt: Partial<InstallReceipt> = existsSync(receiptPath)
    ? JSON.parse(readFileSync(receiptPath, "utf8"))
    : {};
  assertSameVersionBytes(srcServer, destServer, existingReceipt.versions?.[plan.version]);
  mkdirSync(plan.version_dir, { recursive: true });
  if (!isSameLocalPath(srcLauncher, plan.launcher_path)) copyFileSync(srcLauncher, plan.launcher_path);
  if (!isSameLocalPath(srcServer, destServer)) copyFileSync(srcServer, destServer);
  copyPluginAssets(bundleDir, plan.version_dir, appDir);
  const tools = copyAndHashToolBundles(bundleDir, plan.version_dir);

  const receipt: InstallReceipt = {
    schema: "scaled-thinking/receipt/v1",
    installed_at: existingReceipt.installed_at || new Date().toISOString(),
    client: plan.client,
    config_path: plan.config_path,
    versions: {
      ...(existingReceipt.versions || {}),
      [plan.version]: { server_sha256: sha256Hex(readFileSync(destServer)), installed_at: new Date().toISOString(), ...(Object.keys(tools).length ? { tools_sha256: tools } : {}) },
    },
  };
  let backupPath: string | null = null;
  if (plan.client === "codex") {
    backupPath = applyCodexConfig(plan.config_path!, plan.node_path, plan.launcher_path, plan.backup_dir).backup_path;
  } else if (plan.client === "claude-code") {
    backupPath = applyClaudeCodeConfig(plan.node_path, plan.launcher_path, plan.backup_dir, plan.config_path || undefined).backup_path;
  } else {
    backupPath = applyJsonMcpConfig(plan.config_path!, plan.node_path, plan.launcher_path, plan.backup_dir).backup_path;
  }

  const currentPath = join(appDir, "current.json");
  const prevCurrent: { active?: string; previous?: string | null } = existsSync(currentPath)
    ? JSON.parse(readFileSync(currentPath, "utf8"))
    : {};
  const prevActive = prevCurrent.active ?? null;
  const previous = prevActive === plan.version ? (prevCurrent.previous ?? null) : prevActive;

  atomicWriteJson(receiptPath, receipt);
  atomicWriteJson(currentPath, { active: plan.version, previous });

  readMetaStrict();
  // A same-version retry keeps the resume note that is already waiting (no silent overwrite).
  const resumePath = getStatePath("pending-resume.json");
  const keepResume = prevActive === plan.version && existsSync(resumePath);
  if (input.task && input.task.trim() && !keepResume) {
    atomicWriteJson(resumePath, {
      task: input.task.trim(),
      station: "post_install_resume",
      saved_at: new Date().toISOString(),
    });
  }

  return {
    ok: true,
    plan_sha: plan.plan_sha,
    version: plan.version,
    launcher_path: plan.launcher_path,
    backup_path: backupPath,
  };
}

export function copyPluginAssets(bundleDir: string, targetDir: string, appDir: string) {
  for (const file of ["install.mjs", "CODE-MODE.md", "code-mode.mjs", "code-mode.d.mts", "worksheets.html"]) {
    const src = join(bundleDir, file), dest = join(targetDir, file);
    if (existsSync(src) && !isSameLocalPath(src, dest)) copyFileSync(src, dest);
  }

  const assetsRoot = existsSync(join(bundleDir, "ui", "gate.css")) ? bundleDir : getAssetsRoot();
  for (const folder of ["assets", "ui", "skills", "packs", "cards", "contracts", "examples"]) {
    const srcFolder = join(assetsRoot, folder);
    const destFolder = join(targetDir, folder);
    if (existsSync(srcFolder) && !isSameLocalPath(srcFolder, destFolder)) {
      cpSync(srcFolder, destFolder, { recursive: true, force: true, filter: (p) => !p.endsWith("social-preview.jpg") });
    }
  }
  const srcHook = join(targetDir, "examples", "competence-hook.mjs");
  const stableHook = join(appDir, "competence-hook.mjs");
  if (existsSync(srcHook) && !isSameLocalPath(srcHook, stableHook)) copyFileSync(srcHook, stableHook);
}
