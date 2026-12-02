import { createHash } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { createTwoFilesPatch } from "./unified-diff.js";
import { assertNotUncPath } from "../../src/store/paths.js";
import { assertNotPrivatePath } from "../../src/store/privacy.js";
import { scanAppTree, validateEvolveProjectPath } from "./safety.js";
import { loadTimeline, readObject } from "./store.js";

const MAX_DIFF_FILE_BYTES = 256 * 1024;
const MAX_DIFF_BYTES = 512 * 1024;
const MAX_FILE_LINES = 400;
const MAX_LINES = 1200;
const isBinary = (buf: Buffer): boolean => buf.subarray(0, 8192).includes(0);
interface FileDiff { path: string; status: string; patch?: string; truncated?: boolean }

export function diffStates(projectRef: string, projectDir: string, stateId: string, compareTo = "current") {
  const projectReal = validateEvolveProjectPath(projectDir);
  const tree = scanAppTree(projectReal), { states } = loadTimeline(projectRef);
  const state = states.find((entry) => entry.id === stateId);
  if (!state) throw new Error("state_not_found");
  const other = compareTo === "previous" ? states[state.seq - 2] : states.find((entry) => entry.id === compareTo);
  if (compareTo !== "previous" && compareTo !== "current" && !other) throw new Error("state_not_found");

  const before = compareTo === "previous" ? other?.files ?? {} : state.files;
  const live = new Map(tree.files.map((file) => [file.path, file]));
  const after = compareTo === "current" ? Object.fromEntries(live) : compareTo === "previous" ? state.files : other!.files;
  let lineCount = 0, diffBytes = 0;
  const files = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort().flatMap<FileDiff>((path) => {
    const left = Object.hasOwn(before, path) ? before[path] : undefined;
    const right = Object.hasOwn(after, path) ? after[path] : undefined;
    if (left?.sha256 === right?.sha256) return [];
    if ((left?.size ?? 0) > MAX_DIFF_FILE_BYTES || (right?.size ?? 0) > MAX_DIFF_FILE_BYTES) return [{ path, status: "too_large" }];
    const old = left ? readObject(projectRef, left) : Buffer.alloc(0);
    const next = right ? (compareTo === "current" ? live.get(path)!.bytes : readObject(projectRef, right)) : Buffer.alloc(0);
    if (isBinary(old) || isBinary(next)) return [{ path, status: "binary" }];
    const status = !left ? "added" : !right ? "deleted" : "modified";
    if (lineCount >= MAX_LINES || diffBytes >= MAX_DIFF_BYTES) return [{ path, status, patch: "", truncated: true }];
    const patch = createTwoFilesPatch(left ? path : "/dev/null", right ? path : "/dev/null", old.toString("utf8"), next.toString("utf8"),
      { context: 3, maxEditLength: 4000 });
    if (patch === undefined) return [{ path, status: "too_complex", truncated: true }];
    const lines = patch.replace(/\n$/, "").split("\n"), kept: string[] = [];
    for (const line of lines) {
      const bytes = Buffer.byteLength(line) + 1;
      if (kept.length >= MAX_FILE_LINES || lineCount >= MAX_LINES || diffBytes + bytes > MAX_DIFF_BYTES) break;
      kept.push(line);
      diffBytes += bytes;
      lineCount++;
    }
    return [{ path, status, patch: kept.join("\n"), truncated: kept.length < lines.length }];
  });
  return { ok: true, project_ref: projectRef, state_id: state.id, compare_to: other?.id ?? compareTo,
    files, line_count: lineCount, skipped_count: tree.skipped_count, truncated: files.some((file) => file.truncated) };
}

function readCheckedTextFile(rawPath: unknown, field: string): { path: string; name: string; text: string } {
  if (typeof rawPath !== "string" || !rawPath.trim()) throw new Error(`missing_${field}`);
  assertNotUncPath(rawPath);
  assertNotPrivatePath(rawPath);
  if (rawPath.split(/[/\\]/).includes("..")) throw new Error("path_traversal_forbidden");
  const abs = resolve(rawPath.trim());
  const st = lstatSync(abs);
  if (!st.isFile() || relative(abs, realpathSync(abs))) throw new Error(`invalid_${field}: expected regular file without symlinks`);
  if (st.size > MAX_DIFF_FILE_BYTES) throw new Error("evolve_file_too_large");
  const buf = readFileSync(abs);
  if (isBinary(buf)) throw new Error("binary_file_not_supported");
  return { path: abs, name: basename(abs), text: buf.toString("utf8") };
}

export function diffFiles(projectDir: string, input: Record<string, unknown>) {
  const projectReal = validateEvolveProjectPath(projectDir);
  const left = readCheckedTextFile(input.left_path, "left_path");
  const right = readCheckedTextFile(input.right_path, "right_path");
  const de = typeof input.lang === "string" && /^de(?:[-_]|$)/i.test(input.lang);
  const patch = createTwoFilesPatch(left.name, right.name, left.text, right.text, { context: 3, maxEditLength: 4000 });
  if (patch === undefined) throw new Error("diff_too_complex");
  const rawLines = patch.replace(/\n$/, "").split("\n");
  let added = 0, removed = 0, hunks = 0;
  for (const line of rawLines) {
    if (line.startsWith("@@")) hunks++;
    else if (hunks > 0 && line.startsWith("+")) added++;
    else if (hunks > 0 && line.startsWith("-")) removed++;
  }
  const identical = hunks === 0;
  const kept = rawLines.slice(0, MAX_FILE_LINES);
  const truncated = rawLines.length > MAX_FILE_LINES;
  const outputName = input.output_name;
  if (outputName !== undefined && (typeof outputName !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(outputName) || outputName.length > 64)) {
    throw new Error("invalid_output_name: expected kebab-case <=64 chars");
  }
  let report_path: string | null = null;
  if (input.save !== false) {
    const outDir = join(projectReal, "evolve");
    mkdirSync(outDir, { recursive: true });
    const slug = outputName || createHash("sha256").update(patch).digest("hex").slice(0, 10);
    report_path = join(outDir, `DIFF-${slug}.md`);
    const title = typeof input.title === "string" && input.title.trim() ? input.title.trim() : de ? `Fassungsvergleich: ${left.name} vs ${right.name}` : `Version diff: ${left.name} vs ${right.name}`;
    const body = [
      `# ${title}`, "",
      de ? `Hinzugefügt: +${added} Zeilen | Entfernt: -${removed} Zeilen | Änderungsblöcke: ${hunks}` : `Added: +${added} lines | Removed: -${removed} lines | Changed hunks: ${hunks}`, "",
      identical ? (de ? "Keine Textunterschiede gefunden." : "No text differences found.") : "```diff\n" + kept.join("\n") + "\n```", "",
      "---", "", "*scaled-thinking · scaled-thinking.com · Competence-enhancing AI for everyone · Don't outsource your thinking. Scale it.*", "",
    ].join("\n");
    const fd = openSync(report_path, "wx");
    try { writeFileSync(fd, body, "utf8"); } finally { closeSync(fd); }
  }
  return {
    ok: true, left_name: left.name, right_name: right.name, identical, added_lines: added, removed_lines: removed,
    changed_hunks: hunks, truncated, patch: kept.join("\n"), report_path,
  };
}
