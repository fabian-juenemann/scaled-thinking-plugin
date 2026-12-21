import pkg from "../../package.json" with { type: "json" };
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { canonicalJson, sha256Hex } from "../store/canonical.js";
import { applyInstallPlan } from "./apply.js";
import { buildInstallPlan, type SupportedClient } from "./plan.js";
import { runUninstall } from "./uninstall.js";
import { runRollback, runUpdate } from "./update.js";
import { runInstallVerify } from "./verify.js";
import { runSelfTest } from "./self-test.js";

function parseFlags(argv: string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const eq = a.indexOf("=");
    if (eq > 2) { out[a.slice(2, eq)] = a.slice(eq + 1); continue; }
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) out[a.slice(2)] = true;
    else { out[a.slice(2)] = next; i++; }
  }
  return out;
}

function parseBoolFlag(val: unknown): boolean {
  if (val === true) return true;
  return typeof val === "string" && ["true", "1", "yes"].includes(val.trim().toLowerCase());
}

const ND = "https://nodejs.org/dist/v22.24.0/node-v22.24.0-";
const NODE_RUNTIMES: Record<string, { url: string; sha256: string; size_bytes: number }> = {
  "win32-x64": { url: `${ND}win-x64.zip`, sha256: "4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366", size_bytes: 35732120 },
  "darwin-arm64": { url: `${ND}darwin-arm64.tar.gz`, sha256: "3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b", size_bytes: 50034294 },
  "darwin-x64": { url: `${ND}darwin-x64.tar.gz`, sha256: "c31d8e8e0312aa534472f9bbc08745cc00df11ec32038a29a52c34a486478741", size_bytes: 51311203 },
  "linux-x64": { url: `${ND}linux-x64.tar.xz`, sha256: "d97f6cf3dcda8aac8401ffc168b0e6b6debb387a10816752e40e4bc88de33fa2", size_bytes: 31188248 },
};
const isPlainObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

// Matches contracts/manifest.v1.schema.json $defs/asset: exactly url, sha256, size_bytes.
function isRuntimeAsset(v: unknown): boolean {
  if (!isPlainObject(v) || Object.keys(v).sort().join(",") !== "sha256,size_bytes,url") return false;
  return typeof v.url === "string" && isHttpsUrl(v.url) && typeof v.sha256 === "string" && /^[0-9a-f]{64}$/.test(v.sha256)
    && typeof v.size_bytes === "number" && Number.isInteger(v.size_bytes) && v.size_bytes >= 1;
}

function isHttpsUrl(raw: string): boolean {
  try { const u = new URL(raw); return u.protocol === "https:" && Boolean(u.hostname) && !/\s/.test(raw); } catch { return false; }
}

function nodeRuntimes(flags: Record<string, string | boolean>): Record<string, unknown> {
  if (flags["node-runtimes"] === true) throw new Error("invalid_node_runtimes: path required");
  if (typeof flags["node-runtimes"] !== "string") return NODE_RUNTIMES;
  const loaded = JSON.parse(readFileSync(resolve(flags["node-runtimes"]), "utf8").trimStart()) as unknown;
  if (!isPlainObject(loaded)) throw new Error("invalid_node_runtimes: expected an object keyed by target");
  const missing = Object.keys(NODE_RUNTIMES).filter((k) => !(k in loaded));
  if (missing.length) throw new Error(`invalid_node_runtimes: missing targets ${missing.join(", ")}`);
  const extra = Object.keys(loaded).filter((k) => !Object.hasOwn(NODE_RUNTIMES, k));
  if (extra.length) throw new Error(`invalid_node_runtimes: unknown targets ${extra.join(", ")}`);
  const bad = Object.keys(loaded).filter((k) => !isRuntimeAsset(loaded[k]));
  if (bad.length) throw new Error(`invalid_node_runtimes: entries need exactly url (https), sha256 (64 hex), size_bytes (>= 1): ${bad.join(", ")}`);
  return loaded;
}

