import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { withStateLock } from "./lock.js";
import { buildPacksOverview, listCompetencePacks, loadCompetencePack, loadPackFamily, PACK_SLUG_RE } from "./packs.js";
import { getAssetsRoot, getStatePath, getStateRoot } from "./paths.js";

export { listCompetencePacks };

// Read-only twin of getStatePath: never creates the state directory.
const stateFileReadOnly = (name: string): string => join(getStateRoot(), "state", name);

export interface UserConfig {
  schema: "scaled-thinking/config/v1";
  lang: "de" | "en" | "auto";
  speed: "coached" | "direct";
  [key: string]: unknown;
}

const LANGS = new Set(["de", "en", "auto"]);
const SPEEDS = new Set(["coached", "direct"]);

export function atomicWriteJson(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, filePath);
}

export function readUserConfig(): UserConfig {
  const cfg: UserConfig = { schema: "scaled-thinking/config/v1", lang: "auto", speed: "coached" };
  const envLang = String(process.env.SCALED_THINKING_DEFAULT_LANG || "").trim().toLowerCase();
  const envSpeed = String(process.env.SCALED_THINKING_DEFAULT_SPEED || "").trim().toLowerCase();
  if (LANGS.has(envLang)) cfg.lang = envLang as UserConfig["lang"];
  if (SPEEDS.has(envSpeed)) cfg.speed = envSpeed as UserConfig["speed"];
  try {
    const file = stateFileReadOnly("config.json");
    if (!existsSync(file)) return cfg;
    const raw = JSON.parse(readFileSync(file, "utf8").trimStart()) as Record<string, unknown>;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return cfg;
    for (const [k, v] of Object.entries(raw)) if (k !== "schema" && k !== "lang" && k !== "speed") cfg[k] = v;
    if (typeof raw.lang === "string" && LANGS.has(raw.lang)) cfg.lang = raw.lang as UserConfig["lang"];
    if (typeof raw.speed === "string" && SPEEDS.has(raw.speed)) cfg.speed = raw.speed as UserConfig["speed"];
  } catch { /* missing or corrupt file: defaults */ }
  return cfg;
}

export function writeUserConfig(patch: Partial<Pick<UserConfig, "lang" | "speed">>): UserConfig {
  if (patch.lang !== undefined && !LANGS.has(patch.lang)) throw new Error(`invalid_config_lang: "${String(patch.lang)}"`);
  if (patch.speed !== undefined && !SPEEDS.has(patch.speed)) throw new Error(`invalid_config_speed: "${String(patch.speed)}"`);
  return withStateLock(() => {
    const next: UserConfig = { ...readUserConfig() };
    if (patch.lang !== undefined) next.lang = patch.lang;
    if (patch.speed !== undefined) next.speed = patch.speed;
    atomicWriteJson(getStatePath("config.json"), next);
    return next;
  });
}

export function parseExplicitLang(requested?: unknown): "de" | "en" | undefined {
  if (typeof requested !== "string") return undefined;
  const r = requested.trim().toLowerCase();
  if (r.startsWith("de")) return "de";
  if (r.startsWith("en")) return "en";
  return undefined;
}

export function resolveLang(requested?: unknown, cfg?: UserConfig, sessionLang?: "de" | "en"): "de" | "en" {
  const explicit = parseExplicitLang(requested);
  if (explicit) return explicit;
  const pref = (cfg || readUserConfig()).lang;
  if (pref === "de" || pref === "en") return pref;
  if (sessionLang) return sessionLang;
  let sysLocale = "";
  try { sysLocale = Intl.DateTimeFormat().resolvedOptions().locale; } catch { /* ignore */ }
  return String(process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || sysLocale || "en").toLowerCase().startsWith("de") ? "de" : "en";
}

const GUIDE_TOPICS: Record<string, string> = {
  start: "skills/start/SKILL.md",
  project: "skills/project/SKILL.md",
  evolve: "skills/evolve/SKILL.md",
  read: "skills/read/SKILL.md",
  learn: "skills/learn/SKILL.md",
  secure: "skills/secure/SKILL.md",
  shape: "skills/project/references/shape.md",
  challenge: "skills/project/references/challenge.md",
  spec: "skills/project/references/spec.md",
  build: "skills/project/references/build.md",
  "coaching-scale": "skills/start/references/coaching-scale.md",
  "trust-and-dataflow": "skills/start/references/trust-and-dataflow.md",
  "shape-card": "skills/project/references/shape-method-card.md",
  "review-checks": "skills/project/references/review-checks.md",
  "study-deck": "skills/learn/references/study-and-deck.md",
  "prompt-records": "cards/prompt-records.md",
  "present-methods": "cards/present-methods.md",
  "present-activity": "cards/present-activity.md",
  "present-card": "cards/present-method-card.md",
};

