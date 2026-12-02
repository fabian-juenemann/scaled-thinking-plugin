import { closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { assertNotUncPath } from "../../src/store/paths.js";
import { assertNotPrivatePath } from "../../src/store/privacy.js";

export const isExists = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "EEXIST";

export function checkPath(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) throw new Error("invalid_read_path");
  assertNotUncPath(raw);
  assertNotPrivatePath(raw);
  if (raw.split(/[/\\]/).includes("..")) throw new Error("path_traversal_forbidden");
  return resolve(raw.trim());
}

export function checkedDirectory(raw: unknown, project?: string): string {
  const path = checkPath(raw);
  if (!lstatSync(path).isDirectory() || relative(path, realpathSync(path))) throw new Error("invalid_source_dir: expected a non-symlink directory");
  if (project !== undefined) {
    const rel = relative(project, path);
    if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error("source_dir_outside_project");
  }
  return path;
}

export function readRegularFile(path: string, maxBytes = 50 * 1024 * 1024): Buffer {
  const checked = lstatSync(path);
  if (!checked.isFile() || relative(path, realpathSync(path))) throw new Error("invalid_source_file: expected a non-symlink regular file");
  if (checked.size > maxBytes) throw new Error("read_file_too_large");
  const fd = openSync(path, "r");
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.dev !== checked.dev || info.ino !== checked.ino || info.size !== checked.size) throw new Error("source_file_changed");
    const bytes = Buffer.allocUnsafe(info.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!count) break;
      offset += count;
    }
    if (offset !== info.size || fstatSync(fd).mtimeMs !== info.mtimeMs) throw new Error("source_file_changed");
    return bytes.subarray(0, offset);
  } finally {
    closeSync(fd);
  }
}

export function writeNewFiles(entries: [string, string][], conflict: string): void {
  const created: string[] = [];
  try {
    for (const [path, content] of entries) {
      const fd = openSync(path, "wx");
      created.push(path);
      try { writeFileSync(fd, content, "utf8"); } finally { closeSync(fd); }
    }
  } catch (error) {
    for (const path of created) unlinkSync(path);
    if (isExists(error)) throw new Error(conflict);
    throw error;
  }
}
