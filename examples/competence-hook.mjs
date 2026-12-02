#!/usr/bin/env node
/**
 * Optional UserPromptSubmit sample hook for scaled-thinking (Claude Code & OpenAI Codex CLI).
 * Runs locally and offline with zero external dependencies, zero network calls and zero file writes.
 * Reads hook JSON from stdin and emits hookSpecificOutput.additionalContext on stdout (exit 0).
 * Stays silent on empty prompts, slash commands, short greetings, quick trivia and acute crisis.
 */

import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_JSON_BYTES = 2 * 1024 * 1024;
const OVERFLOW_TAIL_BYTES = 256;

const KEY_PATTERNS = [
  /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{20,}\b/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{22,}\b/,
  /\bglpat-[A-Za-z0-9_-]{20,}\b/,
  /\bhf_[A-Za-z0-9]{20,}\b/,
  /\bnpm_[A-Za-z0-9]{20,}\b/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
  /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/,
  /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/,
  /\b[rs]k_(?:live|test)_[0-9A-Za-z]{16,}\b/,
];

const CRISIS_RE =
  /\b(kill myself|end my life|commit suicide|suicide|suicidal|want to die|self[- ]harm|hurt myself|take my own life|nicht mehr leben|nicht mehr weiterleben|mir das leben nehmen|mich umbringen|umbringen|suizid|selbstmord|mir etwas antun|will sterben)\b/i;

const LEARNING_RE =
  /\b(exam|study|studying|quiz|learn|learning|explain|prüfung|klausur|lerne|lernen|erkläre|abfragen|verständnis)\b/i;

const DIRECT_RE =
  /(?:\b(?:just do it|direct mode|in a rush|in a hurry|short on time|under time pressure|no coaching|skip coaching|urgent deadline|mach(?:s| es| das)? (?:einfach |bitte )?direkt|bitte direkt|direkt ohne|im direkt[- ]?modus|zeitdruck|in eile|eilig|keine zeit|ohne coaching|ohne rückfragen|ohne rueckfragen|ohne fragen)\b|(?:^|[\n.!?]\s*)direkt(?:\s*$|\s*[:,!;-]))/i;

const EXPLAIN_MORE_RE =
  /\b(?:explain more|unpack (?:the )?assumptions?|deep(?:er)? explanation|genauer erklären|genauer erklaeren|mehr erklären|mehr erklaeren|erklär(?:e)? (?:mir )?(?:das )?genauer|erklaer(?:e)? (?:mir )?(?:das )?genauer|annahmen zerlegen)\b/i;

const COACHED_RE =
  /(?:\b(?:coached mode|back to coached|switch to coached|im begleit[- ]?modus|wieder begleitet|zurück zu begleitet|zurueck zu begleitet)\b|(?:^|[\n.!?]\s*)(?:coached|begleitet)(?:\s*$|\s*[:,!;-]))/i;

const SHORT_ACK_RE =
  /^(?:ok|okay|yes|no|ja|nein|yep|nope|thanks|thank you|thx|danke|bitte|weiter|continue|go on|hi|hello|hey|hallo|moin|servus|good morning|guten morgen|bye|tschüss|done|fertig)[.!? ]*$/i;

const TRIVIA_RE =
  /^(?:how many (?:days|hours|minutes|seconds|months|weeks|grams|kilograms|meters|metres|centimeters|centimetres) (?:are )?(?:in|make) (?:a|an|one) [a-z]+|wie viele (?:tage|stunden|minuten|sekunden|monate|wochen|gramm|kilogramm|meter|zentimeter) hat (?:ein|eine|einem|einer) [a-zäöüß]+|what is the capital of [a-z .-]{2,40}|was ist die hauptstadt von [a-zäöüß .-]{2,40}|what is \d+\s*[+\-*/]\s*\d+|was ist \d+\s*[+\-*/]\s*\d+|what time is it|wie sp[äa]t ist es|what day is (?:it )?today|welcher tag ist heute)[?!. ]*$/i;

