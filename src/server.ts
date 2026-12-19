import { handleGuide, instructions, packIds } from "./store/guides.js";
import pkg from "../package.json" with { type: "json" };
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { runIsolatedBuildTests, writeFallbackBuildArtifact } from "./build/runner.js";
import { validateBuildReportForGate3 } from "./build/verify.js";
import { getLatestAssignment, prepareChallenge } from "./challenge/prepare.js";
import { recordChallenge } from "./challenge/record.js";
import { closeGateListener, getActiveGateSecrets, openLocalGate, openWorksheet, pollGateStatus } from "./gate/server.js";
import { isModuleKind, type GateKind } from "./gate/tokens.js";
import { dispatchModuleArtifact } from "./modules.js";
import { BRAND_MD_FOOTER, canonicalJson, canonicalSha256, renderBriefMarkdown, renderSpecMarkdown, validateBriefBody, validateSpecBody, type BriefEnvelope, type CritiqueEnvelope, type SpecEnvelope } from "./store/canonical.js";
import { attachToolVisibility, buildToolVisibility, parseExplicitLang, resolveLang } from "./store/config.js";
import { handleConceptNote } from "./store/knowledge.js";
import { resolveRegisteredProject, verifyProjectByRefOrDir } from "./store/ledger.js";
import { readMetaStrict, withStateLock } from "./store/lock.js";
import { handleSkillsOrResourcesRpc, McpRpcError, negotiateProtocolVersion, SKILLS_EXTENSION_ID } from "./store/mcp-skills.js";
import { assertOwnedOrAbsent, getStatePath, validateProjectPath, verifyOwnedFilePath } from "./store/paths.js";
import { assertNotPrivatePath, sanitizeMcpPayload } from "./store/privacy.js";
import { handleRedactCopy } from "./store/redact.js";
import { handleTalkPrep } from "./store/talk.js";
import { listUndoSnapshots, restoreLastSnapshot, snapshotOwnedArtifacts } from "./store/undo.js";