const GUIDE_ALIASES: Record<string, string> = {
  router: "start",
  security: "secure",
  sicherheit: "secure",
  present: "pack:present",
  "start-prompt": "pack:start-prompt",
  "shape-method-card": "shape-card",
  "study-and-deck": "study-deck",
  "present-method-card": "present-card",
  trust: "trust-and-dataflow",
  dataflow: "trust-and-dataflow",
  datenfluss: "trust-and-dataflow",
  datenschutz: "trust-and-dataflow",
};

const COACHED_GUARD: [string, string] = [
  "Begleitet nur auf kurzen Vorab-Analyse-/Rechen-Zügen (gewähltes Tempo wie Direkt/Zeitdruck über Wechsel beibehalten): max. 80 Wörter vor 'Deine Einschätzung zuerst:' / 'Ihre Einschätzung zuerst:', dann Ende; null Lob, Tabelle, Plan oder Annahme vorweg; Gegensicht im nächsten Zug. Nach mehrzeiligen Scan-/Werkzeug-Berichten, in kurzen Rückfragen/Rollenspielen oder bei Wunsch nach Kürze/Zeitdruck knapp bleiben (keine 400-Wort-Wände, kein wiederholter Merkblock) und mit normaler kurzer Frage schließen statt dem Vorab-Anker.",
  "Coached strictly on short pre-analysis/pre-math turns (keep chosen speed such as Just do it/rush across switches): <=80 words before 'Your take first:', then stop; zero praise, table, plan or assumption upfront; contrast next turn. After multi-line scan/tool reports, during quick follow-ups/roleplays, or when asked for a brief reply or rushed, stay concise (no 400+ word walls or repeated takeaway blocks) and end with a normal short question instead of appending the pre-analysis anchor.",
];

export const COMPETENCE_CHECK: [string, string] = [
  "Kompetenz-Check vor jeder inhaltlichen Antwort (still prüfen, nie als Liste): (1) Eigenes Denken zuerst: bei offener Entscheidung erst Einschätzung holen; bei Sachfrage zum Lernthema kurz Selbstversuch anbieten. (2) Methode benennen, ohne KI wiederverwendbar. (3) Trennen: von Person festgelegt, von KI ergänzt, ungeprüft. (4) 1 nächster Schritt ohne KI. Fehlendes in 1 Satz ergänzen. Direkt: nur (2)+(3). Nie bei Krise, Schlüssel-Leak, Trivia.",
  "Competence check before every substantive reply (check silently, never as a list): (1) Own thinking first: at open decisions ask for the person's take first; on factual questions in their learning topic briefly offer a try first. (2) Name the method so it works without AI. (3) Separate person-set, AI-added and unchecked. (4) 1 next step without AI. Add missing parts in 1 sentence. Direct: (2)+(3) only. Never on crisis, key leak, trivia.",
];

