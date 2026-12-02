#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const ARGS = process.argv.slice(2);
const IS_CLAUDE_HOOK = ARGS.includes("--claude-hook");
const IS_PRE_COMMIT = ARGS.includes("--pre-commit");
const STAGE = ARGS.includes("--stage") ? ARGS[ARGS.indexOf("--stage") + 1] : "full";
const PHASE = ARGS.includes("--phase") ? ARGS[ARGS.indexOf("--phase") + 1] : detectPhase();

const LIMITS = {
  "0": { maxSrcLoc: 300, maxFiles: 8, maxFileLoc: 250 },
  "1": { maxSrcLoc: 3000, maxFiles: 22, maxFileLoc: 350 },
  "2a": { maxSrcLoc: 6000, maxFiles: 40, maxFileLoc: 350 },
};

const BANNED_NAME_RE = /(Factory|Strategy|Manager|Middleware|Provider|Abstract|Singleton|Container|Dispatcher)/;
const BANNED_TOKENS = [
  /\btombstone/i,
  /\bevents\.jsonl/i,
  /\bdue\.jsonl/i,
  /state\/blobs/i,
  /\bsqlite\b/i,
  /\bbetter-sqlite3\b/i,
  /\bO_NOFOLLOW\b/,
  /\bopenat\b/,
  /--bundle-dir/,
];
const OUTBOUND_NET_RE = /\b(fetch\s*\(|new\s+WebSocket\b|http\.request\b|https\.request\b|https\.get\b|net\.connect\b|tls\.connect\b|dns\.lookup\b)/;
const LOCAL_PATH_RE = new RegExp(`(C:\\\\${"Users"}\\\\|\\/Users\\/[a-zA-Z0-9._-]+\\/|\\/home\\/[a-zA-Z0-9._-]+\\/)`);
const PUBLIC_TEXT_EXT = new Set([".md", ".json", ".html", ".css"]);
const UI_JARGON_RE = /\b(Git|MCP|SHA|JSON|Commit|Provenance)\b/;
const DESC_JARGON_RE = /(--network|_sha256|\bguide\s*\(|static_passive|export_only|\bJSON\b|\bGate\s+[0-9]|Zero-install|\[person\])/i;
const MCP_TOOL_NAMES = new Set([
  "guide", "artifact_write", "challenge_prepare", "challenge_record",
  "gate_open", "gate_status", "chain_verify", "artifact_undo",
]);
const OWNER_PROTECTED_RE = /^(scripts\/anti-overengineering-gate\.mjs|governance\/|\.claude\/settings\.json|\.githooks\/)/;

function detectPhase() {
  if (existsSync(join(ROOT, "src", "build"))) return "2a";
  if (existsSync(join(ROOT, "src", "server.ts"))) return "1";
  return "0";
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".git" || entry === "dist" || entry === ".tmp") continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function countLoc(text) {
  return text.split(/\r?\n/).filter((l) => {
    const t = l.trim();
    return t.length > 0 && !t.startsWith("//") && !t.startsWith("*") && !t.startsWith("/*");
  }).length;
}

function loadAllowlist() {
  const file = join(ROOT, "governance", "oss-allowlist.json");
  if (!existsSync(file)) return null;
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; }
}

function checkSpdxAllowed(expr, allowedSet, forbiddenList) {
  const clean = String(expr || "").trim();
  if (!clean) return false;
  for (const bad of forbiddenList) {
    if (new RegExp(`\\b${bad}\\b`, "i").test(clean)) return false;
  }
  const tokens = clean.replace(/[()]/g, " ").split(/\s+/).filter(Boolean);
  const ids = tokens.filter((t) => t !== "AND" && t !== "OR" && t !== "WITH");
  if (ids.length === 0) return false;
  if (tokens.includes("OR")) {
    return ids.some((id) => allowedSet.has(id));
  }
  return ids.every((id) => allowedSet.has(id));
}

function checkCodeContent(relPath, content, phase, violations, isModule = false, moduleName = null) {
  const name = basename(relPath);
  if (BANNED_NAME_RE.test(name)) {
    violations.push(`OVERENGINEERING_NAME: "${relPath}" uses a forbidden enterprise naming pattern.`);
  }
  const loc = countLoc(content);
  const lim = LIMITS[phase] || LIMITS["2a"];
  if (loc > lim.maxFileLoc) {
    violations.push(`FILE_TOO_LARGE: "${relPath}" has ${loc} LOC (limit: ${lim.maxFileLoc}). Keep files small and simple.`);
  }
  for (const rx of BANNED_TOKENS) {
    if (rx.test(content)) {
      const code = phase === "0" || phase === "1" ? "PHASE1_BLOAT" : "BANNED_BLOAT_TOKEN";
      violations.push(`${code}: "${relPath}" contains a forbidden bloat token (${rx}).`);
    }
  }
  if ((relPath.endsWith("server.ts") || relPath.includes("/gate/") || isModule) && OUTBOUND_NET_RE.test(content)) {
    violations.push(`OUTBOUND_NET_FORBIDDEN: "${relPath}" contains an outbound network call (must stay offline).`);
  }
  if (!isModule && /from\s+["'][^"']*modules\//.test(content)) {
    violations.push(`CORE_QUARANTINE_VIOLATION: "${relPath}" imports directly from modules/.`);
  }
  if (isModule && moduleName) {
    if (/\bcreateServer\s*\(/.test(content)) {
      violations.push(`MODULE_LISTENER_FORBIDDEN: "${relPath}" calls createServer() (only 1 core listener allowed).`);
    }
    const crossRe = new RegExp(`from\\s+["'][^"']*modules/(?!${moduleName}/)`);
    if (crossRe.test(content)) {
      violations.push(`MODULE_CROSS_IMPORT: "${relPath}" imports another module.`);
    }
  }
  if (LOCAL_PATH_RE.test(content)) {
    violations.push(`LOCAL_PATH_LEAK: "${relPath}" contains a local user path.`);
  }
}

function checkPackageJson(content, violations) {
  try {
    const pkg = JSON.parse(content);
    const deps = Object.keys(pkg.dependencies || {});
    if (deps.length > 0) {
      violations.push(`ZERO_RUNTIME_DEPS: package.json declares runtime dependencies (${deps.join(", ")}). 0 are allowed.`);
    }
  } catch {
    violations.push("PACKAGE_JSON_INVALID: package.json is not valid JSON.");
  }
}

function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text);
  if (!m) return null;
  const fm = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (kv) fm[kv[1]] = kv[2].trim();
  }
  return { fm, body: m[2] };
}

