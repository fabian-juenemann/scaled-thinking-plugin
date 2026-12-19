import { spawnSync } from "node:child_process";
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { renderDonePage, renderExpiredPage } from "./gate/render.js";
import { clearActiveGateRecord, isSessionExpired, safeEq, touchActiveGateRecord, type GateSession } from "./gate/tokens.js";
import type { InstallReceipt } from "./install/apply.js";
import { sha256Hex } from "./store/canonical.js";
import { getAssetsRoot, getStateRoot, isSameLocalPath } from "./store/paths.js";
import { assertNotPrivatePath } from "./store/privacy.js";

declare const __ST_TOOLS_SHA256__: string | undefined;

export function copyAndHashToolBundles(srcDir: string, destDir: string): Record<string, string> {
  const source = join(srcDir, "tools");
  const dest = join(destDir, "tools");
  const hashes: Record<string, string> = {};
  if (!existsSync(source)) return hashes;
  for (const file of readdirSync(source).filter((name) => name.endsWith(".mjs"))) {
    const input = join(source, file);
    const target = join(dest, file);
    if (!lstatSync(input).isFile()) throw new Error(`invalid_tool_bundle: ${file}`);
    hashes[file] = sha256Hex(readFileSync(input));
    if (!lstatSync(target, { throwIfNoEntry: false }) && !isSameLocalPath(input, target)) {
      mkdirSync(dest, { recursive: true });
      if (!lstatSync(dest).isDirectory()) throw new Error("invalid_tools_directory");
      copyFileSync(input, target, constants.COPYFILE_EXCL);
    }
  }
  const issue = verifyToolBundles(destDir, "", hashes)[0];
  if (issue) throw new Error(issue);
  return hashes;
}

export function verifyToolBundles(appDir: string, version: string, expected?: Record<string, string>): string[] {
  const issues: string[] = [];
  for (const [file, hash] of Object.entries(expected ?? {})) {
    const path = join(appDir, version, "tools", file);
    if (/[/\\:\0]/.test(file) || !file.endsWith(".mjs") || !lstatSync(path, { throwIfNoEntry: false })?.isFile()) issues.push(`missing_tool_bundle:${file}`);
    else if (typeof hash !== "string" || sha256Hex(readFileSync(path)) !== hash.toLowerCase()) issues.push(`tool_sha256_mismatch:${file}`);
  }
  return issues;
}

export function resolveVerifiedTool(name: string): string {
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error("invalid_tool_name");
  const file = `${name}.mjs`;
  const expected = (typeof __ST_TOOLS_SHA256__ === "string" ? JSON.parse(__ST_TOOLS_SHA256__) as Record<string, string> : null)?.[file];
  const app = join(getStateRoot(), "app");
  const ownDir = dirname(fileURLToPath(import.meta.url));
  const ownVersion = isInside(ownDir, app) && relative(app, dirname(ownDir)) === "" ? basename(ownDir) : undefined;
  const current = join(app, "current.json");
  const receipt = join(getStateRoot(), "install-receipt.json");
  const override = process.env.SCALED_THINKING_ASSETS_DIR;
  const dev = override && existsSync(override) && [override, dirname(override)].some((root) => existsSync(join(root, "src", "server.ts")) && existsSync(join(root, "scripts", "build.mjs")));
  let dir: string | undefined = getAssetsRoot();
  if (ownVersion || (!dev && existsSync(current) && existsSync(receipt))) {
    const active = ownVersion ?? (JSON.parse(readFileSync(current, "utf8")) as { active: string }).active;
    if (!/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(active)) throw new Error("invalid_active_version");
    const hash = (JSON.parse(readFileSync(receipt, "utf8")) as InstallReceipt).versions?.[active]?.tools_sha256?.[file];
    if (!hash) throw new Error(`missing_tool_bundle: ${name}`);
    if (typeof hash !== "string" || hash.toLowerCase() !== expected?.toLowerCase()) throw new Error(`tool_sha256_mismatch:${file}`);
    dir = join(app, active);
  } else dir = [dir, join(dir, "dist")].find((root) => existsSync(join(root, "tools", file)));
  if (!dir) throw new Error(`missing_tool_bundle: ${name}`);
  const issue = verifyToolBundles(dir, "", expected === undefined ? undefined : { [file]: expected })[0];
  if (issue) throw new Error(issue);
  return join(dir, "tools", file);
}

export function runModuleTool(name: string, cmd: string, payload: Record<string, unknown>, timeoutMs = 120_000): Record<string, unknown> {
  const child = spawnSync(process.execPath, ["--max-old-space-size=1536", resolveVerifiedTool(name), cmd], {
    input: JSON.stringify(payload), encoding: "utf8", shell: false, windowsHide: true, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024,
  });
  if (child.error) throw name === "secure" ? new Error((child.error as NodeJS.ErrnoException).code === "ETIMEDOUT" ? "secure_tool_timeout" : "secure_tool_failed") : child.error;
  let result: Record<string, unknown> | undefined;
  try { result = JSON.parse(child.stdout); } catch { /* handled below */ }
  if (child.status !== 0) throw new Error(String(result?.error || (name === "secure" ? "secure_tool_failed" : child.stderr.trim()) || "module_tool_failed"));
  if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error("invalid_module_tool_response");
  return result;
}

