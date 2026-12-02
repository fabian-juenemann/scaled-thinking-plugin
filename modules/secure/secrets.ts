import { lstatSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { readChecked, type Allow, type Catalog, type Rule } from "./catalogs.js";

const MAX_FILES = 500;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 25 * 1024 * 1024;
const MAX_LINE_LEN = 4096;
const BLOCK_LINES = 200;
const BLOCK_OVERLAP = 40;
const SKIP_DIRS = new Set([".git", "node_modules", "dist"]);
const OWN_REPORT = "secure/BERICHT.md";
export const REDACTED_NAME = "[redacted-filename]";

// Zero-leak: a hit never carries the matched text, a hash of it or a line excerpt.
export interface SecretHit { rule_id: string; description: string; file: string; line: number; masked: "***" }
export interface Skipped { dirs: number; symlinks: number; binary: number; too_large: number; over_limit: number; allowlisted: number; unreadable: number }
export interface SecretScan { hits: SecretHit[]; prompt_hits: SecretHit[]; files_scanned: number; bytes_scanned: number; skipped: Skipped; incomplete_files: string[] }

function entropy(text: string): number {
  if (!text) return 0;
  const counts = new Map<string, number>();
  for (const ch of text) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let sum = 0;
  for (const n of counts.values()) {
    const p = n / text.length;
    sum -= p * Math.log2(p);
  }
  return sum;
}

const hasKeyword = (rule: Rule, lower: string): boolean => !rule.keywords.length || rule.keywords.some((k) => lower.includes(k));

function isAllowed(lists: Allow[], file: string, secret: string, match: string, line: string): boolean {
  const lower = secret.toLowerCase();
  return lists.some((a) => {
    const target = a.target === "match" ? match : a.target === "line" ? line : secret;
    const checks: boolean[] = [];
    if (a.paths.length) checks.push(a.paths.some((p) => p.test(file)));
    if (a.regexes.length) checks.push(a.regexes.some((r) => r.test(target)));
    if (a.stopwords.length) checks.push(a.stopwords.some((w) => lower.includes(w)));
    return checks.length > 0 && (a.and ? checks.every(Boolean) : checks.some(Boolean));
  });
}

// A path that itself matches a secret rule or truncated key prefix is never shown, not even locally;
// also checked without extensions and with separators as spaces, so a token right before ".txt" still ends at a word border.
const TRUNCATED_KEY_PREFIX_RE = /(?:gh[pousr]_|github_pat_|sk_live_|sk_test_|sk-proj-|sk-ant-|AKIA|ASIA|glpat-|xox[baprs]-|AIza|hf_|npm_|pypi-)[A-Za-z0-9_-]{8,}/i;

const shownName = (cat: Catalog, rel: string): string => {
  if (TRUNCATED_KEY_PREFIX_RE.test(rel)) return REDACTED_NAME;
  const variants = [rel, rel.split("/").map((s) => s.replace(/\.[^.]+$/, "")).join(" "), rel.replace(/[./\\]+/g, " ")];
  return cat.rules.some((r) => r.rx && variants.some((v) => hasKeyword(r, v.toLowerCase()) && r.rx!.matcher(v).find())) ? REDACTED_NAME : rel;
};

function hasSecretFragment(name: string, foundSecrets: Set<string>): boolean {
  if (name === REDACTED_NAME || foundSecrets.size === 0) return false;
  for (const sec of foundSecrets) {
    const capped = sec.length > 256 ? sec.slice(0, 256) : sec;
    for (let i = 0; i + 12 <= capped.length; i++) {
      if (name.includes(capped.slice(i, i + 12))) return true;
    }
  }
  return false;
}

// Runs one rule on one text piece; `first` is the 0-based line where the piece starts.
function matchRule(cat: Catalog, rule: Rule, file: string, shown: string, lines: string[], text: string, first: number, seen: Set<string>, hits: SecretHit[], foundSecrets: Set<string>): void {
  const m = rule.rx!.matcher(text);
  while (m.find()) {
    const before = rule.multi ? text.slice(0, m.start()) : "";
    const lineNo = first + before.split("\n").length - 1;
    const match = m.group() ?? "";
    const groups = m.groupCount();
    let secret = match;
    if (rule.secretGroup > 0 && rule.secretGroup <= groups) secret = m.group(rule.secretGroup) ?? "";
    else for (let g = 1; g <= groups; g++) { const s = m.group(g); if (s) { secret = s; break; } }
    if (rule.entropy && entropy(secret) < rule.entropy) continue;
    const line = lines[lineNo] ?? "";
    if (isAllowed(rule.allow, file, secret, match, line) || isAllowed(cat.global, file, secret, match, line)) continue;
    // Line and column make the key exact: two keys on one line both count, one key seen in two blocks counts once.
    const key = `${rule.id}\0${lineNo}\0${before.length - before.lastIndexOf("\n") - 1}`;
    if (rule.multi && seen.has(key)) continue;
    seen.add(key);
    if (secret.length >= 12) foundSecrets.add(secret);
    hits.push({ rule_id: rule.id, description: rule.description, file: shown, line: lineNo + 1, masked: "***" });
  }
}

function scanText(cat: Catalog, file: string, shown: string, lines: string[], hits: SecretHit[], foundSecrets: Set<string>): void {
  const whole = lines.join("\n").toLowerCase();
  const rules = cat.rules.filter((r) => r.rx && hasKeyword(r, whole) && (!r.pathRx || r.pathRx.test(file)));
  const seen = new Set<string>();
  // Multi-line rules run on overlapping blocks; the overlap is deduplicated per rule, line and column.
  for (const rule of rules.filter((r) => r.multi)) {
    for (let start = 0; start < lines.length; start += BLOCK_LINES - BLOCK_OVERLAP) {
      const block = lines.slice(start, start + BLOCK_LINES).join("\n");
      if (hasKeyword(rule, block.toLowerCase())) matchRule(cat, rule, file, shown, lines, block, start, seen, hits, foundSecrets);
      if (start + BLOCK_LINES >= lines.length) break;
    }
  }
  const single = rules.filter((r) => !r.multi);
  for (let i = 0; i < lines.length && single.length; i++) {
    if (!lines[i]) continue;
    const lower = lines[i].toLowerCase();
    for (const rule of single) if (hasKeyword(rule, lower)) matchRule(cat, rule, file, shown, lines, lines[i], i, seen, hits, foundSecrets);
  }
}

export function scanSecrets(projectDir: string, cat: Catalog, promptCat?: Catalog): SecretScan {
  const out: SecretScan = { hits: [], prompt_hits: [], files_scanned: 0, bytes_scanned: 0, incomplete_files: [],
    skipped: { dirs: 0, symlinks: 0, binary: 0, too_large: 0, over_limit: 0, allowlisted: 0, unreadable: 0 } };
  const foundSecrets = new Set<string>();
  const pathRules = cat.rules.filter((r) => r.pathRx && !r.rx);
  const root = realpathSync(projectDir);
  const stack = [""];
  let seen = 0;
  while (stack.length) {
    const dir = stack.pop()!;
    let names: string[];
    try { names = readdirSync(join(projectDir, dir)).sort(); } catch { out.skipped.unreadable++; continue; }
    for (const name of names) {
      const rel = dir ? `${dir}/${name}` : name;
      const st = lstatSync(join(projectDir, rel), { throwIfNoEntry: false });
      if (!st) continue;
      if (st.isSymbolicLink()) { out.skipped.symlinks++; continue; }
      if (st.isDirectory()) { if (SKIP_DIRS.has(name)) out.skipped.dirs++; else stack.push(rel); continue; }
      if (!st.isFile() || rel === OWN_REPORT) continue;
      const shown = shownName(cat, rel);
      if (shown === REDACTED_NAME) {
        out.hits.push({ rule_id: "filename-secret", description: "Secret pattern detected in filename", file: REDACTED_NAME, line: 0, masked: "***" });
      }
      if (cat.global.some((a) => !a.and && a.paths.some((p) => p.test(rel)))) { out.skipped.allowlisted++; continue; }
      for (const r of pathRules) {
        if (r.pathRx!.test(rel) && !isAllowed(r.allow, rel, "", "", "")) out.hits.push({ rule_id: r.id, description: r.description, file: shown, line: 0, masked: "***" });
      }
      if (st.size > MAX_FILE_BYTES) { out.skipped.too_large++; continue; }
      if (++seen > MAX_FILES || out.bytes_scanned + st.size > MAX_TOTAL_BYTES) { out.skipped.over_limit++; continue; }
      let buf: Buffer;
      try { buf = readChecked(join(projectDir, rel), MAX_FILE_BYTES, root); } catch { out.skipped.unreadable++; continue; }
      if (buf.subarray(0, 8192).includes(0)) { out.skipped.binary++; continue; }
      out.files_scanned++;
      out.bytes_scanned += buf.length;
      let incomplete = false;
      const lines = buf.toString("utf8").split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].length > MAX_LINE_LEN) { lines[i] = ""; incomplete = true; }
      }
      if (incomplete) out.incomplete_files.push(shown);
      scanText(cat, rel, shown, lines, out.hits, foundSecrets);
      if (promptCat) scanText(promptCat, rel, shown, lines, out.prompt_hits, new Set<string>());
    }
  }
  if (foundSecrets.size > 0) {
    for (const hit of [...out.hits, ...out.prompt_hits]) if (hasSecretFragment(hit.file, foundSecrets)) hit.file = REDACTED_NAME;
    for (let i = 0; i < out.incomplete_files.length; i++) {
      if (hasSecretFragment(out.incomplete_files[i], foundSecrets)) out.incomplete_files[i] = REDACTED_NAME;
    }
  }
  return out;
}