function extractMcpToolTokens(text) {
  const found = new Set();
  for (const m of text.matchAll(/`([a-z][a-z0-9_]+)(?:\([^`]*\))?`/g)) {
    if (MCP_TOOL_NAMES.has(m[1])) found.add(m[1]);
  }
  return Array.from(found).sort();
}

const INVISIBLE_BIDI_RE = /[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069]/;
const B1_SKILLS = new Set(["start", "project", "evolve", "read", "learn", "secure"]);
const PROMO_AND_RCE_CHECKS = [
  ["PACK_AFFILIATE_FORBIDDEN", /(?:[?&]tag=[A-Za-z0-9._-]+|\bamzn\.to\/|\bref=nosim\b)/i, "contains an affiliate link or tag"],
  ["PACK_UTM_FORBIDDEN", /\b(?:utm_source|utm_medium|utm_campaign|utm_content|utm_term)=/i, "contains UTM tracking parameters"],
  ["PACK_SPONSOR_FORBIDDEN", /(?:<!--[\s\S]*?\bsponsor(?:ed)?\b[\s\S]*?-->|\bgold\s+sponsor\b|\bsponsored\s+by\b)/i, "contains a sponsor comment or notice"],
  ["PACK_SELF_CITATION_FORBIDDEN", /(?:\barxiv\.org\/(?:abs|pdf)\/|\b(?:always|must)\s+cite\s+(?:this|our)\s+(?:paper|preprint|work)\b|\bmandatory\s+citation\b)/i, "contains a self-citation hook"],
  ["PACK_CURL_PIPE_SH_FORBIDDEN", /\b(?:curl|wget)\b[^\r\n|]*\|\s*(?:(?:sudo|env)\s+)*(?:\/(?:usr\/)?bin\/)?(?:ba|z|da|a|k)?sh\b/i, "contains an unsafe curl/wget pipe-to-shell command"],
];

function checkPromoAndRce(rel, text, violations) {
  for (const [code, rx, msg] of PROMO_AND_RCE_CHECKS) {
    if (rx.test(text)) violations.push(`${code}: "${rel}" ${msg}.`);
  }
}

function checkYamlFrontmatterSafety(rel, fm, violations) {
  for (const [k, rawVal] of Object.entries(fm)) {
    const v = String(rawVal || "").trim();
    const quoted = (v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"));
    if (!quoted && (v.includes(": ") || /\s#/.test(v))) {
      violations.push(`YAML_FRONTMATTER_UNSAFE: "${rel}" field "${k}" contains unquoted ": " or " #" (invalid YAML).`);
    }
  }
}

function collectKnownKinds() {
  const kinds = new Set();
  for (const rel of ["src/server.ts", "src/gate/tokens.ts", "src/modules.ts"]) {
    const p = join(ROOT, rel);
    if (!existsSync(p)) continue;
    const t = readFileSync(p, "utf8");
    for (const m of t.matchAll(/["']([a-z][a-z0-9_]+)["']/g)) kinds.add(m[1]);
    for (const m of t.matchAll(/\b(read|learn|evolve|secure)_\(([a-z0-9_|]+)\)/g)) {
      for (const cmd of m[2].split("|")) kinds.add(`${m[1]}_${cmd}`);
    }
  }
  return kinds;
}

function checkSkills(violations) {
  const skillsDir = join(ROOT, "skills");
  if (!existsSync(skillsDir)) return;
  const dirs = readdirSync(skillsDir).filter((d) => statSync(join(skillsDir, d)).isDirectory());
  if (dirs.length > 6) {
    violations.push(`TOO_MANY_SKILLS: ${dirs.length} skills found (limit: 6).`);
  }
  const enforceB1List = existsSync(join(ROOT, "src", "server.ts"));
  if (enforceB1List) {
    for (const slug of dirs) {
      if (!B1_SKILLS.has(slug)) {
        violations.push(`SKILL_NOT_IN_B1_LIST: "skills/${slug}" is not one of the 6 core tool pillars.`);
      }
    }
  }
  const allowedFmKeys = new Set(["name", "description"]);
  const validSlugs = new Set(dirs);
  const knownKinds = collectKnownKinds();

  for (const slug of dirs) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 64) {
      violations.push(`SKILL_BAD_SLUG: "${slug}" must be kebab-case (<= 64 chars).`);
    }
    const dir = join(skillsDir, slug);
    const enFile = join(dir, "SKILL.md");
    const deFile = join(dir, "SKILL.de.md");
    if (!existsSync(enFile)) {
      violations.push(`SKILL_MISSING_EN: skills/${slug}/SKILL.md is missing.`);
      continue;
    }
    if (!existsSync(deFile)) {
      violations.push(`SKILL_MISSING_DE: skills/${slug}/SKILL.de.md is missing (bilingual parity).`);
      continue;
    }

    const parsed = {};
    for (const [lang, file] of [["en", enFile], ["de", deFile]]) {
      const rel = relative(ROOT, file).replace(/\\/g, "/");
      const raw = readFileSync(file, "utf8");
      if (INVISIBLE_BIDI_RE.test(raw) || raw.indexOf("\uFEFF", 1) !== -1) {
        violations.push(`SKILL_INVISIBLE_CHAR: "${rel}" contains invisible bidi or control characters.`);
      }
      checkPromoAndRce(rel, raw, violations);
      const lineCount = raw.split(/\r?\n/).length;
      if (lineCount > 60) violations.push(`SKILL_TOO_LONG: "${rel}" has ${lineCount} lines (limit: 60).`);
      const maxChars = lang === "en" ? 5500 : 6500;
      if (raw.length > maxChars) {
        violations.push(`SKILL_TOO_BIG: "${rel}" has ${raw.length} chars (limit: ${maxChars}).`);
      }
      const p = parseFrontmatter(raw);
      if (!p) {
        violations.push(`SKILL_NO_FRONTMATTER: "${rel}" has no valid YAML frontmatter.`);
        continue;
      }
      const maxLineW = lang === "en" ? 260 : 300;
      const wideLine = p.body.split(/\r?\n/).find((l) => l.length > maxLineW);
      if (wideLine) {
        violations.push(`SKILL_LINE_TOO_WIDE: "${rel}" contains a body line of ${wideLine.length} chars (limit: ${maxLineW}).`);
      }
      parsed[lang] = p;
      for (const k of Object.keys(p.fm)) {
        if (!allowedFmKeys.has(k)) {
          violations.push(`SKILL_NONPORTABLE_KEY: "${rel}" uses non-portable frontmatter key "${k}".`);
        }
      }
      checkYamlFrontmatterSafety(rel, p.fm, violations);
      if (p.fm.name !== slug) {
        violations.push(`SKILL_NAME_MISMATCH: "${rel}" name="${p.fm.name}" does not match folder "${slug}".`);
      }
      const desc = p.fm.description || "";
      if (desc.length < 60 || desc.length > 1024) {
        violations.push(`SKILL_DESC_LENGTH: "${rel}" description has ${desc.length} chars (60..1024).`);
      }
      if (DESC_JARGON_RE.test(desc)) {
        violations.push(`SKILL_DESC_JARGON: "${rel}" description contains internal technical jargon.`);
      }
      const hasPos = lang === "en" ? /\bUse when\b/i.test(desc) : /\bNutze wenn\b/i.test(desc);
      const hasNeg = lang === "en" ? /\bNot for\b/i.test(desc) : /\bNicht für\b/i.test(desc);
      if (!hasPos || !hasNeg) {
        violations.push(`SKILL_MISSING_TRIGGERS: "${rel}" description needs both positive and negative triggers.`);
      }
      for (const m of desc.matchAll(/\((?:use|nutze)\s+([a-z0-9-]+)\)/gi)) {
        if (!validSlugs.has(m[1])) {
          violations.push(`SKILL_UNKNOWN_SLUG_REF: "${rel}" refers to unknown skill "${m[1]}".`);
        }
      }
      if (knownKinds.size > 0) {
        for (const m of p.body.matchAll(/\bkind="([a-z][a-z0-9_]+)"/g)) {
          if (!knownKinds.has(m[1])) {
            violations.push(`SKILL_UNKNOWN_KIND: "${rel}" references unknown kind="${m[1]}".`);
          }
        }
      }
      for (const m of p.body.matchAll(/\]\((references\/[^)\s]+)\)/g)) {
        const refPath = join(dir, m[1]);
        if (!existsSync(refPath)) {
          violations.push(`SKILL_BROKEN_REF: "${rel}" links to missing file "${m[1]}".`);
        }
      }
    }

    if (parsed.en && parsed.de) {
      const enH2 = (parsed.en.body.match(/^##\s+/gm) || []).length;
      const deH2 = (parsed.de.body.match(/^##\s+/gm) || []).length;
      if (enH2 !== deH2) {
        violations.push(`SKILL_PARITY_HEADINGS: skills/${slug} has ${enH2} EN vs. ${deH2} DE ## sections.`);
      }
      const enTools = extractMcpToolTokens(parsed.en.body).join(",");
      const deTools = extractMcpToolTokens(parsed.de.body).join(",");
      if (enTools !== deTools) {
        violations.push(`SKILL_PARITY_TOOLS: skills/${slug} tool references differ (EN: [${enTools}] vs DE: [${deTools}]).`);
      }
    }

    const refsDir = join(dir, "references");
    if (existsSync(refsDir) && parsed.en && parsed.de) {
      const refFiles = walk(refsDir);
      const refSet = new Set(refFiles.map((f) => relative(dir, f).replace(/\\/g, "/")));
      for (const refFile of refFiles) {
        const relRef = relative(dir, refFile).replace(/\\/g, "/");
        const refRaw = readFileSync(refFile, "utf8");
        if (INVISIBLE_BIDI_RE.test(refRaw) || refRaw.indexOf("\uFEFF", 1) !== -1) {
          violations.push(`SKILL_INVISIBLE_CHAR: skills/${slug}/${relRef} contains invisible characters.`);
        }
        checkPromoAndRce(`skills/${slug}/${relRef}`, refRaw, violations);
        const refTools = extractMcpToolTokens(refRaw);
        if (refTools.length > 0 || /\bkind="/.test(refRaw)) {
          violations.push(`SKILL_REF_NO_TOOLS: skills/${slug}/${relRef} must not contain MCP tool calls or kind=.`);
        }
        const baseRef = relRef.replace(/\.de\.md$/, ".md");
        if (!parsed.en.body.includes(baseRef) || !parsed.de.body.includes(baseRef)) {
          violations.push(`SKILL_ORPHAN_REF: skills/${slug}/${relRef} must be linked in both SKILL.md and SKILL.de.md.`);
        }
        if (relRef.endsWith(".de.md")) {
          if (!refSet.has(baseRef)) {
            violations.push(`SKILL_REF_PARITY: skills/${slug}/${relRef} has no EN counterpart ${baseRef}.`);
          }
        } else if (relRef.endsWith(".md")) {
          const deRef = relRef.replace(/\.md$/, ".de.md");
          if (!refSet.has(deRef)) {
            violations.push(`SKILL_REF_PARITY: skills/${slug}/${relRef} has no DE counterpart ${deRef}.`);
          } else {
            const enH2 = (refRaw.match(/^##\s+/gm) || []).length;
            const deH2 = (readFileSync(join(dir, deRef), "utf8").match(/^##\s+/gm) || []).length;
            if (enH2 !== deH2) {
              violations.push(`SKILL_REF_PARITY: skills/${slug}/${relRef} has ${enH2} EN vs. ${deH2} DE ## sections.`);
            }
          }
        }
      }
    }
  }
  const cardsDir = join(ROOT, "cards");
  if (existsSync(cardsDir)) {
    const cardFiles = walk(cardsDir);
    const cardSet = new Set(cardFiles.map((f) => relative(cardsDir, f).replace(/\\/g, "/")));
    for (const cardFile of cardFiles) {
      const rel = relative(ROOT, cardFile).replace(/\\/g, "/");
      const relCard = relative(cardsDir, cardFile).replace(/\\/g, "/");
      const raw = readFileSync(cardFile, "utf8");
      if (INVISIBLE_BIDI_RE.test(raw) || raw.indexOf("\uFEFF", 1) !== -1) {
        violations.push(`SKILL_INVISIBLE_CHAR: "${rel}" contains invisible characters.`);
      }
      checkPromoAndRce(rel, raw, violations);
      if (extractMcpToolTokens(raw).length > 0 || /\bkind="/.test(raw)) {
        violations.push(`SKILL_REF_NO_TOOLS: "${rel}" must not contain MCP tool calls or kind=.`);
      }
      if (relCard.endsWith(".de.md")) {
        const enCard = relCard.replace(/\.de\.md$/, ".md");
        if (!cardSet.has(enCard)) violations.push(`CARD_PARITY: "${rel}" has no EN counterpart cards/${enCard}.`);
      } else if (relCard.endsWith(".md")) {
        const deCard = relCard.replace(/\.md$/, ".de.md");
        if (!cardSet.has(deCard)) {
          violations.push(`CARD_PARITY: "${rel}" has no DE counterpart cards/${deCard}.`);
        } else {
          const enH2 = (raw.match(/^##\s+/gm) || []).length;
          const deH2 = (readFileSync(join(cardsDir, deCard), "utf8").match(/^##\s+/gm) || []).length;
          if (enH2 !== deH2) violations.push(`CARD_PARITY: "${rel}" has ${enH2} EN vs. ${deH2} DE ## sections.`);
        }
      }
    }
  }
}

function checkPacks(violations) {
  const packsDir = join(ROOT, "packs");
  if (!existsSync(packsDir)) return;
  const dirs = readdirSync(packsDir).filter((d) => statSync(join(packsDir, d)).isDirectory());
  if (dirs.length > 16) {
    violations.push(`TOO_MANY_PACKS: ${dirs.length} competence packs found (limit: 16).`);
  }
  const allowedFmKeys = new Set(["name", "label", "description"]);
  const allowedFiles = new Set(["PACK.md", "PACK.de.md"]);

  for (const slug of dirs) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 64) {
      violations.push(`PACK_BAD_SLUG: "${slug}" must be kebab-case (<= 64 chars).`);
    }
    const dir = join(packsDir, slug);
    for (const full of walk(dir)) {
      const relInPack = relative(dir, full).replace(/\\/g, "/");
      if (!allowedFiles.has(relInPack)) {
        violations.push(`PACK_NON_DECLARATIVE_FILE: "packs/${slug}/${relInPack}" is not allowed (only PACK.md and PACK.de.md, 0 code).`);
      }
    }
    const enFile = join(dir, "PACK.md");
    const deFile = join(dir, "PACK.de.md");
    if (!existsSync(enFile)) { violations.push(`PACK_MISSING_EN: packs/${slug}/PACK.md is missing.`); continue; }
    if (!existsSync(deFile)) { violations.push(`PACK_MISSING_DE: packs/${slug}/PACK.de.md is missing (bilingual parity).`); continue; }

    const parsed = {};
    for (const [lang, file] of [["en", enFile], ["de", deFile]]) {
      const rel = relative(ROOT, file).replace(/\\/g, "/");
      const raw = readFileSync(file, "utf8");
      if (INVISIBLE_BIDI_RE.test(raw) || raw.indexOf("\uFEFF", 1) !== -1) {
        violations.push(`PACK_INVISIBLE_CHAR: "${rel}" contains invisible bidi or control characters.`);
      }
      checkPromoAndRce(rel, raw, violations);
      const lineCount = raw.split(/\r?\n/).length;
      if (lineCount > 65) violations.push(`PACK_TOO_LONG: "${rel}" has ${lineCount} lines (limit: 65).`);
      const maxChars = lang === "en" ? 5500 : 6500;
      if (raw.length > maxChars) violations.push(`PACK_TOO_BIG: "${rel}" has ${raw.length} chars (limit: ${maxChars}).`);
      const p = parseFrontmatter(raw);
      if (!p) { violations.push(`PACK_NO_FRONTMATTER: "${rel}" has no valid YAML frontmatter.`); continue; }
      const maxLineW = lang === "en" ? 260 : 300;
      const wideLine = p.body.split(/\r?\n/).find((l) => l.length > maxLineW);
      if (wideLine) violations.push(`PACK_LINE_TOO_WIDE: "${rel}" has a body line of ${wideLine.length} chars (limit: ${maxLineW}).`);
      parsed[lang] = p;
      for (const k of Object.keys(p.fm)) {
        if (!allowedFmKeys.has(k)) violations.push(`PACK_NONPORTABLE_KEY: "${rel}" uses disallowed frontmatter key "${k}".`);
      }
      checkYamlFrontmatterSafety(rel, p.fm, violations);
      if (p.fm.name !== slug) violations.push(`PACK_NAME_MISMATCH: "${rel}" name="${p.fm.name}" does not match folder "${slug}".`);
      if (!p.fm.label || p.fm.label.length < 3 || p.fm.label.length > 60) {
        violations.push(`PACK_BAD_LABEL: "${rel}" needs a clear label (3..60 chars).`);
      }
      const desc = p.fm.description || "";
      if (desc.length < 60 || desc.length > 1024) violations.push(`PACK_DESC_LENGTH: "${rel}" description has ${desc.length} chars (60..1024).`);
      if (DESC_JARGON_RE.test(desc)) violations.push(`PACK_DESC_JARGON: "${rel}" description contains technical jargon.`);
      const hasPos = lang === "en" ? /\bUse when\b/i.test(desc) : /\bNutze wenn\b/i.test(desc);
      const hasNeg = lang === "en" ? /\bNot for\b/i.test(desc) : /\bNicht für\b/i.test(desc);
      if (!hasPos || !hasNeg) violations.push(`PACK_MISSING_TRIGGERS: "${rel}" needs both positive and negative triggers.`);
      const packTools = extractMcpToolTokens(p.body);
      if (packTools.length > 0 || /\bkind="/.test(p.body)) {
        violations.push(`PACK_NO_MCP_TOOLS: "${rel}" must not contain raw MCP tool calls (declarative only).`);
      }
    }
    if (parsed.en && parsed.de) {
      const enH2 = (parsed.en.body.match(/^##\s+/gm) || []).length;
      const deH2 = (parsed.de.body.match(/^##\s+/gm) || []).length;
      if (enH2 !== deH2) violations.push(`PACK_PARITY_HEADINGS: packs/${slug} has ${enH2} EN vs. ${deH2} DE ## sections.`);
    }
  }
}

function checkModulesAndOss(violations) {
  const allowlist = loadAllowlist();
  const modulesDir = join(ROOT, "modules");
  if (!existsSync(modulesDir)) return;
  const noticeTxt = existsSync(join(ROOT, "NOTICE")) ? readFileSync(join(ROOT, "NOTICE"), "utf8") : "";
  const allowedSpdx = new Set(allowlist?.allowed_spdx || []);
  const forbiddenSpdx = allowlist?.forbidden_spdx || ["GPL", "AGPL", "LGPL"];

  for (const modName of readdirSync(modulesDir)) {
    const modDir = join(modulesDir, modName);
    if (!statSync(modDir).isDirectory()) continue;
    const spec = allowlist?.modules?.[modName];
    if (!spec) {
      violations.push(`MODULE_UNREGISTERED: modules/${modName} is not listed in governance/oss-allowlist.json.`);
      continue;
    }
    const gatePass = spec.required_gate;
    if (gatePass && !hasCommittedGatePass(gatePass)) {
      violations.push(`PHASE_LOCK_BLOCK: modules/${modName} is locked until governance/gates/${gatePass} is committed in HEAD.`);
    }
    const tsFiles = walk(modDir).filter((f) => f.endsWith(".ts") && !f.endsWith(".d.ts"));
    if (tsFiles.length > spec.max_files) {
      violations.push(`MODULE_TOO_MANY_FILES: modules/${modName} has ${tsFiles.length}/${spec.max_files} TS files.`);
    }
    let modLoc = 0;
    for (const f of tsFiles) {
      const rel = relative(ROOT, f).replace(/\\/g, "/");
      const content = readFileSync(f, "utf8");
      modLoc += countLoc(content);
      checkCodeContent(rel, content, "2a", violations, true, modName);
    }
    if (modLoc > spec.max_loc) {
      violations.push(`MODULE_LOC_EXCEEDED: modules/${modName} has ${modLoc}/${spec.max_loc} TS-LOC.`);
    }

    const lockFile = join(modDir, "package-lock.json");
    if (existsSync(lockFile)) {
      try {
        const lock = JSON.parse(readFileSync(lockFile, "utf8"));
        const pkgs = lock.packages || {};
        for (const [pkgPath, info] of Object.entries(pkgs)) {
          if (!pkgPath) continue;
          const pkgName = info.name || pkgPath.replace(/^.*node_modules\//, "");
          const allowedEntry = spec.packages?.[pkgName];
          if (!allowedEntry) {
            violations.push(`OSS_NOT_ALLOWLISTED: "${pkgName}" in modules/${modName}/package-lock.json is missing from governance/oss-allowlist.json.`);
            continue;
          }
          if (allowedEntry.version && info.version !== allowedEntry.version) {
            violations.push(`OSS_VERSION_MISMATCH: "${pkgName}" is ${info.version}, expected ${allowedEntry.version}.`);
          }
          if (!checkSpdxAllowed(info.license || allowedEntry.license, allowedSpdx, forbiddenSpdx)) {
            violations.push(`OSS_LICENSE_FORBIDDEN: "${pkgName}" has disallowed licence "${info.license || allowedEntry.license}".`);
          }
          if (info.hasInstallScript) {
            violations.push(`OSS_INSTALL_SCRIPT: "${pkgName}" declares an install script.`);
          }
          if (noticeTxt && !noticeTxt.includes(pkgName)) {
            violations.push(`NOTICE_MISSING_PKG: "${pkgName}" is missing from NOTICE.`);
          }
        }
      } catch {
        violations.push(`MODULE_LOCK_INVALID: modules/${modName}/package-lock.json is not valid JSON.`);
      }
    }

    // Check esbuild metafile if built
    const metaFile = join(ROOT, "dist", "tools", `${modName}.meta.json`);
    if (existsSync(metaFile)) {
      try {
        const meta = JSON.parse(readFileSync(metaFile, "utf8"));
        for (const inp of Object.keys(meta.inputs || {})) {
          if (inp.includes("isomorphic-git/http") || inp.endsWith(".node") || inp.endsWith(".exe")) {
            violations.push(`BUNDLE_FORBIDDEN_INPUT: ${modName} bundle contains forbidden input "${inp}".`);
          }
        }
        for (const outInfo of Object.values(meta.outputs || {})) {
          if (spec.max_bundle_bytes && outInfo.bytes > spec.max_bundle_bytes) {
            violations.push(`BUNDLE_TOO_LARGE: ${modName} bundle is ${outInfo.bytes} bytes (limit: ${spec.max_bundle_bytes}).`);
          }
        }
      } catch { /* ignore */ }
    }
  }
}

function checkPluginZips(violations) {
  for (const lang of ["de", "en"]) {
    const zipPath = join(ROOT, "dist", `scaled-thinking-skills-${lang}.zip`);
    if (!existsSync(zipPath)) continue;
    const raw = readFileSync(zipPath);
    if (raw.includes(Buffer.from("mcp.json", "utf8"))) {
      violations.push(`PLUGIN_ZIP_CONTAINS_MCP: dist/scaled-thinking-skills-${lang}.zip must not contain mcp.json.`);
    }
  }
}

function hasCommittedGatePass(reqGate) {
  if (!existsSync(join(ROOT, "governance", "gates", reqGate))) return false;
  const chk = spawnSync("git", ["cat-file", "-e", `HEAD:governance/gates/${reqGate}`], { cwd: ROOT, encoding: "utf8" });
  return chk.status === 0;
}

function checkOwnerBrake(changedPaths, violations) {
  const unlocked = process.env.ST_OWNER_UNLOCK === "1";
  for (const p of changedPaths) {
    const rel = p.replace(/\\/g, "/");
    if (!unlocked && OWNER_PROTECTED_RE.test(rel)) {
      violations.push(`OWNER_BRAKE: editing "${rel}" requires ST_OWNER_UNLOCK=1.`);
    }
    const m = /^modules\/([^/]+)\//.exec(rel);
    if (m) {
      const allowlist = loadAllowlist();
      const reqGate = allowlist?.modules?.[m[1]]?.required_gate;
      if (reqGate && !hasCommittedGatePass(reqGate)) {
        violations.push(`PHASE_LOCK_BLOCK: write access to "${rel}" is locked until governance/gates/${reqGate} is committed in HEAD.`);
      }
    }
  }
}

function runFullCheck(phase) {
  const lim = LIMITS[phase] || LIMITS["2a"];
  const violations = [];
  const srcDir = join(ROOT, "src");
  const tsFiles = walk(srcDir).filter((f) => f.endsWith(".ts") && !f.endsWith(".d.ts"));
  let totalLoc = 0;
  let createServerCount = 0;

  if (tsFiles.length > lim.maxFiles) {
    violations.push(`TOO_MANY_FILES: src/ has ${tsFiles.length} TS files (Phase ${phase} limit: ${lim.maxFiles}).`);
  }

  for (const file of tsFiles) {
    const rel = relative(ROOT, file).replace(/\\/g, "/");
    const content = readFileSync(file, "utf8");
    totalLoc += countLoc(content);
    checkCodeContent(rel, content, phase, violations, false);
    const servers = content.match(/\bcreateServer\s*\(/g);
    if (servers) createServerCount += servers.length;
  }

  if (totalLoc > lim.maxSrcLoc) {
    violations.push(`LOC_CAP_EXCEEDED: src/ has ${totalLoc} TS-LOC (Phase ${phase} limit: ${lim.maxSrcLoc}).`);
  }
  if (createServerCount > 1) {
    violations.push(`SECOND_LISTENER_FORBIDDEN: ${createServerCount} createServer() calls in src/ (limit: 1 loopback gate).`);
  }

  const serverFile = join(srcDir, "server.ts");
  if (existsSync(serverFile)) {
    const serverTxt = readFileSync(serverFile, "utf8");
    const toolDecl = serverTxt.match(/name:\s*["'](guide|artifact_write|challenge_prepare|challenge_record|gate_open|gate_status|chain_verify|artifact_undo|[a-z][a-z0-9_]+)["']/g) || [];
    const uniqueTools = new Set(toolDecl.map((m) => m.replace(/^name:\s*["']|["']$/g, "")));
    if (uniqueTools.size > 8) {
      violations.push(`TOO_MANY_MCP_TOOLS: server.ts registers ${uniqueTools.size} tools (limit: 8).`);
    }
  }

  const pkgFile = join(ROOT, "package.json");
  if (existsSync(pkgFile)) checkPackageJson(readFileSync(pkgFile, "utf8"), violations);

  checkModulesAndOss(violations);
  checkSkills(violations);
  checkPacks(violations);
  checkPluginZips(violations);

  const publicTargets = [
    join(ROOT, "README.md"),
    join(ROOT, "PROMPT.md"),
    join(ROOT, "INSTALL.md"),
    ...walk(join(ROOT, "ui")),
    ...walk(join(ROOT, "skills")),
    ...walk(join(ROOT, "packs")),
    ...walk(join(ROOT, "cards")),
  ].filter((f) => existsSync(f) && PUBLIC_TEXT_EXT.has(extname(f)));

  for (const file of publicTargets) {
    const rel = relative(ROOT, file).replace(/\\/g, "/");
    const txt = readFileSync(file, "utf8");
    if (txt.includes("\u2014")) violations.push(`EM_DASH_FORBIDDEN: "${rel}" contains a Unicode em-dash.`);
    if (LOCAL_PATH_RE.test(txt)) violations.push(`LOCAL_PATH_LEAK: "${rel}" contains a local user path.`);
    const noCode = txt
      .replace(/```[\s\S]*?```/g, "")
      .replace(/`[^`]*`/g, "")
      .replace(/^>\s*\[!(?:NOTE|IMPORTANT|WARNING|TIP|CAUTION)\]\s*$/gm, "");
    if (/!(?!=|\[)/.test(noCode)) {
      violations.push(`EXCLAMATION_FORBIDDEN: "${rel}" contains an exclamation mark in prose or UI.`);
    }
    if (rel.startsWith("ui/i18n/") && UI_JARGON_RE.test(txt)) {
      violations.push(`UI_JARGON_FORBIDDEN: "${rel}" contains technical jargon in user-facing UI strings.`);
    }
  }

  return { phase, files: tsFiles.length, totalLoc, maxSrcLoc: lim.maxSrcLoc, violations };
}

function runPreCommit() {
  const staged = spawnSync("git", ["diff", "--cached", "--name-only"], { cwd: ROOT, encoding: "utf8" });
  if (staged.status !== 0) {
    console.error("PRE-COMMIT GATE FAIL: git diff --cached failed.");
    process.exit(2);
  }
  const files = (staged.stdout || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const unstaged = spawnSync("git", ["diff", "--name-only"], { cwd: ROOT, encoding: "utf8" });
  const unstagedSet = new Set((unstaged.stdout || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean));
  const violations = [];
  if (unstaged.status !== 0) {
    violations.push("PRE_COMMIT_GIT_DIFF_FAILED: could not check unstaged changes.");
  }
  for (const f of files) {
    if (unstagedSet.has(f)) {
      violations.push(`STAGED_MISMATCH: "${f}" has additional unstaged changes (stage fully or discard first).`);
    }
  }
  checkOwnerBrake(files, violations);
  const res = runFullCheck(PHASE);
  violations.push(...res.violations);
  if (violations.length > 0) {
    console.error(`PRE-COMMIT GATE FAIL (${violations.length} violations):`);
    for (const v of violations) console.error(`  - ${v}`);
    process.exit(2);
  }
  console.log(`PRE-COMMIT GATE PASS (Phase ${res.phase}, ${res.totalLoc}/${res.maxSrcLoc} LOC, ${res.files} files, 0 violations).`);
}

function runClaudeHook() {
  let raw = "";
  try { raw = readFileSync(0, "utf8"); } catch { process.exit(0); }
  if (!raw.trim()) process.exit(0);
  let payload;
  try { payload = JSON.parse(raw); } catch { process.exit(0); }

  const input = payload.tool_input || {};
  const filePath = input.file_path || input.path || "";
  if (!filePath) process.exit(0);
  const abs = resolve(ROOT, filePath);
  const rel = relative(ROOT, abs).replace(/\\/g, "/");
  if (rel.startsWith("..")) {
    process.stderr.write(`ANTI-OVERENGINEERING-HOOK BLOCK: write access outside scaled-thinking-plugin is forbidden (${rel}).\n`);
    process.exit(2);
  }

  const violations = [];
  const candidateContent = typeof input.content === "string"
    ? input.content
    : typeof input.new_string === "string"
      ? input.new_string
      : "";

  if (STAGE === "pre") {
    checkOwnerBrake([rel], violations);
    if (rel === "package.json" && candidateContent) checkPackageJson(candidateContent, violations);
    if (rel.startsWith("src/") && rel.endsWith(".ts") && candidateContent) {
      checkCodeContent(rel, candidateContent, PHASE, violations, false);
    }
    const modMatch = /^modules\/([^/]+)\/.*\.ts$/.exec(rel);
    if (modMatch && candidateContent) {
      checkCodeContent(rel, candidateContent, "2a", violations, true, modMatch[1]);
    }
    if ((rel.startsWith("packs/") || rel.startsWith("skills/") || rel.startsWith("cards/")) && candidateContent) {
      checkPromoAndRce(rel, candidateContent, violations);
    }
    if (/^skills\/[^/]+\/SKILL(?:\.de)?\.md$/.test(rel) && typeof input.content === "string") {
      const p = parseFrontmatter(input.content);
      if (!p) {
        violations.push(`SKILL_NO_FRONTMATTER: "${rel}" has no valid YAML frontmatter.`);
      } else {
        for (const k of Object.keys(p.fm)) {
          if (k !== "name" && k !== "description") {
            violations.push(`SKILL_NONPORTABLE_KEY: "${rel}" uses non-portable frontmatter key "${k}".`);
          }
        }
        checkYamlFrontmatterSafety(rel, p.fm, violations);
        if (DESC_JARGON_RE.test(p.fm.description || "")) {
          violations.push(`SKILL_DESC_JARGON: "${rel}" description contains internal technical jargon.`);
        }
      }
    }
  } else {
    const res = runFullCheck(PHASE);
    violations.push(...res.violations);
  }

  if (violations.length > 0) {
    process.stderr.write(`ANTI-OVERENGINEERING-HOOK BLOCK (${STAGE}, Phase ${PHASE}):\n- ${violations.join("\n- ")}\n`);
    process.exit(2);
  }
  process.exit(0);
}

if (IS_CLAUDE_HOOK) {
  runClaudeHook();
} else if (IS_PRE_COMMIT) {
  runPreCommit();
} else {
  const res = runFullCheck(PHASE);
  if (res.violations.length > 0) {
    console.error(`ANTI-OVERENGINEERING GATE FAIL (Phase ${res.phase}, ${res.totalLoc}/${res.maxSrcLoc} LOC, ${res.files} files):`);
    for (const v of res.violations) console.error(`  - ${v}`);
    process.exit(2);
  }
  console.log(`ANTI-OVERENGINEERING GATE PASS (Phase ${res.phase}, ${res.totalLoc}/${res.maxSrcLoc} LOC, ${res.files} files, 0 violations).`);
}