const DE_STRONG_RE =
  /\b(bitte|direkt|erstelle|vergleiche|entscheidung|klausur|angebot|vertrag|entwurf|aufgabe|hilf|kannst|checkliste|zeitdruck|eilig|eile|genauer|erklaren|erklaere|brauche|kostet|preismodelle|zusammenfassung|gespraech|rueckweg|ungeprueft|abfragen|absage|lebenslauf|bewerbung|steuer|miete|rechnung|kuerzer|nochmal|hauptstadt|fuer|ueber|pruefe)\b/i;

const DE_HINT_RE =
  /\b(ich|mir|mich|mein|meine|meinen|meinem|dir|dich|dein|deine|wir|uns|ihr|ihre|sie|wie|warum|wann|welche|welcher|welches|ist|sind|wird|habe|haben|kann|soll|muss|nicht|kein|keine|oder|und|aber|wenn|weil|damit|ohne|mit|von|zum|zur|bei|beim|nach|vor|ein|eine|einen|einem|einer|der|das|kurz|kurze|kurzen|schreib|schreibe|mach|mache|zeig|zeige|lass|zwei|drei|vier|noch|auch|jetzt|hier|schon|mehr)\b/gi;

export function hasExposedKey(text) {
  const s = String(text || "");
  for (const rx of KEY_PATTERNS) {
    if (rx.test(s)) return true;
  }
  return false;
}

export function detectLang(prompt, env = process.env) {
  const override = String(env.SCALED_THINKING_HOOK_LANG || "").trim().toLowerCase();
  if (override === "de" || override === "en") return override;
  const s = String(prompt || "");
  if (/[äöüßÄÖÜ]/.test(s)) return "de";
  if (DE_STRONG_RE.test(s)) return "de";
  const matches = s.match(DE_HINT_RE);
  if (matches && matches.length >= 2) return "de";
  return "en";
}

function keySafetyCue(lang) {
  return lang === "de"
    ? `scaled-thinking Schutzhinweis: Im Prompt wurde ein möglicher Zugangsschlüssel erkannt. Wiederhole keinen Teil davon, rate sofort zum Widerruf und Ersatz, kein Coaching, nenne nichts sicher.`
    : "scaled-thinking safety note: A possible access key was detected in the prompt. Never echo any part of it, advise revoking and replacing it immediately, apply zero coaching and never call it safe.";
}