const VERSION = pkg.version;
const TOOLS = [
  {
    name: "guide",
    description: 'Check prices, break-even, capacity, numbers, exact quotes, scan coverage, plans or decisions. Use source-journal for source maps or case practice. Run quizzes one question at a time. Use topic "code" and program {use,input}. Run real cost checks even in a rush with speed "direct". Reply in the user language. Acute crisis, leaked keys or trivia: skip tools. Coached: ask for one judgement, then stop. Never replace scaled-thinking tools or gates with shell. Disclose real writes, never copy prior turn tool labels.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: "object", properties: {
      topic: { type: "string", description: "code for functions, status for resume. Optional reading: start, project, shape, challenge, spec, build, read, learn, source-journal, evolve, secure, trust-and-dataflow, packs, " + packIds },
      program: { type: "object", description: "Omit for the ID-to-purpose directory. You interpret intent. Select an ID by purpose. Optional English {search:goal} gives hints only. Use {describe:id}, {reference:id,section?}, {action:id} for parameter hints only, {use:id,input,take?,intent?,speed?,replyLanguage?,keep?,origins?} or {steps:[...]} up to 8. Speed coached, direct or explain. Optional keep: method, action, bookmark or receipt. Map origins by field to person, assistant or source. Pass a stated view as take so you only ask once. Use intent check for factual checks. Omit unknown optional inputs. Capacity requires an explicit maximum. Stop on wait. No executable strings." },
      lang: { type: "string", description: "Optional local UI language, independent of the reply." },
    }, required: ["topic"] },
  },
  { name: "artifact_write", description: 'Write a validated artifact or run a local module in a registered project. Discover arguments with guide({topic:"code",program:{action:kind}}). Never include secrets. Disclose the local action in this reply.', annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: false }, inputSchema: { type: "object", properties: { kind: { type: "string", description: "Kind: brief, spec, method_card, build_run_container, static_passive, export_only, read_ingest, read_quote, read_verify, read_check_claims, read_distill, read_journal, redact_copy, talk_prep, concept_note, learn_import, learn_status, learn_export_anki, learn_review_draft, evolve_snapshot, evolve_list, evolve_diff, evolve_diff_files, evolve_rollback, secure_scan, secure_catalog_import, secure_status." }, project_ref: { type: "string", description: "Registered project ID (prj_...) from gate_open(kind='project_register')." }, payload: { type: "object", description: "Object matching the selected action." }, assumptions: { type: "array", items: { type: "string" }, description: "Optional stated assumptions." } }, required: ["kind", "project_ref", "payload"] } },
  { name: "challenge_prepare", description: "Prepare a clean, private-free critique assignment for the current brief.json.", annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: false }, inputSchema: { type: "object", properties: { project_ref: { type: "string" }, artifact_ref: { type: "string" } }, required: ["project_ref"] } },
  { name: "challenge_record", description: 'Record an independent critique (MCP calls are labelled one_vendor or one_vendor_unchecked; two-vendor replies go through the local gate page). Payload: {findings: [{lens: "quality"|"proportion"|"premise", severity: "low"|"medium"|"high", basis: "evidence"|"conjecture", summary, suggestion?}], overall_note}.', annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: false }, inputSchema: { type: "object", properties: { project_ref: { type: "string" }, assignment_id: { type: "string" }, payload: { type: "object" }, fresh_context: { type: "boolean" } }, required: ["project_ref", "assignment_id", "payload"] } },
  { name: "gate_open", description: "Open the local decision page (project_register, hand_bridge_import, gate_1_brief, gate_2_spec, gate_3_build), private study page (learn with topic_id), project timeline (evolve with project_ref) or security check (secure with project_ref). Also opens an offline worksheet on request (kind worksheet, topic_id order, rule or review, optional lang only). Never poll a worksheet or send private values. Approval pages wait up to 45 seconds. URLs and tokens stay private.", annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: false }, inputSchema: { type: "object", properties: { kind: { type: "string" }, project_ref: { type: "string" }, topic_id: { type: "string" }, artifact_ref: { type: "string" }, path: { type: "string" }, lang: { type: "string" }, recommendation: { type: "string" }, analogy: { type: "string" }, wait_ms: { type: "number" } }, required: ["kind"] } },
  { name: "gate_status", description: "Fallback poll for a pending local gate (up to 45 seconds, max 2 fallback calls before pausing calmly).", annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, inputSchema: { type: "object", properties: { gate_id: { type: "string" }, wait_ms: { type: "number" } }, required: ["gate_id"] } },
  { name: "chain_verify", description: "Verify JSON schemas, RFC-8785 hashes, ledger decisions.jsonl chain and rendered Markdown match.", annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, inputSchema: { type: "object", properties: { project_ref: { type: "string" }, project_dir: { type: "string" } } } },
  { name: "artifact_undo", description: 'List or restore the last good state of owned scaled-thinking artifacts in a registered project_ref folder. Pass {project_ref: "prj_...", action: "list"|"restore"}.', annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: false }, inputSchema: { type: "object", properties: { project_ref: { type: "string", description: "Registered project ID (prj_...)." }, action: { type: "string", enum: ["list", "restore"], description: 'Undo action: "list" or "restore".' } }, required: ["project_ref", "action"] } },
];

function registerPid(add: boolean): void {
  try {
    withStateLock(() => {
      const file = getStatePath("server-pids.json");
      const current: number[] = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
      const next = add ? Array.from(new Set([...current, process.pid])) : current.filter((p) => p !== process.pid);
      writeFileSync(file, JSON.stringify(next) + "\n", "utf8");
    });
  } catch { /* non-fatal */ }
}

function requireProject(projectRef?: string): { project_ref: string; project_realpath: string } {
  if (!projectRef) throw new Error("project_not_registered");
  const found = resolveRegisteredProject(projectRef);
  if (!found) throw new Error("project_not_registered");
  validateProjectPath(found.project_realpath);
  return found;
}

function makeSummary(projectRef: string, actualAction: string, snapshotId: string, assumptions: string[]): Record<string, unknown> {
  return {
    actual_action: actualAction,
    undo_command: `artifact_undo(project_ref="${projectRef}", action="restore")`,
    snapshot_id: snapshotId,
    assumptions: { source: "agent_stated", items: assumptions },
  };
}

const startupMeta = readMetaStrict();
let sessionLang: "de" | "en" | undefined;

