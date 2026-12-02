import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, extname, join, posix } from "node:path";
import { sha256Hex } from "./canonical.js";
import { getAssetsRoot } from "./paths.js";

export const SKILLS_EXTENSION_ID = "io.modelcontextprotocol/skills";
export const SUPPORTED_PROTOCOL_VERSIONS = [
  "2026-07-28",
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
] as const;

const CACHE_TTL_MS = 300_000;
const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MIME_BY_EXT: Record<string, string> = {
  ".md": "text/markdown",
  ".json": "application/json",
  ".txt": "text/plain",
  ".yaml": "application/yaml",
  ".yml": "application/yaml",
  ".css": "text/css",
  ".html": "text/html",
  ".svg": "image/svg+xml",
};

export class McpRpcError extends Error {
  constructor(public readonly code: number, message: string) {
    super(message);
  }
}

export interface SkillResourceRef {
  uri: string;
  digest: string;
  size: number;
}

export interface SkillEntry {
  uri: string;
  frontmatter: { name: string; description: string; [key: string]: unknown };
  resources: SkillResourceRef[];
}

interface CatalogFile {
  uri: string;
  relPath: string;
  name: string;
  mimeType: string;
  description?: string;
  bytes: Buffer;
  digest: string;
  size: number;
}

interface DirChild {
  uri: string;
  name: string;
  mimeType: string;
}

interface SkillCatalog {
  skills: SkillEntry[];
  skillByUri: Map<string, SkillEntry>;
  fileByUri: Map<string, CatalogFile>;
  dirChildren: Map<string, DirChild[]>;
}

export function negotiateProtocolVersion(requested?: unknown): string {
  if (typeof requested === "string" && (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)) {
    return requested;
  }
  return SUPPORTED_PROTOCOL_VERSIONS[0];
}

function unquoteYaml(val: string): string {
  const s = val.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try { return JSON.parse(s); } catch { return s.slice(1, -1); }
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  return s;
}

export function parseSkillFrontmatter(raw: string): Record<string, unknown> {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw);
  if (!m) return {};
  const lines = m[1].split(/\r?\n/);
  const out: Record<string, unknown> = {};
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const [, key, rest] = kv;
    const trimmed = rest.trim();
    if (trimmed === ">" || trimmed === ">-" || trimmed === "|" || trimmed === "|-") {
      const block: string[] = [];
      while (i + 1 < lines.length && /^[ \t]+/.test(lines[i + 1])) {
        block.push(lines[++i].trim());
      }
      out[key] = trimmed.startsWith(">") ? block.join(" ") : block.join("\n");
    } else {
      out[key] = unquoteYaml(trimmed);
    }
  }
  return out;
}

function collectFiles(rootDir: string, relDir = "", out: string[] = []): string[] {
  const abs = relDir ? join(rootDir, relDir) : rootDir;
  for (const entry of readdirSync(abs).sort()) {
    const full = join(abs, entry);
    const st = lstatSync(full);
    if (st.isSymbolicLink()) continue;
    const rel = relDir ? `${relDir}/${entry}` : entry;
    if (st.isDirectory()) collectFiles(rootDir, rel, out);
    else if (st.isFile()) out.push(rel);
  }
  return out;
}

function mimeFor(relPath: string): string {
  return MIME_BY_EXT[extname(relPath).toLowerCase()] || "application/octet-stream";
}

function addDirEdge(map: Map<string, Map<string, DirChild>>, parentUri: string, child: DirChild): void {
  let bucket = map.get(parentUri);
  if (!bucket) {
    bucket = new Map<string, DirChild>();
    map.set(parentUri, bucket);
  }
  if (!bucket.has(child.uri)) bucket.set(child.uri, child);
}

