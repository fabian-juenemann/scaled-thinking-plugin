#!/usr/bin/env node
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "./bundle.mjs";
import { taskPath } from "./task-skills.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const DIST = join(ROOT, "dist");
mkdirSync(DIST, { recursive: true });

const journalPage = await portablePage("journal");
const toolHashes = {};
const modulesDir = join(ROOT, "modules");
if (existsSync(modulesDir)) {
  const toolsDist = join(DIST, "tools");
  for (const modName of readdirSync(modulesDir).sort()) {
    const entry = join(modulesDir, modName, "cli.ts");
    if (!existsSync(entry)) continue;
    mkdirSync(toolsDist, { recursive: true });
    const out = join(toolsDist, `${modName}.mjs`);
    const metaOut = join(toolsDist, `${modName}.meta.json`);
    const modNodeModules = join(modulesDir, modName, "node_modules");
    const res = await build({
      entryPoints: [entry],
      ...(modName === "read" ? { define: { __ST_JOURNAL__: JSON.stringify(journalPage) } } : {}),
      outfile: out,
      bundle: true,
      format: "esm",
      platform: "node",
      target: "node22",
      loader: { ".toml": "text" },
      nodePaths: existsSync(modNodeModules) ? [modNodeModules] : [],
      metafile: true,
      sourcemap: false,
      logLevel: "warning",
    });
    writeFileSync(metaOut, JSON.stringify(res.metafile, null, 2) + "\n", "utf8");
    const raw = readFileSync(out);
    toolHashes[`${modName}.mjs`] = createHash("sha256").update(raw).digest("hex");
    console.log(`Built tool ${out} (${raw.length} bytes)`);
  }
}