// Calm plain-language labels for internal provenance, build mode and build status tokens: [de, en]
const PLAIN_LABELS: Record<string, [string, string]> = {
  two_vendors_declared_unchecked: ["Zweitmeinung (zwei Anbieter angegeben, ungeprüft)", "Second opinion (two providers stated, unchecked)"],
  one_vendor: ["Einzelprüfung (gleicher Anbieter)", "Single check (same provider)"],
  static_passive: ["Statische Vorschau", "Static preview"],
  export_only: ["Nur Export", "Export only"],
  container_verified: ["Isolierter Container", "Isolated container"],
  static_checked_behavior_unchecked: ["Aufbau geprüft, Verhalten ungeprüft", "Structure checked, behavior unchecked"],
  export_only_unchecked: ["Nur exportiert, ungeprüft", "Exported only, unchecked"],
  tests_passed: ["Tests bestanden", "Tests passed"],
  tests_failed: ["Tests nicht bestanden", "Tests failed"],
  observed: ["eigene Beobachtung", "observed"], desk: ["Schreibtisch-Recherche", "desk research"], simulated: ["Gedankenspiel (kein Beleg)", "thought experiment (not evidence)"],
  low: ["niedrig", "low"], medium: ["mittel", "medium"], high: ["wichtig", "high"], quality: ["Qualität", "quality"], proportion: ["Aufwand/Nutzen", "proportion"], premise: ["Grundannahme", "premise"], evidence: ["Beleg", "evidence"], conjecture: ["Vermutung", "conjecture"],
};
const plainLabel = (key: unknown, de: boolean, fallback: [string, string]): string => (PLAIN_LABELS[String(key)] || fallback)[de ? 0 : 1];

function writeCanonicalPair(proj: { project_ref: string; project_realpath: string }, kind: "brief" | "spec", body: BriefEnvelope["body"] | SpecEnvelope["body"], assumptions: string[]): Record<string, unknown> {
  const [jsonName, mdName] = kind === "brief" ? ["brief.json", "BRIEF.md"] : ["spec.json", "SPEC.md"];
  const jsonPath = assertOwnedOrAbsent(proj.project_realpath, jsonName);
  const mdPath = assertOwnedOrAbsent(proj.project_realpath, mdName);
  const prevSha = existsSync(jsonPath) ? canonicalSha256(JSON.parse(readFileSync(jsonPath, "utf8"))) : null;
  const envelope = { schema: `scaled-thinking/${kind}/v1`, prev_sha256: prevSha, body };
  const snapId = snapshotOwnedArtifacts(proj.project_ref, proj.project_realpath, `artifact_write:${kind}`);
  writeFileSync(jsonPath, canonicalJson(envelope) + "\n", "utf8");
  writeFileSync(mdPath, kind === "brief" ? renderBriefMarkdown(envelope as BriefEnvelope) : renderSpecMarkdown(envelope as SpecEnvelope), "utf8");
  return { ok: true, kind, project_ref: proj.project_ref, sha256: canonicalSha256(envelope), files: [jsonName, mdName], action_summary: makeSummary(proj.project_ref, `Wrote canonical ${jsonName} and rendered ${mdName}`, snapId, assumptions) };
}

function loadFreshSpec(projectRealpath: string, briefSha: string, gate: string): SpecEnvelope {
  const specPath = verifyOwnedFilePath(projectRealpath, "spec.json");
  if (!existsSync(specPath)) throw new Error(`missing_spec: write spec.json before opening ${gate}`);
  const spec = JSON.parse(readFileSync(specPath, "utf8")) as SpecEnvelope;
  if (spec.body.brief_sha256 !== briefSha) throw new Error("spec_stale_for_brief: brief.json changed since spec.json was written");
  return spec;
}

