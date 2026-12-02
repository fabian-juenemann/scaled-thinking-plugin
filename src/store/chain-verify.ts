import { existsSync, readFileSync } from "node:fs";
import { validateBuildReportArtifact } from "../build/verify.js";
import {
  canonicalSha256,
  renderBriefMarkdown,
  renderCritiqueMarkdown,
  renderSpecMarkdown,
  validateBriefBody,
  validateSpecBody,
  type BriefEnvelope,
  type CritiqueEnvelope,
  type SpecEnvelope,
} from "./canonical.js";
import {
  findRegisteredProjectByRealpath,
  normPath,
  resolveRegisteredProject,
  verifyLedgerChain,
} from "./ledger.js";
import { isOwnedArtifactContent, validateProjectPath, verifyOwnedFilePath } from "./paths.js";
import { assertNotPrivatePath } from "./privacy.js";

const HEX64_RE = /^[0-9a-f]{64}$/;
const BUILD_OUTPUT_ARTIFACTS = ["PREVIEW-PASSIVE.html", "BUILD-EXPORT.md", "BUILD-EXPORT.txt"] as const;

export interface ChainVerifyReport {
  ok: boolean;
  ledger_valid: boolean;
  ledger_entries: number;
  project_dir: string;
  brief_sha256: string | null;
  critique_sha256: string | null;
  spec_sha256: string | null;
  build_report_sha256: string | null;
  build_output_sha256: string | null;
  brief_approved: boolean;
  spec_approved: boolean;
  build_approved: boolean;
  markdown_matches: boolean;
  issues: string[];
}

