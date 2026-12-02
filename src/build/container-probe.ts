import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { normalize, resolve } from "node:path";
import { resolveRealPathBestEffort } from "../store/paths.js";

export interface RuntimeProbeResult {
  available: boolean;
  runtime: "docker" | "podman" | null;
  version?: string;
  reason?: string;
}

const SOCKET_RE = /(docker\.sock|podman\.sock|docker_engine|dockerdesktoplinuxengine|\/var\/run\/docker|\/run\/podman|npipe:|\\\\\.\\pipe\\|\/\/\.\/pipe\/)/i;
export const PINNED_IMAGE = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]*@sha256:[0-9a-f]{64}$/;
const SAFE_VALUE_FLAGS = new Set([
  "--pids-limit", "--memory", "-m", "--cpus", "--tmpfs",
  "-w", "--workdir", "--name", "-e", "--env",
]);

function normPath(p: string): string {
  const n = normalize(p).replace(/[\\/]+$/, "");
  return process.platform === "win32" ? n.toLowerCase() : n;
}

function isInsideOrEqual(candidate: string, allowedRoot: string): boolean {
  const c = normPath(candidate);
  const a = normPath(allowedRoot);
  if (c === a) return true;
  const sep = process.platform === "win32" ? "\\" : "/";
  return c.startsWith(a + sep);
}

function checkHostMount(hostSpec: string, approvedWorkdirReal: string, violations: string[]): void {
  if (SOCKET_RE.test(hostSpec)) {
    violations.push(`forbidden_socket_mount: ${hostSpec}`);
    return;
  }
  if (/^[\\/]{2}/.test(hostSpec.trim())) {
    violations.push(`unc_mount_forbidden: ${hostSpec}`);
    return;
  }
  if (!hostSpec || (!hostSpec.includes("/") && !hostSpec.includes("\\") && !/^[A-Za-z]:/.test(hostSpec))) {
    violations.push(`named_or_ambiguous_volume_forbidden: ${hostSpec}`);
    return;
  }
  const abs = resolve(hostSpec);
  if (/^[\\/]{2}/.test(abs)) {
    violations.push(`unc_mount_forbidden: ${hostSpec}`);
    return;
  }
  let real: string;
  try { real = resolveRealPathBestEffort(abs); }
  catch { violations.push(`invalid_host_mount: ${hostSpec}`); return; }
  if (!isInsideOrEqual(real, approvedWorkdirReal)) {
    violations.push(`foreign_host_mount_forbidden: ${hostSpec}`);
  }
}