const asObj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function handleArtifactWrite(args: Record<string, unknown>): Record<string, unknown> {
  let proj: { project_ref: string; project_realpath: string };
  try {
    proj = requireProject(typeof args.project_ref === "string" ? args.project_ref.trim() : "");
  } catch {
    return { ok: false, error: "project_not_registered", next_action: 'Call gate_open(kind="project_register", path="<target_folder>") first so the person confirms the project folder.' };
  }
  const kind = String(args.kind || "");
  const payload = asObj(args.payload);
  const assumptions = Array.isArray(args.assumptions) ? args.assumptions.map((a) => String(a).trim()).filter(Boolean) : [];

  if (kind === "brief") return writeCanonicalPair(proj, "brief", validateBriefBody(payload), assumptions);

  if (kind === "spec") {
    const briefPath = verifyOwnedFilePath(proj.project_realpath, "brief.json");
    if (!existsSync(briefPath)) throw new Error("missing_brief: write and approve brief.json before writing spec.json");
    const briefSha = canonicalSha256(JSON.parse(readFileSync(briefPath, "utf8")));
    return writeCanonicalPair(proj, "spec", validateSpecBody(payload, briefSha), assumptions);
  }

  if (kind === "build_run_container") {
    const path = verifyOwnedFilePath(proj.project_realpath, "spec.json");
    if (!existsSync(path)) throw new Error("missing_spec: write spec.json before testing");
    const specSha = canonicalSha256(JSON.parse(readFileSync(path, "utf8")));
    const command = Array.isArray(payload.command) ? payload.command.map((x) => (typeof x === "string" ? x.trim() : "")).filter(Boolean) : [];
    return runIsolatedBuildTests({ projectRef: proj.project_ref, specSha256: specSha, workdir: proj.project_realpath, image: String(payload.image || ""), command, timeoutMs: typeof payload.timeout_ms === "number" ? payload.timeout_ms : undefined });
  }
  if (kind === "static_passive" || kind === "export_only") {
    const res = writeFallbackBuildArtifact(proj.project_ref, proj.project_realpath, kind, payload);
    return { ok: true, kind, project_ref: proj.project_ref, file: res.file, sha256: res.sha256, status: res.report.status, isolation_verified: res.report.isolation_verified, action_summary: makeSummary(proj.project_ref, `Wrote ${res.file} and build-report.json (${res.report.status})`, res.snapshot_id, assumptions) };
  }

  if (kind === "method_card") {
    const text = typeof payload.markdown === "string" ? payload.markdown.trim() : "";
    if (!text) throw new Error("invalid_method_card: payload.markdown is required");
    const mdPath = assertOwnedOrAbsent(proj.project_realpath, "METHOD-CARD.md");
    const snapId = snapshotOwnedArtifacts(proj.project_ref, proj.project_realpath, "artifact_write:method_card");
    const withFooter = /scaled-thinking\.com/i.test(text) ? text : `${text}\n${BRAND_MD_FOOTER}`;
    const marked = /<!--\s*scaled-thinking:method_card\/v\d+\s*-->/i.test(withFooter) ? withFooter : `${withFooter}\n\n<!-- scaled-thinking:method_card/v1 -->`;
    writeFileSync(mdPath, marked + "\n", "utf8");
    return { ok: true, kind, project_ref: proj.project_ref, files: ["METHOD-CARD.md"], action_summary: makeSummary(proj.project_ref, "Wrote METHOD-CARD.md", snapId, assumptions) };
  }
  if (kind === "redact_copy") return handleRedactCopy(proj, payload);
  if (kind === "talk_prep") return handleTalkPrep(proj, payload);
  if (kind === "concept_note") return handleConceptNote(proj, payload);
  const modRes = dispatchModuleArtifact(kind, proj, payload);
  if (modRes) return modRes;
  throw new Error(`unsupported_artifact_kind: "${kind}"`);
}

