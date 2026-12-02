import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import { join } from "node:path";

interface QuestionCheck {
  question: string;
  status: "open" | "leading_risk";
  flags: string[];
  tip: string | null;
}

const LEADING_RE = /(?:w(?:ü|ue)rdest du nicht|findest du nicht|glaubst du nicht|stimmt es,?\s*dass|w(?:ä|ae)re es nicht|meinst du nicht|don't you think|wouldn't you agree|isn't it true|wouldn't it be (?:great|better|nice))/i;
const FUTURE_RE = /(?:w(?:ü|ue)rdest du[\w\säöüß]{0,35}(?:kaufen|zahlen|bezahlen|nutzen|verwenden|ausprobieren|abonnieren)|h(?:ä|ae)ttest du interesse|w(?:ü|ue)rden sie[\w\säöüß]{0,35}(?:kaufen|zahlen|nutzen)|would you[\w\s]{0,30}(?:buy|pay|use|subscribe|try)|would you be interested)/i;
const COMPLIMENT_RE = /(?:wie findest du (?:meine|unsere|diese) idee|gef(?:ä|ae)llt dir (?:meine|unsere|diese)|what do you think of (?:my|our|this) idea|do you like (?:my|our|this))/i;
const CLOSED_START_RE = /^(?:ist|sind|hast|haben|kannst|k(?:ö|oe)nntest|k(?:ö|oe)nnen|willst|wollen|w(?:ü|ue)rdest|w(?:ü|ue)rden|findest|machst|brauchst|gab|gibt|war|waren|do|does|did|is|are|can|could|would|will|have|has)\b/i;
const OPEN_WORD_RE = /\b(?:wie|warum|wieso|weshalb|wann|was|welche[rsnm]?|wofür|wozu|woran|how|why|when|what|which|where)\b/i;

function slugify(text: string): string {
  return text.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "talk";
}

function asStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((x) => String(x ?? "").trim()).filter(Boolean);
}

function checkQuestion(q: string, de: boolean): QuestionCheck {
  const flags: string[] = [];
  if (LEADING_RE.test(q)) flags.push("leading_prompt");
  if (FUTURE_RE.test(q)) flags.push("hypothetical_future");
  if (COMPLIMENT_RE.test(q)) flags.push("compliment_bait");
  if (flags.length === 0 && CLOSED_START_RE.test(q.trim()) && !OPEN_WORD_RE.test(q)) flags.push("closed_yes_no");
  if (flags.length === 0) return { question: q, status: "open", flags: [], tip: null };
  const tip = flags.includes("hypothetical_future") || flags.includes("compliment_bait")
    ? (de ? "Lieber nach einem konkreten Erlebnis aus der Vergangenheit fragen (z. B. Wann hast du das zuletzt gemacht?)." : "Ask about a specific past event instead (e.g. When was the last time you dealt with this?).")
    : (de ? "Offener formulieren (mit Wie/Was/Wann), ohne die gewünschte Antwort vorzugeben." : "Rephrase as an open question (How/What/When) without steering the answer.");
  return { question: q, status: "leading_risk", flags, tip };
}

function parseObjections(raw: unknown): { objection: string; response: string | null }[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (typeof item === "string" && item.trim()) return [{ objection: item.trim(), response: null }];
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const o = item as Record<string, unknown>;
      const obj = String(o.objection ?? o.text ?? "").trim();
      const resp = typeof o.response === "string" && o.response.trim() ? o.response.trim() : null;
      if (obj) return [{ objection: obj, response: resp }];
    }
    return [];
  });
}

function renderTalkCard(
  de: boolean,
  data: {
    topic: string; goal: string; walkaway_limit: string | null; red_lines: string[];
    question_checks: QuestionCheck[]; objections: { objection: string; response: string | null }[];
    assumptions: string[]; gaps: string[];
  },
): string {
  const lines = [
    `# ${de ? "Gesprächskarte" : "Conversation card"}: ${data.topic}`, "",
    `## ${de ? "Ziel" : "Goal"}`, "", data.goal, "",
    `## ${de ? "Grenzen und Ausstieg" : "Boundaries and walkaway"}`, "",
    `- ${de ? "Ausstiegsgrenze" : "Walkaway limit"}: ${data.walkaway_limit ?? (de ? "◌ offen (noch festlegen)" : "◌ open (set before talking)")}`,
  ];
  for (const rl of data.red_lines) lines.push(`- ${de ? "Rote Linie" : "Red line"}: ${rl}`);
  lines.push("", `## ${de ? "Deine Fragen (geprüft)" : "Your questions (checked)"}`, "");
  if (data.question_checks.length === 0) {
    lines.push(de ? "- ◌ Noch keine eigenen Fragen eingetragen." : "- ◌ No questions added yet.");
  } else {
    for (const qc of data.question_checks) {
      const mark = qc.status === "open" ? "✓" : "~";
      lines.push(`- ${mark} ${qc.question}${qc.flags.length ? ` [${qc.flags.join(", ")}]` : ""}`);
      if (qc.tip) lines.push(`  - ${de ? "Hinweis" : "Tip"}: ${qc.tip}`);
    }
  }
  if (data.objections.length > 0) {
    lines.push("", `## ${de ? "Erwartete Einwände" : "Expected objections"}`, "");
    for (const o of data.objections) {
      lines.push(`- **${o.objection}** -> ${o.response ?? (de ? "◌ Antwort noch offen" : "◌ response open")}`);
    }
  }
  if (data.assumptions.length > 0) {
    lines.push("", `## ${de ? "Annahmen zum Prüfen" : "Assumptions to test"}`, "");
    for (const a of data.assumptions) lines.push(`- ${a}`);
  }
  if (data.gaps.length > 0) {
    lines.push("", `## ${de ? "Offen / ungeprüft" : "Open / unchecked"}`, "");
    for (const g of data.gaps) lines.push(`- ◌ ${g}`);
  }
  lines.push("", "---", "", "*scaled-thinking · scaled-thinking.com · Competence-enhancing AI for everyone · Don't outsource your thinking. Scale it.*", "", "<!-- scaled-thinking:talk_card/v1 -->", "");
  return lines.join("\n");
}