function isInside(path: string, root: string): boolean {
  const rel = relative(root, path);
  return !!rel && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}
export function dispatchModuleArtifact(kind: string, proj: { project_ref: string; project_realpath: string }, payload: Record<string, unknown>): Record<string, unknown> | null {
  const m = /^(?:read_(ingest|quote|verify|distill|check_claims|journal)|learn_(import|status|export_anki|review_draft)|evolve_(snapshot|list|diff|diff_files|rollback)|secure_(scan|catalog_import|status))$/.exec(kind);
  if (!m) return null;
  const extraPaths = [...(Array.isArray(payload.source_paths) ? payload.source_paths : []), ...(Array.isArray(payload.source_dirs) ? payload.source_dirs : [])];
  for (const path of [payload.source_path, payload.source_dir, payload.handoff_path, payload.csv_path, payload.claims_file, payload.left_path, payload.right_path, ...extraPaths]) {
    if (typeof path === "string" && path.trim()) assertNotPrivatePath(path);
  }
  const checkDirs = [
    ...(payload.source_dir !== undefined && payload.source_dir !== "" ? [payload.source_dir] : []),
    ...(Array.isArray(payload.source_dirs) ? payload.source_dirs : []),
  ];
  for (const dir of checkDirs) {
    if (kind === "read_distill" && typeof dir !== "string") continue;
    const bad = typeof dir !== "string" || !isInside(dir, proj.project_realpath) || dir.split(/[/\\]/).includes("..");
    const st = bad ? undefined : lstatSync(dir, { throwIfNoEntry: false });
    if (bad || st?.isSymbolicLink() || (st && relative(resolve(dir), realpathSync(dir))) || (!st && kind !== "read_distill")) throw new Error("invalid_source_dir: expected a directory inside the project without symlinks");
  }
  return runModuleTool(m[1] ? "read" : m[2] ? "learn" : m[3] ? "evolve" : "secure", m[1] || m[2] || m[3] || m[4], { ...payload, project_dir: proj.project_realpath, project_ref: proj.project_ref }, m[4] === "catalog_import" ? 300_000 : undefined);
}

export interface ModuleHttpCtx {
  getSession: () => GateSession | null; port: number; readFormBody: (req: IncomingMessage) => Promise<URLSearchParams>; expireSession: (s: GateSession) => void; finish: (s: GateSession) => void;
  sendHtml: (res: ServerResponse, status: number, html: string) => void; sendText: (res: ServerResponse, status: number, text: string) => void;
}
const SUMMARY_KEYS = ["topic_id", "stage", "due_count", "verdict", "browser_only", "pairs", "small_basis", "ai_authored",
  "state_count", "latest_state_id", "restored_state_id", "fallback_undo", "skipped_count", "chain_ok", "finding_classes", "total_hits",
  "rules_active", "rules_total", "prompt_rules_active", "prompt_rules_total", "files_scanned", "incomplete_files", "osv_checked", "catalog_stale", "unchecked_count"];

// Multi-step module page: GET /m/<kind>/<nonce> stays valid while pending (reload-safe), every POST /m/<kind>/action needs the form token.
export async function handleModuleHttp(req: IncomingMessage, res: ServerResponse, urlPath: string, ctx: ModuleHttpCtx): Promise<void> {
  const [, , kind, rest, extra] = urlPath.split("/");
  const session = ctx.getSession();
  if (!session || session.kind !== kind || extra !== undefined || session.status !== "pending" || session.port !== ctx.port || (req.method === "GET" ? !safeEq(rest || "", session.nonce) : rest !== "action")) return ctx.sendText(res, 404, "Not found");
  let form: [string, string][] = [];
  if (req.method === "POST") {
    if (req.headers.origin !== `http://127.0.0.1:${ctx.port}` || req.headers["sec-fetch-site"] !== "same-origin") return ctx.sendText(res, 403, "Forbidden");
    const params = await ctx.readFormBody(req).catch(() => null);
    if (!params) return ctx.sendText(res, 413, "Payload too large");
    if (ctx.getSession() !== session || session.status !== "pending" || !safeEq(params.get("gate_token") || "", session.form_token)) return ctx.sendText(res, 403, "Forbidden");
    form = [...params].filter(([k]) => k !== "gate_token");
  }
  if (isSessionExpired(session) || !touchActiveGateRecord(session.gate_id, session.inactivity_ms)) { ctx.expireSession(session); return ctx.sendHtml(res, 410, renderExpiredPage(session.lang)); }
  session.last_activity_ms = Date.now();
  const out = runModuleTool(session.kind, "http", { method: req.method, form, lang: session.lang, theme: session.theme, form_token: session.form_token, topic_id: session.topic_id, project_ref: session.project_ref, project_dir: session.project_realpath });
  if (out.done !== true) return ctx.sendHtml(res, 200, String(out.html || ""));
  const sum = (out.module_summary || {}) as Record<string, unknown>;
  Object.assign(session, { status: "decided", decision: "approve", module_summary: Object.fromEntries(SUMMARY_KEYS.filter((k) => k in sum).map((k) => [k, sum[k]])) });
  try { clearActiveGateRecord(session.gate_id); } catch { /* ignore */ }
  ctx.finish(session);
  ctx.sendHtml(res, 200, renderDonePage(session.lang, session.theme));
}