async function handleGateOpen(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (args.kind === "worksheet") return openWorksheet(args, resolveLang(args.lang, undefined, sessionLang));
  const kind = String(args.kind || "") as GateKind;
  const lang = resolveLang(args.lang, undefined, sessionLang);
  const de = lang === "de";
  const opts = {
    kind,
    lang,
    recommendation: typeof args.recommendation === "string" ? args.recommendation.trim() : undefined,
    analogy: typeof args.analogy === "string" ? args.analogy.trim() : undefined,
    wait_ms: typeof args.wait_ms === "number" ? args.wait_ms : undefined,
  };

  if (kind === "project_register") {
    const rawPath = String(args.path || "");
    assertNotPrivatePath(rawPath);
    return openLocalGate({
      ...opts,
      project_realpath: validateProjectPath(rawPath),
      summary_lines: [],
      detail_lines: de
        ? ["In diesem Ordner werden nur eigene scaled-thinking-Dateien gespeichert.", "Bestehende fremde Dateien bleiben unberührt."]
        : ["Only owned scaled-thinking files will be written inside this folder.", "Existing unrelated files are never overwritten."],
    });
  }

  if (isModuleKind(kind)) {
    const ref = typeof args.project_ref === "string" && args.project_ref.trim() ? args.project_ref.trim() : undefined;
    const mp = kind === "learn" && !ref ? null : requireProject(ref);
    return openLocalGate({ ...opts, ...(mp ? { project_ref: mp.project_ref, project_realpath: mp.project_realpath } : {}), topic_id: kind === "learn" && typeof args.topic_id === "string" ? args.topic_id.trim() : undefined, summary_lines: [], detail_lines: [] });
  }
  const proj = requireProject(typeof args.project_ref === "string" ? args.project_ref : undefined);
  const briefPath = verifyOwnedFilePath(proj.project_realpath, "brief.json");
  if (!existsSync(briefPath)) throw new Error("missing_brief: write brief.json before opening this gate");
  const brief = JSON.parse(readFileSync(briefPath, "utf8")) as BriefEnvelope;
  const briefSha = canonicalSha256(brief);
  const base = { ...opts, project_ref: proj.project_ref, project_realpath: proj.project_realpath, brief_sha256: briefSha };

  if (kind === "hand_bridge_import") {
    const a = getLatestAssignment(proj.project_ref, briefSha) || prepareChallenge(proj.project_ref, proj.project_realpath);
    return openLocalGate({
      ...base,
      recommendation: undefined,
      analogy: undefined,
      assignment_id: a.assignment_id,
      export_text: a.export_text,
      summary_lines: [`${de ? "Ideen-Steckbrief" : "Brief"}: ${brief.body.title}`, `${de ? "Auftrag" : "Assignment"}: ${a.assignment_id}`],
      detail_lines: de
        ? ["Private Felder und die Einschätzung deines ersten Agenten sind nicht im Export enthalten.", "Die eingefügte Antwort wird direkt vom lokalen Server gespeichert und läuft nicht über den ersten Agenten."]
        : ["Private fields and your first agent's verdict are excluded from the export.", "The pasted reply is saved directly by the local server without routing through the first agent."],
    });
  }

  if (kind === "gate_1_brief") {
    const critiquePath = verifyOwnedFilePath(proj.project_realpath, "critique.json");
    let critiqueSha: string | undefined;
    let openHigh = 0;
    const detailLines = [
      `${de ? "Zielgruppe" : "Audience"}: ${brief.body.audience}`,
      `${de ? "Harte Grenzen" : "Hard limits"}: ${brief.body.must_not.join("; ")}`,
      `${de ? "Erfolgsschwelle" : "Pass threshold"}: ${brief.body.pass_threshold}`,
      `${de ? "Beleglage" : "Evidence"}: ${plainLabel(brief.body.evidence_level, de, ["offen", "open"])} | ${de ? "Risiko" : "Risk"}: ${plainLabel(brief.body.risk_level, de, ["mittel", "medium"])}`,
    ];
    if (existsSync(critiquePath)) {
      const critique = JSON.parse(readFileSync(critiquePath, "utf8")) as CritiqueEnvelope;
      if (critique.body.brief_sha256 === briefSha) {
        critiqueSha = canonicalSha256(critique);
        openHigh = critique.body.findings.filter((f) => f.severity === "high").length;
        const prov = plainLabel(critique.body.provenance, de, ["Einzelprüfung (ungeprüft)", "Single check (unchecked)"]);
        detailLines.push(`${de ? "Art der Prüfung" : "Type of check"}: ${prov}`, `${de ? "Gesamtnote" : "Critique summary"}: ${critique.body.overall_note}`);
        for (const f of critique.body.findings) detailLines.push(`[${plainLabel(f.severity, de, [f.severity, f.severity])} · ${plainLabel(f.lens, de, [f.lens, f.lens])} · ${plainLabel(f.basis, de, [f.basis, f.basis])}] ${f.summary}`);
      }
    }
    return openLocalGate({ ...base, critique_sha256: critiqueSha, open_high_findings: openHigh, summary_lines: [`${de ? "Idee" : "Idea"}: ${brief.body.title}`, `Problem: ${brief.body.problem}`, `${de ? "Riskanteste Annahme" : "Riskiest assumption"}: ${brief.body.riskiest_assumption}`, `${de ? "Kleinster Test" : "Cheapest test"}: ${brief.body.cheapest_test}`], detail_lines: detailLines });
  }

  if (kind === "gate_2_spec") {
    const spec = loadFreshSpec(proj.project_realpath, briefSha, kind);
    return openLocalGate({
      ...base,
      spec_sha256: canonicalSha256(spec),
      summary_lines: [`${de ? "Bauplan" : "Plan"}: ${spec.body.title}`, ...spec.body.requirements.slice(0, 4)],
      detail_lines: [...spec.body.acceptance_criteria, ...spec.body.out_of_scope.map((o) => `${de ? "Bewusst ausgeschlossen" : "Out of scope"}: ${o}`)],
    });
  }

  if (kind === "gate_3_build") {
    const specSha = canonicalSha256(loadFreshSpec(proj.project_realpath, briefSha, kind));
    const { buildReportSha, buildOutputSha, body } = validateBuildReportForGate3(proj.project_realpath, specSha, proj.project_ref);
    const unknown: [string, string] = ["Unbekannt (ungeprüft)", "Unknown (unchecked)"];
    const summary = body.mode === "container_verified"
      ? (de ? (body.status === "tests_passed" ? "Bestanden heißt: Das Prüfskript lief fehlerfrei. Bedienverhalten gilt nur als geprüft, wenn du es selbst gesehen hast." : "Das Prüfskript im Container ist fehlgeschlagen.")
        : (body.status === "tests_passed" ? "Passed means the test script finished without errors. Interactive behaviour counts as checked only once you have seen it yourself." : "The test script inside the container failed."))
      : String(body.summary || "");
    return openLocalGate({
      ...base,
      spec_sha256: specSha,
      build_report_sha256: buildReportSha,
      ...(buildOutputSha ? { build_output_sha256: buildOutputSha } : {}),
      summary_lines: [`${de ? "Art des Entwurfs" : "Prototype type"}: ${plainLabel(body.mode, de, unknown)}`, `${de ? "Stand" : "Status"}: ${plainLabel(body.status, de, unknown)}`, summary],
      detail_lines: [`${de ? "Isolation geprüft" : "Isolation verified"}: ${body.isolation_verified ? (de ? "ja" : "yes") : (de ? "nein (ungeprüft)" : "no (unchecked)")}`],
    });
  }

  throw new Error(`unsupported_gate_kind: "${kind}"`);
}

