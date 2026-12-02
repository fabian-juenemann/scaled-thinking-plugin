import { existsSync, readFileSync } from "node:fs";
import { canonicalSha256, sha256Hex } from "../store/canonical.js";
import { hasVerifiedContainerRunReceipt } from "../store/ledger.js";
import { verifyOwnedFilePath } from "../store/paths.js";

const HEX64_RE = /^[0-9a-f]{64}$/;

export interface BuildReportEnvelope {
  schema?: string;
  prev_sha256?: string | null;
  body?: {
    spec_sha256?: string;
    mode?: string;
    status?: string;
    isolation_verified?: boolean;
    output_artifact?: string;
    output_sha256?: string;
    summary?: string;
  };
}

export function validateBuildReportArtifact(
  projectDir: string,
  specSha256: string | null,
  projectRef: string | null
): {
  issues: string[];
  buildReportSha: string | null;
  buildOutputSha: string | null;
  body: BuildReportEnvelope["body"] | null;
} {
  const issues: string[] = [];
  const reportPath = verifyOwnedFilePath(projectDir, "build-report.json");
  let rep: BuildReportEnvelope;
  try {
    rep = JSON.parse(readFileSync(reportPath, "utf8")) as BuildReportEnvelope;
  } catch {
    return { issues: ["invalid_build_report_json"], buildReportSha: null, buildOutputSha: null, body: null };
  }

  if (rep.schema !== "scaled-thinking/build-report/v1") issues.push("invalid_build_report_schema");
  if (rep.prev_sha256 !== null && (typeof rep.prev_sha256 !== "string" || !HEX64_RE.test(rep.prev_sha256))) {
    issues.push("invalid_build_report_prev_sha256");
  }
  const body = rep.body;
  if (!body || typeof body !== "object" || typeof body.summary !== "string" || !body.summary.trim()) {
    issues.push("invalid_build_report_body");
    return { issues, buildReportSha: null, buildOutputSha: null, body: null };
  }

  const buildReportSha = canonicalSha256(rep);
  if (!specSha256) issues.push("missing_spec_for_build_report");
  else if (body.spec_sha256 !== specSha256) issues.push("build_report_stale_for_spec");

  const mode = body.mode;
  if (mode === "export_only") {
    if (body.status !== "export_only_unchecked" || body.isolation_verified !== false) {
      issues.push("build_report_status_promotion_forbidden");
    }
    if (body.output_artifact !== "BUILD-EXPORT.md" && body.output_artifact !== "BUILD-EXPORT.txt") {
      issues.push("invalid_build_output_artifact");
    }
  } else if (mode === "static_passive") {
    if (body.status !== "static_checked_behavior_unchecked" || body.isolation_verified !== false) {
      issues.push("build_report_status_promotion_forbidden");
    }
    if (body.output_artifact !== "PREVIEW-PASSIVE.html") {
      issues.push("invalid_build_output_artifact");
    }
  } else if (mode === "container_verified") {
    if (body.isolation_verified !== true || (body.status !== "tests_passed" && body.status !== "tests_failed")) {
      issues.push("invalid_container_build_report");
    }
    if (!projectRef || !specSha256 || !hasVerifiedContainerRunReceipt(projectRef, specSha256, buildReportSha)) {
      issues.push("unverified_container_report");
    }
  } else {
    issues.push("invalid_build_report_mode");
  }

  let buildOutputSha: string | null = null;
  if (typeof body.output_artifact === "string" && body.output_artifact.trim()) {
    try {
      const outPath = verifyOwnedFilePath(projectDir, body.output_artifact);
      if (!existsSync(outPath)) {
        issues.push("missing_build_output_artifact");
      } else {
        buildOutputSha = sha256Hex(readFileSync(outPath));
        const requireHash = mode === "static_passive" || mode === "export_only";
        if (requireHash ? body.output_sha256 !== buildOutputSha : body.output_sha256 !== undefined && body.output_sha256 !== buildOutputSha) {
          issues.push("build_output_hash_mismatch");
        }
      }
    } catch {
      issues.push("invalid_build_output_artifact");
    }
  }

  return { issues, buildReportSha, buildOutputSha, body };
}

export function validateBuildReportForGate3(
  projectDir: string,
  specSha256: string,
  projectRef: string
): { buildReportSha: string; buildOutputSha: string | null; body: NonNullable<BuildReportEnvelope["body"]> } {
  const reportPath = verifyOwnedFilePath(projectDir, "build-report.json");
  if (!existsSync(reportPath)) {
    throw new Error("missing_build_report: create build-report.json before gate_3_build");
  }
  const check = validateBuildReportArtifact(projectDir, specSha256, projectRef);
  if (check.issues.length > 0 || !check.buildReportSha || !check.body) {
    if (check.issues.includes("build_report_stale_for_spec")) {
      throw new Error("build_report_stale_for_spec: spec.json changed since build-report.json was written");
    }
    if (check.issues.includes("build_report_status_promotion_forbidden")) {
      throw new Error("export_promotion_forbidden: non-container build modes cannot promote build status");
    }
    if (check.issues.includes("unverified_container_report")) {
      throw new Error("unverified_container_report: container_verified requires a matching runner-recorded ledger receipt");
    }
    throw new Error(`invalid_build_report: ${check.issues.join(", ")}`);
  }
  return { buildReportSha: check.buildReportSha, buildOutputSha: check.buildOutputSha, body: check.body };
}
