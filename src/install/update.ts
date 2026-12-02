import { cpSync, copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { copyAndHashToolBundles, verifyToolBundles } from "../modules.js";
import { sha256Hex } from "../store/canonical.js";
import { atomicWriteJson } from "../store/config.js";
import { assertStateSchemaCompatible } from "../store/lock.js";
import { getAssetsRoot, getStateRoot, isSameLocalPath } from "../store/paths.js";
import { assertSameVersionBytes, type InstallReceipt } from "./apply.js";

const VERSION_RE = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export interface UpdateInput {
  version: string;
  sourceDir: string;
  expectedSha?: string;
}

export function runUpdate(input: UpdateInput): { ok: true; active: string; previous: string | null; server_sha256: string } {
  assertStateSchemaCompatible();
  const stateRoot = getStateRoot();
  const appDir = join(stateRoot, "app");
  const currentPath = join(appDir, "current.json");
  const receiptPath = join(stateRoot, "install-receipt.json");
  if (!existsSync(currentPath) || !existsSync(receiptPath)) throw new Error("not_installed: missing app/current.json or install-receipt.json");
  const versionTag = input.version.startsWith("v") ? input.version : `v${input.version}`;
  if (!VERSION_RE.test(versionTag)) throw new Error(`invalid_version: "${versionTag}"`);

  const srcDir = resolve(input.sourceDir);
  const srcServer = join(srcDir, "server.mjs");
  const srcInstall = join(srcDir, "install.mjs");
  if (!existsSync(srcServer)) throw new Error(`missing_server_bundle: ${srcServer}`);

  const actualSha = sha256Hex(readFileSync(srcServer));
  if (input.expectedSha && input.expectedSha.toLowerCase() !== actualSha) throw new Error(`sha256_mismatch: expected ${input.expectedSha}, got ${actualSha}`);

  const targetDir = join(appDir, versionTag);
  const destServer = join(targetDir, "server.mjs");
  const receipt = JSON.parse(readFileSync(receiptPath, "utf8")) as InstallReceipt;
  assertSameVersionBytes(srcServer, destServer, receipt.versions?.[versionTag]);
  mkdirSync(targetDir, { recursive: true });
  if (!isSameLocalPath(srcServer, destServer)) copyFileSync(srcServer, destServer);
  const destInstall = join(targetDir, "install.mjs");
  if (existsSync(srcInstall) && !isSameLocalPath(srcInstall, destInstall)) copyFileSync(srcInstall, destInstall);

  const assetsRoot = existsSync(join(srcDir, "ui", "gate.css")) ? srcDir : getAssetsRoot();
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

  const current = JSON.parse(readFileSync(currentPath, "utf8")) as { active: string; previous: string | null };
  const tools = copyAndHashToolBundles(srcDir, targetDir);
  receipt.versions[versionTag] = { server_sha256: actualSha, installed_at: new Date().toISOString(), ...(Object.keys(tools).length ? { tools_sha256: tools } : {}) };
  atomicWriteJson(receiptPath, receipt);
  atomicWriteJson(currentPath, { active: versionTag, previous: current.active === versionTag ? current.previous : current.active });

  return { ok: true, active: versionTag, previous: current.active, server_sha256: actualSha };
}

export function runRollback(): { ok: true; active: string; previous: string } {
  assertStateSchemaCompatible();
  const stateRoot = getStateRoot();
  const appDir = join(stateRoot, "app");
  const currentPath = join(appDir, "current.json");
  const receiptPath = join(stateRoot, "install-receipt.json");
  if (!existsSync(currentPath) || !existsSync(receiptPath)) throw new Error("not_installed: missing app/current.json or install-receipt.json");
  const current = JSON.parse(readFileSync(currentPath, "utf8")) as { active: string; previous: string | null };
  if (!current.previous || !VERSION_RE.test(current.previous)) throw new Error("no_previous_version: cannot roll back without a recorded previous version");
  const receipt = JSON.parse(readFileSync(receiptPath, "utf8")) as InstallReceipt;
  const expected = receipt.versions?.[current.previous]?.server_sha256;
  const targetServer = join(appDir, current.previous, "server.mjs");
  if (!expected || !existsSync(targetServer)) throw new Error(`missing_previous_bundle: ${current.previous}/server.mjs or receipt hash missing`);
  const actual = sha256Hex(readFileSync(targetServer));
  if (actual !== expected.toLowerCase()) {
    throw new Error(`rollback_sha256_mismatch: ${current.previous}/server.mjs failed integrity check`);
  }
  const issue = verifyToolBundles(appDir, current.previous, receipt.versions[current.previous].tools_sha256)[0];
  if (issue) throw new Error(issue);
  const prevHook = join(appDir, current.previous, "examples", "competence-hook.mjs");
  const stableHook = join(appDir, "competence-hook.mjs");
  if (existsSync(prevHook) && !isSameLocalPath(prevHook, stableHook)) copyFileSync(prevHook, stableHook);
  atomicWriteJson(currentPath, { active: current.previous, previous: current.active });
  return { ok: true, active: current.previous, previous: current.active };
}
