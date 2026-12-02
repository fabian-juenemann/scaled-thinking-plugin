import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import { canonicalJson, canonicalSha256 } from "../store/canonical.js";
import { appendDecision } from "../store/ledger.js";
import { assertOwnedOrAbsent, getStateRoot, resolveRealPathBestEffort, validateProjectPath, verifyOwnedFilePath } from "../store/paths.js";
import { snapshotOwnedArtifacts } from "../store/undo.js";
import { PINNED_IMAGE, probeContainerRuntime, validateIsolationArgv, type RuntimeProbeResult } from "./container-probe.js";
import { renderExportOnlyBundle, type ExportOnlyInput } from "./export-only.js";
import { prepareStaticPassivePreview, type StaticPassiveInput } from "./static-passive.js";

export interface BuildReportBody {
  spec_sha256: string;
  mode: "container_verified" | "static_passive" | "export_only";
  status: "tests_passed" | "tests_failed" | "static_checked_behavior_unchecked" | "export_only_unchecked";
  isolation_verified: boolean;
  runtime?: string;
  exit_code?: number;
  output_artifact?: string;
  output_sha256?: string;
  summary: string;
  non_developer_guidance?: string;
}

export interface ContainerRunInput {
  specSha256: string;
  workdir: string;
  image: string;
  command: string[];
  projectRef?: string;
  timeoutMs?: number;
  probe?: () => RuntimeProbeResult;
  exec?: (runtime: string, argv: string[], timeoutMs: number) => { status: number | null; stdout: string; stderr: string; errorCode?: string };
}

function validateContainerInputs(image: string, command: string[]): void {
  const errs: string[] = [];
  if (!PINNED_IMAGE.test(image)) errs.push('invalid_container_image: image must use pinned digest "<repo>@sha256:<64-hex>"');
  if (!Array.isArray(command) || command.length === 0) errs.push("missing_container_command: command must be a non-empty string[]");
  if (errs.length > 0) throw new Error(errs.join("; "));
}

export function buildSafeContainerArgs(mountDir: string, image: string, command: string[]): string[] {
  const realMount = validateProjectPath(mountDir);
  validateContainerInputs(image, command);
  const argv = ["run", "--rm", "--name", `st-run-${randomUUID()}`, "--pull=never", "--network", "none", "--read-only", "--user", "10001:10001",
    "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--pids-limit", "128", "--memory", "512m",
    "--tmpfs", "/tmp:rw,noexec,nosuid,size=64m", "-v", `${realMount}:/workspace:ro`, "-w", "/workspace", image, ...command];
  const check = validateIsolationArgv(argv, realMount);
  if (!check.ok) throw new Error(`isolation_violation: ${check.violations.join(", ")}`);
  return argv;
}

