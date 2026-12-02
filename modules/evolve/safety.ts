import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { OWNED_ARTIFACTS, validateProjectPath } from "../../src/store/paths.js";

const OWNED = new Set([...OWNED_ARTIFACTS].map((name) => name.toLowerCase()));
const EXCLUDED = /^(?:\.git|\.env.*|.*\.(?:pem|key|p12|kdbx)|id_(?:rsa|ed25519|ecdsa|dsa).*|node_modules|dist|~\$.*|\.ds_store|thumbs\.db)$/s;
export const MAX_FILE_BYTES = 2 * 1024 ** 2;
export const MAX_APP_BYTES = 25 * 1024 ** 2;
export const MAX_FILES = 500;
export const sha256 = (buf: Buffer): string => createHash("sha256").update(buf).digest("hex");
export const normKey = (path: string): string => process.platform === "win32" || process.platform === "darwin" ? path.toLowerCase() : path;

export interface FileEntry { sha256: string; size: number }
export interface AppFile extends FileEntry { path: string; bytes: Buffer }
export interface AppTree { mode: "timeline" | "undo_fallback"; files: AppFile[]; skipped_count: number; total_bytes: number }

export function validateEvolveProjectPath(path: string): string {
  const real = validateProjectPath(path);
  if (normKey(resolve(path.trim())) !== normKey(real)) throw new Error("project_path_changed");
  return real;
}

export function isExcludedPath(relPosix: string): boolean {
  const parts = relPosix.toLowerCase().split("/");
  return parts[0] === "read" || parts.some((part) => OWNED.has(part) || EXCLUDED.test(part));
}

export function pathComponents(relPosix: string): string[] {
  const parts = relPosix.split("/");
  if (/[:\\\0]/.test(relPosix) || parts.some((part) => !part || part === "." || part === ".." ||
    (process.platform === "win32" && (/[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part))))) {
    throw new Error("unsafe_component_path");
  }
  return parts;
}

export function assertSafeComponentPath(rootReal: string, relPosix: string, allowMissingLeaf: boolean, allowMissingParents = false): string {
  const parts = pathComponents(relPosix);
  if (!lstatSync(rootReal, { throwIfNoEntry: false })?.isDirectory() || normKey(realpathSync(rootReal)) !== normKey(rootReal)) throw new Error("unsafe_component_path");
  let path = rootReal;
  for (const [i, part] of parts.entries()) {
    path = join(path, part);
    const st = lstatSync(path, { throwIfNoEntry: false });
    if (!st && (allowMissingParents || (allowMissingLeaf && i === parts.length - 1))) return join(rootReal, ...parts);
    if (!st) throw new Error("missing_component_path");
    if (st.isSymbolicLink() || (!st.isDirectory() && (i < parts.length - 1 || !st.isFile())) ||
        normKey(realpathSync(path)) !== normKey(path)) throw new Error("unsafe_component_path");
  }
  return path;
}

export function assertNoForeignGit(projectReal: string): void {
  const hasGit = (dir: string): boolean => readdirSync(dir).some((name) => name.toLowerCase() === ".git");
  if (hasGit(projectReal)) throw new Error("foreign_repo_refused");
  const app = join(projectReal, "app"), st = lstatSync(app, { throwIfNoEntry: false });
  if (!st) return;
  if (!st.isDirectory() || normKey(realpathSync(app)) !== normKey(app)) throw new Error("invalid_app_dir");
  if (hasGit(app)) throw new Error("foreign_repo_refused");
}

export function scanAppTree(projectReal: string): AppTree {
  assertNoForeignGit(projectReal);
  const app = join(projectReal, "app"), files: AppFile[] = [], keys = new Set<string>();
  let skipped = 0, total = 0;
  function walk(dir: string, prefix: string): void {
    for (const name of readdirSync(dir).sort()) {
      if (name.toLowerCase() === ".git") throw new Error("foreign_repo_refused");
      const rel = prefix + name;
      if (isExcludedPath(rel)) { skipped++; continue; }
      let path: string;
      try { path = assertSafeComponentPath(app, rel, false); }
      catch (error) {
        if (!(error instanceof Error) || error.message !== "unsafe_component_path") throw error;
        skipped++; continue;
      }
      const st = lstatSync(path);
      if (st.isDirectory()) { walk(path, `${rel}/`); continue; }
      if (!st.isFile()) { skipped++; continue; }
      if (files.length >= MAX_FILES) throw new Error("evolve_too_many_files");
      if (st.size > MAX_FILE_BYTES) throw new Error("evolve_file_too_large");
      if (total + st.size > MAX_APP_BYTES) throw new Error("evolve_project_too_large");
      const key = normKey(rel);
      if (keys.has(key)) throw new Error("ambiguous_app_path");
      keys.add(key);
      const bytes = readFileSync(path);
      if (bytes.length > MAX_FILE_BYTES) throw new Error("evolve_file_too_large");
      if ((total += bytes.length) > MAX_APP_BYTES) throw new Error("evolve_project_too_large");
      files.push({ path: rel, bytes, size: bytes.length, sha256: sha256(bytes) });
    }
  }
  if (lstatSync(app, { throwIfNoEntry: false })) walk(app, "");
  return { mode: files.length ? "timeline" : "undo_fallback", files, skipped_count: skipped, total_bytes: total };
}