const programs = JSON.parse(readFileSync(join(ROOT, "src/programs.json"), "utf8"));
const actions = JSON.parse(readFileSync(join(ROOT, "src/actions.json"), "utf8"));
// Compile only the canonical English instructions. The standalone SDK has no
// filesystem access and an agent can fetch individual sections by stable ID.
const sources = JSON.parse(readFileSync(join(ROOT, "src/guides.json"), "utf8"));
for (const id of Object.keys(programs)) if (id.startsWith("pack:")) sources[id] = "packs/" + id.slice(5) + "/PACK.md";
const library = Object.fromEntries(Object.entries(sources).map(([id, path]) => {
  const body = readFileSync(join(ROOT, path), "utf8").replace(/\r\n/g, "\n").replace(/^---\n[\s\S]*?\n---\n+/, "");
  const sections = body.trim().split(/\n(?=## )/).map(s => s.trim());
  if (!sections.every(s => /^#{1,2} /.test(s))) throw new Error("Missing section title in " + path);
  return [id, sections];
}));
for (const [id, p] of Object.entries(programs)) {
  for (const key of [id, ...p.references]) if (!Object.hasOwn(library, key)) throw new Error("Unknown reference " + key);
}
const definitions = { __ST_LIBRARY__: JSON.stringify(library) };

// Make a portable page from the same artwork, type and colour rules as local approvals.
// No session URL, remote assets, inline event handlers or dynamic script permission.
async function portablePage(name) {
  const ui = name => readFileSync(join(ROOT, "ui", name), "utf8").replace(/\r\n/g, "\n");
  const asset = name => readFileSync(join(ROOT, "ui", name)).toString("base64");
  const brand = JSON.parse(readFileSync(join(ROOT, "src/brand.json"), "utf8"));
  const css = ui("gate.css").replace(/\/assets\/(BarlowSemiCondensed-\w+\.ttf)/g,
    (_, file) => "data:font/ttf;base64," + asset("fonts/" + file)) + "\n" + ui(name + ".css");
  const { outputFiles } = await build({
    entryPoints: [join(ROOT, "ui", name + ".mjs")], bundle: true, write: false,
    format: "iife", platform: "browser", target: "es2022", minify: true, charset: "utf8",
    define: { __ST_LIBRARY__: "{}" }, logLevel: "warning",
  });
  const js = outputFiles[0].text.trim();
  if (/<\/script/i.test(js) || /<\/style/i.test(css)) throw Error("Invalid page content");
  const hash = data => "'sha256-" + createHash("sha256").update(data).digest("base64") + "'";
  const csp = "default-src 'none'; script-src " + hash(js) + "; style-src " + hash(css) +
    "; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'";
  const page = [
    '<!doctype html>', '<html lang="en" translate="no" data-theme="auto"><head><meta charset="utf-8">',
    '<meta http-equiv="Content-Security-Policy" content="' + csp + '">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="referrer" content="no-referrer"><meta name="google" content="notranslate">',
    '<title>scaled-thinking</title><link rel="icon" href="data:image/svg+xml;base64,' + asset("favicon.svg") + '">',
    '<style>' + css + '</style></head><body><div class="paper">',
    '<noscript>Open this file in a browser with JavaScript enabled.</noscript>',
    '<a class="skip-link" href="#main" id="skip">Skip to ' + name + '</a>',
    '<div class="ink-bar" aria-hidden="true"><span class="i-you"></span><span class="i-agent"></span><span class="i-route"></span></div>',
    '<header class="masthead"><div class="wrap mast-inner"><p class="brand">' + brand.mark + '<span>scaled-thinking</span></p>',
    '<div class="mast-controls prefs" id="prefs"></div></div></header>',
    '<main class="wrap gate-wrap page" id="main" tabindex="-1"></main>',
    '<footer class="footbar"><div class="wrap footbar-inner"><div class="foot-info">',
    '<p class="foot-note" id="boundary"></p>',
    '<p class="foot-brand">' + brand.mark + '<span>' + brand.footer + '</span></p></div>',
    '</div></footer></div>' + (name === 'journal'
      ? '<script id="journal-data" data-revision="__ST_REVISION__" type="application/json">__ST_DATA__</script>'
      : '<div class="oversight"><div class="wrap"><div id="pace"></div>\n<p id="cost"></p><div class="foot-actions" id="controls"></div></div></div>'),
    '<!-- Barlow Semi Condensed\n' + ui("fonts/OFL.txt").replaceAll("--", "- -") + '\n-->',
    '<script type="module">' + js + '</script></body></html>', '',
  ].join("\n");
  return page;
}

const worksheetPage = await portablePage("worksheet");
writeFileSync(join(DIST, "worksheets.html"), worksheetPage);
const worksheetHash = createHash("sha256").update(worksheetPage).digest("hex");

// A standalone deployment. Only the public workflow data goes into this bundle.
const remote = join(DIST, "remote");
mkdirSync(remote, { recursive: true });
const online = await build({
  entryPoints: [join(ROOT, "packaging/remote.mjs")], outfile: join(remote, "worker.mjs"),
  plugins: [{ name: "public-workflows", setup(builder) {
    builder.onLoad({ filter: /[\\/]src[\\/](actions|programs)\.json$/ }, ({ path }) => {
      const data = path.endsWith("actions.json") ? { tools: {} }
        : Object.fromEntries(Object.entries(programs).map(([id, { actions, ...shape }]) => [id, shape]));
      return { contents: JSON.stringify(data), loader: "json" };
    });
  } }],
  bundle: true, format: "esm", platform: "browser", target: "es2022", minifySyntax: true,
  define: { __ST_LIBRARY__: "{}", __ST_SDK__: "true",
    __ST_REMOTE_VERSION__: JSON.stringify(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version) },
  metafile: true, write: false,
});
if (Object.values(online.metafile.outputs).some(output => output.imports.length))
  throw new Error("Remote guide must be self-contained");
writeFileSync(online.outputFiles[0].path, online.outputFiles[0].contents);
copyFileSync(join(ROOT, "packaging/wrangler.json"), join(remote, "wrangler.json"));
console.log("Built remote/worker.mjs (" + online.outputFiles[0].contents.byteLength + " bytes)");

const targets = [
  { sdk: true, out: join(DIST, "code-mode.mjs"), define: { ...definitions, __ST_SDK__: "true" } },
  { entry: join(ROOT, "src", "launcher.ts"), out: join(DIST, "launcher.mjs") },
  { entry: join(ROOT, "src", "server.ts"), out: join(DIST, "server.mjs"), define: { ...definitions, __ST_WORKSHEET_SHA256__: JSON.stringify(worksheetHash), __ST_TOOLS_SHA256__: JSON.stringify(JSON.stringify(toolHashes)) } },
  { entry: join(ROOT, "src", "install", "cli.ts"), out: join(DIST, "install.mjs") },
];

// Keep the installer layout stable. Native plugin clients see six task names.
// The guide and SDK use the same path mapping as the packaged resources.
const clientPaths = Object.fromEntries(Object.entries(sources)
  .filter(([id]) => !id.startsWith("pack:")).map(([id, path]) => [id, taskPath(path)]));
const clientAssets = { name: "task-resources", setup(builder) {
  builder.onLoad({ filter: /[\\/]src[\\/]guides\.json$/ }, () =>
    ({ contents: JSON.stringify(clientPaths), loader: "json" }));
} };
for (const t of targets) {
  const options = {
    ...(t.sdk ? { minifySyntax: true, stdin: {
      contents: 'export * from "./src/code-mode.ts"; export { worksheets } from "./ui/worksheet-calculations.mjs"; export { preflight } from "./examples/competence-hook.mjs";',
      resolveDir: ROOT, sourcefile: "code-mode-entry.mjs",
    } } : { entryPoints: [t.entry] }),
    outfile: t.out,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22",
    ...(t.define ? { define: t.define } : {}),
    sourcemap: false,
    logLevel: "warning",
  };
  await build(options);
  if (t.sdk || t.out === join(DIST, "server.mjs")) {
    const outfile = join(DIST, "task-" + (t.sdk ? "code-mode" : "server") + ".mjs");
    await build({ ...options, plugins: [clientAssets], outfile });
  }
  const bytes = statSync(t.out).size;
  console.log(`Built ${t.out} (${bytes} bytes)`);
}

copyFileSync(join(ROOT, "CODE-MODE.md"), join(DIST, "CODE-MODE.md"));

// The same declarations serve a local editor and an agent importing the portable ESM file.
const typeFor = {
  count: "number", number: "number", text: "string", string: "string", list: "string[]", boolean: "boolean",
  object: "Fields", pairs: "[string, string][]", location: '{literal: boolean; offset: number; meaning: "unchecked"}',
  nullableBoolean: "boolean | null", nullableNumber: "number | null", nullableText: "string | null",
};
const record = (entries) => entries.map(([k, v]) => "  " + JSON.stringify(k) + ": " + v + ";").join("\n");
const signature = part => Object.entries(programs).map(([id, def]) => {
  const fields = Object.entries(def[part]).map(([key, kind]) => {
    if (!Object.hasOwn(typeFor, kind)) throw new Error("Unknown field type in " + id);
    if (id === "pack:numbers-sanity" && key.replace(/\?$/, "") === "comparison")
      return "comparison?: 'minimum' | 'maximum' | 'exact'";
    return key + (part === "fields" && def.optional?.includes(key) ? "?" : "") + ": " + typeFor[kind];
  });
  return [id, "{ " + fields.join("; ") + " }"];
});
const shape = params => Object.keys(params).length === 0 ? "Record<string, never>" : "{ " +
  Object.entries(params).map(([field, type]) => field + ": " + type).join("; ") + " }";
const actionInputs = Object.entries(actions.tools).flatMap(([tool, list]) => Object.entries(list).map(([id, fields]) => {
  let payload = shape(fields);
  for (const group of actions.requiresOneOf[id] ?? []) {
    payload += " & (" + group.map(k => {
      const excluded = actions.exclusive.includes(id) ? group.filter(x => x !== k).map(x => [x + "?", "never"]) : [];
      return shape({ [k]: fields[k + "?"], ...Object.fromEntries(excluded) });
    }).join(" | ") + ")";
  }
  const input = tool === "artifact_write" ? "{project_ref: string; payload: " + payload + "; assumptions?: string[]}" : payload;
  return [id, input];
}));
if (new Set(actionInputs.map(([id]) => id)).size !== actionInputs.length) throw new Error("Duplicate action ID");
const operations = actionInputs.map(([id]) => [id, "(args" + (id === "status" ? "?" : "") + ": ActionInputs[" + JSON.stringify(id) + "]) => Promise<T>"]);
const dts = [
  "type Fields = Record<string, unknown>;",
  "export type Speed = 'coached' | 'direct' | 'explain';",
  "export function preflight(prompt: string, currentSpeed?: Speed): {speed: Speed; replyLanguage: 'auto'; next: 'crisis' | 'protect_key' | 'skip' | 'workflow'; attemptFirst?: true};",
  "type Origin = 'person' | 'assistant' | 'source';",
  "export type Card =",
  "  | {kind: 'method'; title: string; method: string; tryWithoutAI: string}",
  "  | {kind: 'action'; goal: string; next: string; verify: string}",
  "  | {kind: 'bookmark'; use: Program; speed: Speed; replyLanguage: string; open: string; next: string}",
  "  | {kind: 'receipt'; scope: 'preview'; inputs: Record<string, Origin | 'unspecified' | 'derived'>; derivedFrom: Record<string, Binding>; changes: false; approved: false; undo: 'none_needed'};",
  "export type Options = {speed?: Speed; intent?: 'check' | 'decide'; take?: string; replyLanguage?: string; keep?: Card['kind']; origins?: Record<string, Origin>};",
  "export interface Inputs {", record(signature("fields")), "}",
  "export interface Outputs {", record(signature("output")), "}",
  "export type Program = keyof Inputs;",
  "export type Step = {[P in Program]: Options & {use: P; input?: Partial<Inputs[P]>}}[Program];",
  "export type Binding = {from: number; field: string};",
  "export type BatchStep = {[P in Program]: Options & {use: P; input?: {[K in keyof Inputs[P]]?: Inputs[P][K] | Binding}}}[Program];",
  "export type Result<P extends Program = Program> = P extends Program ? {use: P; replyLanguage: string; speed: Speed} & (",
  "  | {status: 'ask'; wait: true; question: string}",
  "  | {status: 'needs_input'; wait: true; missing: string[]}",
  "  | {status: 'practice'; wait: true; output: Outputs[P]}",
  "  | {status: 'blocked'; wait: true; output: Outputs[P]; reason: 'nonpositive_contribution'; unchecked: string}",
  "  | {status: 'result'; wait: false; output: Outputs[P]; method: string; unchecked: string; humanView: 'provided' | 'open'; card?: Card; explain?: string; selfCheck?: string; references?: string[]}) : never;",
  "export function run<P extends Program>(step: Options & {use: P; input?: Partial<Inputs[P]>}): Result<P>;",
  "export type Reference = " + Object.keys(sources).map(id => JSON.stringify(id)).join(" | ") + ";",
  "export type Worksheet = keyof typeof worksheets;",
  "export type Order = { quantity: number; availableMinutes: number; setupMinutes: number; reserveMinutes: number; fastMinutes: number; slowMinutes: number; sampleMinutes?: number };",
  "export type Rule = { scope: string; count: 'registered' | 'paid'; required: number; cases: { registered: number; paid: number; expected: number }[] };",
  "export type Workshop = { scope: string; fixed: number; price: number; variable: number; paid: number; registered: number; seats: number };",
  "type WorkshopResult = { required: number | null; missing: number | null; free: number };",
  "type FullRoom = Readonly<{balance: number; minimumPrice: number; fixedLimit: number | null}> | null;",
  "type AtCapacity = {before: FullRoom; after: FullRoom; recalculated: boolean; flips: boolean | null};",
  "type Changes = Omit<Workshop, 'scope'>;",
  "export const worksheets: Readonly<{",
  "  order(data: Order): {fit: number; remaining: number; sampleSize: number; paceSeconds: number; productiveSeconds: number; limitSeconds: number; earliestSeconds: number; latestSeconds: number; marginSeconds: number; status: 'time_sample' | 'fits' | 'short'; outsideEstimate: boolean; approved: false};",
  "  rule(data: Rule, observation?: {scope: string; registered: number; paid: number}): {gap: number | null; paid: number[]; registered: number[]; matches: Record<Rule['count'], number>; observations: ('matched' | 'different')[]; distinct: boolean; passed: boolean; verified: false; approved: false};",
  "  review(original: Workshop): Readonly<{before: Readonly<WorkshopResult>; compare(changes: Partial<Changes>): {before: Readonly<WorkshopResult>; after: WorkshopResult; changed: (keyof Changes)[]; rerun: ('threshold'|'funding'|'places')[]; reconsider: ('funding'|'places')[]; atCapacity: AtCapacity; approved: false}}>",
  "}>;",
  "export function catalog(): {directory: Record<Program, string>; worksheets: Record<Worksheet, string>; skills: Program[]; stages: Program[]; packs: Program[]; references: Reference[]; usage: string; language: string};",
  "export function reference(id: Reference): {id: Reference; sections: {section: number; title: string}[]};",
  "export function reference(id: Reference, section: number): {id: Reference; section: number; title: string; text: string};",
  "export function search(query: string): {use: Program; title: string}[];",
  "export function describe<P extends Program>(use: P): {use: P; uri?: string; constraints: string; example: {use:P; input:Inputs[P]; speed: 'direct'}; output: Record<string,string>; optional?: string[]; fields: Record<string,string>; title: string; question: string; method: string; unchecked: string; selfCheck: string; actions: Action[]; references: Reference[]};",
  "export interface ActionInputs {", record(actionInputs), "}",
  "export interface LocalActions<T> {", record(operations), "}",
  "export type Action = keyof LocalActions<unknown>;",
  "export function action(id: Action): {name: string; fixed: Fields; payload?: Record<string, string>; arguments: Record<string, string>; requiresOneOf: string[][]; exclusive: boolean; note?: string};",
  "export function prepare<A extends Action>(id: A, args: ActionInputs[A]): {name: string; arguments: Fields};",
  "export function prepare(id: 'status'): {name: 'guide'; arguments: Fields};",
  "export function connect<T>(call: (name: string, args: Fields) => Promise<T>): Readonly<LocalActions<T>>;",
  "type Envelope = {ok: true};",
  "export function codeMode(): Envelope & ReturnType<typeof catalog>;",
  "export function codeMode(program: {search: string}): Envelope & {matches: ReturnType<typeof search>; directory?: Record<Program, string>};",
  "export function codeMode<P extends Program>(program: {describe: P}): Envelope & ReturnType<typeof describe<P>> & {language: string};",
  "export function codeMode(program: {reference: Reference; section: number}): Envelope & ReturnType<typeof reference>;",
  "export function codeMode(program: {reference: Reference}): Envelope & {id: Reference; sections: {section: number; title: string}[]};",
  "export function codeMode(program: {action: Action}): Envelope & ReturnType<typeof action> & {executed: false};",
  "export function codeMode<P extends Program>(program: Options & {use: P; input?: Partial<Inputs[P]>}, fallback?: Speed): Envelope & Result<P>;",
  "export function codeMode(program: {steps: BatchStep[]; speed?: Speed; replyLanguage?: string}, fallback?: Speed): Envelope & {results: Result[]; wait: boolean; skipped: number};",
  "type Workflow<K extends Program> = (input?: Partial<Inputs[K]>, options?: Options) => Result<K>;",
];
for (const group of ["skills", "packs", "stages"]) {
  const keys = Object.keys(programs).filter(id =>
    (id.startsWith("pack:") ? "packs" : programs.project.references.includes(id) ? "stages" : "skills") === group);
  dts.push("export const " + group + ": Readonly<{", record(keys.map(k => [k.replace(/^pack:/, ""), 'Workflow<"' + k + '">'])), "}>;");
}
writeFileSync(join(DIST, "code-mode.d.mts"), dts.join("\n") + "\n", "utf8");
