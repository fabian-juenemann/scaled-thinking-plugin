import { readFileSync } from "node:fs";
import { withStateLock } from "../../src/store/lock.js";
import { restoreLastSnapshotUnlocked, snapshotOwnedArtifactsUnlocked } from "../../src/store/undo.js";
import { diffFiles, diffStates } from "./diff.js";
import { assertNoForeignGit, validateEvolveProjectPath } from "./safety.js";
import { checkChain, listStates, rollbackToState, snapshotProject } from "./store.js";
import { renderTimeline, type UiCtx } from "./ui.js";

function required(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`missing_${field}`);
  return value;
}

function http(input: Record<string, unknown>, ref: string, dir: string) {
  const ctx: UiCtx = { lang: input.lang === "de" ? "de" : "en", theme: String(input.theme || "auto"), token: String(input.form_token || "") };
  if (input.method !== "GET" && input.method !== "POST") throw new Error("invalid_http_method");
  const form = new URLSearchParams(input.method === "POST" && Array.isArray(input.form) ? input.form : []);
  const action = form.get("action") ?? "view";
  const overview = (data?: ReturnType<typeof listStates>, options?: Parameters<typeof renderTimeline>[2]) => ({ html: renderTimeline(ctx, data, options) });
  const list = () => listStates(ref, dir);
  if (action === "finish") {
    const data = (() => { try { return list(); } catch { return undefined; } })();
    const latest = data?.states[0];
    return { done: true, module_summary: { state_count: data?.state_count ?? 0, latest_state_id: latest?.id ?? null,
      restored_state_id: latest?.kind === "rollback" ? latest.source_state_id ?? null : null,
      fallback_undo: data?.mode === "undo_fallback", skipped_count: data?.skipped_count ?? 0, chain_ok: !!data && checkChain(ref).ok } };
  }
  const chainStateOf = (c: ReturnType<typeof checkChain>): "ok" | "timeline_only" | "failed" => (c.ok ? "ok" : c.scope === "timeline_only" && c.timeline_ok ? "timeline_only" : "failed");
  try {
    if (action === "rollback") {
      const result = rollbackToState(ref, dir, required(form.get("state_id"), "state_id"));
      const notice = result.ok ? "restored" : result.error === "rollback_incomplete" ? "incomplete" : "failed";
      return overview(list(), { notice, rescued: !!result.rescue_state_id, chainOk: result.ok ? result.chain_verify.ok : undefined, chainState: result.ok ? chainStateOf(result.chain_verify) : undefined });
    }
    if (action === "undo_restore") return withStateLock(() => {
      const data = list();
      if (data.mode !== "undo_fallback") return overview(data, { notice: "error" });
      const snapId = form.get("snapshot_id");
      const expectedHead = form.get("expected_head") || snapId;
      if (!snapId || data.undo_snapshots.at(-1)?.id !== expectedHead || !data.undo_snapshots.some((s) => s.id === snapId)) {
        const ch = checkChain(ref);
        return overview(data, { notice: "failed", chainOk: ch.ok, chainState: chainStateOf(ch) });
      }
      const projectReal = validateEvolveProjectPath(dir);
      assertNoForeignGit(projectReal);
      snapshotOwnedArtifactsUnlocked(ref, projectReal, "evolve_undo_rescue");
      const result = restoreLastSnapshotUnlocked(ref, projectReal, snapId);
      const ch = checkChain(ref);
      return overview(list(), { notice: result.restored ? "undoRestored" : "failed", rescued: true, chainOk: ch.ok, chainState: chainStateOf(ch) });
    });
    const data = list();
    if (action === "view") { const ch = checkChain(ref); return overview(data, { chainOk: ch.ok, chainState: chainStateOf(ch) }); }
    if (action === "diff") return overview(data, { diff: diffStates(ref, dir, required(form.get("state_id"), "state_id"), form.get("compare_to") ?? undefined) });
    return overview(data, { notice: "error" });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "";
    const notice = ["foreign_repo_refused", "invalid_app_dir", "project_path_changed"].includes(msg) ? "unavailable"
      : ["evolve_file_too_large", "evolve_too_many_files", "evolve_project_too_large"].includes(msg) ? "limitExceeded" : "error";
    return overview(undefined, { notice });
  }
}

function main(): unknown {
  const cmd = process.argv[2];
  const input = JSON.parse(readFileSync(0, "utf8") || "{}") as Record<string, unknown>;
  const ref = required(input.project_ref, "project_ref"), dir = required(input.project_dir, "project_dir");
  if (cmd === "snapshot") return snapshotProject(ref, dir, typeof input.label === "string" ? input.label : "", { autoRescue: input.auto_rescue === true });
  if (cmd === "list") return listStates(ref, dir);
  if (cmd === "diff") return diffStates(ref, dir, required(input.state_id, "state_id"), typeof input.compare_to === "string" ? input.compare_to : undefined);
  if (cmd === "diff_files") return diffFiles(dir, input);
  if (cmd === "rollback") return rollbackToState(ref, dir, required(input.state_id, "state_id"));
  if (cmd === "http") return http(input, ref, dir);
  throw new Error("unknown_evolve_command");
}

try { process.stdout.write(JSON.stringify(main()) + "\n"); }
catch (error) {
  process.stdout.write(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }) + "\n");
  process.exitCode = 1;
}
