import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { prepare } from "../code-mode.js";
import { sha256Hex } from "../store/canonical.js";
import { commitHandBridgeImport, prepareHandBridgeImport } from "../challenge/record.js";
import { handleModuleHttp } from "../modules.js";
import { getAssetsRoot } from "../store/paths.js";
import { loadI18n, renderDonePage, renderExpiredPage, renderGatePage } from "./render.js";
import {
  claimActiveGateRecord, clearActiveGateRecord, commitActiveGateDecision, createGateTokens,
  getIdleStopMs, getInactivityMs, isActiveGateRecord, isModuleKind, isSessionExpired, mintProjectRef,
  safeEq, touchActiveGateRecord, type GateKind, type GateSession,
} from "./tokens.js";

const CSP = "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
const ASSETS: Record<string, { rel: string; mime: string }> = {
  "/assets/gate.css": { rel: "ui/gate.css", mime: "text/css; charset=utf-8" },
  "/assets/favicon.svg": { rel: "ui/favicon.svg", mime: "image/svg+xml" },
  "/assets/BarlowSemiCondensed-Regular.ttf": { rel: "ui/fonts/BarlowSemiCondensed-Regular.ttf", mime: "font/ttf" },
  "/assets/BarlowSemiCondensed-Bold.ttf": { rel: "ui/fonts/BarlowSemiCondensed-Bold.ttf", mime: "font/ttf" },
};

const sessions = new Map<string, GateSession>();
const consumedNonces = new Set<string>();
let activeSession: GateSession | null = null;
let listener: Server | null = null;
let listenerPort = 0;
let idleStopTimer: NodeJS.Timeout | null = null;

declare const __ST_WORKSHEET_SHA256__: string;

// This page has no session, nonce, listener or callback. Only a fixed worksheet and a locale leave the process.
export async function openWorksheet({ kind, ...args }: Record<string, unknown>, lang: "de" | "en") {
  prepare("worksheet", args);
  const page = new URL("./worksheets.html", import.meta.url);
  try {
    if (sha256Hex(readFileSync(page)) !== __ST_WORKSHEET_SHA256__) throw new Error();
  } catch { throw new Error("worksheet_missing_or_changed"); }
  page.hash = String(args.topic_id) + "/" + lang;
  await openBrowser(page.href);
  return { ok: true, kind, status: "launch_requested", returnsAnswers: false, approved: false };
}

async function openBrowser(url: string) {
  const urlFile = process.env.SCALED_THINKING_TEST_URL_FILE;
  if (urlFile) {
    mkdirSync(dirname(urlFile), { recursive: true });
    writeFileSync(urlFile, url, "utf8");
    return;
  }
  let cmd = process.platform === "darwin" ? "open" : "xdg-open";
  let args = [url];
  if (process.platform === "win32") {
    const roots = [process.env.ProgramFiles || "C:/Program Files", process.env["ProgramFiles(x86)"] || "C:/Program Files (x86)", process.env.LOCALAPPDATA];
    const browsers = ["Microsoft/Edge/Application/msedge.exe", "Mozilla Firefox/firefox.exe", "Google/Chrome/Application/chrome.exe", "BraveSoftware/Brave-Browser/Application/brave.exe"];
    const installed = browsers.flatMap(b => roots.flatMap(d => d ? [join(d, b)] : [])).find(p => existsSync(p));
    // Keep the system default for HTTP links. File URLs must never pass through a command interpreter.
    if (url.startsWith("file:")) {
      if (!installed) throw new Error("open_worksheets_html_manually");
      cmd = installed;
    } else if (installed && !installed.endsWith("msedge.exe")) cmd = installed;
    else { cmd = "cmd.exe"; args = ["/c", "start", "", url]; }
  }
  await new Promise<void>((resolve, reject) => {
    const process = spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true });
    process.once("error", () => reject(new Error("browser_launch_failed")));
    process.once("spawn", () => { process.unref(); resolve(); });
  });
}

