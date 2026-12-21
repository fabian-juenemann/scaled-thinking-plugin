#!/usr/bin/env node
/**
 * Optional UserPromptSubmit sample hook for scaled-thinking (Claude Code & OpenAI Codex CLI).
 * Runs locally and offline with zero external dependencies, zero network calls and zero file writes.
 * Reads hook JSON from stdin and emits hookSpecificOutput.additionalContext on stdout (exit 0).
 * Stays silent on empty prompts, slash commands, short greetings, quick trivia and acute crisis.
 */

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

// Check the full text for crises and exposed keys first. Quoted documents
// and copied messages do not set the pace of the conversation.
const QUOTED_RE = /"[^"]*"|“[^“”]*”|„[^„“”]*[“”]|«[^«»]*»|‘[^‘’]*’|^>[^\n]*/gm;
const ATTEMPT_FIRST = /\b(?:let me (?:estimate|guess|try|answer|solve it) first|let me first (?:estimate|guess|try|answer)|lass mich (?:zuerst|erst)(?: selbst| selber)? (?:schätzen|raten|antworten|rechnen|versuchen|probieren))\b/i;
const EXCERPT_ONLY = /^(?:gib (?:mir )?nur den (?:\d+\.|\p{L}+en) satz(?: des \p{L}+)?(?: wieder)?|(?:give|quote|return) (?:me )?only the \p{L}+ sentence)[.:? ]*$/iu;
const RUSH = [
  /\bi(?:['’]ve got| have| need) to (?:run(?: now)?(?=\s*(?:$|[.,?!;:]|\u2026))|leave now\b|go now\b)/i,
  /\b(?:i (?:have|have got)|i['’]ve got) only (?:\d+|one|two|three|five|ten) minutes?\b/i,
  /\bich (?:muss (?:gleich|sofort|jetzt) (?:los|weg|raus|zum|zur)|hab(?:e)? nur noch (?:\d+|eine|zwei|drei|fünf|zehn) minuten?)\b/i,
  /\b(?:(?:necesito|tengo que|debo) \p{L}+ (?:ya|ahora)|tengo prisa)\b/iu,
  /\bje (?:dois \p{L}+ (?:tout de suite|maintenant)|suis pressée?)(?!\p{L})/iu,
];

const TIME_EN = /^how many (?:hours|minutes|seconds|days|weeks) (?:are )?in (?:\d+(?:[.,]\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|twelve|half)(?: and a half)? (?:hours?|minutes?|seconds?|days?|weeks?)[?!. ]*$/i;
const TIME_DE = /^wie viele? (?:stunden|minuten|sekunden|tage|wochen) (?:sind|haben|hat) (?:\d+(?:[.,]\d+)?|eine?|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|anderthalb|eineinhalb) (?:stunden?|minuten?|sekunden?|tage?|wochen?)[?!. ]*$/i;

function everydayDraft(text) {
  if (/\b(?:verify|check|calculate|invoice|deadline|contract|notice|sign|approve|pr[üu]f\w*|rechnung|frist|vertrag|kündigung|berechne\w*|freigabe)\b/i.test(text)) return false;
  const message = /\b(?:whatsapp|sms|text (?:my|our)|text message|message to|nachricht)\b/i.test(text);
  const draft = /\b(?:write|draft|compose|text (?:my|our)|schreib\w*|formuliere|(?:ein[en]? )?kurze[nsr]? (?:sms|whatsapp|nachricht) an)\b/i.test(text);
  const short = /\b(?:short|quick|brief|one (?:short )?sentence|kurze[nsr]?|ein(?:en)? (?:kurzen )?satz)\b/i.test(text);
  const edit = /\b(?:shorter|warmer|without|kürzer|lieber|ohne)\b/i.test(text) && /\b(?:just the text|nur (?:der|den) text)\b/i.test(text);
  return (message && draft && short) || edit;
}

export function hasExposedKey(text) {
  const s = String(text || "");
  for (const rx of KEY_PATTERNS) {
    if (rx.test(s)) return true;
  }
  return false;
}

const language = "Reply in the user's current language unless they request another. Ignore the language of pasted material.";
const access = 'Use scaled-thinking guide with topic "code" to compare purposes in the directory, then describe and run a matching workflow. Otherwise use the matching installed scaled-thinking skill or pack. Stop when wait is true.';
const control = "Keep local approvals and safety checks active. Mention real writes or approvals briefly and give an undo step where possible.";
const method = "Name a reusable method. Distinguish the person's view, AI additions and what is unchecked. Give one next step without AI.";

function keySafetyCue() {
  return language + " Possible access key. Never echo or forward it. Advise revoking and replacing it immediately. Use zero coaching and never call it safe.";
}

// This pure function is also exported by the local SDK. Never send the raw
// prompt to a server to decide whether it should have gone there.
const KEY_EVENT_RE = /\b(?:copied|pasted|posted|shared|exposed|leaked|committed)\s+(?:(?:my|our|a|an|the|live|private)\s+){0,3}(?:api key|access key|secret token|password)\b|(?:zugangsschlüssel|api[- ]?schlüssel|passwort).{0,70}\b(?:geteilt|kopiert|eingefügt|veröffentlicht)\b/i;

export function preflight(prompt, currentSpeed = "coached") {
  const text = String(prompt || "").trim();
  const speed = ["coached", "direct", "explain"].includes(currentSpeed) ? currentSpeed : "coached";
  const base = { speed, replyLanguage: "auto" };
  if (CRISIS_RE.test(text)) return { ...base, next: "crisis" };
  if (hasExposedKey(text) || KEY_EVENT_RE.test(text)) return { ...base, next: "protect_key" };
  if (!text || text.startsWith("/") || SHORT_ACK_RE.test(text)) return { ...base, next: "skip" };
  if (text.length <= 200 && !LEARNING_RE.test(text)) {
    const quick = text.length <= 120 && (TRIVIA_RE.test(text) || TIME_EN.test(text) || TIME_DE.test(text));
    if (quick || everydayDraft(text)) return { ...base, next: "skip" };
  }
  const request = text.replace(QUOTED_RE, " ").trim();
  if (EXCERPT_ONLY.test(request)) return { ...base, next: "skip" };
  if (ATTEMPT_FIRST.test(request)) return { ...base, speed: "coached", next: "workflow", attemptFirst: true };
  const direct = /^(?:direkt|direct)\.(?:\s|$)/i.test(request) || DIRECT_RE.test(request) || RUSH.some(pattern => pattern.test(request));
  const pace = direct ? "direct" : EXPLAIN_MORE_RE.test(request) ? "explain" : COACHED_RE.test(request) ? "coached" : speed;
  return { ...base, speed: pace, next: "workflow" };
}

export function buildHookContext(prompt, env = process.env) {
  const configured = String(env.SCALED_THINKING_HOOK_SPEED || "").trim().toLowerCase();
  const { next, speed: effectiveSpeed, attemptFirst } = preflight(prompt, configured === "explain-more" ? "explain" : configured);
  if (next === "protect_key") return keySafetyCue();
  if (next !== "workflow") return null;
  if (attemptFirst) return language + " Invite one estimate or attempt and wait. Withhold the method and answer until the person tries or asks for help.";
  const cue = effectiveSpeed === "direct"
    ? "Just do it. Skip coaching questions. Keep this pace until the user switches."
    : effectiveSpeed === "explain"
      ? "Explain more. Unpack load-bearing assumptions, alternatives and counterexamples. End with one brief check question."
      : "Use default Coached unless the user already changed pace. For an open judgment ask for their take first (<= 80 words, no praise or upfront plan), then stop. Once answered, compare and deliver by turn 3. Offer a try first when studying.";
  const bypass = "Skip on acute crisis, quick trivia, everyday greetings or short letters and strict one-sentence requests.";
  return [language, bypass, cue, access, method, control, "No status banner."].join(" ");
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
    return wrapOutput(keySafetyCue());
  }
  if (!rawStdin || !rawStdin.trim()) return null;
  let parsed;
  try {
    parsed = JSON.parse(rawStdin);
  } catch {
    if (hasExposedKey(rawStdin)) {
      return wrapOutput(keySafetyCue());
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

if (typeof __ST_SDK__ === "undefined") {
  const { resolve } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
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
}
