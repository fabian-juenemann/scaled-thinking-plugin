import { createHash } from "node:crypto";

export const BRAND_FOOTER_TEXT =
  "scaled-thinking · scaled-thinking.com · Competence-enhancing AI for everyone · Don't outsource your thinking. Scale it.";
export const BRAND_MD_FOOTER = `\n---\n\n*${BRAND_FOOTER_TEXT}*`;

export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  const t = typeof value;
  if (t === "boolean") return value ? "true" : "false";
  if (t === "number") {
    const n = value as number;
    if (!Number.isFinite(n)) throw new Error("canonical_json: non-finite number forbidden");
    return Object.is(n, -0) ? "0" : JSON.stringify(n);
  }
  if (t === "string") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return "[" + value.map((item) => (item === undefined ? "null" : canonicalJson(item))).join(",") + "]";
  }
  if (t === "object") {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return "{" + keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",") + "}";
  }
  throw new Error(`canonical_json: unsupported type ${t}`);
}

export function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

export function canonicalSha256(value: unknown): string {
  return sha256Hex(canonicalJson(value));
}

export interface BriefEnvelope {
  schema: "scaled-thinking/brief/v1";
  prev_sha256: string | null;
  body: {
    title: string;
    problem: string;
    audience: string;
    must_not: string[];
    riskiest_assumption: string;
    cheapest_test: string;
    pass_threshold: string;
    evidence_level: "observed" | "desk" | "simulated";
    risk_level: "low" | "medium" | "high";
    privat_notes?: string;
  };
}

export interface CritiqueFinding {
  lens: "quality" | "proportion" | "premise";
  severity: "low" | "medium" | "high";
  basis: "evidence" | "conjecture";
  summary: string;
  suggestion?: string;
}

export interface CritiqueEnvelope {
  schema: "scaled-thinking/critique/v1";
  prev_sha256: string | null;
  body: {
    assignment_id: string;
    brief_sha256: string;
    provenance: "one_vendor" | "one_vendor_unchecked" | "two_vendors_declared_unchecked";
    stated_vendor?: string;
    findings: CritiqueFinding[];
    overall_note: string;
    privat_notes?: string;
  };
}

export interface SpecEnvelope {
  schema: "scaled-thinking/spec/v1";
  prev_sha256: string | null;
  body: {
    brief_sha256: string;
    title: string;
    requirements: string[];
    acceptance_criteria: string[];
    test_references: string[];
    out_of_scope: string[];
    privat_notes?: string;
  };
}

export function renderBriefMarkdown(env: BriefEnvelope): string {
  const b = env.body;
  const hash = canonicalSha256(env);
  const lines = [
    `# Idea Brief: ${b.title}`,
    "",
    "## Problem",
    b.problem,
    "",
    "## Audience",
    b.audience,
    "",
    "## Hard Limits",
    ...b.must_not.map((item) => `- ${item}`),
    "",
    "## Riskiest Assumption",
    b.riskiest_assumption,
    "",
    "## Cheapest Refuting Test",
    b.cheapest_test,
    "",
    "## Pass Threshold",
    b.pass_threshold,
    "",
    "## Evidence and Risk",
    `- Evidence level: ${b.evidence_level}`,
    `- Risk level: ${b.risk_level}`,
    BRAND_MD_FOOTER,
    "",
    `<!-- canonical_sha256: ${hash} -->`,
    "",
  ];
  return lines.join("\n");
}

export function renderCritiqueMarkdown(env: CritiqueEnvelope): string {
  const b = env.body;
  const hash = canonicalSha256(env);
  const lines = [
    "# Independent Critique",
    "",
    `- Assignment: \`${b.assignment_id}\``,
    `- Brief hash: \`${b.brief_sha256}\``,
    `- Provenance: \`${b.provenance}\``,
  ];
  if (b.stated_vendor) lines.push(`- Stated second AI app: ${b.stated_vendor} (unchecked)`);
  lines.push("", "## Findings");
  if (b.findings.length === 0) {
    lines.push("- No findings raised.");
  } else {
    for (const f of b.findings) {
      lines.push(`- [${f.severity} | ${f.lens} | ${f.basis}] ${f.summary}`);
      if (f.suggestion) lines.push(`  Suggestion: ${f.suggestion}`);
    }
  }
  lines.push("", "## Overall Note", b.overall_note, BRAND_MD_FOOTER, "", `<!-- canonical_sha256: ${hash} -->`, "");
  return lines.join("\n");
}