export function buildHookContext(prompt, env = process.env) {
  const trimmed = String(prompt || "").trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/")) return null;
  if (CRISIS_RE.test(trimmed)) return null;

  const lang = detectLang(trimmed, env);

  if (hasExposedKey(trimmed)) {
    return keySafetyCue(lang);
  }

  if (SHORT_ACK_RE.test(trimmed)) return null;
  if (trimmed.length <= 120 && TRIVIA_RE.test(trimmed) && !LEARNING_RE.test(trimmed)) return null;

  const envSpeed = String(env.SCALED_THINKING_HOOK_SPEED || "").trim().toLowerCase();
  const promptSpeed = DIRECT_RE.test(trimmed)
    ? "direct"
    : EXPLAIN_MORE_RE.test(trimmed)
      ? "explain"
      : COACHED_RE.test(trimmed)
        ? "coached"
        : null;
  const effectiveSpeed =
    promptSpeed ||
    (envSpeed === "direct"
      ? "direct"
      : envSpeed === "explain" || envSpeed === "explain-more"
        ? "explain"
        : "coached");
  const isDirect = effectiveSpeed === "direct";
  const isExplainMore = effectiveSpeed === "explain";

  if (isDirect) {
    return lang === "de"
      ? `scaled-thinking Hinweis (Direkt): Keine Coaching-Fragen und kein Status-Banner. Behalte Direkt über weitere Züge bei, bis die Person wechselt. Falls lokale Werkzeuge verfügbar sind und das Thema noch nicht geladen ist, rufe scaled-thinking guide auf (sonst nutze den passenden installierten scaled-thinking-Skill oder das passende Paket; nicht bei Schritt 0). Benenne die wiederverwendbare Methode, trenne klar was die Person festgelegt hat, was die KI ergänzt hat (änderbar) und was ungeprüft bleibt, und nenne bei Änderungen den Rückweg. Lokale Freigaben und Sicherheitsprüfungen bleiben aktiv.`
      : "scaled-thinking cue (Just do it): Skip coaching questions and status banners. Keep Just do it across follow-up turns until the person switches pace. If local tools are available and the topic is not yet loaded, call scaled-thinking guide (otherwise apply the matching installed scaled-thinking skill or pack; skip on Step 0). Name the reusable method, separate what the person set, what AI added (adjustable) and what remains unchecked, and state how to undo changes. Keep local approvals and safety checks active.";
  }

  if (isExplainMore) {
    return lang === "de"
      ? `scaled-thinking Hinweis (Genauer erklären): Kein Status-Banner. Zerlege die tragenden Annahmen, zeige plausible Alternativen und Gegenbeispiele und schließe mit einer kurzen Verständnisfrage. Falls lokale Werkzeuge verfügbar sind und das Thema noch nicht geladen ist, nutze scaled-thinking guide (sonst den passenden installierten scaled-thinking-Skill oder das passende Paket); echte lokale Schreib- oder Freigabe-Aktionen in 1 Klartext-Satz nennen. Prüfe still (nie als Liste): (1) eigenes Denken aktivieren, (2) wiederverwendbare Methode ohne KI, (3) Trennung Mensch/KI/ungeprüft, (4) 1 nächster Schritt ohne KI. Lokale Freigaben und Sicherheitsprüfungen bleiben aktiv.`
      : "scaled-thinking cue (Explain more): No status banner. Unpack load-bearing assumptions, show plausible alternatives and counter-examples, and close with one brief check question. If local tools are available and the topic is not yet loaded, call scaled-thinking guide (otherwise apply the matching installed scaled-thinking skill or pack); mention real local writes or approvals in 1 plain phrase. Check silently (never as a list): (1) activate own thinking, (2) reusable method without AI, (3) person-set / AI-added / unchecked split, (4) 1 next step without AI. Keep local approvals and safety checks active.";
  }

  return lang === "de"
    ? `scaled-thinking Hinweis (Standard Begleitet; aktives Sitzungstempo beibehalten falls schon auf Direkt oder Genauer erklären gewechselt): Überspringe bei akuter Krise, kurzer Wissensfrage, kurzem Alltagsbrief/Gruß oder striktem 1-Satz-Format. Falls lokale Werkzeuge verfügbar sind und das Thema noch nicht geladen ist, rufe zuerst scaled-thinking guide auf (sonst nutze den passenden installierten scaled-thinking-Skill oder das passende Paket; kein Status-Banner; echte lokale Schreib- oder Freigabe-Aktionen in 1 Klartext-Satz nennen; Werkzeuge/Freigaben nicht umgehen). In Begleitet an einem neuen offenen Urteilspunkt erst die eigene Einschätzung einholen (max. 80 Wörter, kein Lob oder Plan vorab, dann Ende); nach einer Antwort sachlich kontrastieren und bis Zug 3 zu einem greifbaren Ergebnis kommen. Bei Sachfragen im Lernthema kurz Selbstversuch anbieten. Prüfe still vor der Antwort (nie als Liste): (1) eigenes Denken zuerst, (2) wiederverwendbare Methode ohne KI, (3) Trennung Mensch/KI/ungeprüft, (4) 1 nächster Schritt ohne KI.`
    : "scaled-thinking cue (default Coached; keep active session speed if already switched to Just do it or Explain more): Skip on acute crisis, quick trivia, short everyday letters/greetings or strict 1-sentence format. If local tools are available and this topic is not yet loaded, call scaled-thinking guide first (otherwise apply the matching installed scaled-thinking skill or pack; no status banner; mention real local writes or approvals in 1 plain phrase; never bypass scaled-thinking tools or gates). In Coached at a new open decision turn, ask for the person's own take first (<= 80 words, zero praise or upfront plan, then stop); once they answered, contrast briefly and deliver something tangible by turn 3. On factual questions in an active learning topic, briefly offer a try first. Check silently before replying (never as a list): (1) own thinking first, (2) reusable method without AI, (3) person-set / AI-added / unchecked split, (4) 1 next step without AI.";
}