function readFormBody(req: IncomingMessage): Promise<URLSearchParams> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    req.on("data", (c: Buffer) => { bytes += c.length; if (bytes > 262144) chunks.length = 0; else chunks.push(c); });
    req.on("end", () => (bytes > 262144 ? reject(new Error("body_too_large")) : resolve(new URLSearchParams(Buffer.concat(chunks).toString("utf8")))));
    req.on("error", reject);
  });
}

function sendHtml(res: ServerResponse, status: number, html: string): void {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "same-origin", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": CSP }).end(html);
}

function sendText(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }).end(text);
}

function scheduleIdleStop(): void {
  if (idleStopTimer) clearTimeout(idleStopTimer);
  idleStopTimer = setTimeout(() => { if (!activeSession || activeSession.status !== "pending") closeGateListener(); }, getIdleStopMs());
  idleStopTimer.unref();
}

function wakeSession(session: GateSession): void { for (const fn of session.waiters.splice(0)) fn(); }

// In-memory only: gate_status is readOnlyHint, so it must never touch active-gate.json on disk.
function markExpiredReadOnly(session: GateSession): void { session.status = "expired"; wakeSession(session); scheduleIdleStop(); }

function expireSession(session: GateSession): void {
  try { clearActiveGateRecord(session.gate_id); } catch { /* ignore */ }
  markExpiredReadOnly(session);
}
const STALE_BRIDGE_RE = /^(brief_changed|unknown_assignment|missing_brief):/;

function isGateSupersededErr(err: unknown): boolean {
  return err instanceof Error && (err.message.startsWith("gate_superseded") || err.message.startsWith("gate_expired"));
}
const isLockTimeoutErr = (err: unknown): boolean => err instanceof Error && err.message.startsWith("state_lock_timeout");

