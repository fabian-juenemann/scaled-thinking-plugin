import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { probeContainerRuntime } from "../build/container-probe.js";
import { getAssetsRoot } from "../store/paths.js";

function loopReq(urlStr: string, body?: string): Promise<{ status: number; body: string }> {
  const u = new URL(urlStr);
  if (u.hostname !== "127.0.0.1") throw new Error("selftest_non_loopback_blocked");
  return new Promise((res, rej) => {
    const req = http.request({
      hostname: "127.0.0.1", port: Number(u.port), path: u.pathname + u.search,
      method: body ? "POST" : "GET",
      headers: body ? { Host: u.host, Origin: u.origin, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/x-www-form-urlencoded" } : {},
    }, (r) => {
      const c: Buffer[] = [];
      r.on("data", (d) => c.push(d));
      r.on("end", () => res({ status: r.statusCode || 0, body: Buffer.concat(c).toString("utf8") }));
    });
    req.on("error", rej);
    if (body) req.write(body);
    req.end();
  });
}

export async function runSelfTest(): Promise<Record<string, unknown>> {
  const bundleDir = dirname(fileURLToPath(import.meta.url));
  const serverPath = join(bundleDir, "server.mjs");
  if (!existsSync(serverPath)) throw new Error(`missing_server_bundle: ${serverPath}`);
  const assetsDir = existsSync(join(bundleDir, "skills")) ? bundleDir : getAssetsRoot();
  const base = mkdtempSync(join(tmpdir(), "st-selftest-"));
  const stateDir = join(base, "state");
  const projDir = join(base, "proj");
  const urlFile = join(base, "gate-url.txt");
  mkdirSync(projDir, { recursive: true });
  const canary = ["ghp", "_", "SelfTestCanary9xK2mP7qR4vW8nL3bJ6cT1"].join("");
  writeFileSync(join(projDir, "demo.env"), `DEMO_TOKEN=${canary}\n`, "utf8");

  const child = spawn(process.execPath, [serverPath], {
    env: { ...process.env, SCALED_THINKING_STATE_DIR: stateDir, SCALED_THINKING_TEST_URL_FILE: urlFile, SCALED_THINKING_ASSETS_DIR: assetsDir },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  const rl = createInterface({ input: child.stdout });
  const pending = new Map<number, (m: any) => void>();
  let nextId = 1;
  rl.on("line", (line) => {
    try { const m = JSON.parse(line); if (pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); } } catch { /* ignore */ }
  });
  const rpc = (method: string, params: Record<string, unknown> = {}): Promise<any> => new Promise((res, rej) => {
    const id = nextId++;
    const t = setTimeout(() => rej(new Error(`selftest_timeout: ${method}`)), 15000);
    pending.set(id, (m) => { clearTimeout(t); res(m); });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });

  try {
    await rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "self-test", version: "1" } });
    const statusRes = JSON.parse((await rpc("tools/call", { name: "guide", arguments: { topic: "status", lang: "en" } })).result.content[0].text);
    const packsRes = JSON.parse((await rpc("tools/call", { name: "guide", arguments: { topic: "packs", lang: "en" } })).result.content[0].text);
    const regOpen = JSON.parse((await rpc("tools/call", { name: "gate_open", arguments: { kind: "project_register", path: projDir, wait_ms: 0 } })).result.content[0].text);
    if (!regOpen.gate_id || !existsSync(urlFile)) throw new Error(`selftest_gate_open_failed: ${JSON.stringify(regOpen)}`);
    const gateUrl = readFileSync(urlFile, "utf8").trim();
    const page = await loopReq(gateUrl);
    const tok = /name="gate_token"\s+value="([0-9a-f]+)"/.exec(page.body)?.[1] || "";
    const u = new URL(gateUrl);
    await loopReq(`${u.origin}/decide`, new URLSearchParams({ gate_token: tok, decision: "approve" }).toString());
    const regDone = JSON.parse((await rpc("tools/call", { name: "gate_status", arguments: { gate_id: regOpen.gate_id, wait_ms: 200 } })).result.content[0].text);
    if (regDone.status !== "decided" || !regDone.project_ref) throw new Error(`selftest_gate_decide_failed: ${JSON.stringify(regDone)}`);
    const scanRpc = await rpc("tools/call", { name: "artifact_write", arguments: { kind: "secure_scan", project_ref: regDone.project_ref, payload: { lang: "en" } } });
    const rawMcpText = String(scanRpc.result.content[0]?.text || "");
    const visText = String(scanRpc.result.content[1]?.text || "");
    const scanParsed = JSON.parse(rawMcpText);
    const reportPath = resolve(projDir, "secure", "BERICHT.md");
    const reportTxt = existsSync(reportPath) ? readFileSync(reportPath, "utf8") : "";
    const probe = probeContainerRuntime();
    const packSlugs = Array.isArray(packsRes.packs) ? packsRes.packs.map((p: { slug: string }) => p.slug) : [];
    const detected = Array.isArray(scanParsed.classes) && scanParsed.classes.length >= 1;
    const zeroCanaryMcp = !rawMcpText.includes(canary) && !visText.includes(canary);
    const zeroCanaryReport = Boolean(reportTxt) && !reportTxt.includes(canary);
    return {
      ok: Boolean(statusRes.ok && packsRes.ok && packSlugs.length >= 1 && detected && zeroCanaryMcp && zeroCanaryReport),
      version: statusRes.version,
      packs: packSlugs,
      container_runtime: probe.available ? { status: "available", runtime: probe.runtime, version: probe.version || null } : { status: "skipped", reason: probe.reason || "no_runtime" },
      canary_scan: { detected, rule_ids: (scanParsed.classes || []).map((c: { rule_id: string }) => c.rule_id), catalog: scanParsed.catalog, zero_canary_in_mcp_response: zeroCanaryMcp, zero_canary_in_report: zeroCanaryReport, raw_mcp_response: scanParsed },
    };
  } finally {
    const exited = new Promise<void>((res) => {
      if (child.exitCode !== null || child.killed) return res();
      const timer = setTimeout(() => { try { child.kill(); } catch { /* ignore */ } res(); }, 1500);
      child.once("exit", () => { clearTimeout(timer); res(); });
    });
    try { child.stdin.end(); } catch { /* ignore */ }
    await exited;
    try { rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 }); } catch { /* best-effort cleanup */ }
  }
}
