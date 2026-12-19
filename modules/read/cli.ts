import { mkdirSync, readFileSync } from "node:fs";
import { journal } from "./journal.js";
import { checkClaims } from "./audit.js";
import { distill, validateDistillPayload } from "./distill.js";
import { checkPath, checkedDirectory, readRegularFile } from "./files.js";
import { ingest, quoteFromSourceDir, verifyEvidence } from "./provenance.js";

async function main() {
  const [, , cmd, ...args] = process.argv;
  let inputPath: string | undefined;
  let sourcePath: string | undefined;
  let outDir: string | undefined;
  for (let i = 0; i < args.length; i += 2) {
    const [flag, value] = args.slice(i, i + 2);
    if (!value || value.startsWith("--")) throw new Error(`missing_option_value: ${flag}`);
    if (flag === "--input" && inputPath === undefined) inputPath = checkPath(value);
    else if (flag === "--source" && sourcePath === undefined) sourcePath = checkPath(value);
    else if (flag === "--out" && outDir === undefined) {
      outDir = checkPath(value);
      mkdirSync(outDir, { recursive: true });
      outDir = checkedDirectory(outDir);
    } else throw new Error(`invalid_read_option: ${flag}`);
  }
  const input = inputPath ? readRegularFile(inputPath).toString("utf8") : readFileSync(0, "utf8");
  const payload = JSON.parse(input) as Record<string, unknown>;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("invalid_read_payload");
  if (sourcePath !== undefined) {
    if (payload.source_path !== undefined) throw new Error("duplicate_source_path");
    payload.source_path = sourcePath;
  }
  if (payload.source_path !== undefined) checkPath(payload.source_path);
  const project = payload.project_dir === undefined ? undefined : checkedDirectory(payload.project_dir);
  if (cmd === "journal") return journal(payload, project);
  if (cmd === "ingest") return ingest(payload.source_path, project ?? outDir);
  if (cmd === "check_claims") return checkClaims(payload, project, outDir);
  if (cmd === "distill") {
    let sourceDir: string | undefined, sourceDirErr: string | undefined;
    if (typeof payload.source_dir === "string" && payload.source_dir.trim()) {
      try { sourceDir = checkedDirectory(payload.source_dir, project); }
      catch (e: unknown) { const msg = e instanceof Error ? e.message : String(e); if (!/ENOENT|directory_not_found|missing_directory/.test(msg)) sourceDirErr = msg; }
    }
    validateDistillPayload(sourceDir, payload, sourceDirErr);
    return distill(sourceDir!, payload);
  }
  const sourceDir = payload.source_dir === undefined || payload.source_dir === "" ? undefined : checkedDirectory(payload.source_dir, project);
  if (!sourceDir) {
    const extra = cmd === "verify" && !Array.isArray(payload.items) ? "; items (required array of {evidence_id, expected_quote?})"
      : cmd === "quote" && typeof payload.evidence_id !== "string" ? "; evidence_id (required rt1:... string)" : "";
    throw new Error(`missing_source_dir: source_dir (directory from read_ingest)${extra}`);
  }
  if (cmd === "quote") return quoteFromSourceDir(sourceDir, payload.evidence_id);
  if (cmd === "verify") return verifyEvidence(sourceDir, payload.items, payload.source_path);
  throw new Error("unknown_read_command");
}

try {
  process.stdout.write(JSON.stringify(await main()) + "\n");
} catch (error) {
  process.stdout.write(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }) + "\n");
  process.exitCode = 1;
}
