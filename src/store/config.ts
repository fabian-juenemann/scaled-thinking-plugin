import actionLabels from "./action-labels.json" with { type: "json" };
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { withStateLock } from "./lock.js";
import { getStatePath, getStateRoot } from "./paths.js";

// Read-only twin of getStatePath: never creates the state directory.
export const stateFileReadOnly = (name: string): string => join(getStateRoot(), "state", name);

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

export const COMPETENCE_CHECK = "Competence check before every substantive reply. Match the user's current language unless asked otherwise. Keep their judgement distinct from AI additions and unchecked facts. Leave a reusable method and one unaided step when helpful.";
const TOOL_ACTION_LABELS: Record<string, string[]> = actionLabels;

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
  const pick = (pair: string[]): string => pair[de ? 0 : 1];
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
    competence_check: COMPETENCE_CHECK,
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
    return { payload: { ...res, competence_check: COMPETENCE_CHECK } };
  }
  const vis = buildToolVisibility(toolName, args, res, sessionLang);
  if (toolName === "artifact_write" && MODULE_KIND_RE.test(String(args.kind || "")) && res.ok !== false) {
    return { payload: res, visibilityNote: vis };
  }
  return { payload: { ...res, ...vis } };
}
