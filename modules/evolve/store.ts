import { randomUUID } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { verifyProjectByRefOrDir } from "../../src/store/chain-verify.js";
import { atomicWriteJson } from "../../src/store/config.js";
import { withStateLock } from "../../src/store/lock.js";
import { getStatePath, getStateRoot, resolveRealPathBestEffort } from "../../src/store/paths.js";
import { listUndoSnapshots } from "../../src/store/undo.js";
import { assertNoForeignGit, assertSafeComponentPath, isExcludedPath, MAX_APP_BYTES, MAX_FILE_BYTES, MAX_FILES,
  normKey, pathComponents, scanAppTree, sha256, validateEvolveProjectPath, type AppFile, type FileEntry } from "./safety.js";

export interface EvolveState {
  id: string;
  seq: number;
  created_at_utc: string;
  label: string;
  kind: "snapshot" | "rescue" | "rollback";
  source_state_id?: string;
  files: Record<string, FileEntry>;
  skipped_count: number;
  changed_files: string[];
  status_note?: string;
}
interface Timeline { schema: typeof SCHEMA; project_ref: string; next_seq: number; states: EvolveState[] }
const SCHEMA = "scaled-thinking/evolve-timeline/v1";
const MAX_STATES = 200, MAX_STORE_BYTES = 250 * 1024 ** 2;
const HASH = /^[0-9a-f]{64}$/;
const LOCK = { staleMs: 150_000 };
const stat = (path: string) => lstatSync(path, { throwIfNoEntry: false });
const entries = (files: AppFile[]): EvolveState["files"] => Object.fromEntries(files.map(({ path, sha256, size }) => [path, { sha256, size }]));

function stateDir(projectRef: string, write = false): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(projectRef)) throw new Error("invalid_project_ref");
  if (write) getStatePath("evolve-git", projectRef);
  const root = resolveRealPathBestEffort(getStateRoot()), rel = `state/evolve-git/${projectRef}`;
  return stat(root) ? assertSafeComponentPath(root, rel, true, true) : join(root, rel);
}

export function loadTimeline(projectRef: string, dir = stateDir(projectRef)): Timeline {
  const path = join(dir, "timeline.json"), st = stat(path);
  if (!st) return { schema: SCHEMA, project_ref: projectRef, next_seq: 1, states: [] };
  const invalid = () => new Error("invalid_evolve_timeline");
  if (!st.isFile() || st.size > MAX_STORE_BYTES) throw invalid();
  const data = JSON.parse(readFileSync(path, "utf8")) as Timeline;
  if (data?.schema !== SCHEMA || data.project_ref !== projectRef || !Array.isArray(data.states) ||
      data.states.length > MAX_STATES || data.next_seq !== data.states.length + 1) throw invalid();
  for (const [i, state] of data.states.entries()) {
    if (!state || state.seq !== i + 1 || state.id !== `state-${state.seq}` || !["snapshot", "rescue", "rollback"].includes(state.kind) ||
      typeof state.label !== "string" || !Number.isFinite(Date.parse(state.created_at_utc)) ||
      !state.files || typeof state.files !== "object" || Array.isArray(state.files)) throw invalid();
    const files = Object.entries(state.files);
    if (files.length > MAX_FILES || new Set(files.map(([path]) => normKey(path))).size !== files.length) throw invalid();
    let total = 0;
    for (const [path, file] of files) {
      pathComponents(path);
      if (isExcludedPath(path) || !file || typeof file.sha256 !== "string" || !HASH.test(file.sha256) ||
        !Number.isSafeInteger(file.size) || file.size < 0 || file.size > MAX_FILE_BYTES || (total += file.size) > MAX_APP_BYTES) throw invalid();
    }
    Object.setPrototypeOf(state.files, null);
  }
  return data;
}

