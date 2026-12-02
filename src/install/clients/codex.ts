import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { atomicWrite, backupConfigFile, readPreserved, sameLocalArg, savePreserved } from "./json-mcp.js";

const SECTION_HEADER = "[mcp_servers.scaled-thinking]";

export function defaultCodexConfigPath(customPath?: string): string {
  return customPath || join(homedir(), ".codex", "config.toml");
}

function tomlStr(val: string): string {
  return JSON.stringify(val);
}

export function renderCodexSection(nodePath: string, launcherPath: string): string {
  return `${SECTION_HEADER}\ncommand = ${tomlStr(nodePath)}\nargs = [${tomlStr(launcherPath)}]\n`;
}

export function codexCliCommand(nodePath: string, launcherPath: string): string[] {
  return ["codex", "mcp", "add", "scaled-thinking", "--", nodePath, launcherPath];
}

// Returns "[a.b]" for tables and "[[a.b]]" for arrays of tables, so [[skills.config]] is its own block.
// Scans quoted keys so brackets inside 'C:\[Archiv]' or "[v1]" do not end the header early.
function normalizeHeader(trimmed: string): string | null {
  const open = trimmed.startsWith("[[") ? 2 : trimmed.startsWith("[") ? 1 : 0;
  let key = "", i = open;
  while (open && i < trimmed.length && trimmed[i] !== "]") {
    const ch = trimmed[i];
    if (ch === '"' || ch === "'") {
      let k = i + 1;
      while (k < trimmed.length && trimmed[k] !== ch) k += ch === '"' && trimmed[k] === "\\" ? 2 : 1;
      if (k >= trimmed.length) return null;
      key += trimmed.slice(i + 1, k); i = k + 1;
    } else if (/[A-Za-z0-9_.-]/.test(ch)) { key += ch; i++; }
    else if (/[ \t]/.test(ch)) i++;
    else return null;
  }
  const rest = trimmed.slice(i + open).trim();
  if (!key || !trimmed.startsWith("]".repeat(open), i) || (rest && !rest.startsWith("#"))) return null;
  return open === 2 ? `[[${key}]]` : `[${key}]`;
}

type MultiDelim = '"""' | "'''" | null;

// Tracks TOML multiline string boundaries so text inside """...""" or '''...''' is never read as a header or key.
function trackMulti(line: string, multiDelim: MultiDelim): MultiDelim {
  let idx = 0;
  while (idx < line.length) {
    if (multiDelim) {
      const end = line.indexOf(multiDelim, idx);
      if (end === -1) break;
      multiDelim = null;
      idx = end + 3;
    } else {
      if (line[idx] === "#") break;
      if (line.startsWith('"""', idx)) { multiDelim = '"""'; idx += 3; continue; }
      if (line.startsWith("'''", idx)) { multiDelim = "'''"; idx += 3; continue; }
      idx++;
    }
  }
  return multiDelim;
}

function splitSections(raw: string): Array<{ header: string | null; lines: string[] }> {
  const lines = raw.replace(/^\uFEFF/, "").split(/\r?\n/);
  const blocks: Array<{ header: string | null; lines: string[] }> = [{ header: null, lines: [] }];
  let multiDelim: MultiDelim = null;
  for (const line of lines) {
    if (!multiDelim) {
      const header = normalizeHeader(line.trim());
      if (header) {
        blocks.push({ header, lines: [line] });
        continue;
      }
    }
    blocks[blocks.length - 1].lines.push(line);
    multiDelim = trackMulti(line, multiDelim);
  }
  return blocks;
}

// Every raw line lands in exactly one block, so joining all lines again rebuilds foreign text byte-exact.
function joinBlocks(blocks: Array<{ lines: string[] }>, raw: string): string {
  return (raw.charCodeAt(0) === 0xfeff ? raw[0] : "") + blocks.flatMap((b) => b.lines).join(raw.includes("\r\n") ? "\r\n" : "\n");
}

const isSubTable = (header: string | null): boolean => Boolean(header && header.startsWith("[mcp_servers.scaled-thinking."));

const AMBIGUOUS = "codex_config_ambiguous: unterminated args array";

// Scans `args = [...]` across comments and lines to the closing `]` at depth 0; returns last line and string items.
function scanArgs(lines: string[], start: number): { end: number; items: string[] } {
  const items: string[] = [];
  let depth = 0;
  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    let j = i === start ? line.indexOf("=") + 1 : 0;
    while (j < line.length) {
      const ch = line[j];
      if (ch === "#") break;
      if (ch === '"' || ch === "'") {
        let k = j + 1;
        while (k < line.length && line[k] !== ch) k += ch === '"' && line[k] === "\\" ? 2 : 1;
        if (k >= line.length) throw new Error(AMBIGUOUS);
        const body = line.slice(j + 1, k);
        try { items.push(ch === "'" ? body : (JSON.parse(`"${body}"`) as string)); } catch { throw new Error(AMBIGUOUS); }
        j = k + 1; continue;
      }
      if (ch === "[") depth++;
      else if (ch === "]" && --depth <= 0) { if (depth < 0) throw new Error(AMBIGUOUS); return { end: i, items }; }
      j++;
    }
    if (depth === 0) return { end: i, items };
  }
  throw new Error(AMBIGUOUS);
}