export function validateBriefBody(raw: Record<string, unknown>): BriefEnvelope["body"] {
  if (raw.approved !== undefined || raw.gate_receipt !== undefined || raw.status === "final" || raw.status === "approved") {
    throw new Error("gate_required_for_final: approval status can only be recorded by the human on the local gate page");
  }
  const errs: string[] = [];
  const str = (k: string): string => { const v = typeof raw[k] === "string" ? raw[k].trim() : ""; if (!v) errs.push(`missing "${k}"`); return v; };
  const [title, problem, audience, riskiest_assumption, cheapest_test, pass_threshold] =
    ["title", "problem", "audience", "riskiest_assumption", "cheapest_test", "pass_threshold"].map(str);
  const must_not = Array.isArray(raw.must_not) ? raw.must_not.map((x) => (typeof x === "string" ? x.trim() : "")).filter(Boolean) : [];
  if (must_not.length === 0) errs.push('"must_not" (non-empty string[])');
  const evidence = typeof raw.evidence_level === "string" ? raw.evidence_level.trim() : "";
  const risk = typeof raw.risk_level === "string" ? raw.risk_level.trim() : "";
  if (!["observed", "desk", "simulated"].includes(evidence)) errs.push(`evidence_level="${evidence}" (allowed: observed|desk|simulated)`);
  if (!["low", "medium", "high"].includes(risk)) errs.push(`risk_level="${risk}" (allowed: low|medium|high)`);
  if (evidence === "simulated" && risk === "low") errs.push("simulated thought experiments never count as evidence for low risk");
  if (errs.length > 0) throw new Error(`invalid_brief: ${errs.join("; ")}`);
  return {
    title, problem, audience, must_not, riskiest_assumption, cheapest_test, pass_threshold,
    evidence_level: evidence as BriefEnvelope["body"]["evidence_level"], risk_level: risk as BriefEnvelope["body"]["risk_level"],
    ...(typeof raw.privat_notes === "string" && raw.privat_notes ? { privat_notes: raw.privat_notes } : {}),
  };
}

export function validateSpecBody(raw: Record<string, unknown>, briefSha: string): SpecEnvelope["body"] {
  if (raw.approved !== undefined || raw.status === "final" || raw.status === "approved") {
    throw new Error("gate_required_for_final: approval status comes only from the local gate page");
  }
  const errs: string[] = [];
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (!title) errs.push('missing "title"');
  const list = (k: string): string[] => {
    const arr = Array.isArray(raw[k]) ? raw[k].map((x) => (typeof x === "string" ? x.trim() : "")).filter(Boolean) : [];
    if (arr.length === 0) errs.push(`"${k}" (non-empty string[])`);
    return arr;
  };
  const [requirements, acceptance_criteria, test_references, out_of_scope] =
    ["requirements", "acceptance_criteria", "test_references", "out_of_scope"].map(list);
  if (errs.length > 0) throw new Error(`invalid_spec: ${errs.join("; ")}`);
  return {
    brief_sha256: briefSha, title, requirements, acceptance_criteria, test_references, out_of_scope,
    ...(typeof raw.privat_notes === "string" && raw.privat_notes ? { privat_notes: raw.privat_notes } : {}),
  };
}

export function renderSpecMarkdown(env: SpecEnvelope): string {
  const b = env.body;
  const hash = canonicalSha256(env);
  return [
    `# Specification: ${b.title}`,
    "",
    `- Brief hash: \`${b.brief_sha256}\``,
    "",
    "## Requirements",
    ...b.requirements.map((r) => `- ${r}`),
    "",
    "## Acceptance Criteria",
    ...b.acceptance_criteria.map((c) => `- ${c}`),
    "",
    "## Test References",
    ...b.test_references.map((t) => `- ${t}`),
    "",
    "## Out of Scope",
    ...b.out_of_scope.map((o) => `- ${o}`),
    BRAND_MD_FOOTER,
    "",
    `<!-- canonical_sha256: ${hash} -->`,
    "",
  ].join("\n");
}