const objectPath = (dir: string, hash: string): string => assertSafeComponentPath(dir, `objects/${hash.slice(0, 2)}/${hash}`, true, true);
export function readObject(projectRef: string, entry: FileEntry): Buffer {
  const dir = stateDir(projectRef);
  const path = stat(dir) ? objectPath(dir, entry.sha256) : undefined;
  const st = path && stat(path);
  if (!path || !st) throw new Error("evolve_object_missing");
  if (!st.isFile() || st.size !== entry.size) throw new Error("evolve_object_corrupt");
  const buf = readFileSync(path);
  if (buf.length !== entry.size || sha256(buf) !== entry.sha256) throw new Error("evolve_object_corrupt");
  return buf;
}

function atomicFile(path: string, bytes: Buffer, check: () => void, mode?: number): void {
  const tmp = join(dirname(path), `.st-${randomUUID()}.tmp`);
  check();
  const fd = openSync(tmp, "wx", mode);
  try {
    try { writeFileSync(fd, bytes); } finally { closeSync(fd); }
    check();
    renameSync(tmp, path);
  } catch (error) { unlinkSync(tmp); throw error; }
}

function writeObjectAtomic(dir: string, hash: string, buf: Buffer): string | undefined {
  const path = objectPath(dir, hash), existing = stat(path);
  if (existing) {
    if (!existing.isFile() || existing.size !== buf.length || !readFileSync(path).equals(buf)) throw new Error("evolve_object_corrupt");
    return;
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  atomicFile(path, buf, () => { objectPath(dir, hash); }, 0o600);
  return path;
}

function measuredBytes(path: string): number {
  const st = stat(path);
  if (!st) return 0;
  if (st.isSymbolicLink() || normKey(resolveRealPathBestEffort(path)) !== normKey(path)) throw new Error("unsafe_evolve_store");
  if (st.isDirectory()) return readdirSync(path).reduce((sum, name) => sum + measuredBytes(join(path, name)), 0);
  if (!st.isFile()) throw new Error("unsafe_evolve_store");
  return st.size;
}

function checkCapacity(dir: string, next: Timeline, files: AppFile[]): void {
  if (next.states.length > MAX_STATES) throw new Error("evolve_state_limit");
  const objects = measuredBytes(join(dir, "objects")), current = objects + measuredBytes(join(dir, "timeline.json"));
  let proposed = objects + Buffer.byteLength(JSON.stringify(next, null, 2) + "\n");
  const hashes = new Set<string>();
  for (const file of files) {
    if (hashes.has(file.sha256)) continue;
    hashes.add(file.sha256);
    if (!stat(dir) || !stat(objectPath(dir, file.sha256))) proposed += file.size;
  }
  if (current > MAX_STORE_BYTES || proposed > MAX_STORE_BYTES) throw new Error("evolve_store_limit");
}

function persist(dir: string, timeline: Timeline, files: AppFile[] = []): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const added: string[] = [];
  try {
    for (const { sha256, bytes } of files) {
      const path = writeObjectAtomic(dir, sha256, bytes);
      if (path) added.push(path);
    }
    atomicWriteJson(join(dir, "timeline.json"), timeline);
  } catch (error) {
    for (const path of added) unlinkSync(path);
    throw error;
  }
}

const fileHash = (files: EvolveState["files"], path: string): string | undefined => Object.hasOwn(files, path) ? files[path].sha256 : undefined;
function changed(before: EvolveState["files"] = {}, after: EvolveState["files"]): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((path) => fileHash(before, path) !== fileHash(after, path)).sort();
}

function addState(timeline: Timeline, state: Pick<EvolveState, "label" | "kind" | "files" | "skipped_count" | "source_state_id">, previous = timeline.states.at(-1)?.files): EvolveState {
  const seq = timeline.next_seq++;
  const entry = { ...state, seq, id: `state-${seq}`, created_at_utc: new Date().toISOString(), changed_files: changed(previous, state.files) };
  timeline.states.push(entry);
  return entry;
}

function undoSnapshots(projectRef: string) {
  return stat(join(getStateRoot(), "state", "artifact-undo", projectRef)) ? listUndoSnapshots(projectRef) : [];
}