const COPY_EXCLUDED = /^(?:\.git|\.env.*|.*\.(?:pem|key|p12|kdbx)|id_(?:rsa|ed25519|ecdsa|dsa).*|node_modules|dist|~\$.*|\.DS_Store|Thumbs\.db)$/is;
function createSanitizedReadOnlyCopy(projectReal: string): { parentDir: string; mountDir: string } {
  const parentDir = mkdtempSync(join(tmpdir(), "st-ro-"));
  const mountDir = join(parentDir, "work");
  let files = 0, bytes = 0;
  function copyTree(source: string, dest: string): void {
    for (const name of readdirSync(source)) {
      if (COPY_EXCLUDED.test(name)) continue;
      const path = join(source, name), target = join(dest, name);
      const st = lstatSync(path);
      if (st.isSymbolicLink() || path === parentReal || realpathSync(path) !== path) continue;
      if (st.isDirectory()) {
        mkdirSync(target, { mode: 0o755 });
        if (process.platform !== "win32") chmodSync(target, 0o755);
        copyTree(path, target);
      } else if (st.isFile()) {
        if (++files > 500 || st.size > 2 * 1024 ** 2 || bytes + st.size > 25 * 1024 ** 2) throw new Error("container_workspace_limit");
        copyFileSync(path, target);
        const size = lstatSync(target).size;
        if (size > 2 * 1024 ** 2 || (bytes += size) > 25 * 1024 ** 2) throw new Error("container_workspace_limit");
        if (process.platform !== "win32") chmodSync(target, 0o644);
      }
    }
  }
  let parentReal: string;
  try {
    if (process.platform !== "win32") chmodSync(parentDir, 0o700);
    parentReal = realpathSync(parentDir);
    const mountReal = join(parentReal, "work");
    const rel = relative(resolveRealPathBestEffort(getStateRoot()), mountReal);
    if (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`)) throw new Error("container_workspace_in_state");
    mkdirSync(mountDir, { mode: 0o755 });
    if (process.platform !== "win32") chmodSync(mountDir, 0o755);
    copyTree(projectReal, mountReal);
    return { parentDir, mountDir };
  } catch (error) { rmSync(parentDir, { recursive: true, force: true }); throw error; }
}

export function runIsolatedBuildTests(
  input: ContainerRunInput
):
  | { ok: true; report: BuildReportBody; argv: string[]; output: string; build_report_sha256?: string }
  | { ok: false; error: string; reason: string } {
  const probeFn = input.probe || probeContainerRuntime;
  const probe = probeFn();
  if (!probe.available || !probe.runtime) {
    return {
      ok: false,
      error: "host_execution_forbidden",
      reason: `No verified container runtime available (${probe.reason || "none"}). Model-written code is never executed on the host; use static_passive or export_only.`,
    };
  }

  const realWorkdir = validateProjectPath(input.workdir);
  validateContainerInputs(input.image, input.command);
  const timeoutMs = Math.min(Math.max(input.timeoutMs ?? 60_000, 1000), 300_000);
  const execFn =
    input.exec ||
    ((runtime, args, ms) => {
      const r = spawnSync(runtime, args, { encoding: "utf8", timeout: ms, killSignal: "SIGKILL", maxBuffer: 512 * 1024, windowsHide: true });
      return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || "", errorCode: (r.error as NodeJS.ErrnoException | undefined)?.code };
    });

  let parentDir: string | undefined, argv: string[], res: ReturnType<NonNullable<ContainerRunInput["exec"]>>;
  try {
    const copy = createSanitizedReadOnlyCopy(realWorkdir);
    parentDir = copy.parentDir;
    argv = buildSafeContainerArgs(copy.mountDir, input.image, input.command);
    res = execFn(probe.runtime, argv, timeoutMs);
    if (!input.exec && (res.status === null || res.errorCode === "ETIMEDOUT")) {
      const containerName = argv[argv.indexOf("--name") + 1];
      spawnSync(probe.runtime, ["rm", "-f", containerName], { timeout: 10_000, windowsHide: true });
    }
  } finally { if (parentDir) rmSync(parentDir, { recursive: true, force: true }); }
  if (res.status === null || res.status === 125 || res.errorCode === "ETIMEDOUT") {
    return { ok: false, error: "container_not_started", reason: res.errorCode || (res.status === null ? "no_exit_status" : "runtime_error") };
  }
  const exitCode = res.status;
  const output = (res.stdout + (res.stderr ? "\n" + res.stderr : "")).slice(0, 8000);

  const report: BuildReportBody = {
    spec_sha256: input.specSha256,
    mode: "container_verified",
    status: exitCode === 0 ? "tests_passed" : "tests_failed",
    isolation_verified: true,
    runtime: `${probe.runtime}${probe.version ? ` ${probe.version}` : ""}`,
    exit_code: exitCode,
    summary: exitCode === 0 ? "Isolated container tests passed." : `Isolated container tests failed with exit code ${exitCode}.`,
  };

  let buildReportSha: string | undefined;
  if (input.projectRef) {
    const reportPath = assertOwnedOrAbsent(realWorkdir, "build-report.json");
    const prevSha = existsSync(reportPath) ? canonicalSha256(JSON.parse(readFileSync(reportPath, "utf8"))) : null;
    const reportEnv = { schema: "scaled-thinking/build-report/v1", prev_sha256: prevSha, body: report };
    buildReportSha = canonicalSha256(reportEnv);
    appendDecision({
      gate_id: `runner-${randomUUID()}`,
      kind: "container_run",
      decision: "recorded",
      project_ref: input.projectRef,
      spec_sha256: input.specSha256,
      build_report_sha256: buildReportSha,
      rendered_sha256: canonicalSha256({ argv, runtime: report.runtime, exit_code: exitCode }),
    });
    writeFileSync(reportPath, canonicalJson(reportEnv) + "\n", "utf8");
  }

  return {
    ok: true,
    argv,
    output,
    report,
    ...(buildReportSha ? { build_report_sha256: buildReportSha } : {}),
  };
}

export function writeFallbackBuildArtifact(
  projectRef: string,
  projectRealpath: string,
  kind: "static_passive" | "export_only",
  payload: Record<string, unknown>
): { file: string; sha256: string; report: BuildReportBody; snapshot_id: string } {
  const specPath = verifyOwnedFilePath(projectRealpath, "spec.json");
  if (!existsSync(specPath)) throw new Error("missing_spec: write spec.json before building a preview or export");
  const specSha = canonicalSha256(JSON.parse(readFileSync(specPath, "utf8")));

  const rendered =
    kind === "static_passive"
      ? (() => {
          const p = prepareStaticPassivePreview({ ...(payload as unknown as StaticPassiveInput), specSha256: specSha });
          return { file: p.file, content: p.html, sha256: p.sha256, report: p.report };
        })()
      : (() => {
          const e = renderExportOnlyBundle({ ...(payload as unknown as ExportOnlyInput), specSha256: specSha });
          return { file: e.file, content: e.text, sha256: e.sha256, report: e.report };
        })();

  const outPath = assertOwnedOrAbsent(projectRealpath, rendered.file);
  const reportPath = assertOwnedOrAbsent(projectRealpath, "build-report.json");
  const prevSha = existsSync(reportPath) ? canonicalSha256(JSON.parse(readFileSync(reportPath, "utf8"))) : null;
  const reportEnv = { schema: "scaled-thinking/build-report/v1", prev_sha256: prevSha, body: rendered.report };

  const snapshotId = snapshotOwnedArtifacts(projectRef, projectRealpath, `artifact_write:${kind}`);
  writeFileSync(outPath, rendered.content, "utf8");
  writeFileSync(reportPath, canonicalJson(reportEnv) + "\n", "utf8");
  return { file: rendered.file, sha256: rendered.sha256, report: rendered.report, snapshot_id: snapshotId };
}