// Indices of the command/args lines plus the parsed args items used for ownership checks.
function ownKeyLines(lines: string[]): { command: number; args: number; skip: Set<number>; items: string[] } {
  const skip = new Set<number>();
  let command = -1, args = -1;
  let items: string[] = [];
  let multiDelim: MultiDelim = null;
  for (let i = 1; i < lines.length; i++) {
    const inMulti = multiDelim !== null;
    multiDelim = trackMulti(lines[i], multiDelim);
    if (inMulti) continue;
    if (command === -1 && /^\s*command\s*=/.test(lines[i])) { command = i; skip.add(i); }
    else if (args === -1 && /^\s*args\s*=/.test(lines[i])) {
      const scan = scanArgs(lines, i);
      args = i; items = scan.items;
      for (let j = i; j <= scan.end; j++) skip.add(j);
      i = scan.end;
    }
  }
  return { command, args, skip, items };
}

const ownsLauncher = (items: string[], launcherPath: string): boolean => items.some((a) => sameLocalArg(a, launcherPath));

export function applyCodexConfig(configPath: string, nodePath: string, launcherPath: string, backupDir: string): { backup_path: string | null; config_path: string } {
  const existing = existsSync(configPath) ? readFileSync(configPath, "utf8") : "";
  const eol = existing.includes("\r\n") ? "\r\n" : "\n";
  const blocks = splitSections(existing);
  const existingIdx = blocks.findIndex((b) => b.header === SECTION_HEADER);
  const desired = renderCodexSection(nodePath, launcherPath).trimEnd().split("\n");
  let kept: unknown;
  let out: string;

  if (existingIdx !== -1) {
    const lines = blocks[existingIdx].lines;
    const own = ownKeyLines(lines);
    if (!ownsLauncher(own.items, launcherPath)) {
      throw new Error("codex_config_conflict: existing non-matching [mcp_servers.scaled-thinking] block found");
    }
    const next: string[] = [lines[0]];
    if (own.command === -1) next.push(desired[1]);
    if (own.args === -1) next.push(desired[2]);
    for (let i = 1; i < lines.length; i++) {
      if (i === own.command) next.push(desired[1]);
      else if (i === own.args) next.push(desired[2]);
      else if (!own.skip.has(i)) next.push(lines[i]);
    }
    blocks[existingIdx].lines = next;
    out = joinBlocks(blocks, existing);
  } else {
    kept = readPreserved("codex", configPath);
    const extra = Array.isArray(kept) ? kept.map(String) : [];
    const section = [...desired, ...extra].join(eol) + eol;
    const base = existing && !/\r?\n$/.test(existing) ? existing + eol : existing;
    out = base ? base + eol + section : section;
  }

  if (out === existing) return { backup_path: null, config_path: configPath };
  const backupPath = backupConfigFile(configPath, backupDir);
  atomicWrite(configPath, out);
  if (kept !== undefined) savePreserved("codex", configPath, undefined);
  return { backup_path: backupPath, config_path: configPath };
}

export function removeCodexConfig(
  configPath: string,
  expectedLauncherPath?: string
): { removed: boolean; skipped_modified: boolean } {
  if (!existsSync(configPath)) return { removed: false, skipped_modified: false };
  const raw = readFileSync(configPath, "utf8");
  const blocks = splitSections(raw);
  const idx = blocks.findIndex((b) => b.header === SECTION_HEADER);
  if (idx === -1) return { removed: false, skipped_modified: false };

  const lines = blocks[idx].lines;
  const own = ownKeyLines(lines);
  if (expectedLauncherPath && !ownsLauncher(own.items, expectedLauncherPath)) return { removed: false, skipped_modified: true };
  const extra = lines.filter((l, i) => i > 0 && !own.skip.has(i) && l.trim() !== "");
  for (const b of blocks.filter((x) => isSubTable(x.header))) {
    const sub = [...b.lines];
    while (sub.length && sub[sub.length - 1].trim() === "") sub.pop();
    extra.push("", ...sub);
  }
  if (extra.length) savePreserved("codex", configPath, extra);
  const rest = blocks.filter((b, i) => i !== idx && !isSubTable(b.header));
  atomicWrite(configPath, joinBlocks(rest, raw));
  return { removed: true, skipped_modified: false };
}

export function verifyCodexConfig(configPath: string, expectedLauncherPath: string): boolean {
  if (!existsSync(configPath)) return false;
  const blocks = splitSections(readFileSync(configPath, "utf8"));
  const block = blocks.find((b) => b.header === SECTION_HEADER);
  try { return Boolean(block && ownsLauncher(ownKeyLines(block.lines).items, expectedLauncherPath)); } catch { return false; }
}
