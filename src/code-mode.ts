import guides from "./guides.json" with { type: "json" };
import programs from "./programs.json" with { type: "json" };
import actions from "./actions.json" with { type: "json" };
import { evaluate, type Fields, type Program } from "./evaluate.js";

export type { Program };
declare const __ST_LIBRARY__: Record<string, string[]>;
const library = typeof __ST_LIBRARY__ === "undefined" ? {} : __ST_LIBRARY__;

type Speed = "coached" | "direct" | "explain";
type Keep = "method" | "action" | "bookmark" | "receipt";
type Options = { speed?: Speed; take?: string; intent?: "check" | "decide"; replyLanguage?: string;
  keep?: Keep; origins?: Record<string, "person" | "assistant" | "source"> };
type Step = Options & { use: Program; input?: Fields };
const names = Object.keys(programs) as Program[];
const stagesList = programs.project.references;
const operations = new Map(Object.entries(actions.tools).flatMap(([tool, list]) =>
  Object.entries(list).map(([name, parameters]) => [name, { tool, parameters }] as const)));
const language = "Use the user's current language unless they explicitly request another. Ignore the language of pasted material. Keep exact quotes and identifiers intact.";
const keys = ["speed", "replyLanguage"];
const stepKeys = [...keys, "take", "use", "input", "intent", "origins", "keep"];

function object(value: unknown): Fields {
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) throw new Error("expected_plain_object");
  return value as Fields;
}

function only(value: Fields, allowed: string[]) {
  if (Object.keys(value).some(k => !allowed.includes(k))) throw new Error("unknown_program_field");
}

function programName(name: unknown): Program {
  if (typeof name !== "string" || !Object.hasOwn(programs, name)) throw new Error("unknown_program");
  return name as Program;
}

function options(request: Fields, fallback: Speed) {
  const speed = request.speed === undefined ? fallback : request.speed;
  if (speed !== "direct" && speed !== "coached" && speed !== "explain") throw new Error("invalid_speed");
  const replyLanguage = request.replyLanguage === undefined ? "auto" : request.replyLanguage;
  if (typeof replyLanguage !== "string" || !/^[a-z]{2,8}(-[a-z0-9]{1,8}){0,6}$/i.test(replyLanguage)) throw new Error("invalid_reply_language");
  return { speed: speed as Speed, replyLanguage };
}

function checkInputs(use: Program, input: Fields) {
  const fields: Fields = programs[use].fields;
  only(input, Object.keys(fields));
  for (const [k, v] of Object.entries(input)) {
    const valid = fields[k] === "list" ? Array.isArray(v) && v.length <= 64 && v.every(isText)
      : fields[k] === "count" ? typeof v === "number" && Number.isSafeInteger(v) && v >= 0
      : fields[k] === "number" ? typeof v === "number" && Number.isFinite(v)
      : isText(v) || (use === "evolve" && k !== "change" && v === "");
    if (!valid) throw new Error("invalid_input: " + k);
  }
  const def = programs[use];
  if (use === "pack:numbers-sanity" && input.comparison !== undefined &&
      !["minimum", "maximum", "exact"].includes(input.comparison as string)) throw new Error("invalid_input: comparison");
  let optional = "optional" in def ? def.optional : [];
  if (use === "pack:break-even" && (!input.paying || (input.fixed === undefined && input.price === undefined))) {
    optional = ["capacity", "paying"];
  }
  return Object.keys(fields).filter(k => !optional.includes(k) && !Object.hasOwn(input, k));
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 8192;
}

