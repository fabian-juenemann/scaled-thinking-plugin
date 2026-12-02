import { createHash, randomBytes } from "node:crypto";
import { closeSync, createReadStream, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { extname, isAbsolute, join, relative } from "node:path";
import { crc32 } from "node:zlib";
import { Unzip, UnzipInflate } from "fflate";
import { RE2JS } from "re2js";
import { parse } from "smol-toml";
import { getStatePath } from "../../src/store/paths.js";
import { assertNotPrivatePath } from "../../src/store/privacy.js";
import defaultGitleaksToml from "./gitleaks-default.toml";
import defaultPromptGuardToml from "./prompt-guard-default.toml";

type Obj = Record<string, any>;
export interface Allow { and: boolean; target: string; paths: RE2JS[]; regexes: RE2JS[]; stopwords: string[] }
export interface Rule {
  id: string; description: string; rx?: RE2JS; pathRx?: RE2JS; keywords: string[];
  entropy: number; secretGroup: number; multi: boolean; allow: Allow[];
}
export interface Catalog { rules: Rule[]; total: number; global: Allow[] }
export interface ActiveCatalog extends Catalog { source: "bundled" | "imported"; version: string; date_utc: string; sha256: string; stale: boolean }
export interface OsvAdvisory { id: string; s: string; sev: string; r?: Record<string, string>[][]; v?: string[] }
export interface OsvIndex { mal_all: string; advisories: Record<string, OsvAdvisory[]> }
export interface OsvStatus {
  present: boolean; imported_at_utc?: string; stale?: boolean; total_entries?: number;
  active_entries?: number; withdrawn_entries?: number; attribution?: string;
}

const BUNDLED = { version: "v8.30.1", date_utc: "2026-11-25T00:00:00Z" };
const PROMPT_BUNDLED = { version: "cisco-mcp-scanner-38bffe2", date_utc: "2026-11-25T00:00:00Z" };
const GITLEAKS_FILE = "gitleaks-catalog.json";
const OSV_FILE = "osv-npm-catalog.json";
const MAX_ENTRIES = 500_000;
const MAX_UNPACKED = 1024 * 1024 * 1024;
const MAX_ENTRY = 4 * 1024 * 1024;
const MAX_TOML_BYTES = 5 * 1024 * 1024;
const MAX_ZIP_BYTES = 512 * 1024 * 1024;
const MAX_CD_BYTES = 64 * 1024 * 1024;
const MAX_CATALOG_BYTES = 1024 * 1024 * 1024;
const EOCD = Buffer.from([0x50, 0x4b, 0x05, 0x06]);

const sha256 = (data: string | Buffer): string => createHash("sha256").update(data).digest("hex");
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
const isStale = (dateUtc: unknown, days: number): boolean => !(Date.now() - Date.parse(String(dateUtc)) <= days * 86_400_000);
const allowlistsOf = (o: Obj): Obj[] => [...(Array.isArray(o.allowlists) ? o.allowlists : []), ...(o.allowlist ? [o.allowlist] : [])];
// Only these fixed ids may reach the chat; an id from an imported catalog is free text and stays local.
export const BUNDLED_RULE_IDS: ReadonlySet<string> = new Set(((parse(defaultGitleaksToml) as Obj).rules as Obj[]).map((r) => String(r.id)));
export const PROMPT_GUARD_RULE_IDS: ReadonlySet<string> = new Set(((parse(defaultPromptGuardToml) as Obj).rules as Obj[]).map((r) => String(r.id)));

// Exclusive unique temp file, optional last check, then one rename; the temp file never stays behind.
export function writeAtomic(file: string, data: string, check?: () => void): void {
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, data, { encoding: "utf8", flag: "wx" });
    for (let i = 0; ; i++) {
      // The check runs right before every rename attempt, so a target swapped during a retry wait is refused.
      check?.();
      try { renameSync(tmp, file); break; } catch (error) {
        // Windows can refuse a rename for a moment while another process replaces the same file.
        if (i >= 4 || !["EPERM", "EACCES", "EBUSY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      }
    }
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

// Opens a plain file once and checks type, identity and size on the open descriptor, so a swapped file is refused.
export function openChecked(file: string, maxBytes: number, root?: string): { fd: number; size: number } {
  const st = lstatSync(file);
  if (!st.isFile()) throw new Error("invalid_catalog_source");
  if (root !== undefined) {
    const rel = relative(root, realpathSync(file));
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("invalid_catalog_source");
  }
  const fd = openSync(file, "r");
  const fst = fstatSync(fd);
  if (!fst.isFile() || fst.ino !== st.ino || fst.dev !== st.dev || fst.size > maxBytes) {
    closeSync(fd);
    throw new Error(fst.size > maxBytes ? "catalog_too_large" : "invalid_catalog_source");
  }
  return { fd, size: fst.size };
}

export function readChecked(file: string, maxBytes: number, root?: string): Buffer {
  const { fd } = openChecked(file, maxBytes, root);
  try {
    const buf = readFileSync(fd);
    if (buf.length > maxBytes) throw new Error("catalog_too_large");
    return buf;
  } finally { closeSync(fd); }
}

function readJson(file: string): Obj | null {
  try { return JSON.parse(readChecked(file, MAX_CATALOG_BYTES).toString("utf8")) as Obj; } catch { return null; }
}

export function catalogDir(): string {
  const dir = getStatePath("secure-catalogs");
  mkdirSync(dir, { recursive: true });
  return dir;
}

function compileAllow(a: Obj): Allow {
  return {
    and: String(a.condition || "").toUpperCase() === "AND", target: String(a.regexTarget || "secret"),
    paths: strings(a.paths).map((p) => RE2JS.compile(p)), regexes: strings(a.regexes).map((p) => RE2JS.compile(p)),
    stopwords: strings(a.stopwords).map((w) => w.toLowerCase()),
  };
}

export function compileGitleaks(text: string): Catalog {
  const cfg = parse(text) as Obj;
  const lists = allowlistsOf(cfg);
  // Top-level allowlists with targetRules apply only to the named rules, never to the whole scan.
  const global = lists.filter((a) => !strings(a.targetRules).length).map(compileAllow);
  const targeted = lists.filter((a) => strings(a.targetRules).length);
  const raw: Obj[] = Array.isArray(cfg.rules) ? cfg.rules : [];
  const rules: Rule[] = [];
  for (const r of raw) {
    const regex = typeof r.regex === "string" ? r.regex : undefined;
    const path = typeof r.path === "string" ? r.path : undefined;
    if (typeof r.id !== "string" || (!regex && !path)) continue;
    try {
      rules.push({
        id: r.id, description: String(r.description || r.id),
        rx: regex ? RE2JS.compile(regex) : undefined, pathRx: path ? RE2JS.compile(path) : undefined,
        keywords: strings(r.keywords).map((k) => k.toLowerCase()), entropy: Number(r.entropy) || 0, secretGroup: Number(r.secretGroup) || 0,
        multi: !!regex && (regex.includes("\\s") || regex.includes("\\n") || regex.includes("\\r") || regex.includes("(?s")),
        allow: [...allowlistsOf(r), ...targeted.filter((a) => strings(a.targetRules).includes(r.id))].map(compileAllow),
      });
    } catch { /* a rule that does not compile stays inactive and is counted in total */ }
  }
  return { rules, total: raw.length, global };
}

function bundled(): ActiveCatalog {
  return { ...compileGitleaks(defaultGitleaksToml), source: "bundled", ...BUNDLED, sha256: sha256(defaultGitleaksToml), stale: isStale(BUNDLED.date_utc, 30) };
}

export function loadActiveGitleaks(): ActiveCatalog {
  const saved = readJson(join(catalogDir(), GITLEAKS_FILE));
  const meta = saved?.meta, text = saved?.toml;
  if (meta && typeof text === "string" && meta.sha256 === sha256(text)) {
    try {
      const cat = compileGitleaks(text);
      if (cat.rules.length > 0) {
        return { ...cat, source: "imported", version: String(meta.source_label || "imported"), date_utc: String(meta.imported_at_utc), sha256: meta.sha256, stale: isStale(meta.imported_at_utc, 30) };
      }
    } catch { /* fall back to the bundled catalog */ }
  }
  return bundled();
}

// One process runs one command, so the single OSV catalog file is read at most once.
let osvCache: Obj | null | undefined;
function osvSaved(): Obj | null {
  if (osvCache === undefined) {
    const saved = readJson(join(catalogDir(), OSV_FILE));
    osvCache = saved?.meta && typeof saved.mal_all === "string" && saved.advisories && typeof saved.advisories === "object" ? saved : null;
  }
  return osvCache;
}

export function osvStatus(): OsvStatus {
  const meta = osvSaved()?.meta;
  if (!meta) return { present: false };
  return {
    present: true, imported_at_utc: String(meta.imported_at_utc), stale: isStale(meta.imported_at_utc, 7), total_entries: Number(meta.total_entries) || 0,
    active_entries: Number(meta.active_entries) || 0, withdrawn_entries: Number(meta.withdrawn_entries) || 0, attribution: "OSV (CC-BY-4.0)",
  };
}

export function loadOsvIndex(): OsvIndex | null {
  const saved = osvSaved();
  return saved ? { mal_all: saved.mal_all, advisories: saved.advisories } : null;
}

export function loadPromptGuard(): ActiveCatalog {
  return { ...compileGitleaks(defaultPromptGuardToml), source: "bundled", ...PROMPT_BUNDLED, sha256: sha256(defaultPromptGuardToml), stale: isStale(PROMPT_BUNDLED.date_utc, 30) };
}

export function getCatalogStatus(): Obj {
  const g = loadActiveGitleaks(), p = loadPromptGuard();
  return {
    gitleaks: { source: g.source, version: g.version, date_utc: g.date_utc, sha256: g.sha256, stale: g.stale, rules_active: g.rules.length, rules_total: g.total },
    prompt_guard: { source: p.source, version: p.version, date_utc: p.date_utc, sha256: p.sha256, rules_active: p.rules.length, rules_total: p.total },
    osv_npm: osvStatus(),
  };
}

function importGitleaks(path: string): Obj {
  const text = readChecked(path, MAX_TOML_BYTES).toString("utf8");
  let cat: Catalog;
  try { cat = compileGitleaks(text); } catch { throw new Error("catalog_parse_failed"); }
  if (cat.rules.length < compileGitleaks(defaultGitleaksToml).rules.length) throw new Error("catalog_downgrade_refused");
  // The label comes from the content hash, never from the file name, so no name text reaches a report or the chat.
  const hash = sha256(text);
  const meta = { sha256: hash, imported_at_utc: new Date().toISOString(), active_rules: cat.rules.length, total_rules: cat.total, source_label: `import-${hash.slice(0, 8)}` };
  writeAtomic(join(catalogDir(), GITLEAKS_FILE), JSON.stringify({ meta, toml: text }));
  return { ok: true, catalog_kind: "gitleaks", ...meta };
}

async function importOsv(path: string): Promise<Obj> {
  const { fd, size } = openChecked(path, MAX_ZIP_BYTES);
  try {
    if (size < 22) throw new Error("zip_invalid");
    const tail = Buffer.alloc(Math.min(size, 65_557));
    readSync(fd, tail, 0, tail.length, size - tail.length);
    const dir = centralDir(tail, size);
    if (!dir) throw new Error("zip_invalid");
    const cd = Buffer.alloc(dir.cdSize);
    if (readSync(fd, cd, 0, cd.length, dir.cdOffset) !== cd.length) throw new Error("zip_invalid");
    return await unpackOsv(fd, entryCrcs(cd));
  } finally { closeSync(fd); }
}

// Accepts only a full 22-byte end record whose comment ends the file and whose central directory lies before it.
// ZIP64 markers (0xffffffff) fail the size checks, since the file itself is at most 512 MiB.
function centralDir(tail: Buffer, size: number): { cdOffset: number; cdSize: number } | null {
  for (let p = tail.lastIndexOf(EOCD); p >= 0; p = p > 0 ? tail.lastIndexOf(EOCD, p - 1) : -1) {
    if (p + 22 > tail.length || p + 22 + tail.readUInt16LE(p + 20) !== tail.length) continue;
    const cdSize = tail.readUInt32LE(p + 12), cdOffset = tail.readUInt32LE(p + 16);
    if (cdSize <= MAX_CD_BYTES && cdOffset + cdSize <= size - (tail.length - p)) return { cdOffset, cdSize };
  }
  return null;
}

// Name -> CRC-32 from the central directory; names are decoded like fflate does (UTF-8 only with flag bit 11).
function entryCrcs(cd: Buffer): Map<string, number> {
  const crcs = new Map<string, number>();
  for (let p = 0; p < cd.length;) {
    if (p + 46 > cd.length || cd.readUInt32LE(p) !== 0x02014b50) throw new Error("zip_invalid");
    const nameLen = cd.readUInt16LE(p + 28), next = p + 46 + nameLen + cd.readUInt16LE(p + 30) + cd.readUInt16LE(p + 32);
    if (next > cd.length) throw new Error("zip_invalid");
    const name = cd.toString(cd.readUInt16LE(p + 8) & 2048 ? "utf8" : "latin1", p + 46, p + 46 + nameLen);
    if (crcs.has(name)) throw new Error("zip_invalid");
    crcs.set(name, cd.readUInt32LE(p + 16));
    p = next;
  }
  return crcs;
}

async function unpackOsv(fd: number, crcs: Map<string, number>): Promise<Obj> {
  const hash = createHash("sha256");
  const advisories: Record<string, OsvAdvisory[]> = Object.create(null);
  const mal: string[] = [];
  let entries = 0, unpacked = 0, total = 0, active = 0, withdrawn = 0, fail = "";
  const take = (raw: Uint8Array): void => {
    let e: Obj;
    try { e = JSON.parse(Buffer.from(raw).toString("utf8")) as Obj; } catch { fail ||= "zip_invalid"; return; }
    if (typeof e?.id !== "string" || !Array.isArray(e.affected)) { fail ||= "zip_invalid"; return; }
    total++;
    if (e.withdrawn) { withdrawn++; return; }
    const sev = String(e.database_specific?.severity || (e.id.startsWith("MAL-") ? "CRITICAL" : "UNKNOWN")).toUpperCase();
    let used = false;
    for (const a of e.affected as Obj[]) {
      const pkg = a?.package?.ecosystem === "npm" && typeof a.package.name === "string" ? a.package.name as string : "";
      if (!pkg) continue;
      const ranges = (Array.isArray(a.ranges) ? a.ranges as Obj[] : []).filter((r) => r?.type === "SEMVER" || r?.type === "ECOSYSTEM")
        .map((r) => (Array.isArray(r.events) ? r.events : []) as Record<string, string>[]);
      const versions = strings(a.versions);
      used = true;
      if (e.id.startsWith("MAL-") && versions.length === 0 && ranges.length === 1 && ranges[0].length === 1 && ranges[0][0].introduced === "0") {
        mal.push(`${pkg}\t${e.id}`);
        continue;
      }
      (advisories[pkg] ??= []).push({ id: e.id, s: String(e.summary || "").slice(0, 160), sev, ...(ranges.length ? { r: ranges } : {}), ...(versions.length ? { v: versions } : {}) });
    }
    if (used) active++;
  };
  const unzip = new Unzip((file) => {
    if (++entries > MAX_ENTRIES) { fail = "zip_too_many_entries"; return; }
    const json = file.name.endsWith(".json");
    const want = crcs.get(file.name);
    const chunks: Uint8Array[] = [];
    let entrySize = 0, crc = 0;
    // Every entry is unpacked, counted against the limit and checked against its CRC-32; only .json entries are kept.
    file.ondata = (err, data, final) => {
      if (err || fail) { fail ||= "zip_invalid"; return; }
      entrySize += data.length;
      unpacked += data.length;
      crc = crc32(data, crc);
      if (json && entrySize > MAX_ENTRY) { fail = "zip_entry_too_large"; return; }
      if (unpacked > MAX_UNPACKED) { fail = "zip_too_large"; return; }
      // Each listed name is ticked off once, so a doubled local entry cannot stand in for a missing one.
      if (final && (want === undefined || crc >>> 0 !== want || !crcs.delete(file.name))) { fail = "zip_invalid"; return; }
      if (!json) return;
      chunks.push(data);
      if (final) take(Buffer.concat(chunks));
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  const push = (chunk: Uint8Array, final?: boolean): void => {
    try { unzip.push(chunk, final); } catch { fail ||= "zip_invalid"; }
    if (fail) throw new Error(fail);
  };
  // Small chunks keep fflate's per-entry recursion shallow even with about 233k tiny entries.
  for await (const chunk of createReadStream("", { fd, start: 0, autoClose: false, highWaterMark: 64 * 1024 })) {
    hash.update(chunk as Buffer);
    push(chunk as Uint8Array);
  }
  push(new Uint8Array(0), true);
  // Every listed entry must have been read in full and ticked off, none silently missing or doubled.
  if (crcs.size !== 0) throw new Error("zip_invalid");
  if (!active) throw new Error("osv_catalog_empty");
  const digest = hash.digest("hex");
  const meta = {
    sha256: digest, imported_at_utc: new Date().toISOString(), total_entries: total, active_entries: active,
    withdrawn_entries: withdrawn, attribution: "OSV (CC-BY-4.0)", source_label: `import-${digest.slice(0, 8)}`,
  };
  writeAtomic(join(catalogDir(), OSV_FILE), JSON.stringify({ meta, mal_all: mal.join("\n"), advisories }));
  return { ok: true, catalog_kind: "osv_npm", ...meta };
}

export async function importCatalog(sourcePath: string, catalogKind?: string): Promise<Obj> {
  assertNotPrivatePath(sourcePath);
  if (!lstatSync(sourcePath, { throwIfNoEntry: false })?.isFile()) throw new Error("invalid_catalog_source");
  const ext = extname(sourcePath).toLowerCase();
  const kind = catalogKind || (ext === ".toml" ? "gitleaks" : ext === ".zip" ? "osv_npm" : "");
  if (kind === "gitleaks") return importGitleaks(sourcePath);
  if (kind === "osv_npm") return importOsv(sourcePath);
  throw new Error("unsupported_catalog_kind");
}