const TOOL_ACTION_LABELS: Record<string, [string, string]> = {
  "artifact_write:brief": ["Ideen-Steckbrief gespeichert", "brief saved"],
  "artifact_write:spec": ["Bauplan gespeichert", "plan saved"],
  "artifact_write:method_card": ["Methodenkarte gespeichert", "method card saved"],
  "artifact_write:static_passive": ["Statische Vorschau erstellt", "static preview created"],
  "artifact_write:export_only": ["Entwurf exportiert", "draft exported"],
  "artifact_write:build_run_container": ["Container-Prüfung ausgeführt", "container check run"],
  "artifact_write:read_ingest": ["Quelle eingelesen", "source indexed"],
  "artifact_write:read_quote": ["Zitat geprüft", "quote verified"],
  "artifact_write:read_verify": ["Belege geprüft", "citations verified"],
  "artifact_write:read_check_claims": ["Behauptungen an Quellen geprüft", "claims checked against sources"],
  "artifact_write:read_distill": ["Notiz zusammengefasst", "notes distilled"],
  "artifact_write:learn_import": ["Lern-Deck gespeichert", "study deck saved"],
  "artifact_write:learn_status": ["Lernstand geprüft", "study status checked"],
  "artifact_write:learn_export_anki": ["Lernkarten exportiert", "flashcards exported"],
  "artifact_write:learn_review_draft": ["Lern-Entwurf geprüft", "study draft checked"],
  "artifact_write:evolve_snapshot": ["Stand gesichert", "snapshot saved"],
  "artifact_write:evolve_list": ["Verlauf geladen", "timeline loaded"],
  "artifact_write:evolve_diff": ["Änderungen verglichen", "changes compared"],
  "artifact_write:evolve_diff_files": ["Fassungen verglichen", "versions compared"],
  "artifact_write:evolve_rollback": ["Stand wiederhergestellt", "state restored"],
  "artifact_write:secure_scan": ["Sicherheitsprüfung ausgeführt", "security scan run"],
  "artifact_write:secure_catalog_import": ["Prüfkatalog gespeichert", "check catalog saved"],
  "artifact_write:secure_status": ["Sicherheitsstand geprüft", "security status checked"],
  "artifact_write:redact_copy": ["Daten geschwärzt", "sensitive data redacted"],
  "artifact_write:talk_prep": ["Gesprächskarte geprüft", "conversation card checked"],
  "artifact_write:concept_note": ["Konzept-Notiz gespeichert", "concept note saved"],
  "gate_open:project_register": ["Ordner-Freigabeseite offen", "folder approval page open"],
  "gate_open:hand_bridge_import": ["Zweitmeinungs-Seite offen", "second-opinion page open"],
  "gate_open:gate_1_brief": ["Steckbrief-Freigabeseite offen", "brief approval page open"],
  "gate_open:gate_2_spec": ["Bauplan-Freigabeseite offen", "plan approval page open"],
  "gate_open:gate_3_build": ["Entwurfs-Freigabeseite offen", "prototype approval page open"],
  "gate_open:learn": ["Private Lernseite offen", "private study page open"],
  "gate_open:evolve": ["Verlaufsseite offen", "timeline page open"],
  "gate_open:secure": ["Sicherheitsseite offen", "security check page open"],
  "challenge_prepare:": ["Zweitmeinungs-Auftrag erstellt", "second-opinion prompt prepared"],
  "challenge_record:": ["Zweitmeinung gespeichert", "second opinion saved"],
  "chain_verify:": ["Prüfkette geprüft", "integrity chain verified"],
  "artifact_undo:list": ["Sicherungen geladen", "snapshots listed"],
  "artifact_undo:restore": ["Letzter Stand wiederhergestellt", "last state restored"],
};

const MODULE_KIND_RE = /^(read|learn|evolve|secure)_/;
const DISCLOSE_TOOLS = new Set(["artifact_write", "gate_open", "artifact_undo", "challenge_record"]);

export function buildToolVisibility(
  toolName: string,
  args: Record<string, unknown>,
  res: Record<string, unknown>,
  sessionLang?: "de" | "en"
): { active_mode: string; this_turn_tool: string; next_turn_default_tool: string; must_disclose_tool?: true; competence_check: string } {
  const payloadLang = args.payload && typeof args.payload === "object" && !Array.isArray(args.payload) ? (args.payload as Record<string, unknown>).lang : undefined;
  const de = resolveLang(parseExplicitLang(args.lang) ?? payloadLang, undefined, sessionLang) === "de";
  const pick = (pair: [string, string]): string => pair[de ? 0 : 1];
  let label: string;
  if (res.ok === false) {
    label = pick(["Aktion fehlgeschlagen", "action failed"]);
  } else if (toolName === "gate_open" && res.status === "decided") {
    label = pick(["Entscheidung gespeichert", "decision saved"]);
  } else if (toolName === "gate_status") {
    label = res.status === "decided"
      ? pick(["Entscheidung geladen", "decision loaded"])
      : res.status === "expired"
        ? pick(["Freigabeseite abgelaufen", "approval page expired"])
        : pick(["warte auf Entscheidung", "waiting for decision"]);
  } else {
    const sub = toolName === "artifact_undo" ? String(args.action || "list") : String(args.kind || "");
    const found = TOOL_ACTION_LABELS[`${toolName}:${sub}`] || TOOL_ACTION_LABELS[`${toolName}:`];
    label = found ? pick(found) : pick(["lokale Aktion ausgeführt", "local action completed"]);
  }
  return {
    active_mode: typeof res.active_mode === "string" ? res.active_mode : pick(["lokal aktiv", "local active"]),
    this_turn_tool: label,
    next_turn_default_tool: pick(["keins", "none"]),
    ...(DISCLOSE_TOOLS.has(toolName) ? { must_disclose_tool: true as const } : {}),
    competence_check: COMPETENCE_CHECK[de ? 0 : 1],
  };
}

