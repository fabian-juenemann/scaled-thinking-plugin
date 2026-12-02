import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { canonicalSha256, type BriefEnvelope } from "../store/canonical.js";
import { withStateLock } from "../store/lock.js";
import { getStatePath, verifyOwnedFilePath } from "../store/paths.js";
import { stripPrivateFields } from "../store/privacy.js";

export interface ChallengeAssignment {
  assignment_id: string;
  project_ref: string;
  brief_sha256: string;
  created_at: string;
  export_text: string;
}

function assignmentsFile(): string {
  return getStatePath("challenge-assignments.json");
}

export function loadAssignments(): Record<string, ChallengeAssignment> {
  const file = assignmentsFile();
  if (!existsSync(file)) return {};
  return JSON.parse(readFileSync(file, "utf8")) as Record<string, ChallengeAssignment>;
}

export function getLatestAssignment(projectRef: string, briefSha: string): ChallengeAssignment | null {
  const all = Object.values(loadAssignments())
    .filter((a) => a.project_ref === projectRef && a.brief_sha256 === briefSha)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  return all.length > 0 ? all[all.length - 1] : null;
}

export function prepareChallenge(projectRef: string, projectRealpath: string): ChallengeAssignment {
  const briefPath = verifyOwnedFilePath(projectRealpath, "brief.json");
  if (!existsSync(briefPath)) {
    throw new Error("missing_brief: write brief.json before running challenge_prepare");
  }
  const brief = JSON.parse(readFileSync(briefPath, "utf8")) as BriefEnvelope;
  const briefSha = canonicalSha256(brief);
  const cleanBody = stripPrivateFields(brief.body);
  const assignmentId = "chg_" + randomBytes(8).toString("hex");

  const exportLines = [
    "Review this idea brief independently. Return ONLY valid JSON matching the schema below.",
    "Rules:",
    "1. Check three lenses: quality, proportion, premise.",
    "2. Tag every finding with basis: 'evidence' or 'conjecture' and severity: 'low' | 'medium' | 'high'.",
    "3. Zero findings ([]) is completely valid if no real flaw exists. Do not invent complaints.",
    "",
    `assignment_id: ${assignmentId}`,
    `brief_sha256: ${briefSha}`,
    "",
    "IDEA BRIEF (private fields excluded):",
    JSON.stringify(cleanBody, null, 2),
    "",
    "REQUIRED JSON REPLY FORMAT:",
    JSON.stringify(
      {
        assignment_id: assignmentId,
        brief_sha256: briefSha,
        findings: [
          {
            lens: "premise",
            severity: "high",
            basis: "conjecture",
            summary: "Concrete flaw or risk",
            suggestion: "Concrete way to test or fix it",
          },
        ],
        overall_note: "Short overall judgement",
      },
      null,
      2
    ),
  ];

  const assignment: ChallengeAssignment = {
    assignment_id: assignmentId,
    project_ref: projectRef,
    brief_sha256: briefSha,
    created_at: new Date().toISOString(),
    export_text: exportLines.join("\n"),
  };

  withStateLock(() => {
    const map = loadAssignments();
    map[assignmentId] = assignment;
    writeFileSync(assignmentsFile(), JSON.stringify(map, null, 2) + "\n", "utf8");
  });

  return assignment;
}