export function handleTalkPrep(
  proj: { project_ref: string; project_realpath: string },
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const de = typeof payload.lang === "string" && /^de(?:[-_]|$)/i.test(payload.lang);
  const topic = String(payload.topic ?? "").trim();
  const goal = String(payload.goal ?? "").trim();
  const errs: string[] = [];
  if (!topic) errs.push("topic (required conversation topic)");
  if (!goal) errs.push("goal (required concrete goal)");
  if (errs.length > 0) throw new Error(`invalid_talk_prep: missing ${errs.join("; ")}`);

  const walkaway_limit = typeof payload.walkaway_limit === "string" && payload.walkaway_limit.trim() ? payload.walkaway_limit.trim() : null;
  const red_lines = asStringList(payload.red_lines);
  const questions = asStringList(payload.questions);
  const objections = parseObjections(payload.objections);
  const assumptions = asStringList(payload.assumptions);
  const question_checks = questions.map((q) => checkQuestion(q, de));
  const leading_count = question_checks.filter((q) => q.status === "leading_risk").length;

  const gaps: string[] = [];
  if (!walkaway_limit && red_lines.length === 0) gaps.push(de ? "Ausstiegsgrenze oder rote Linien fehlen noch" : "Walkaway limit or red lines not set yet");
  if (questions.length === 0) gaps.push(de ? "Noch keine eigenen Fragen hinterlegt" : "No prepared questions yet");
  if (leading_count > 0) gaps.push(de ? `${leading_count} Frage(n) mit Suggestiv- oder Zukunfts-Risiko vorab nachschärfen` : `${leading_count} question(s) flagged for leading or hypothetical bias`);

  const outputName = payload.output_name;
  if (outputName !== undefined && (typeof outputName !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(outputName) || outputName.length > 64)) {
    throw new Error("invalid_output_name: expected kebab-case <=64 chars");
  }

  let card_path: string | null = null;
  let json_path: string | null = null;
  if (payload.save !== false) {
    const dir = join(proj.project_realpath, "talks");
    mkdirSync(dir, { recursive: true });
    const suffix = outputName || `${slugify(topic)}-${createHash("sha256").update(JSON.stringify({ topic, goal, questions })).digest("hex").slice(0, 6)}`;
    card_path = join(dir, `TALK-CARD-${suffix}.md`);
    json_path = join(dir, `talk-card-${suffix}.json`);
    const md = renderTalkCard(de, { topic, goal, walkaway_limit, red_lines, question_checks, objections, assumptions, gaps });
    const jsonDoc = { schema: "scaled-thinking/talk-card/v1", topic, goal, walkaway_limit, red_lines, question_checks, objections, assumptions, gaps };
    const created: string[] = [];
    try {
      for (const [p, c] of [[card_path, md], [json_path, JSON.stringify(jsonDoc, null, 2) + "\n"]] as [string, string][]) {
        const fd = openSync(p, "wx");
        created.push(p);
        try { writeFileSync(fd, c, "utf8"); } finally { closeSync(fd); }
      }
    } catch {
      throw new Error("talk_card_already_exists: pick a fresh output_name");
    }
  }

  return {
    ok: true,
    topic,
    goal,
    summary: {
      questions_total: questions.length,
      open_questions: questions.length - leading_count,
      leading_risk_questions: leading_count,
      boundaries_set: Boolean(walkaway_limit || red_lines.length > 0),
      objections_count: objections.length,
    },
    question_checks,
    gaps,
    card_path,
    json_path,
    optional_next_step: de
      ? "Nach dem Gespräch kannst du deine wichtigsten Erkenntnisse optional als verknüpfte Konzept-Notiz (concept_note) oder als Lernpack (inkl. Anki-Export) sichern."
      : "After the conversation, you can optionally save key lessons as a linked concept note (concept_note) or turn them into a study pack (with Anki export).",
  };
}