export function attachToolVisibility(
  toolName: string,
  args: Record<string, unknown>,
  res: Record<string, unknown>,
  sessionLang?: "de" | "en"
): { payload: Record<string, unknown>; visibilityNote?: Record<string, unknown> } {
  if (typeof res.this_turn_tool === "string") {
    if (typeof res.competence_check === "string") return { payload: res };
    const payloadLang = args.payload && typeof args.payload === "object" && !Array.isArray(args.payload) ? (args.payload as Record<string, unknown>).lang : undefined;
    const de = typeof res.lang === "string" ? res.lang === "de" : res.active_mode === "lokal aktiv" ? true : res.active_mode === "local active" ? false : resolveLang(parseExplicitLang(args.lang) ?? payloadLang, undefined, sessionLang) === "de";
    return { payload: { ...res, competence_check: COMPETENCE_CHECK[de ? 0 : 1] } };
  }
  const vis = buildToolVisibility(toolName, args, res, sessionLang);
  if (toolName === "artifact_write" && MODULE_KIND_RE.test(String(args.kind || "")) && res.ok !== false) {
    return { payload: res, visibilityNote: vis };
  }
  return { payload: { ...res, ...vis } };
}

// guide(status) is readOnlyHint: read meta.json without the repair/write path of readMetaStrict.
function readMetaPure(): { state_id: string; state_schema_version: number } | null {
  try {
    const m = JSON.parse(readFileSync(stateFileReadOnly("meta.json"), "utf8")) as { state_id?: unknown; state_schema_version?: unknown };
    const v = m.state_schema_version;
    if (typeof m.state_id === "string" && m.state_id.trim() && typeof v === "number" && Number.isInteger(v) && v >= 1) return { state_id: m.state_id, state_schema_version: v };
  } catch { /* missing or corrupt: startup meta */ }
  return null;
}

export function handleGuide(
  args: Record<string, unknown>,
  version: string,
  startupMeta: { state_id: string; state_schema_version: number },
  sessionLang?: "de" | "en"
): Record<string, unknown> {
  const rawTopic = String(args.topic || "status").trim();
  const normTopic = rawTopic.toLowerCase();
  const topic = GUIDE_ALIASES[normTopic] || normTopic;
  if (topic === "status") {
    const meta = readMetaPure() || startupMeta;
    const resumeFile = stateFileReadOnly("pending-resume.json");
    const resume = existsSync(resumeFile) ? JSON.parse(readFileSync(resumeFile, "utf8")) : null;
    const cfg = readUserConfig();
    const de = resolveLang(args.lang, cfg, sessionLang) === "de";
    return { ok: true, version, state_id: meta.state_id, state_schema_version: meta.state_schema_version, probe_nonce: randomBytes(12).toString("hex"), config: { lang: cfg.lang, speed: cfg.speed }, resume, active_mode: de ? "lokal aktiv" : "local active", mode_rule: de ? "Nach diesem erfolgreichen lokalen Kontakt ist Modus in dieser Sitzung immer 'lokal aktiv' (auch ohne registrierten Projektordner); 'nur Chat' gilt nur ohne lokalen MCP-Kontakt." : "After this local reply, Mode is always 'local active' in this session (even without a registered folder); 'chat only' applies only when no local MCP replied.", this_turn_tool: de ? `Status geprüft (v${version})` : `status checked (v${version})`, next_turn_default_tool: de ? "keins" : "none", coached_guard: COACHED_GUARD[de ? 0 : 1] };
  }
  const lang = resolveLang(args.lang, undefined, sessionLang);
  if (topic === "packs") {
    return buildPacksOverview(lang);
  }
  if (normTopic.startsWith("packs:")) {
    return loadPackFamily(normTopic.slice(6), lang);
  }
  if (topic.startsWith("pack:")) {
    const res = loadCompetencePack(topic.slice(5).trim(), lang, COACHED_GUARD);
    return topic !== normTopic ? { ...res, alias_from: rawTopic } : res;
  }
  const rel = GUIDE_TOPICS[topic];
  if (!rel) {
    if (PACK_SLUG_RE.test(normTopic) && existsSync(join(getAssetsRoot(), "packs", normTopic, "PACK.md"))) {
      return loadCompetencePack(normTopic, lang, COACHED_GUARD);
    }
    throw new Error(`unknown_topic: available topics are status, packs, packs:<family>, pack:<slug>, ${Object.keys(GUIDE_TOPICS).join(", ")}`);
  }
  const root = getAssetsRoot();
  const deFull = join(root, rel.replace(/\.md$/, ".de.md"));
  const usedDe = lang === "de" && existsSync(deFull);
  const full = usedDe ? deFull : join(root, rel);
  if (!existsSync(full)) throw new Error(`missing_guide_asset: ${rel}`);
  return { ok: true, topic, ...(topic !== normTopic ? { alias_from: rawTopic } : {}), lang: usedDe ? "de" : "en", active_mode: usedDe ? "lokal aktiv" : "local active", this_turn_tool: usedDe ? "Leitfaden geladen" : "guide loaded", next_turn_default_tool: usedDe ? "keins" : "none", coached_guard: COACHED_GUARD[usedDe ? 0 : 1], content: readFileSync(full, "utf8") };
}
