import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { withStateLock } from "./lock.js";
import { assertOwnedOrAbsent, getStatePath, isOwnedArtifactContent, OWNED_ARTIFACTS, verifyOwnedFilePath } from "./paths.js";

interface UndoManifest {
  id: string;
  ts: string;
  reason: string;
  present: string[];
  absent: string[];
}

function undoDir(projectRef: string): string {
  const safeRef = projectRef.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safeRef) throw new Error("invalid_project_ref");
  const dir = getStatePath("artifact-undo", safeRef);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function snapshotOwnedArtifactsUnlocked(projectRef: string, projectRealpath: string, reason: string): string {
  const base = undoDir(projectRef);
  const toCopy: Array<{ file: string; target: string }> = [];
  const absent: string[] = [];
  for (const file of OWNED_ARTIFACTS) {
    const target = verifyOwnedFilePath(projectRealpath, file);
    if (existsSync(target)) {
      if (isOwnedArtifactContent(file, readFileSync(target, "utf8"))) {
        toCopy.push({ file, target });
      }
    } else {
      absent.push(file);
    }
  }
  let ts = Date.now();
  const prevTs = readdirSync(base).reduce((m, d) => { const n = Number(d.split("-")[0]); return Number.isFinite(n) && n > m ? n : m; }, 0);
  if (ts <= prevTs) ts = prevTs + 1;
  const id = `${ts}-${Math.floor(Math.random() * 1e6).toString().padStart(6, "0")}`;
  const snapDir = join(base, id);
  mkdirSync(snapDir, { recursive: true });
  try {
    const present: string[] = [];
    for (const item of toCopy) {
      copyFileSync(item.target, join(snapDir, item.file));
      present.push(item.file);
    }
    const manifest: UndoManifest = { id, ts: new Date().toISOString(), reason, present, absent };
    writeFileSync(join(snapDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
    return id;
  } catch (err: unknown) {
    rmSync(snapDir, { recursive: true, force: true });
    throw err;
  }
}

export function snapshotOwnedArtifacts(projectRef: string, projectRealpath: string, reason: string): string {
  return withStateLock(() => snapshotOwnedArtifactsUnlocked(projectRef, projectRealpath, reason));
}

export function listUndoSnapshots(projectRef: string): UndoManifest[] {
  const base = undoDir(projectRef);
  const dirs = readdirSync(base).sort();
  const out: UndoManifest[] = [];
  for (const d of dirs) {
    const mf = join(base, d, "manifest.json");
    if (existsSync(mf)) out.push(JSON.parse(readFileSync(mf, "utf8")) as UndoManifest);
  }
  return out;
}

export function restoreLastSnapshotUnlocked(
  projectRef: string,
  projectRealpath: string,
  targetSnapshotId?: string
): { restored: boolean; snapshot_id?: string; restored_files: string[]; removed_files: string[] } {
  const base = undoDir(projectRef);
  const dirs = readdirSync(base).sort().filter((d) => existsSync(join(base, d, "manifest.json")));
  if (dirs.length === 0) return { restored: false, restored_files: [], removed_files: [] };

  const lastId = targetSnapshotId ? (dirs.includes(targetSnapshotId) ? targetSnapshotId : null) : dirs[dirs.length - 1];
  if (!lastId) return { restored: false, restored_files: [], removed_files: [] };
  const snapDir = join(base, lastId);
  const manifest = JSON.parse(readFileSync(join(snapDir, "manifest.json"), "utf8")) as UndoManifest;

  const restoreTargets = manifest.present.map((file) => ({ file, target: assertOwnedOrAbsent(projectRealpath, file) }));
  const removeTargets = manifest.absent.map((file) => ({ file, target: verifyOwnedFilePath(projectRealpath, file) }));

  const restoredFiles: string[] = [];
  const removedFiles: string[] = [];
  for (const item of restoreTargets) {
    const src = join(snapDir, item.file);
    if (!existsSync(item.target) || !readFileSync(item.target).equals(readFileSync(src))) copyFileSync(src, item.target);
    restoredFiles.push(item.file);
  }
  for (const item of removeTargets) {
    if (existsSync(item.target) && isOwnedArtifactContent(item.file, readFileSync(item.target, "utf8"))) {
      unlinkSync(item.target);
      removedFiles.push(item.file);
    }
  }
  rmSync(snapDir, { recursive: true, force: true });
  return { restored: true, snapshot_id: lastId, restored_files: restoredFiles, removed_files: removedFiles };
}

export function restoreLastSnapshot(
  projectRef: string,
  projectRealpath: string
): { restored: boolean; snapshot_id?: string; restored_files: string[]; removed_files: string[] } {
  return withStateLock(() => restoreLastSnapshotUnlocked(projectRef, projectRealpath));
}