async function handlePost(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
  const session = activeSession;
  if (!session || session.status !== "pending" || isModuleKind(session.kind)) return sendText(res, 403, "Forbidden");
  if (isSessionExpired(session)) { expireSession(session); return sendHtml(res, 410, renderExpiredPage(session.lang)); }

  const expectedHost = `127.0.0.1:${listenerPort}`;
  if (req.headers.host !== expectedHost || req.headers.origin !== `http://${expectedHost}` || req.headers["sec-fetch-site"] !== "same-origin" || session.port !== listenerPort) {
    return sendText(res, 403, "Forbidden");
  }

  let params: URLSearchParams;
  try { params = await readFormBody(req); } catch (err: unknown) {
    if (!(err instanceof Error && err.message === "body_too_large")) return sendText(res, 400, "Bad request");
    res.writeHead(413, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Connection": "close" });
    return void res.end("Payload too large");
  }
  if (activeSession !== session || session.status !== "pending") return sendText(res, 403, "Forbidden");
  if (isSessionExpired(session)) { expireSession(session); return sendHtml(res, 410, renderExpiredPage(session.lang)); }
  if (!safeEq(params.get("gate_token") || "", session.form_token)) return sendText(res, 403, "Forbidden");
  session.last_activity_ms = Date.now();
  const t = loadI18n(session.lang);

  if (path === "/prefs") {
    if (!touchActiveGateRecord(session.gate_id, session.inactivity_ms)) { expireSession(session); return sendHtml(res, 410, renderExpiredPage(session.lang)); }
    const speed = params.get("speed");
    const theme = params.get("theme");
    if (speed === "guided" || speed === "compact") session.speed = speed;
    if (theme === "auto" || theme === "light" || theme === "dark") session.theme = theme;
    const rendered = renderGatePage(session);
    session.rendered_sha256 = rendered.renderedSha256;
    return sendHtml(res, 200, rendered.html);
  }

  if (path === "/hand-bridge") {
    if (session.kind !== "hand_bridge_import" || !session.project_ref || !session.project_realpath || !session.assignment_id) return sendText(res, 403, "Forbidden");
    if (!isActiveGateRecord(session.gate_id)) { expireSession(session); return sendHtml(res, 410, renderExpiredPage(session.lang)); }
    const vendor = (params.get("stated_vendor") || "").trim();
    const pasted = (params.get("critique_json") || "").trim();
    if (!vendor || !pasted) return sendHtml(res, 400, renderGatePage(session, t.err_hand_bridge_missing).html);
    let prep: ReturnType<typeof prepareHandBridgeImport>;
    try {
      prep = prepareHandBridgeImport(session.project_ref, session.project_realpath, session.assignment_id, pasted, vendor);
    } catch (err: unknown) {
      const stale = err instanceof Error && STALE_BRIDGE_RE.test(err.message);
      return sendHtml(res, 400, renderGatePage(session, (stale && t.err_hand_bridge_stale) || t.err_hand_bridge_invalid || "Invalid critique reply").html);
    }
    let rec: ReturnType<typeof commitHandBridgeImport>;
    try {
      rec = commitHandBridgeImport(session.gate_id, session.project_ref, session.project_realpath, session.rendered_sha256, prep);
    } catch (err: unknown) {
      if (isGateSupersededErr(err)) { expireSession(session); return sendHtml(res, 410, renderExpiredPage(session.lang)); }
      throw err;
    }
    session.critique_sha256 = rec.critique_sha256;
    session.open_high_findings = rec.open_high_findings;
    session.critique_preview = rec.critique_preview as unknown as Record<string, unknown>;
    session.status = "decided";
    session.decision = "import";
    wakeSession(session);
    scheduleIdleStop();
    return sendHtml(res, 200, renderDonePage(session.lang, session.theme, `${t.done_hand_bridge_detail}: ${vendor}`));
  }

  if (path === "/decide") {
    const decision = (params.get("decision") || "").trim();
    const note = (params.get("consequence_note") || "").trim();
    const allowed = session.kind === "project_register" ? ["approve", "reject"] : session.kind === "hand_bridge_import" ? ["stop"] : ["approve", "revise", "stop"];
    if (!allowed.includes(decision)) return sendText(res, 403, "Forbidden");
    if (decision === "approve" && session.open_high_findings > 0 && !note) {
      return sendHtml(res, 400, renderGatePage(session, t.err_consequence_required).html);
    }
    const nextProjectRef = session.kind === "project_register" && decision === "approve" ? mintProjectRef() : session.project_ref;
    const typedDecision = decision as NonNullable<GateSession["decision"]>;
    try {
      commitActiveGateDecision(session.gate_id, {
        gate_id: session.gate_id,
        kind: session.kind,
        decision: typedDecision,
        ...(nextProjectRef ? { project_ref: nextProjectRef } : {}),
        ...(session.project_realpath && session.kind === "project_register" ? { project_realpath: session.project_realpath } : {}),
        ...(session.brief_sha256 ? { brief_sha256: session.brief_sha256 } : {}),
        ...(session.critique_sha256 ? { critique_sha256: session.critique_sha256 } : {}),
        ...(session.spec_sha256 ? { spec_sha256: session.spec_sha256 } : {}),
        ...(session.build_report_sha256 ? { build_report_sha256: session.build_report_sha256 } : {}),
        ...(session.build_output_sha256 ? { build_output_sha256: session.build_output_sha256 } : {}),
        ...(session.kind !== "project_register" ? { open_high_findings: session.open_high_findings } : {}),
        ...(note ? { consequence_note: note } : {}),
        rendered_sha256: session.rendered_sha256,
      });
    } catch (err: unknown) {
      if (isGateSupersededErr(err)) { expireSession(session); return sendHtml(res, 410, renderExpiredPage(session.lang)); }
      throw err;
    }
    if (nextProjectRef) session.project_ref = nextProjectRef;
    session.status = "decided";
    session.decision = typedDecision;
    if (note) session.consequence_note = note;
    wakeSession(session);
    scheduleIdleStop();
    return sendHtml(res, 200, renderDonePage(session.lang, session.theme));
  }
  sendText(res, 404, "Not found");
}

function handleRequest(req: IncomingMessage, res: ServerResponse): void {
  const expectedHost = `127.0.0.1:${listenerPort}`;
  if (req.headers.host !== expectedHost) return sendText(res, 403, "Forbidden");

  const urlPath = (req.url || "").split("?")[0];
  if (req.method === "GET" && ASSETS[urlPath]) {
    const asset = ASSETS[urlPath];
    const full = join(getAssetsRoot(), asset.rel);
    if (!existsSync(full)) return sendText(res, 404, "Asset missing");
    res.writeHead(200, { "Content-Type": asset.mime, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    res.end(readFileSync(full));
    return;
  }
  if (req.method === "GET" && urlPath.startsWith("/g/")) {
    const reqNonce = urlPath.slice(3);
    if (consumedNonces.has(reqNonce)) return sendHtml(res, 410, renderExpiredPage(activeSession?.lang || "en"));
    const session = activeSession;
    if (!session || session.status !== "pending" || isModuleKind(session.kind) || !safeEq(reqNonce, session.nonce)) return sendText(res, 404, "Not found");
    if (isSessionExpired(session)) { expireSession(session); return sendHtml(res, 410, renderExpiredPage(session.lang)); }
    let active = false;
    try { active = touchActiveGateRecord(session.gate_id, session.inactivity_ms); }
    catch (err: unknown) { return sendText(res, isLockTimeoutErr(err) ? 503 : 500, isLockTimeoutErr(err) ? "Service Unavailable" : "Internal error"); }
    if (!active) { expireSession(session); return sendHtml(res, 410, renderExpiredPage(session.lang)); }
    consumedNonces.add(reqNonce);
    session.last_activity_ms = Date.now();
    const rendered = renderGatePage(session);
    session.rendered_sha256 = rendered.renderedSha256;
    return sendHtml(res, 200, rendered.html);
  }
  const onError = (err: unknown): void => { if (!res.headersSent) sendText(res, isLockTimeoutErr(err) ? 503 : 500, isLockTimeoutErr(err) ? "Service Unavailable" : "Internal error"); else if (!res.writableEnded) res.end(); };
  if (urlPath.startsWith("/m/") && (req.method === "GET" || req.method === "POST")) {
    return void handleModuleHttp(req, res, urlPath, { getSession: () => activeSession, port: listenerPort, readFormBody, sendHtml, sendText, expireSession, finish: (s) => { wakeSession(s); scheduleIdleStop(); } }).catch(onError);
  }
  if (req.method === "POST") return void handlePost(req, res, urlPath).catch(onError);
  sendText(res, 404, "Not found");
}

async function ensureListener(): Promise<number> {
  if (listener && listenerPort > 0) return listenerPort;
  const srv = createServer(handleRequest);
  await new Promise<void>((resolve, reject) => { srv.once("error", reject); srv.listen(0, "127.0.0.1", () => resolve()); });
  const addr = srv.address();
  listener = srv;
  listenerPort = typeof addr === "object" && addr ? addr.port : 0;
  return listenerPort;
}

export interface OpenGateParams {
  kind: GateKind; lang: "de" | "en"; project_ref?: string; project_realpath?: string; topic_id?: string;
  brief_sha256?: string; critique_sha256?: string; spec_sha256?: string; build_report_sha256?: string; build_output_sha256?: string;
  open_high_findings?: number; assignment_id?: string; export_text?: string; recommendation?: string; analogy?: string;
  summary_lines: string[]; detail_lines: string[]; wait_ms?: number;
}

const MAX_POLL_WAIT_MS = 45_000;

export async function openLocalGate(params: OpenGateParams): Promise<Record<string, unknown>> {
  if (activeSession && activeSession.status === "pending") {
    consumedNonces.add(activeSession.nonce);
    expireSession(activeSession);
  }
  if (idleStopTimer) { clearTimeout(idleStopTimer); idleStopTimer = null; }
  const port = await ensureListener();
  const tokens = createGateTokens();
  const inactivityMs = getInactivityMs();
  const { wait_ms, ...sessionParams } = params;
  const session: GateSession = {
    ...sessionParams, ...tokens, port, speed: "guided", theme: "auto", status: "pending",
    open_high_findings: params.open_high_findings ?? 0, rendered_sha256: "",
    last_activity_ms: Date.now(), inactivity_ms: inactivityMs, waiters: [],
  };
  try { claimActiveGateRecord(session.gate_id, inactivityMs); }
  catch (err: unknown) { scheduleIdleStop(); throw err; }
  sessions.set(session.gate_id, session);
  activeSession = session;
  try { await openBrowser(`http://127.0.0.1:${port}/${isModuleKind(session.kind) ? `m/${session.kind}` : "g"}/${session.nonce}`); }
  catch (error) { expireSession(session); throw error; }
  const effectiveWait = typeof wait_ms === "number"
    ? Math.min(Math.max(wait_ms, 0), MAX_POLL_WAIT_MS)
    : (process.env.SCALED_THINKING_TEST_URL_FILE ? 0 : MAX_POLL_WAIT_MS);
  if (effectiveWait > 0) return pollGateStatus(session.gate_id, effectiveWait);
  return { gate_id: session.gate_id, kind: session.kind, status: "pending" };
}

export async function pollGateStatus(gateId: string, waitMs?: number): Promise<Record<string, unknown>> {
  const session = sessions.get(gateId);
  if (!session) return { gate_id: gateId, status: "expired" };
  let lockBusy = false;
  if (isSessionExpired(session)) markExpiredReadOnly(session);
  else if (session.status === "pending") {
    try { if (!isActiveGateRecord(session.gate_id)) markExpiredReadOnly(session); }
    catch (err: unknown) { if (!isLockTimeoutErr(err)) throw err; lockBusy = true; }
  }
  if (session.status === "pending" && !lockBusy) {
    const delay = Math.min(Math.max(waitMs ?? 5000, 0), MAX_POLL_WAIT_MS);
    if (delay > 0) {
      await new Promise<void>((resolve, reject) => {
        const onWake = (): void => { clearTimeout(timer); resolve(); };
        const timer = setTimeout(() => {
          const i = session.waiters.indexOf(onWake);
          if (i !== -1) session.waiters.splice(i, 1);
          try { if (session.status === "pending" && (isSessionExpired(session) || !isActiveGateRecord(session.gate_id))) markExpiredReadOnly(session); }
          catch (err: unknown) { if (!isLockTimeoutErr(err)) { reject(err); return; } }
          resolve();
        }, delay);
        session.waiters.push(onWake);
      });
    }
  }
  return {
    gate_id: session.gate_id,
    kind: session.kind,
    status: session.status,
    ...(session.decision ? { decision: session.decision } : {}),
    ...(session.project_ref && session.decision === "approve" ? { project_ref: session.project_ref } : {}),
    ...(session.critique_sha256 && session.decision === "import" ? { critique_sha256: session.critique_sha256, open_high_findings: session.open_high_findings, ...(session.critique_preview || {}) } : {}),
    ...(session.module_summary ? { module_summary: session.module_summary } : {}),
  };
}

export function getActiveGateSecrets(): string[] {
  const out: string[] = [];
  if (listenerPort > 0) out.push(`127.0.0.1:${listenerPort}`);
  if (activeSession) {
    out.push(activeSession.nonce, activeSession.form_token);
    if (listenerPort > 0) out.push(`http://127.0.0.1:${listenerPort}/g/${activeSession.nonce}`);
  }
  return out;
}

export function closeGateListener(): void {
  if (idleStopTimer) { clearTimeout(idleStopTimer); idleStopTimer = null; }
  if (activeSession && activeSession.status === "pending") { try { clearActiveGateRecord(activeSession.gate_id); } catch { /* ignore */ } }
  if (listener) { listener.close(); listener = null; listenerPort = 0; }
}
