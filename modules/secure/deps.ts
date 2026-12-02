import { lstatSync } from "node:fs";
import { join } from "node:path";
import semver from "semver";
import { readChecked, type OsvAdvisory, type OsvIndex } from "./catalogs.js";

export interface DepHit { pkg: string; version: string; id: string; sev: string; malware: boolean }
export interface DepsResult {
  lockfiles: string[]; unchecked: { key: string; detail: string }[]; osv_checked: boolean;
  packages_checked: number; packages_unchecked: number; hits: DepHit[];
}
type Events = Record<string, string>[];
type LockPackage = { name?: string; version?: string; link?: boolean };

const LOCKFILE = "package-lock.json";
const MAX_LOCK_BYTES = 64 * 1024 * 1024;
const UNSUPPORTED = ["yarn.lock", "pnpm-lock.yaml", "requirements.txt", "pyproject.toml", "uv.lock"];
const OPTS = { includePrerelease: true };

const eventValue = (e: Record<string, string>): string => e.introduced ?? e.fixed ?? e.last_affected ?? e.limit ?? "";
const cmp = (a: string, b: string): number => (a === "0" ? (b === "0" ? 0 : -1) : b === "0" ? 1 : semver.compare(a, b, OPTS));

// OSV range evaluation: events sorted by version, the last event at or below the version decides.
// A limit of "*" means no upper bound, so finite limits in the same range must not cut it off.
function inRange(version: string, events: Events): boolean {
  const valid = events.filter((e) => eventValue(e) === "0" || semver.valid(eventValue(e), OPTS));
  const limits = events.some((e) => e.limit === "*") ? [] : valid.filter((e) => e.limit !== undefined);
  if (limits.length && !limits.some((e) => cmp(version, e.limit) < 0)) return false;
  let affected = false;
  for (const e of valid.filter((x) => x.limit === undefined).sort((a, b) => cmp(eventValue(a), eventValue(b)))) {
    if (e.introduced !== undefined) { if (cmp(version, e.introduced) >= 0) affected = true; }
    else if (e.fixed !== undefined) { if (cmp(version, e.fixed) >= 0) affected = false; }
    else if (e.last_affected !== undefined && cmp(version, e.last_affected) > 0) affected = false;
  }
  return affected;
}

const affects = (version: string, adv: OsvAdvisory): boolean => !!adv.v?.includes(version) || (adv.r ?? []).some((events) => inRange(version, events));

// Checks one folder ("" is the project root); every reported name is relative to the project.
function checkDir(projectDir: string, base: string, loadIndex: () => OsvIndex | null, out: DepsResult): void {
  const rel = (name: string): string => (base ? `${base}/${name}` : name);
  const kind = (name: string): string => {
    const st = lstatSync(join(projectDir, rel(name)), { throwIfNoEntry: false });
    return !st ? "" : st.isFile() ? "file" : "other";
  };
  for (const name of UNSUPPORTED) {
    if (kind(name)) { out.lockfiles.push(rel(name)); out.unchecked.push({ key: "format_unsupported", detail: rel(name) }); }
  }
  const lockKind = kind(LOCKFILE);
  if (!lockKind) {
    if (kind("package.json")) out.unchecked.push({ key: "no_lockfile", detail: rel("package.json") });
    return;
  }
  out.lockfiles.push(rel(LOCKFILE));
  const stop = (key: string): void => { out.unchecked.push({ key, detail: rel(LOCKFILE) }); };
  if (lockKind !== "file") return stop("unreadable");
  let lock: { lockfileVersion?: number; packages?: Record<string, LockPackage> };
  try { lock = JSON.parse(readChecked(join(projectDir, rel(LOCKFILE)), MAX_LOCK_BYTES).toString("utf8")); } catch { return stop("unreadable"); }
  if (lock?.lockfileVersion === 1) return stop("lockfile_v1");
  if ((lock?.lockfileVersion !== 2 && lock?.lockfileVersion !== 3) || !lock.packages || typeof lock.packages !== "object") return stop("unreadable");
  const index = loadIndex();
  if (!index) return stop("osv_missing");
  out.osv_checked = true;
  const installed = new Map<string, string>();
  for (const [path, info] of Object.entries(lock.packages)) {
    if (!path.includes("node_modules/") || !info || info.link) continue;
    const name = info.name || path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
    installed.set(`${name}@${info.version ?? ""}`, name);
  }
  const names = new Set(installed.values());
  const mal = new Map<string, string[]>();
  for (const row of index.mal_all.split("\n")) {
    const [pkg, id] = row.split("\t");
    if (!pkg || !id || !names.has(pkg)) continue;
    const ids = mal.get(pkg);
    if (ids) ids.push(id); else mal.set(pkg, [id]);
  }
  for (const [key, name] of installed) {
    const version = key.slice(name.length + 1);
    if (!semver.valid(version, OPTS)) { out.packages_unchecked++; continue; }
    out.packages_checked++;
    for (const id of mal.get(name) ?? []) out.hits.push({ pkg: name, version, id, sev: "CRITICAL", malware: true });
    const advisories = Object.hasOwn(index.advisories, name) && Array.isArray(index.advisories[name]) ? index.advisories[name] : [];
    for (const adv of advisories) {
      if (affects(version, adv)) out.hits.push({ pkg: name, version, id: adv.id, sev: adv.sev, malware: adv.id.startsWith("MAL-") });
    }
  }
}

// The project root and app/ (where evolve keeps working files) are both checked; app/ only as a plain folder.
export function checkDeps(projectDir: string, loadIndex: () => OsvIndex | null): DepsResult {
  const out: DepsResult = { lockfiles: [], unchecked: [], osv_checked: false, packages_checked: 0, packages_unchecked: 0, hits: [] };
  const app = lstatSync(join(projectDir, "app"), { throwIfNoEntry: false });
  for (const base of ["", ...(app?.isDirectory() && !app.isSymbolicLink() ? ["app"] : [])]) checkDir(projectDir, base, loadIndex, out);
  if (out.packages_unchecked) out.unchecked.push({ key: "packages_unchecked", detail: String(out.packages_unchecked) });
  return out;
}