export function snapshotProject(projectRef: string, projectDir: string, label = "", opts?: { autoRescue?: boolean }) {
  const projectReal = validateEvolveProjectPath(projectDir);
  return withStateLock(() => {
    const dir = stateDir(projectRef, true), tree = scanAppTree(projectReal);
    const base = { ok: true, mode: tree.mode, project_ref: projectRef, skipped_count: tree.skipped_count } as const;
    if (tree.mode === "undo_fallback") return { ...base, undo_snapshots: undoSnapshots(projectRef) };
    const timeline = loadTimeline(projectRef, dir), latest = timeline.states.at(-1), files = entries(tree.files);
    const data = { files, skipped_count: tree.skipped_count };
    const rescue = opts?.autoRescue && latest && changed(latest.files, files).length
      ? addState(timeline, { ...data, label: "", kind: "rescue" }) : undefined;
    const state = addState(timeline, { ...data, label: label.trim().slice(0, 160), kind: "snapshot" }, latest?.files);
    checkCapacity(dir, timeline, tree.files);
    persist(dir, timeline, tree.files);
    return { ...base, state_id: state.id, state, rescue_state_id: rescue?.id };
  }, LOCK);
}

export function listStates(projectRef: string, projectDir: string) {
  const projectReal = validateEvolveProjectPath(projectDir), tree = scanAppTree(projectReal);
  const timeline = loadTimeline(projectRef);
  const states = timeline.states.slice().reverse().map(({ files, changed_files, ...summary }) => ({
    ...summary, changed_count: changed_files.length, file_count: Object.keys(files).length, hashes: Object.values(files).slice(0, 3).map((file) => file.sha256.slice(0, 12)),
  }));
  return { ok: true, mode: tree.mode, project_ref: projectRef, states, state_count: states.length, latest_state_id: states[0]?.id,
    undo_snapshots: undoSnapshots(projectRef), skipped_count: tree.skipped_count,
    has_unsaved_edits: changed(timeline.states.at(-1)?.files, entries(tree.files)).length > 0 };
}

export function checkChain(projectRef: string) {
  try {
    const res = verifyProjectByRefOrDir(projectRef);
    const timelineOnly = !res.ok && res.ledger_valid && res.brief_sha256 === null && res.issues.length === 1 && res.issues[0] === "missing_brief_json";
    return {
      ...res,
      scope: timelineOnly ? "timeline_only" as const : "full_project" as const,
      timeline_ok: res.ok || timelineOnly,
      ...(timelineOnly ? { note: "Timeline and decision ledger verified; no brief.json workflow in this folder." } : {}),
    };
  } catch (error) {
    return {
      ok: false,
      scope: "full_project" as const,
      timeline_ok: false,
      issues: [error instanceof Error && error.message === "project_not_registered" ? error.message : "chain_verification_failed"],
    };
  }
}

function workingFile(root: string, path: string): string {
  const full = assertSafeComponentPath(root, `app/${path}`, true, true);
  const st = stat(full);
  if (st && !st.isFile()) throw new Error("unsafe_component_path");
  return full;
}

function putWorkingFile(root: string, path: string, bytes: Buffer, createdDirs: Set<string>): void {
  const full = workingFile(root, path), parts = pathComponents(`app/${path}`);
  for (let i = 1; i < parts.length; i++) {
    const dir = assertSafeComponentPath(root, parts.slice(0, i).join("/"), true);
    const st = stat(dir);
    if (st && !st.isDirectory()) throw new Error("unsafe_component_path");
    if (!st) { mkdirSync(dir); createdDirs.add(parts.slice(0, i).join("/")); }
  }
  atomicFile(full, bytes, () => { workingFile(root, path); }, stat(full)?.mode);
}

