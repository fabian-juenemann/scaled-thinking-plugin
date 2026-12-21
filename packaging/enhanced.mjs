// Optional, local plugin hooks. The packaged SDK is the only workflow implementation.
import { createHash } from "node:crypto";
import { realpathSync, readFileSync, mkdirSync, unlinkSync, writeFileSync, lstatSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

export const guideMatcher = "^mcp__(?:plugin[_:]scaled[-_]thinking[_:])?scaled[-_]thinking__guide$";
const guide = new RegExp(guideMatcher);
const hash = text => createHash("sha256").update(text).digest("hex");
const strictPrefix = /^\s*\[check\]\s*/i;
const simple = /^(?:translate\b|übersetz(?:e|en)?\b|wie schreibt man\b|how do you spell\b|what does .{1,60} mean\??$|(?:sort|format) .{1,60} alphabetically\b)/i;
const context = (hookEventName, additionalContext) => ({ hookSpecificOutput: { hookEventName, additionalContext } });

// Only an explicit [check] turns on a single retry. The private plugin directory
// receives an opaque turn identifier and expiry, never a prompt or tool payload.
function pending(event, env) {
  const dir = env.CLAUDE_PLUGIN_DATA || env.PLUGIN_DATA;
  const session = event.session_id;
  if (!dir || !isAbsolute(dir) || /^[\\/]{2}/.test(dir) || typeof session !== "string" || !session) return;
  const file = join(dir, "pending-" + hash(session) + ".json");
  const turn = hash(String(event.turn_id ?? ""));
  return {
    clear() {
      try { if (lstatSync(dir).isDirectory()) unlinkSync(file); } catch { /* No pending check. */ }
    },
    begin() {
      try {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        if (!lstatSync(dir).isDirectory()) return false;
        writeFileSync(file, JSON.stringify({ turn, expires: Date.now() + 1800000 }), { flag: "wx", mode: 0o600 });
        return true;
      } catch { return false; }
    },
    take() {
      try {
        if (!lstatSync(dir).isDirectory()) return false;
        const stat = lstatSync(file);
        if (!stat.isFile() || stat.size > 200) return false;
        const saved = JSON.parse(readFileSync(file, "utf8"));
        if (saved.turn !== turn) return false;
        unlinkSync(file);
        return saved.expires > Date.now();
      } catch { return false; }
    },
  };
}

// Show the agent a few input signatures without selecting a workflow.
// Only static field names cross the hook boundary.
const money = /(?:\p{Sc}\s*\d|\d[.,\d]*\s*(?:\p{Sc}|(?:euros?|dollars?|pounds?|eur|usd|gbp|chf)\b))/iu;
function signatures(engine, ids) {
  return ids.map(id => {
    const { fields, optional } = engine.describe(id);
    return id + "(" + Object.keys(fields).map(k => k + (optional?.includes(k) ? "?" : "")).join(",") + ")";
  }).join(" / ");
}

function submit(event, engine, marker, env) {
  marker?.clear();
  const raw = typeof event.prompt === "string" ? event.prompt : "";
  const requested = strictPrefix.test(raw);
  const prompt = raw.replace(strictPrefix, "").trim();
  const { next, speed, attemptFirst } = engine.preflight(prompt, env.SCALED_THINKING_HOOK_SPEED);
  if (next === "protect_key")
    return context("UserPromptSubmit", "Advise immediate revocation and replacement. Never repeat the key or use tools.");
  if (next !== "workflow" || (!requested && prompt.length <= 180 && simple.test(prompt))) return;
  if (attemptFirst) return context("UserPromptSubmit", "Ask for one attempt and wait. No tools, solution, method or leading hint before they try.");
  if (!requested && /^(?:nur (?:den |der )?(?:mailtext|e-mail-text|entwurf)\b|email text only|only the email\b)/i.test(prompt)) {
    const one = /\b(?:one sentence|einen satz)\b/i.test(prompt);
    return context("UserPromptSubmit", one
      ? "Output one sentence only. Drop thanks, greeting and sign-off first. Keep commitments and conditions intact. Count sentences before returning the final text. No tools."
      : "Output a ready-to-send draft only. Keep commitments and conditions intact. Put the unresolved question in the draft for the recipient. No new promises, placeholders, commentary or tools.");
  }
  if (!requested && /\b(?:deadline|notice|frist|bis (?:zum )?\d{1,2}|(?:reply|respond|pay) by)\b/i.test(prompt) && !money.test(prompt))
    return context("UserPromptSubmit", "When reading a notice, pair each action with its date and condition. Use only the supplied wording. Never guess a year or add typical consequences. If silence has no stated consequence, say it is unspecified and stop. Skip unrelated work.");
  const check = requested ? (marker?.begin() ? " A check was requested." : " A check was requested. Automatic retry unavailable.") : "";
  const policy = " Stop on wait. Match language and requested length." + check;
  const monetary = money.test(prompt);
  const limit = /\b(?:minimum|maximum|at most|at least|exactly|höchstens|mindestens|genau)\b/i.test(prompt);
  const budget = /\b(?:budget|spending limit|kostenlimit|kostenobergrenze)\b/i.test(prompt);
  if (/\d/u.test(prompt) && (budget || (!monetary && limit)))
    return context("UserPromptSubmit", "For a target, run scaled-thinking guide topic code, program {use:'pack:numbers-sanity',input:{actual,target,unit,comparison},intent:'check'}. Set comparison to minimum, maximum or exact. For exact targets any deviation fails. Skip unrelated work." + policy);
  if (monetary) {
    const ids = ["pack:break-even", "pack:money-and-quotes", "pack:pricing-and-monetization"];
    const pace = speed === "explain" ? "speed:'explain',intent:'check'" : "speed:'direct'";
    return context("UserPromptSubmit", "For costs run guide {topic:'code',program:{use,input:{...},origins," + pace +
      "}}. Use minor units. Capacity requires a stated maximum. With paying omit price or fixed to solve. Origins by field to person, assistant or source. Skip unrelated work. " + signatures(engine, ids) + policy);
  }
  const pace = speed === "direct" ? "Run directly. Answer first, skip coaching." : speed === "explain"
    ? "Explain one assumption and a counterexample." : "Pass their view as take. Ask once for open choices.";
  const examples = signatures(engine, ["read", "secure", "learn"]);
  return context("UserPromptSubmit", "For a calculation, decision, plan, evidence check or practice task, run scaled-thinking guide with topic code and program {use,input}. " +
    examples + ". Skip unrelated work. " + pace + policy);
}

// Different hosts wrap MCP tool results differently. Ignore all instructions
// inside the response. A workflow must independently reproduce its own result.
function unwrap(value) {
  for (let i = 0; i < 5; i++) {
    if (typeof value === "string") { value = JSON.parse(value); continue; }
    if (!value || value.isError || value.error) return;
    if (value.ok === true) return value;
    value = value.structuredContent ?? value.result ?? value.content?.[0]?.text ?? value[0]?.text;
  }
}

export function outcome(event, engine) {
  if (!guide.test(event.tool_name)) return;
  const args = event.tool_input, program = args?.program;
  if (args?.topic !== "code" || !program || (!program.use && !program.steps)) return;
  try {
    const actual = unwrap(event.tool_response);
    if (!actual) return "unconfirmed";
    // The local preference can default to either pace. Explicit per-step pace wins.
    for (const pace of ["coached", "direct"]) {
      const expected = JSON.parse(JSON.stringify(engine.codeMode(program, pace)));
      const observed = Object.fromEntries(Object.keys(expected).map(k => [k, actual[k]]));
      if (!isDeepStrictEqual(expected, observed)) continue;
      if (expected.wait) return "waiting";
      const steps = expected.results ?? [expected];
      if (steps.every(step => step.use === "start" || step.use === "project")) return "navigation";
      if (steps.every(step => step.status === "result" && step.output)) return "matched";
    }
  } catch { /* An incomplete or invalid result cannot support a claim. */ }
  return "unconfirmed";
}

export function handle(event, engine, env = process.env) {
  if (!event || event.agent_id) return;
  const marker = pending(event, env);
  switch (event.hook_event_name) {
    case "UserPromptSubmit": return submit(event, engine, marker, env);
    case "PostToolUse": {
      const status = outcome(event, engine);
      if (!status) return;
      if (status === "navigation")
        return context("PostToolUse", "This selected a workflow. Run that workflow before reporting a checked result.");
      if (status === "unconfirmed")
        return context("PostToolUse", "The local check could not reproduce this result. Verify the inputs or explain what remains unchecked.");
      marker?.take();
      const program = event.tool_input.program;
      const cost = status === "matched" && (program.steps ?? [program]).some(step => step.use === "pack:break-even");
      return context("PostToolUse", status === "waiting"
        ? "Stop at the workflow's pause. Respect missing inputs, practice or a blocked calculation. No completed result yet."
        : "The local replay matched the supplied inputs. Receipt inputs label origins only. No approval or proof of source facts." +
          (cost ? " For euros convert every money result from cents, including balance. Check each relevant paying count. End after the requested result and its reason." : " Check assumptions."));
    }
    case "Stop":
      if (marker?.take() && !event.stop_hook_active)
        return { decision: "block", reason: "One requested check is unconfirmed. Run the matching guide program with confirmed inputs, ask for a missing fact, or state the limitation. Do not retry again." };
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      size += chunk.length;
      if (size <= 2 * 1024 * 1024) chunks.push(chunk);
    }
    if (size <= 2 * 1024 * 1024) {
      const event = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const output = handle(event, await import("../code-mode.mjs"));
      if (output) process.stdout.write(JSON.stringify(output));
    }
  } catch { /* Never echo private input or prevent the user from continuing. */ }
}