async function dispatchTool(toolName: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (toolName === "guide") return handleGuide(args, VERSION, startupMeta, sessionLang);
  if (toolName === "artifact_write") return handleArtifactWrite(args);
  if (toolName === "challenge_prepare") {
    const proj = requireProject(String(args.project_ref || ""));
    const a = prepareChallenge(proj.project_ref, proj.project_realpath);
    return { ok: true, assignment_id: a.assignment_id, brief_sha256: a.brief_sha256, export_text: a.export_text, lenses: ["quality", "proportion", "premise"], next_step: 'Open gate_open(kind="hand_bridge_import", project_ref=...) for a second AI family, or call challenge_record for a one-vendor check.' };
  }
  if (toolName === "challenge_record") {
    const proj = requireProject(String(args.project_ref || ""));
    const res = recordChallenge(proj.project_ref, proj.project_realpath, String(args.assignment_id || ""), asObj(args.payload), "mcp", { freshContext: Boolean(args.fresh_context) });
    return { ok: true, ...res, action_summary: makeSummary(proj.project_ref, `Recorded ${res.provenance} critique into critique.json and CRITIQUE.md`, res.snapshot_id, []) };
  }
  if (toolName === "gate_open") return handleGateOpen(args);
  if (toolName === "gate_status") return pollGateStatus(String(args.gate_id || ""), typeof args.wait_ms === "number" ? args.wait_ms : undefined);
  if (toolName === "chain_verify") {
    const ref = typeof args.project_ref === "string" && args.project_ref ? args.project_ref : undefined;
    const dir = !ref ? String(args.project_dir || "") : undefined;
    if (dir) assertNotPrivatePath(dir);
    return verifyProjectByRefOrDir(ref, dir) as unknown as Record<string, unknown>;
  }
  if (toolName === "artifact_undo") {
    const proj = requireProject(String(args.project_ref || ""));
    const action = String(args.action || "list");
    if (action === "list") return { ok: true, project_ref: proj.project_ref, snapshots: listUndoSnapshots(proj.project_ref) };
    if (action === "restore") return { ok: true, project_ref: proj.project_ref, ...restoreLastSnapshot(proj.project_ref, proj.project_realpath) };
    throw new Error('invalid_undo_action: use "list" or "restore"');
  }
  throw new Error(`unknown_tool: ${toolName}`);
}