function asClient(raw: unknown): SupportedClient {
  const c = String(raw || "json-mcp");
  if (c === "codex" || c === "claude-code" || c === "antigravity" || c === "cursor" || c === "json-mcp") return c;
  throw new Error(`unsupported_client: "${c}" (use codex, claude-code, antigravity, cursor, json-mcp)`);
}

function buildReleaseManifest(flags: Record<string, string | boolean>): Record<string, unknown> {
  const version = typeof flags.version === "string" ? flags.version : pkg.version;
  const commit = String(flags.commit || "0".repeat(40));
  const zipPath = flags.zip ? resolve(String(flags.zip)) : "";
  const mcpbPath = flags.mcpb ? resolve(String(flags.mcpb)) : "";
  const installMd = flags["install-md"] ? resolve(String(flags["install-md"])) : "";
  const asset = (p: string, name: string) => {
    if (!p || !existsSync(p)) throw new Error(`missing_asset: ${name} (${p})`);
    return {
      url: `https://github.com/fabian-juenemann/scaled-thinking-plugin/releases/download/v${version}/${name}`,
      sha256: sha256Hex(readFileSync(p)),
      size_bytes: statSync(p).size,
    };
  };
  return {
    schema: "scaled-thinking/manifest/v1",
    version,
    release_commit: commit,
    ...(installMd && existsSync(installMd) ? { install_md_sha256: sha256Hex(readFileSync(installMd)) } : {}),
    artifacts: {
      release_zip: asset(zipPath, `scaled-thinking-v${version}.zip`),
      mcpb: asset(mcpbPath, `scaled-thinking-v${version}.mcpb`),
    },
    node_runtimes: nodeRuntimes(flags),
  };
}

function printResult(jsonMode: boolean, prefix: string, payload: unknown): void {
  process.stdout.write(jsonMode ? JSON.stringify(payload, null, 2) + "\n" : `${prefix} ${canonicalJson(payload)}\n`);
}

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);
  const jsonMode = Boolean(flags.json);
  const str = (k: string): string | undefined => (typeof flags[k] === "string" ? (flags[k] as string) : undefined);
  const planOpts = () => ({ client: asClient(flags.client), version: str("version") ?? pkg.version, nodePath: str("node"), configPath: str("config"), sourceDir: str("source"), task: str("task") });

  try {
    if (cmd === "plan") return printResult(jsonMode, "[AGENT]", buildInstallPlan(planOpts()));
    if (cmd === "apply") return printResult(jsonMode, "[OK]", applyInstallPlan({ ...planOpts(), planSha: str("plan-sha") ?? "" }));
    if (cmd === "update") {
      return printResult(jsonMode, "[OK]", runUpdate({ version: String(flags.version || ""), sourceDir: String(flags.source || ""), expectedSha: str("expected-sha") }));
    }
    if (cmd === "rollback") return printResult(jsonMode, "[OK]", runRollback());
    if (cmd === "install_verify") {
      const res = runInstallVerify({ client: str("client") !== undefined ? asClient(flags.client) : undefined, configPath: str("config") });
      printResult(jsonMode, res.ok ? "[OK]" : "▲ PROBLEM", res);
      if (!res.ok) process.exit(1);
      return;
    }
    if (cmd === "self-test") {
      const res = await runSelfTest();
      printResult(jsonMode, res.ok ? "[OK]" : "▲ PROBLEM", res);
      if (!res.ok) process.exit(1);
      return;
    }
    if (cmd === "uninstall") {
      const res = runUninstall({
        client: str("client") !== undefined ? asClient(flags.client) : undefined,
        configPath: str("config"),
        purgeState: parseBoolFlag(flags["purge-state"]),
      });
      return printResult(jsonMode, "[OK]", res);
    }
    if (cmd === "manifest") return printResult(true, "[ROUTE]", buildReleaseManifest(flags));
    throw new Error("usage: install.mjs <plan|apply|update|rollback|install_verify|self-test|uninstall|manifest> [flags]");
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`▲ PROBLEM ${msg}\n`);
    process.exit(1);
  }
}

void main();