export function rollbackToState(projectRef: string, projectDir: string, targetStateId: string) {
  const projectReal = validateEvolveProjectPath(projectDir);
  const result = withStateLock(() => {
    assertNoForeignGit(projectReal);
    const dir = stateDir(projectRef, true), timeline = loadTimeline(projectRef, dir);
    const target = timeline.states.find((state) => state.id === targetStateId);
    if (!target) throw new Error("state_not_found");
    const blobs = Object.entries(target.files).map(([path, entry]) => ({ path, bytes: readObject(projectRef, entry) }));
    const tree = scanAppTree(projectReal), current = entries(tree.files), latestBeforeRescue = timeline.states.at(-1);
    const needsRescue = changed(latestBeforeRescue?.files, current).length > 0;
    const rescue = needsRescue ? addState(timeline, { kind: "rescue", label: "", files: current, skipped_count: tree.skipped_count }) : undefined;
    const rescueTimeline = { ...timeline, states: [...timeline.states] };
    const rollback = addState(timeline, { kind: "rollback", label: target.label, source_state_id: target.id, files: target.files, skipped_count: tree.skipped_count }, current);
    checkCapacity(dir, timeline, rescue ? tree.files : []);
    if (rescue) persist(dir, rescueTimeline, tree.files);

    // A rescue from a failed restore protects edits without making new files tracked on retry.
    const preTracked = latestBeforeRescue?.kind === "rescue" ? rescueTimeline.states.findLast((state) => state.kind !== "rescue")?.files : latestBeforeRescue?.files;
    const targetFolded = new Set(blobs.map(({ path }) => normKey(path)));
    const toDelete = Object.keys(preTracked ?? {}).filter((path) => !targetFolded.has(normKey(path)));
    const live = new Map(tree.files.map((file) => [normKey(file.path), file]));
    const journal: { path: string; previous?: AppFile; written: boolean }[] = [];
    const createdDirs = new Set<string>();
    let lockedPath: string | undefined, verifying = false;
    try {
      for (const path of [...blobs.map((file) => file.path), ...toDelete]) { lockedPath = path; workingFile(projectReal, path); }
      for (const { path, bytes } of blobs) {
        lockedPath = path;
        const previous = live.get(normKey(path));
        const full = workingFile(projectReal, path);
        const priorPath = previous && workingFile(projectReal, previous.path);
        const rename = previous && previous.path !== path && (basename(previous.path) !== basename(path) || !stat(full));
        if (previous && priorPath ? !readFileSync(priorPath).equals(previous.bytes) : stat(full)) throw new Error("working_file_changed");
        if (!rename && previous?.bytes.equals(bytes)) continue;
        const item = { path, previous, written: false };
        if (rename && priorPath) { unlinkSync(workingFile(projectReal, previous.path)); journal.push(item); }
        putWorkingFile(projectReal, path, bytes, createdDirs);
        item.written = true;
        if (!rename) journal.push(item);
      }
      for (const path of toDelete) {
        lockedPath = path;
        const previous = live.get(normKey(path)), full = workingFile(projectReal, path);
        if (!stat(full)) continue;
        if (!previous || !readFileSync(full).equals(previous.bytes)) throw new Error("working_file_changed");
        unlinkSync(workingFile(projectReal, path));
        journal.push({ path, previous, written: false });
      }
      verifying = true;
      for (const [path, file] of Object.entries(target.files)) {
        lockedPath = path;
        const full = workingFile(projectReal, path);
        if (stat(full)?.size !== file.size || sha256(readFileSync(full)) !== file.sha256) throw new Error("rollback_verification_failed");
      }
      verifying = false;
      lockedPath = undefined;
      persist(dir, timeline);
    } catch {
      let compensationOk = true;
      for (const { path, previous, written } of journal.slice().reverse()) {
        try {
          if (written && previous?.path !== path) unlinkSync(workingFile(projectReal, path));
          if (previous) putWorkingFile(projectReal, previous.path, previous.bytes, new Set());
        } catch { compensationOk = false; }
      }
      for (const dir of [...createdDirs].reverse()) {
        try { rmdirSync(assertSafeComponentPath(projectReal, dir, false)); }
        catch { compensationOk = false; }
      }
      return { ok: false as const, error: compensationOk && !verifying ? "rollback_failed" : "rollback_incomplete",
        locked_path: lockedPath, affected_paths: journal.map(({ path }) => path), rescue_state_id: rescue?.id };
    }
    return { ok: true as const, restored_state_id: target.id, new_state_id: rollback.id, rescue_state_id: rescue?.id };
  }, LOCK);
  return result.ok ? { ...result, chain_verify: checkChain(projectRef) } : result;
}