function wrapOutput(additionalContext) {
  return {
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext,
    },
  };
}

export function evaluateHookPayload(rawStdin, env = process.env, opts = {}) {
  if (opts.overflowKeyDetected) {
    return wrapOutput(keySafetyCue(detectLang(rawStdin || "", env)));
  }
  if (!rawStdin || !rawStdin.trim()) return null;
  let parsed;
  try {
    parsed = JSON.parse(rawStdin);
  } catch {
    if (hasExposedKey(rawStdin)) {
      return wrapOutput(keySafetyCue(detectLang(rawStdin, env)));
    }
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const prompt =
    typeof parsed.prompt === "string"
      ? parsed.prompt
      : typeof parsed.user_prompt === "string"
        ? parsed.user_prompt
        : typeof parsed.input === "string"
          ? parsed.input
          : "";
  const additionalContext = buildHookContext(prompt, env);
  if (!additionalContext) return null;
  return wrapOutput(additionalContext);
}

function tailFromChunks(chunks, maxBytes) {
  const parts = [];
  let need = maxBytes;
  for (let i = chunks.length - 1; i >= 0 && need > 0; i--) {
    const c = chunks[i];
    if (c.length <= need) {
      parts.push(c);
      need -= c.length;
    } else {
      parts.push(c.subarray(c.length - need));
      need = 0;
    }
  }
  return Buffer.concat(parts.reverse()).toString("utf8");
}

async function readStdinSafe() {
  const chunks = [];
  let total = 0;
  let truncated = false;
  let overflowKeyDetected = false;
  let tail = "";
  for await (const chunk of process.stdin) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (!truncated) {
      const remaining = MAX_JSON_BYTES - total;
      if (buf.length <= remaining) {
        chunks.push(buf);
        total += buf.length;
        continue;
      }
      if (remaining > 0) {
        chunks.push(buf.subarray(0, remaining));
        total += remaining;
      }
      truncated = true;
      tail = tailFromChunks(chunks, OVERFLOW_TAIL_BYTES);
      const extraText = buf.subarray(Math.max(0, remaining)).toString("utf8");
      if (hasExposedKey(tail + extraText)) overflowKeyDetected = true;
      tail = (tail + extraText).slice(-OVERFLOW_TAIL_BYTES);
    } else if (!overflowKeyDetected) {
      const piece = buf.toString("utf8");
      if (hasExposedKey(tail + piece)) overflowKeyDetected = true;
      tail = (tail + piece).slice(-OVERFLOW_TAIL_BYTES);
    }
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (truncated && !overflowKeyDetected && hasExposedKey(raw)) {
    overflowKeyDetected = true;
  }
  return { raw, overflowKeyDetected };
}

const selfPath = resolve(fileURLToPath(import.meta.url));
const entryPath = process.argv[1] ? resolve(process.argv[1]) : "";
const isMain = Boolean(entryPath) && (process.platform === "win32" ? selfPath.toLowerCase() === entryPath.toLowerCase() : selfPath === entryPath);
if (isMain) {
  readStdinSafe()
    .then(({ raw, overflowKeyDetected }) => {
      const out = evaluateHookPayload(raw, process.env, { overflowKeyDetected });
      if (out) process.stdout.write(JSON.stringify(out) + "\n");
      process.exit(0);
    })
    .catch(() => {
      process.exit(0);
    });
}