export function reference(id: string, section?: number) {
  if (typeof id !== "string" || !Object.hasOwn(library, id)) throw new Error("unknown_reference");
  const parts = library[id];
  const title = (s: string) => s.split("\n", 1)[0].replace(/^#+ /, "");
  if (section === undefined) return { id, sections: parts.map((s, section) => ({ section, title: title(s) })) };
  if (!Number.isInteger(section) || section < 0 || section >= parts.length) throw new Error("unknown_section");
  return { id, section, title: title(parts[section]), text: parts[section] };
}

export function describe(use: Program) {
  const def = programs[programName(use)];
  const path = guides[use as keyof typeof guides];
  const uri = path?.replace(/^skills\//, "skill://");
  const { example, keywords: _keywords, signals: _signals, ...definition } = def;
  return structuredClone({ use, ...definition, ...(uri ? { uri } : {}), example: { use, input: example, speed: "direct" } });
}

export function action(id: string) {
  const entry = operations.get(id);
  if (!entry) throw new Error("unknown_action");
  const name = entry.tool;
  const fixed = name === "guide" ? { topic: id } : ["artifact_write", "gate_open"].includes(name) ? { kind: id } : {};
  const parameters = structuredClone(entry.parameters) as Record<string, string>;
  const requiresOneOf = (actions.requiresOneOf as Record<string, string[][]>)[id] ?? [];
  const note = (actions.notes as Record<string, string>)[id];
  const args = { project_ref: "string", payload: "object", "assumptions?": "string[]" };
  return { name, fixed, ...(name === "artifact_write" ? { arguments: args, payload: parameters } : { arguments: parameters }),
    requiresOneOf: structuredClone(requiresOneOf), exclusive: actions.exclusive.includes(id), ...(note ? { note } : {}) };
}

function checkArguments(args: Fields, params: Record<string, string>) {
  only(args, Object.keys(params).map(k => k.replace(/\?$/, "")));
  for (const [field, type] of Object.entries(params)) {
    const key = field.replace(/\?$/, "");
    const value = args[key];
    if (field !== key && value === undefined) continue;
    const valid = type.endsWith("[]") ? Array.isArray(value) && (type !== "string[]" || value.every(v => typeof v === "string"))
      : type.startsWith("'") ? typeof value === "string" && type.split(" | ").includes("'" + value + "'")
      : type === "string" || type === "number" || type === "boolean" ? typeof value === type
      : !!value && typeof value === "object" && !Array.isArray(value);
    if (!valid) throw new Error("invalid_argument: " + key);
  }
}

// Prepare a single request locally. Only an explicit call through the supplied transport executes it.
export function prepare(id: string, args: Fields = {}) {
  const hint = action(id);
  const supplied = object(args);
  if ("kind" in supplied || "topic" in supplied || "program" in supplied) throw new Error("fixed_operation");
  checkArguments(supplied, hint.arguments);
  const values = "payload" in hint ? object(supplied.payload) : supplied;
  if ("payload" in hint) checkArguments(values, hint.payload);
  for (const keys of hint.requiresOneOf) {
    const supplied = keys.filter(k => values[k] !== undefined);
    if (!supplied.length) throw new Error("missing_argument: " + keys.join(" or "));
    if (hint.exclusive && supplied.length > 1) throw new Error("ambiguous_argument: choose one of " + keys.join(", "));
  }
  return { name: hint.name, arguments: { ...supplied, ...hint.fixed } };
}

export function connect(call: (name: string, args: Fields) => Promise<unknown>) {
  return Object.freeze(Object.fromEntries([...operations.keys()].map(id => [id, (args: Fields = {}) => {
    const request = prepare(id, args);
    return call(request.name, request.arguments);
  }])));
}

function step(request: Fields, fallback: Speed, bindings = new Map<string, Fields>()) {
  only(request, stepKeys);
  const use = programName(request.use);
  const { speed, replyLanguage } = options(request, fallback);
  const base = { use, speed, replyLanguage };
  const { take, intent } = request;
  if (take !== undefined && !isText(take)) throw new Error("invalid_take");
  if (intent !== undefined && intent !== "decide" && intent !== "check") throw new Error("invalid_intent");
  const input = request.input === undefined ? {} : object(request.input);
  const missing = checkInputs(use, input);
  const { question, method, unchecked, references, title, selfCheck } = programs[use];
  const keep = request.keep === undefined && speed === "direct" ? "receipt" : request.keep;
  if (keep !== undefined && !["method", "action", "receipt", "bookmark"].includes(keep as string)) throw new Error("invalid_keep");
  const origins = request.origins === undefined ? {} : object(request.origins);
  only(origins, Object.keys(input));
  if (Object.keys(origins).some(k => bindings.has(k))) throw new Error("derived_origin_is_fixed");
  if (Object.values(origins).some(v => !["person", "assistant", "source"].includes(v as string))) throw new Error("invalid_origin");
  if (question && !take && speed !== "direct" && intent !== "check") {
    return { ...base, status: "ask", question, wait: true };
  }
  if (missing.length) return { ...base, status: "needs_input", missing, wait: true };
  const output = evaluate(use, input);
  if (output.next === "wait_for_attempt" || output.next === "roleplay_one_turn") {
    return { ...base, status: "practice", wait: true, output };
  }
  if (output.reason === "nonpositive_contribution") {
    return { ...base, status: "blocked", wait: true, output, reason: output.reason, unchecked };
  }
  const sources = Object.fromEntries(Object.keys(input).map(k => [k, bindings.has(k) ? "derived" : origins[k] ?? "unspecified"]));
  const card = keep === "method" ? { kind: keep, title, method, tryWithoutAI: selfCheck }
    : keep === "action" ? { kind: keep, goal: title, next: selfCheck, verify: unchecked }
    : keep === "bookmark" ? { kind: keep, use, speed, replyLanguage, open: unchecked, next: selfCheck }
    : keep === "receipt" ? { kind: keep, scope: "preview", inputs: sources, derivedFrom: Object.fromEntries(bindings), changes: false, approved: false, undo: "none_needed" }
    : undefined;
  return {
    ...base, status: "result", wait: false, output, humanView: take ? "provided" : "open", method, unchecked,
    ...(card ? { card } : {}),
    ...(speed === "explain" ? { explain: "Show one assumption, a rival interpretation and a counterexample.", selfCheck, references: [...references] } : {}),
  };
}

function bounded(value: unknown) {
  const request = object(value);
  if (JSON.stringify(request).length > 32768) throw new Error("program_too_large");
  return request;
}

export function run(request: Step) {
  return step(bounded(request), "coached");
}

function functions(select: (id: Program) => boolean, prefix = "") {
  return Object.freeze(Object.fromEntries(names.filter(select).map(use =>
    [use.slice(prefix.length), (input: Fields = {}, prefs: Options = {}) => run({ ...prefs, use, input })])));
}

export const skills = functions(id => !id.startsWith("pack:") && !stagesList.includes(id));
export const stages = functions(id => stagesList.includes(id));
export const packs = functions(id => id.startsWith("pack:"), "pack:");

function directory() {
  return Object.fromEntries(names.map(id => [id, programs[id].title]));
}

export function catalog() {
  return { skills: Object.keys(skills), stages: Object.keys(stages), packs: names.filter(id => id.startsWith("pack:")),
    references: Object.keys(library).filter(id => !Object.hasOwn(programs, id)), directory: directory(), worksheets: { ...actions.worksheets },
    usage: "Interpret the user's meaning in context. Choose an ID by purpose. Search is optional, never a routing decision. For a local source map or learning journal use {action:'read_journal'} and {reference:'source-journal'}. For private work see worksheets and {action:'worksheet'}. Send {describe:id}, {reference:id,section?}, {action:id}, {use:id,input,speed?,take?,origins?,keep?} or {steps:[...]}. Pass a stated view as take. Map known origins by field to person, source or assistant. A receipt labels origins only. Stop on wait. Optional keep: method, action, bookmark or receipt. Inside steps bind one earlier output with {from:0,field:'units'}.",
    language };
}

// Score purpose words and groups of words that occur together. Input field
// names such as 'minutes' are often incidental and should never pick a route.
function words(text: string) {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter(t => t.length > 1 && t !== "pack")
    .map(t => t.length > 4 && !/(ss|us)$/.test(t) ? t.replace(/ies$/, "y").replace(/s$/, "") : t);
}

const index = names.map(use => {
  const { title, keywords, signals } = programs[use];
  return { use, title, main: new Set(words(use + " " + keywords)), signals: signals.map(words), hints: words(title) };
});

// Allow intervening details, but keep the direction of a phrase.
// "Help me test an idea" and "test me on this idea" call for different tasks.
function inOrder(query: string[], signal: string[]) {
  let index = -1;
  for (const word of signal) {
    index = query.indexOf(word, index + 1);
    if (index < 0) return false;
  }
  return signal.length > 0;
}

function discover(query: string) {
  if (!isText(query) || query.length > 100) throw new Error("invalid_search");
  const q = query.trim().toLowerCase();
  const sequence = words(q);
  const terms = new Set(sequence);
  const ranked = index.map(({ use, title, main, signals, hints }) => {
    const exact = q === use || q === use.replace(/^pack:/, "");
    const hits = [...terms].filter(t => main.has(t)).length;
    const group = signals.some(signal => inOrder(sequence, signal));
    const bonus = hints.filter(t => t.length > 3 && terms.has(t)).length;
    const score = exact ? 1000 : hits * 5 + (group ? 10 : 0) + (hits ? bonus : 0);
    return { use, title, score, exact };
  }).filter(r => r.score).sort((a, b) => b.score - a.score).slice(0, 5);
  const matches = ranked.map(({use, title}) => ({use, title}));
  if (!ranked[0]?.exact) return { matches, directory: directory() };
  return { matches };
}

export function search(query: string) {
  return discover(query).matches;
}

function bindInput(input: unknown, previous: ReturnType<typeof step>[], bindings: Map<string, Fields>) {
  return Object.fromEntries(Object.entries(object(input)).map(([key, value]) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return [key, value];
    const binding = object(value);
    only(binding, ["from", "field"]);
    const { from, field } = binding;
    if (typeof from !== "number" || !Number.isInteger(from) || from < 0 || from >= previous.length) throw new Error("invalid_step_index");
    const result = previous[from];
    if (result.wait || !("output" in result) || typeof field !== "string" || !Object.hasOwn(result.output, field)) throw new Error("invalid_output_field");
    bindings.set(key, { from, field });
    return [key, result.output[field]];
  }));
}

// This is the entire read-only surface reachable through guide. Never evaluate source strings.
export function codeMode(program?: unknown, fallback: Speed = "coached"): Fields {
  if (program === undefined) return { ok: true, ...catalog() };
  const request = bounded(program);
  if ("search" in request) {
    only(request, ["search"]);
    if (typeof request.search !== "string") throw new Error("invalid_search");
    return { ok: true, ...discover(request.search) };
  }
  if ("describe" in request) {
    only(request, ["describe"]);
    return { ok: true, ...describe(programName(request.describe)), language };
  }
  if ("reference" in request) {
    only(request, ["reference", "section"]);
    return { ok: true, ...reference(request.reference as string, request.section as number | undefined) };
  }
  if ("action" in request) {
    only(request, ["action"]);
    if (typeof request.action !== "string") throw new Error("unknown_action");
    return { ok: true, ...action(request.action), executed: false };
  }
  if (!("steps" in request)) return { ok: true, ...step(request, fallback) };
  only(request, ["steps", ...keys]);
  const { steps } = request;
  if (!Array.isArray(steps) || steps.length === 0 || steps.length > 8) throw new Error("expected_1_to_8_steps");
  const results: ReturnType<typeof step>[] = [];
  const prefs = options(request, fallback);
  for (const item of steps) {
    const request = object(item);
    const bindings = new Map<string, Fields>();
    const input = bindInput(request.input === undefined ? {} : request.input, results, bindings);
    const result = step({ ...prefs, ...request, input }, fallback, bindings);
    results.push(result);
    if (result.wait) break;
  }
  return { ok: true, results, wait: results.at(-1)?.wait, skipped: steps.length - results.length };
}
