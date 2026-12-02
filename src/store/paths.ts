import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, type Stats } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, normalize, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const OWNED_ARTIFACTS = new Set([
  "brief.json",
  "BRIEF.md",
  "critique.json",
  "CRITIQUE.md",
  "spec.json",
  "SPEC.md",
  "build-report.json",
  "PREVIEW-PASSIVE.html",
  "BUILD-EXPORT.md",
  "BUILD-EXPORT.txt",
  "METHOD-CARD.md",
]);

const OWNED_MD_MARKER_RE = /(<!--\s*canonical_sha256:\s*[0-9a-f]{64}\s*-->|<!--\s*scaled-thinking:[a-z0-9_/-]+\s*-->)/i;
const OWNED_HTML_MARKER_RE = /<!--\s*scaled-thinking:static_passive\/v\d+\s*-->/i;

export function assertNotUncPath(rawPath: string): void {
  if (typeof rawPath !== "string" || rawPath.includes("\0")) {
    throw new Error("invalid_project_path: empty or null byte");
  }
  const trimmed = rawPath.trim();
  if (/^[\\/]{2}/.test(trimmed)) {
    throw new Error("invalid_project_path: network or UNC paths are forbidden");
  }
}

export function isSameLocalPath(a: string, b: string): boolean {
  const ra = normCmp(resolveRealPathBestEffort(a));
  const rb = normCmp(resolveRealPathBestEffort(b));
  return ra === rb;
}

export function resolveRealPathBestEffort(rawPath: string): string {
  assertNotUncPath(rawPath);
  const abs = resolve(rawPath.trim());
  assertNotUncPath(abs);
  if (existsSync(abs)) return realpathSync(abs);
  const parts: string[] = [];
  let cur = abs;
  while (!existsSync(cur)) {
    const parent = dirname(cur);
    if (parent === cur) return abs;
    parts.unshift(relative(parent, cur));
    cur = parent;
  }
  return join(realpathSync(cur), ...parts);
}

function normCmp(p: string): string {
  const n = normalize(p).replace(/[\\/]+$/, "");
  return process.platform === "win32" ? n.toLowerCase() : n;
}

export function getStateRoot(): string {
  if (process.env.SCALED_THINKING_STATE_DIR) {
    return resolve(process.env.SCALED_THINKING_STATE_DIR);
  }
  if (process.platform === "win32") {
    return join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "scaled-thinking");
  }
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Application Support", "scaled-thinking");
  }
  return join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "scaled-thinking");
}

export function getStatePath(...parts: string[]): string {
  const base = join(getStateRoot(), "state");
  mkdirSync(base, { recursive: true });
  return join(base, ...parts);
}

export function getAssetsRoot(): string {
  if (process.env.SCALED_THINKING_ASSETS_DIR && existsSync(process.env.SCALED_THINKING_ASSETS_DIR)) {
    return resolve(process.env.SCALED_THINKING_ASSETS_DIR);
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [here, resolve(here, ".."), resolve(here, "..", ".."), process.cwd()];
  for (const dir of candidates) {
    if (existsSync(join(dir, "ui", "gate.css"))) return dir;
  }
  return resolve(here, "..");
}

function isInsideOrEqual(candidate: string, ancestor: string): boolean {
  const c = normCmp(candidate);
  const a = normCmp(ancestor);
  if (c === a) return true;
  const sep = process.platform === "win32" ? "\\" : "/";
  return c.startsWith(a + sep);
}

export function validateProjectPath(rawPath: string): string {
  if (!rawPath || typeof rawPath !== "string" || !rawPath.trim() || rawPath.includes("\0")) {
    throw new Error("invalid_project_path: empty or null byte");
  }
  assertNotUncPath(rawPath);
  const abs = resolve(rawPath.trim());
  assertNotUncPath(abs);
  let st: Stats;
  try {
    st = lstatSync(abs);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error("invalid_project_path: folder does not exist");
    }
    throw err;
  }
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error("invalid_project_path: path must be a non-symlink directory");
  }
  const real = realpathSync(abs);
  if (dirname(real) === real) {
    throw new Error("invalid_project_path: filesystem root is forbidden");
  }
  const homeReal = existsSync(homedir()) ? realpathSync(homedir()) : homedir();
  if (normCmp(real) === normCmp(homeReal)) {
    throw new Error("invalid_project_path: user profile root is forbidden");
  }
  const stateRoot = resolveRealPathBestEffort(getStateRoot());
  if (isInsideOrEqual(real, stateRoot) || isInsideOrEqual(stateRoot, real)) {
    throw new Error("invalid_project_path: private state folder cannot be a project folder");
  }
  const sysForbidden = process.platform === "win32"
    ? [process.env.SystemRoot || "C:\\Windows", "C:\\Program Files", "C:\\Program Files (x86)"]
    : ["/etc", "/usr", "/bin", "/sbin", "/System", "/Library"];
  for (const sysDir of sysForbidden) {
    if (isInsideOrEqual(real, sysDir)) {
      throw new Error("invalid_project_path: system directory is forbidden");
    }
  }
  return real;
}

export function verifyOwnedFilePath(projectRealpath: string, filename: string): string {
  if (!OWNED_ARTIFACTS.has(filename)) {
    throw new Error(`unowned_artifact: "${filename}" is not a managed scaled-thinking file`);
  }
  const liveReal = validateProjectPath(projectRealpath);
  if (normCmp(liveReal) !== normCmp(projectRealpath)) {
    throw new Error("project_path_changed: registered project directory identity changed");
  }
  const target = resolve(liveReal, filename);
  const rel = relative(liveReal, target);
  if (rel !== filename || rel.includes("..") || rel.includes("/") || rel.includes("\\")) {
    throw new Error("path_escape: artifact path escapes project folder");
  }
  let st: Stats | null = null;
  try {
    st = lstatSync(target);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  if (st !== null) {
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error("symlink_forbidden: target artifact cannot be a symlink or directory");
    }
    const targetReal = realpathSync(target);
    if (normCmp(dirname(targetReal)) !== normCmp(liveReal)) {
      throw new Error("path_escape: resolved artifact escapes project folder");
    }
  }
  return target;
}

export function isOwnedArtifactContent(filename: string, content: string): boolean {
  if (filename.endsWith(".json")) {
    try {
      const parsed = JSON.parse(content) as { schema?: unknown };
      return typeof parsed?.schema === "string" && parsed.schema.startsWith("scaled-thinking/");
    } catch {
      return false;
    }
  }
  if (filename.endsWith(".html")) return OWNED_HTML_MARKER_RE.test(content);
  if (filename.endsWith(".md") || filename.endsWith(".txt")) return OWNED_MD_MARKER_RE.test(content);
  return false;
}

export function assertOwnedOrAbsent(projectRealpath: string, filename: string): string {
  const target = verifyOwnedFilePath(projectRealpath, filename);
  let st: Stats | null = null;
  try {
    st = lstatSync(target);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  if (st !== null) {
    const content = readFileSync(target, "utf8");
    if (!isOwnedArtifactContent(filename, content)) {
      throw new Error(`foreign_file_conflict: "${filename}" exists without scaled-thinking ownership marker and will not be overwritten`);
    }
  }
  return target;
}