export function loadSkillCatalog(lang: "de" | "en", assetsRoot = getAssetsRoot()): SkillCatalog {
  const skillsDir = join(assetsRoot, "skills");
  const skills: SkillEntry[] = [];
  const skillByUri = new Map<string, SkillEntry>();
  const fileByUri = new Map<string, CatalogFile>();
  const dirMap = new Map<string, Map<string, DirChild>>();
  if (!existsSync(skillsDir)) {
    return { skills, skillByUri, fileByUri, dirChildren: new Map() };
  }

  for (const name of readdirSync(skillsDir).sort()) {
    if (!SKILL_NAME_RE.test(name)) continue;
    const dir = join(skillsDir, name);
    const st = lstatSync(dir);
    if (st.isSymbolicLink() || !st.isDirectory()) continue;

    const rawPaths = collectFiles(dir);
    const canonicalToDisk = new Map<string, string>();
    for (const rel of rawPaths) {
      if (rel.endsWith(".de.md")) {
        const baseRel = rel.slice(0, -6) + ".md";
        if (lang === "de" || !canonicalToDisk.has(baseRel)) canonicalToDisk.set(baseRel, rel);
      } else {
        if (lang !== "de" || !canonicalToDisk.has(rel)) canonicalToDisk.set(rel, rel);
      }
    }
    if (!canonicalToDisk.has("SKILL.md")) continue;

    const skillRootUri = `skill://${name}`;
    const skillMdUri = `${skillRootUri}/SKILL.md`;
    const skillMdBytes = readFileSync(join(dir, canonicalToDisk.get("SKILL.md")!));
    const fm = parseSkillFrontmatter(skillMdBytes.toString("utf8"));
    if (typeof fm.name !== "string" || fm.name !== name || typeof fm.description !== "string") continue;

    if (!dirMap.has(skillRootUri)) dirMap.set(skillRootUri, new Map());
    const refs: SkillResourceRef[] = [];
    for (const rel of Array.from(canonicalToDisk.keys()).sort()) {
      const diskRel = canonicalToDisk.get(rel)!;
      const bytes = rel === "SKILL.md" ? skillMdBytes : readFileSync(join(dir, diskRel));
      const uri = `${skillRootUri}/${rel}`;
      const digest = `sha256:${sha256Hex(bytes)}`;
      const size = bytes.length;
      const mimeType = mimeFor(rel);
      refs.push({ uri, digest, size });
      fileByUri.set(uri, {
        uri,
        relPath: rel,
        name: rel === "SKILL.md" ? name : basename(rel),
        mimeType,
        ...(rel === "SKILL.md" ? { description: fm.description } : {}),
        bytes,
        digest,
        size,
      });

      const segments = rel.split("/");
      let curDirUri = skillRootUri;
      for (let i = 0; i < segments.length - 1; i++) {
        const nextDirUri = `${curDirUri}/${segments[i]}`;
        addDirEdge(dirMap, curDirUri, { uri: nextDirUri, name: segments[i], mimeType: "inode/directory" });
        if (!dirMap.has(nextDirUri)) dirMap.set(nextDirUri, new Map());
        curDirUri = nextDirUri;
      }
      addDirEdge(dirMap, curDirUri, { uri, name: posix.basename(rel), mimeType });
    }

    const entry: SkillEntry = {
      uri: skillMdUri,
      frontmatter: { ...fm, name: fm.name, description: fm.description },
      resources: refs,
    };
    skills.push(entry);
    skillByUri.set(skillMdUri, entry);
  }

  const dirChildren = new Map<string, DirChild[]>();
  for (const [dirUri, children] of dirMap.entries()) {
    dirChildren.set(dirUri, Array.from(children.values()).sort((a, b) => a.uri.localeCompare(b.uri)));
  }
  return { skills, skillByUri, fileByUri, dirChildren };
}

export function handleSkillsOrResourcesRpc(
  method: string,
  params: Record<string, unknown>,
  lang: "de" | "en",
): Record<string, unknown> | null {
  if (
    method !== "skills/list" &&
    method !== "skills/get" &&
    method !== "resources/list" &&
    method !== "resources/read" &&
    method !== "resources/directory/read"
  ) {
    return null;
  }

  const catalog = loadSkillCatalog(lang);
  if (method === "skills/list") {
    if (params.cursor !== undefined && params.cursor !== null && params.cursor !== "") {
      throw new McpRpcError(-32602, "Invalid cursor");
    }
    return { resultType: "complete", skills: catalog.skills, ttlMs: CACHE_TTL_MS, cacheScope: "public" };
  }
  if (method === "skills/get") {
    const uri = typeof params.uri === "string" ? params.uri : "";
    const skill = catalog.skillByUri.get(uri);
    if (!skill) throw new McpRpcError(-32602, `Unknown skill URI: ${uri}`);
    return { resultType: "complete", skill, ttlMs: CACHE_TTL_MS, cacheScope: "public" };
  }
  if (method === "resources/list") {
    if (params.cursor !== undefined && params.cursor !== null && params.cursor !== "") {
      throw new McpRpcError(-32602, "Invalid cursor");
    }
    const resources = Array.from(catalog.fileByUri.values()).map((f) => ({
      uri: f.uri,
      name: f.name,
      ...(f.description ? { description: f.description } : {}),
      mimeType: f.mimeType,
    }));
    return { resources, ttlMs: CACHE_TTL_MS, cacheScope: "public" };
  }
  if (method === "resources/read") {
    const uri = typeof params.uri === "string" ? params.uri : "";
    const file = catalog.fileByUri.get(uri);
    if (!file) throw new McpRpcError(-32602, `Unknown resource URI: ${uri}`);
    return { contents: [{ uri: file.uri, mimeType: file.mimeType, text: file.bytes.toString("utf8") }] };
  }
  const uri = typeof params.uri === "string" ? params.uri : "";
  if (params.cursor !== undefined && params.cursor !== null && params.cursor !== "") {
    throw new McpRpcError(-32602, "Invalid cursor");
  }
  const children = catalog.dirChildren.get(uri);
  if (!children) throw new McpRpcError(-32602, `Invalid directory URI: ${uri}`);
  return { resultType: "complete", resources: children, ttlMs: CACHE_TTL_MS, cacheScope: "public" };
}