export function verifyProjectChain(projectDirRaw: string, projectRef?: string): ChainVerifyReport {
  const projectDir = validateProjectPath(projectDirRaw);
  const ledgerCheck = verifyLedgerChain();
  const issues: string[] = [...ledgerCheck.issues];
  let briefHash: string | null = null;
  let critiqueHash: string | null = null;
  let critiqueProvenance: string | null = null;
  let specHash: string | null = null;
  let buildReportHash: string | null = null;
  let buildOutputHash: string | null = null;
  let markdownMatches = true;

  let effectiveRef: string | null = null;
  if (projectRef) {
    const reg = resolveRegisteredProject(projectRef);
    if (!reg || normPath(reg.project_realpath) !== normPath(projectDir)) {
      if (ledgerCheck.valid) issues.push("project_ref_path_mismatch");
    } else {
      effectiveRef = projectRef;
    }
  } else {
    effectiveRef = findRegisteredProjectByRealpath(projectDir);
    if (!effectiveRef) issues.push("project_not_registered");
  }

  const checkPrev = (val: unknown, label: string): void => {
    if (val !== null && (typeof val !== "string" || !HEX64_RE.test(val))) issues.push(`invalid_${label}_prev_sha256`);
  };

  const briefPath = verifyOwnedFilePath(projectDir, "brief.json");
  if (!existsSync(briefPath)) {
    issues.push("missing_brief_json");
  } else {
    try {
      const brief = JSON.parse(readFileSync(briefPath, "utf8")) as BriefEnvelope;
      if (brief.schema !== "scaled-thinking/brief/v1") issues.push("invalid_brief_schema");
      checkPrev(brief.prev_sha256, "brief");
      validateBriefBody((brief.body || {}) as unknown as Record<string, unknown>);
      briefHash = canonicalSha256(brief);
      const mdPath = verifyOwnedFilePath(projectDir, "BRIEF.md");
      if (!existsSync(mdPath) || readFileSync(mdPath, "utf8") !== renderBriefMarkdown(brief)) {
        markdownMatches = false;
        issues.push("brief_markdown_mismatch");
      }
    } catch {
      issues.push("invalid_brief_json");
    }
  }

  const critiquePath = verifyOwnedFilePath(projectDir, "critique.json");
  if (existsSync(critiquePath)) {
    try {
      const critique = JSON.parse(readFileSync(critiquePath, "utf8")) as CritiqueEnvelope;
      if (critique.schema !== "scaled-thinking/critique/v1") issues.push("invalid_critique_schema");
      checkPrev(critique.prev_sha256, "critique");
      if (!critique.body || !Array.isArray(critique.body.findings) || typeof critique.body.overall_note !== "string") {
        issues.push("invalid_critique_body");
      }
      if (briefHash && critique.body?.brief_sha256 !== briefHash) issues.push("critique_stale_for_brief");
      critiqueProvenance = critique.body?.provenance || null;
      critiqueHash = canonicalSha256(critique);
      const mdPath = verifyOwnedFilePath(projectDir, "CRITIQUE.md");
      if (!existsSync(mdPath) || readFileSync(mdPath, "utf8") !== renderCritiqueMarkdown(critique)) {
        markdownMatches = false;
        issues.push("critique_markdown_mismatch");
      }
    } catch {
      issues.push("invalid_critique_json");
    }
  }

  const specPath = verifyOwnedFilePath(projectDir, "spec.json");
  if (existsSync(specPath)) {
    try {
      const spec = JSON.parse(readFileSync(specPath, "utf8")) as SpecEnvelope;
      if (spec.schema !== "scaled-thinking/spec/v1") issues.push("invalid_spec_schema");
      checkPrev(spec.prev_sha256, "spec");
      validateSpecBody((spec.body || {}) as unknown as Record<string, unknown>, spec.body?.brief_sha256 || "");
      if (briefHash && spec.body.brief_sha256 !== briefHash) issues.push("spec_stale_for_brief");
      specHash = canonicalSha256(spec);
      const mdPath = verifyOwnedFilePath(projectDir, "SPEC.md");
      if (!existsSync(mdPath) || readFileSync(mdPath, "utf8") !== renderSpecMarkdown(spec)) {
        markdownMatches = false;
        issues.push("spec_markdown_mismatch");
      }
    } catch {
      issues.push("invalid_spec_json");
    }
  }

  const entries = ledgerCheck.valid ? ledgerCheck.verified_prefix : [];
  if (critiqueHash && critiqueProvenance === "two_vendors_declared_unchecked") {
    const hasImport = Boolean(
      effectiveRef &&
        entries.some(
          (e) => e.kind === "hand_bridge_import" && e.decision === "import" && e.project_ref === effectiveRef && e.critique_sha256 === critiqueHash
        )
    );
    if (!hasImport) issues.push("unverified_hand_bridge_provenance");
  }

  const g1Entries = effectiveRef ? entries.filter((e) => e.kind === "gate_1_brief" && e.project_ref === effectiveRef) : [];
  const latestG1 = g1Entries.length > 0 ? g1Entries[g1Entries.length - 1] : null;
  const briefApproved = Boolean(
    effectiveRef &&
      briefHash &&
      latestG1 &&
      latestG1.decision === "approve" &&
      latestG1.brief_sha256 === briefHash &&
      (latestG1.critique_sha256 || null) === (critiqueHash || null)
  );
  if (briefHash && !briefApproved) {
    if (!latestG1) issues.push("missing_gate_1_approval");
    else if (latestG1.decision !== "approve") issues.push("gate_1_not_approved_latest");
    else if (latestG1.brief_sha256 !== briefHash) issues.push("brief_changed_since_approval");
    else issues.push("critique_changed_since_approval");
  }

  const g2Entries = effectiveRef ? entries.filter((e) => e.kind === "gate_2_spec" && e.project_ref === effectiveRef) : [];
  const latestG2 = g2Entries.length > 0 ? g2Entries[g2Entries.length - 1] : null;
  const specApproved = Boolean(
    effectiveRef &&
      specHash &&
      latestG2 &&
      latestG2.decision === "approve" &&
      latestG2.spec_sha256 === specHash &&
      latestG2.brief_sha256 === briefHash
  );
  if (specHash && latestG2 && latestG2.decision !== "approve") {
    issues.push("gate_2_not_approved_latest");
  }

  const reportPath = verifyOwnedFilePath(projectDir, "build-report.json");
  const hasBuildReport = existsSync(reportPath);
  const g3Entries = effectiveRef ? entries.filter((e) => e.kind === "gate_3_build" && e.project_ref === effectiveRef) : [];
  const latestG3 = g3Entries.length > 0 ? g3Entries[g3Entries.length - 1] : null;
  let buildApproved = false;
  if ((hasBuildReport || latestG3) && !specApproved) {
    if (!latestG2) issues.push("missing_gate_2_approval");
    else if (latestG2.decision !== "approve") issues.push("gate_2_not_approved_latest");
    else issues.push("spec_changed_since_approval");
  }
  if (!hasBuildReport) {
    if (latestG3) {
      issues.push("missing_build_report");
      if (latestG3.decision !== "approve") issues.push("gate_3_not_approved_latest");
    } else {
      for (const outName of BUILD_OUTPUT_ARTIFACTS) {
        const outPath = verifyOwnedFilePath(projectDir, outName);
        if (existsSync(outPath) && isOwnedArtifactContent(outName, readFileSync(outPath, "utf8"))) {
          issues.push("missing_build_report");
          break;
        }
      }
    }
  } else {
    const buildCheck = validateBuildReportArtifact(projectDir, specHash, effectiveRef);
    issues.push(...buildCheck.issues);
    buildReportHash = buildCheck.buildReportSha;
    buildOutputHash = buildCheck.buildOutputSha;

    buildApproved = Boolean(
      effectiveRef &&
        buildReportHash &&
        latestG3 &&
        latestG3.decision === "approve" &&
        latestG3.brief_sha256 === briefHash &&
        latestG3.spec_sha256 === specHash &&
        latestG3.build_report_sha256 === buildReportHash &&
        (latestG3.build_output_sha256 || null) === (buildOutputHash || null)
    );
    if (!buildApproved) {
      if (!latestG3) issues.push("missing_gate_3_approval");
      else if (latestG3.decision !== "approve") issues.push("gate_3_not_approved_latest");
      else if (latestG3.build_report_sha256 !== buildReportHash) issues.push("build_report_changed_since_approval");
      else if ((latestG3.build_output_sha256 || null) !== (buildOutputHash || null)) issues.push("build_output_changed_since_approval");
      else issues.push("build_approval_binding_mismatch");
    }
  }

  return {
    ok: issues.length === 0 && briefApproved && ((!hasBuildReport && !latestG3) || (specApproved && buildApproved)),
    ledger_valid: ledgerCheck.valid,
    ledger_entries: ledgerCheck.count,
    project_dir: projectDir,
    brief_sha256: briefHash,
    critique_sha256: critiqueHash,
    spec_sha256: specHash,
    build_report_sha256: buildReportHash,
    build_output_sha256: buildOutputHash,
    brief_approved: briefApproved,
    spec_approved: specApproved,
    build_approved: buildApproved,
    markdown_matches: markdownMatches,
    issues: Array.from(new Set(issues)),
  };
}

export function verifyProjectByRefOrDir(projectRef?: string, projectDir?: string): ChainVerifyReport {
  if (projectRef) {
    const reg = resolveRegisteredProject(projectRef);
    if (reg) {
      assertNotPrivatePath(reg.project_realpath);
      return verifyProjectChain(reg.project_realpath, projectRef);
    }
    const ledgerCheck = verifyLedgerChain();
    if (!ledgerCheck.valid) {
      return {
        ok: false,
        ledger_valid: false,
        ledger_entries: ledgerCheck.count,
        project_dir: "",
        brief_sha256: null,
        critique_sha256: null,
        spec_sha256: null,
        build_report_sha256: null,
        build_output_sha256: null,
        brief_approved: false,
        spec_approved: false,
        build_approved: false,
        markdown_matches: false,
        issues: [...ledgerCheck.issues, "project_not_registered"],
      };
    }
    throw new Error("project_not_registered");
  }
  if (!projectDir) throw new Error("missing_project: provide project_ref or project_dir");
  return verifyProjectChain(projectDir, undefined);
}