function checkMountSpec(spec: string, approvedReal: string, violations: string[]): number {
  if (!spec || /["']/.test(spec)) {
    violations.push(`invalid_mount_spec: ${spec}`);
    return 0;
  }
  const fields = new Map<string, string | null>();
  for (const part of spec.split(",")) {
    const [raw, value] = part.split(/=(.*)/s);
    const key = raw.trim().toLowerCase().replace(/^src$/, "source").replace(/^(?:dst|destination)$/, "target").replace(/^ro$/, "readonly");
    if (fields.has(key)) violations.push(`duplicate_mount_${key}: ${spec}`);
    fields.set(key, value ?? null);
  }
  const mountType = fields.get("type")?.toLowerCase() ?? "bind";
  const source = fields.get("source"), target = fields.get("target");
  if (mountType === "tmpfs") {
    if (fields.has("source")) violations.push(`tmpfs_source_forbidden: ${spec}`);
    if (target === "/workspace") violations.push("writable_or_invalid_mount");
    return 0;
  }
  if (mountType === "bind") {
    if (!source) violations.push(`mount_missing_source: ${spec}`);
    else checkHostMount(source, approvedReal, violations);
    const readOnly = fields.get("readonly");
    if (target !== "/workspace" || (readOnly !== null && readOnly !== "true") || fields.has("rw")) violations.push("writable_or_invalid_mount");
    return 1;
  }
  violations.push(`forbidden_mount_type: ${mountType}`);
  return 0;
}

export function validateIsolationArgv(
  argv: string[],
  approvedWorkdir: string
): { ok: boolean; violations: string[] } {
  const violations: string[] = [];
  if (typeof approvedWorkdir !== "string" || !approvedWorkdir.trim() || approvedWorkdir.includes("\0") || /^[\\/]{2}/.test(approvedWorkdir.trim())) {
    return { ok: false, violations: ["unc_or_invalid_approved_workdir"] };
  }
  const approvedAbs = resolve(approvedWorkdir.trim());
  if (/^[\\/]{2}/.test(approvedAbs)) {
    return { ok: false, violations: ["unc_or_invalid_approved_workdir"] };
  }
  const approvedReal = existsSync(approvedAbs) ? realpathSync(approvedAbs) : approvedAbs;

  let hasNetworkNone = false;
  let hasReadOnly = false;
  let sawImage = false, pullNever = false, nonRoot = false, binds = 0;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (SOCKET_RE.test(arg)) violations.push(`forbidden_socket_arg: ${arg}`);
    if (i === 0 && arg === "run") continue;
    if (sawImage) continue;
    if (!arg.startsWith("-")) {
      if (!PINNED_IMAGE.test(arg)) violations.push("unpinned_container_image");
      sawImage = true;
      continue;
    }

    if (arg === "--rm") continue;
    if (arg === "--read-only") {
      hasReadOnly = true;
      continue;
    }
    const eqIdx = arg.indexOf("=");
    const flagName = eqIdx > 0 ? arg.slice(0, eqIdx) : arg;
    const value = () => eqIdx > 0 ? arg.slice(eqIdx + 1) : argv[++i] || "";
    switch (flagName) {
      case "--net": case "--network":
        if (value() === "none") hasNetworkNone = true; else violations.push("forbidden_network_mode");
        break;
      case "--pull":
        if (value() === "never") pullNever = true; else violations.push("missing_pull_never");
        break;
      case "-u": case "--user":
        if (/^[1-9]\d*:[1-9]\d*$/.test(value())) nonRoot = true; else violations.push("forbidden_container_user");
        break;
      case "--cap-drop":
        if (value().toUpperCase() !== "ALL") violations.push("invalid_cap_drop");
        break;
      case "--security-opt":
        if (!/^no-new-privileges(?::true)?$/.test(value())) violations.push("forbidden_security_opt");
        break;
      case "-v": case "--volume": {
        const spec = value(), match = /^((?:[A-Za-z]:)?[^:]+):([^:]+)(?::([^:]*))?$/.exec(spec);
        binds++;
        if (SOCKET_RE.test(spec)) violations.push(`forbidden_socket_mount: ${spec}`);
        if (match) checkHostMount(match[1], approvedReal, violations);
        const opts = match?.[3]?.split(",") ?? [];
        if (match?.[2] !== "/workspace" || !opts.includes("ro") || opts.includes("rw")) violations.push("writable_or_invalid_mount");
        break;
      }
      case "--mount": binds += checkMountSpec(value(), approvedReal, violations); break;
      default:
        if (!SAFE_VALUE_FLAGS.has(flagName)) { violations.push(`forbidden_or_unknown_flag: ${arg}`); break; }
        const val = value();
        if (!val || (eqIdx < 0 && val.startsWith("-"))) violations.push(`missing_flag_value: ${flagName}`);
        if (SOCKET_RE.test(val)) violations.push(`forbidden_socket_arg: ${val}`);
        if (flagName === "--tmpfs" && val.split(":")[0] === "/workspace") violations.push("writable_or_invalid_mount");
    }
  }

  if (!sawImage) violations.push("missing_container_image");
  if (!hasNetworkNone) violations.push("missing_network_none");
  if (!hasReadOnly) violations.push("missing_read_only");
  if (!pullNever && !violations.includes("missing_pull_never")) violations.push("missing_pull_never");
  if (!nonRoot && !violations.includes("forbidden_container_user")) violations.push("missing_non_root_user");
  if (binds !== 1) violations.push(binds ? "multiple_bind_mounts_forbidden" : "missing_workspace_mount");

  return { ok: violations.length === 0, violations };
}

export function probeContainerRuntime(): RuntimeProbeResult {
  const candidates: Array<{ runtime: "docker" | "podman"; args: string[] }> = [
    { runtime: "docker", args: ["info", "--format", "{{.ServerVersion}}"] },
    { runtime: "podman", args: ["info", "--format", "{{.Version.Version}}"] },
  ];
  const reasons: string[] = [];
  for (const c of candidates) {
    const res = spawnSync(c.runtime, c.args, { encoding: "utf8", timeout: 4000, windowsHide: true });
    if (res.status === 0 && (res.stdout || "").trim()) {
      return { available: true, runtime: c.runtime, version: res.stdout.trim() };
    }
    reasons.push(`${c.runtime}: ${(res.stderr || res.error?.message || "unavailable").trim().split(/\r?\n/)[0]}`);
  }
  return { available: false, runtime: null, reason: reasons.join("; ") };
}