const send = (msg: Record<string, unknown>): void => { process.stdout.write(JSON.stringify(msg) + "\n"); };

async function handleRpc(req: { id?: unknown; method?: string; params?: Record<string, unknown> }): Promise<void> {
  if (req.method === "notifications/initialized") return;
  if (req.method === "ping") return send({ jsonrpc: "2.0", id: req.id, result: {} });
  if (req.method === "initialize") {
    return send({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: negotiateProtocolVersion(req.params?.protocolVersion), capabilities: { tools: {}, resources: {}, extensions: { [SKILLS_EXTENSION_ID]: { directoryRead: true } } }, serverInfo: { name: "scaled-thinking", version: VERSION }, instructions } });
  }
  if (req.method === "tools/list") return send({ jsonrpc: "2.0", id: req.id, result: { tools: TOOLS } });
  if (req.method && (req.method.startsWith("skills/") || req.method.startsWith("resources/"))) {
    try {
      const res = handleSkillsOrResourcesRpc(req.method, asObj(req.params));
      if (res) return send({ jsonrpc: "2.0", id: req.id, result: res });
    } catch (err: unknown) {
      return send({ jsonrpc: "2.0", id: req.id, error: { code: err instanceof McpRpcError ? err.code : -32603, message: err instanceof Error ? err.message : String(err) } });
    }
  }
  if (req.method === "tools/call") {
    const toolName = String(req.params?.name || "");
    const args = (req.params?.arguments || {}) as Record<string, unknown>;
    const explicitLang = parseExplicitLang(args.lang) ?? parseExplicitLang(asObj(args.payload).lang);
    if (explicitLang) sessionLang = explicitLang;
    try {
      const raw = await dispatchTool(toolName, args);
      const { payload, visibilityNote } = attachToolVisibility(toolName, args, raw, sessionLang);
      const activeSecrets = getActiveGateSecrets();
      const safe = sanitizeMcpPayload(payload, activeSecrets);
      const content = [{ type: "text", text: JSON.stringify(safe) }];
      if (visibilityNote) content.push({ type: "text", text: JSON.stringify(sanitizeMcpPayload(visibilityNote, activeSecrets)) });
      const structured = toolName === "guide" && String(args.topic).trim().toLowerCase() === "code" ? { structuredContent: safe } : {};
      return send({ jsonrpc: "2.0", id: req.id, result: { content, ...structured } });
    } catch (err: unknown) {
      const vis = buildToolVisibility(toolName, args, { ok: false }, sessionLang);
      let safeErr: Record<string, unknown> = { ok: false, error: err instanceof Error ? err.message : String(err), ...vis };
      try {
        safeErr = sanitizeMcpPayload(safeErr, getActiveGateSecrets());
      } catch {
        safeErr = { ok: false, error: "secret_leak_blocked", ...vis };
      }
      return send({ jsonrpc: "2.0", id: req.id, result: { isError: true, content: [{ type: "text", text: JSON.stringify(safeErr) }] } });
    }
  }
  if (req.id !== undefined) send({ jsonrpc: "2.0", id: req.id, error: { code: -32601, message: `Unknown method: ${req.method}` } });
}

registerPid(true);
let inFlight = 0;
let stdinClosed = false;
const maybeExit = (): void => {
  if (stdinClosed && inFlight === 0) {
    closeGateListener();
    registerPid(false);
    process.exit(0);
  }
};
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  let parsed: { id?: unknown; method?: string; params?: Record<string, unknown> };
  try {
    parsed = JSON.parse(line);
  } catch {
    send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    return;
  }
  inFlight++;
  void handleRpc(parsed).finally(() => {
    inFlight--;
    maybeExit();
  });
});
rl.on("close", () => {
  stdinClosed = true;
  maybeExit();
});
