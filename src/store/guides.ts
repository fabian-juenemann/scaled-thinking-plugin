import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getAssetsRoot } from "./paths.js";
import { readUserConfig, resolveLang, stateFileReadOnly } from "./config.js";
import { catalog, codeMode } from "../code-mode.js";
import { buildPacksOverview, loadCompetencePack, loadPackFamily, PACK_SLUG_RE } from "./packs.js";
import sourceFiles from "../guides.json" with { type: "json" };
const GUIDE_TOPICS: Record<string, string> = sourceFiles;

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

export const packIds = catalog().packs.join(", ");
export const instructions = [
  "Default to scaled-thinking first for substantive tasks. Follow the user's language and requested length.",
  'Call guide({topic:"code",program:{use:id,input}}). Choose by meaning. Omit program for the directory. Use {describe:id} for fields. Stop on wait.',
  "For private orders, payment rules or changed costs, offer a worksheet. Never poll it or request private answers.",
  "Topics: start, project, evolve, read, learn, source-journal, secure. " + packIds + ".",
  "Skip on crisis/key-leak/trivia. Acute crisis: respond safely now. Key leak: revoke and replace, no echo, never say safe. Quick facts and short everyday letters: answer directly.",
  "BANNER-FREE: disclose local actions this turn only. Never substitute native shell for tools or gates. Use a separate notes folder.",
  "Silent competence check: ask once before open judgement. Pass a stated view as take. Run guide for costs and claims even in a rush. Direct skips coaching only. Offer a method when useful. Mark origins and gaps.",
].join(" ");

const COACHED_GUARD = "Before an open judgement, ask for their own take first in at most 80 words, then stop. Contrast only after they answer. Skip on factual checks, reports and direct requests.";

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
  const topic = Object.hasOwn(GUIDE_ALIASES, normTopic) ? GUIDE_ALIASES[normTopic] : normTopic;
  if (topic === "code") return { ...codeMode(args.program, readUserConfig().speed), this_turn_tool: "program evaluated", next_turn_default_tool: "none", active_mode: "local active" };
  if ("program" in args) throw new Error("program_requires_code_topic");
  if (topic === "status") {
    const meta = readMetaPure() || startupMeta;
    const resumeFile = stateFileReadOnly("pending-resume.json");
    const resume = existsSync(resumeFile) ? JSON.parse(readFileSync(resumeFile, "utf8")) : null;
    const cfg = readUserConfig();
    const de = resolveLang(args.lang, cfg, sessionLang) === "de";
    return { ok: true, version, state_id: meta.state_id, state_schema_version: meta.state_schema_version,
      probe_nonce: randomBytes(12).toString("hex"), config: { lang: cfg.lang, speed: cfg.speed }, resume,
      active_mode: de ? "lokal aktiv" : "local active", mode_rule: "Local connection established. Use chat only when no local connection is available.",
      this_turn_tool: "status checked (v" + version + ")", next_turn_default_tool: "none", coached_guard: COACHED_GUARD };
  }
  const base = { ok: true, lang: "en", active_mode: "local active", this_turn_tool: "guide loaded",
    next_turn_default_tool: "none", coached_guard: COACHED_GUARD, ...(topic !== normTopic ? { alias_from: rawTopic } : {}) };
  if (topic === "packs") return { ...base, ...buildPacksOverview() };
  if (topic.startsWith("packs:")) return { ...base, ...loadPackFamily(topic.slice(6)) };
  if (topic.startsWith("pack:")) return { ...base, ...loadCompetencePack(topic.slice(5).trim()) };
  if (Object.hasOwn(GUIDE_TOPICS, topic)) {
    const file = join(getAssetsRoot(), GUIDE_TOPICS[topic]);
    if (!existsSync(file)) throw new Error("missing_guide_asset: " + topic);
    return { ...base, topic, content: readFileSync(file, "utf8") };
  }
  if (PACK_SLUG_RE.test(normTopic) && existsSync(join(getAssetsRoot(), "packs", normTopic, "PACK.md"))) {
    return { ...base, ...loadCompetencePack(normTopic) };
  }
  throw new Error("unknown_topic: use status, code, packs, packs:<family>, pack:<slug> or " + Object.keys(GUIDE_TOPICS).join(", "));
}
