#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { writeZip } from "./zip.mjs";
import { guideMatcher } from "../packaging/enhanced.mjs";
import { taskPath, taskSkills } from "./task-skills.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const DIST = join(ROOT, "dist");
mkdirSync(DIST, { recursive: true });

function walkFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

function sha256File(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function resolveCommit(argv) {
  const idx = argv.indexOf("--commit");
  if (idx >= 0 && argv[idx + 1] && /^[0-9a-f]{40}$/i.test(argv[idx + 1])) {
    return argv[idx + 1].toLowerCase();
  }
  const status = spawnSync("git", ["status", "--porcelain", "--untracked-files=normal"], { cwd: ROOT, encoding: "utf8", windowsHide: true });
  if (status.status !== 0 || status.stdout.trim()) return "0".repeat(40);
  const git = spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8", windowsHide: true });
  const head = (git.stdout || "").trim();
  return /^[0-9a-f]{40}$/i.test(head) ? head.toLowerCase() : "0".repeat(40);
}

const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const version = String(pkg.version || "1.0.0");
const contract = JSON.parse(readFileSync(join(ROOT, "contracts/manifest.v1.schema.json"), "utf8"));
if (!new RegExp(contract.properties.version.pattern).test(version)) throw new Error("Version does not match the release manifest schema");
const commit = resolveCommit(process.argv.slice(2));
if (commit === "0".repeat(40)) console.log("Local preview with no release commit. Keep these files local.");

for (const req of ["launcher.mjs", "server.mjs", "install.mjs", "code-mode.mjs", "code-mode.d.mts", "worksheets.html"]) {
  if (!existsSync(join(DIST, req))) {
    console.error(`pack-release: missing dist/${req}; run \`npm run build\` first.`);
    process.exit(1);
  }
}

// 1. Artifact 1: .mcpb (Claude Desktop + Cherry Studio)
const profilesOnly = process.argv.includes("--profiles");
const outIndex = process.argv.indexOf("--out-dir");
if (outIndex >= 0 && !process.argv[outIndex + 1]) throw new Error("--out-dir requires a directory");
const out = outIndex < 0 ? DIST : resolve(process.argv[outIndex + 1]);
mkdirSync(out, { recursive: true });
const mcpbPath = join(out, `scaled-thinking-v${version}.mcpb`);
if (!profilesOnly) {
  const args = outIndex < 0 ? [] : ["--out", mcpbPath];
  const packed = spawnSync(process.execPath, [join(ROOT, "scripts", "pack-mcpb.mjs"), ...args], {
    cwd: ROOT, encoding: "utf8", windowsHide: true,
  });
  if (packed.status !== 0 || !existsSync(mcpbPath))
    throw new Error(packed.stderr || packed.stdout || "Missing desktop bundle");
}

// 2. Artifact 2: Full release ZIP with collision-free thin plugin manifests
const jsonBuf = (obj) => Buffer.from(JSON.stringify(obj, null, 2) + "\n", "utf8");
const author = { name: "Fabian Jünemann", url: "https://fabian-juenemann.com" };
const description = "Local competence-enhancing toolkit for study, learning, business and entrepreneurship: verify AI advice and numbers, build sandboxed or clearly marked prototypes, check exact quotes and study locally.";

const agentPluginManifest = {
  $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
  name: "scaled-thinking",
  version,
  description,
  author,
  homepage: "https://scaled-thinking.com",
  license: "Apache-2.0",
  keywords: ["scaled-thinking", "coaching", "study", "business", "entrepreneurship", "local-first"],
  extensions: {
    "com.openai": {
      interface: {
        displayName: "scaled-thinking",
        shortDescription: "Verify AI, study & test ideas",
        longDescription: "Local competence-enhancing toolkit for study, learning, business and entrepreneurship. Check AI recommendations and numbers yourself, build ideas into sandboxed or clearly marked prototypes, verify exact quotes, and retain what you learn. File checks and private tests run locally on your device; chat messages are processed by your AI app.",
        developerName: "Fabian Jünemann",
        category: "Productivity",
        capabilities: ["Read", "Write"],
        websiteURL: "https://scaled-thinking.com",
        brandColor: "#2f5bea",
        brandColorDark: "#7c9cff",
        logo: "./assets/logo.png",
        composerIcon: "./assets/logo.png",
        defaultPrompt: [
          "Show me what I can do with you, and help me pick where to start.",
          "Stress-test a business idea, numbers or AI advice with me before I decide.",
          "Quiz me on a study topic first, then help me close the gaps so it sticks.",
        ],
      },
    },
  },
};

const agentPluginMcp = {
  $schema: "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
  mcpServers: {
    "scaled-thinking": {
      type: "stdio",
      command: "node",
      args: ["${PLUGIN_ROOT}/server.mjs"],
      cwd: "${PLUGIN_ROOT}",
    },
  },
};

const antigravityManifest = {
  name: "scaled-thinking",
  version,
  description,
  author,
  homepage: "https://scaled-thinking.com",
  license: "Apache-2.0",
};

const antigravityMcp = {
  mcpServers: {
    "scaled-thinking": {
      command: "node",
      args: ["${PLUGIN_ROOT}/server.mjs"],
    },
  },
};

const claudePluginManifest = {
  name: "scaled-thinking",
  version,
  description,
  author,
  homepage: "https://scaled-thinking.com",
  license: "Apache-2.0",
  mcpServers: {
    "scaled-thinking": {
      command: "node",
      args: ["${CLAUDE_PLUGIN_ROOT}/server.mjs"],
    },
  },
};

const entries = [
  { name: "launcher.mjs", data: readFileSync(join(DIST, "launcher.mjs")) },
  { name: "CODE-MODE.md", data: readFileSync(join(ROOT, "CODE-MODE.md")) },
  { name: "code-mode.mjs", data: readFileSync(join(DIST, "code-mode.mjs")) },
  { name: "worksheets.html", data: readFileSync(join(DIST, "worksheets.html")) },
  { name: "code-mode.d.mts", data: readFileSync(join(DIST, "code-mode.d.mts")) },
  { name: "server.mjs", data: readFileSync(join(DIST, "server.mjs")) },
  { name: "install.mjs", data: readFileSync(join(DIST, "install.mjs")) },
  { name: "plugin.json", data: jsonBuf(agentPluginManifest) },
  { name: "mcp.json", data: jsonBuf(agentPluginMcp) },
  { name: ".antigravity-plugin/plugin.json", data: jsonBuf(antigravityManifest) },
  { name: "mcp_config.json", data: jsonBuf(antigravityMcp) },
  { name: ".claude-plugin/plugin.json", data: jsonBuf(claudePluginManifest) },
];

for (const doc of ["INSTALL.md", "LICENSE", "LICENSE-CC-BY-4.0", "NOTICE"]) {
  const full = join(ROOT, doc);
  if (existsSync(full)) entries.push({ name: doc, data: readFileSync(full) });
}

const toolsDir = join(DIST, "tools");
if (existsSync(toolsDir)) {
  for (const name of readdirSync(toolsDir).sort()) {
    if (!name.endsWith(".mjs")) continue;
    entries.push({ name: `tools/${name}`, data: readFileSync(join(toolsDir, name)) });
  }
}

for (const folder of ["assets", "ui", "skills", "packs", "cards", "contracts", "examples"]) {
  if (profilesOnly && folder === "examples") continue;
  for (const full of walkFiles(join(ROOT, folder))) {
    const rel = relative(ROOT, full).replace(/\\/g, "/");
    if (rel.endsWith("social-preview.jpg") || /^ui\/(?:worksheet|journal|i18n\/(?:worksheets|journal)\.json)/.test(rel)) continue;
    entries.push({ name: rel, data: readFileSync(full) });
  }
}

// An installable plugin uses one task catalogue, one server and one identity.
// Enhanced adds local hooks. Never place those hooks in the Standard archive.
if (profilesOnly) {
  const { catalog, describe } = await import("../dist/task-code-mode.mjs");
  const specs = Object.fromEntries(Object.keys(catalog().directory).map(id => [id, describe(id)]));
  const plugin = entries.filter(e => !["launcher.mjs", "install.mjs", "INSTALL.md"].includes(e.name)).map(({ name, data }) => ({
      name: taskPath(name), data: ["server.mjs", "code-mode.mjs"].includes(name)
        ? readFileSync(join(DIST, "task-" + name)) : data,
    }));
  plugin.push(...taskSkills(specs), { name: "README.md", data: readFileSync(join(ROOT, "docs/CONFIGURATIONS.md")) });
  // The extracted archive is also a self-contained local marketplace. No account or URL is needed.
  plugin.push({ name: ".agents/plugins/marketplace.json", data: jsonBuf({
    name: "scaled-thinking-local",
    plugins: [{ name: agentPluginManifest.name, source: { source: "local", path: "./" },
      policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" }, category: "Productivity" }],
  }) });
  const command = 'node "${CLAUDE_PLUGIN_ROOT}/hooks/enhanced.mjs"';
  const handler = { type: "command", command, timeout: 5 };
  const hooks = {
    UserPromptSubmit: [{ hooks: [handler] }],
    PostToolUse: [{ matcher: guideMatcher, hooks: [handler] }],
    Stop: [{ hooks: [handler] }],
  };
  const optional = [
    { name: "hooks/hooks.json", data: jsonBuf({ hooks }) },
    { name: "hooks/enhanced.mjs", data: readFileSync(join(ROOT, "packaging/enhanced.mjs")) },
    { name: "AGENTS-SNIPPET.md", data: readFileSync(join(ROOT, "examples/AGENTS-SNIPPET.md")) },
  ];
  // Declare the file explicitly so local Codex installations discover all three hooks for review.
  const enhancedManifest = structuredClone(agentPluginManifest);
  enhancedManifest.extensions["com.openai"].hooks = "./hooks/hooks.json";
  const enhanced = plugin.map(file => file.name === "plugin.json" ? { ...file, data: jsonBuf(enhancedManifest) } : file);
  for (const [mode, files] of [["standard", plugin], ["enhanced", [...enhanced, ...optional]]]) {
    const names = new Set(files.map(e => e.name));
    if (files.length !== names.size || files.filter(e => e.name.endsWith("/SKILL.md")).length !== 6)
      throw new Error("Invalid task plugin layout");
    for (const id of Object.keys(specs)) {
      const uri = specs[id].uri;
      if (uri && !names.has(uri.replace("skill://", "skills/"))) throw new Error("Missing resource " + uri);
    }
    const path = join(out, "scaled-thinking-" + mode + "-v" + version + ".zip");
    writeFileSync(path, writeZip(files));
    console.log("Packed " + path + " sha256=" + sha256File(path));
  }
  process.exit(0);
}

const zipPath = join(out, `scaled-thinking-v${version}.zip`);
const zipData = writeZip(entries);
writeFileSync(zipPath, zipData);

// 3. Artifact 3: Canonical release manifest (scaled-thinking/manifest/v1)
const manifestRun = spawnSync(
  process.execPath,
  [
    join(DIST, "install.mjs"),
    "manifest",
    "--version",
    version,
    "--commit",
    commit,
    "--zip",
    zipPath,
    "--mcpb",
    mcpbPath,
    "--install-md",
    join(ROOT, "INSTALL.md"),
  ],
  { cwd: ROOT, encoding: "utf8", windowsHide: true }
);
if (manifestRun.status !== 0) {
  console.error(manifestRun.stderr || manifestRun.stdout || "pack-release: install.mjs manifest failed");
  process.exit(1);
}

const manifestPath = join(out, "manifest.json");
writeFileSync(manifestPath, manifestRun.stdout, "utf8");
const parsed = JSON.parse(manifestRun.stdout);
const actualZipSha = sha256File(zipPath);
const actualMcpbSha = sha256File(mcpbPath);
const actualManifestSha = sha256File(manifestPath);

if (parsed.artifacts?.release_zip?.sha256 !== actualZipSha || parsed.artifacts?.mcpb?.sha256 !== actualMcpbSha) {
  console.error("pack-release: manifest SHA-256 verification failed");
  process.exit(1);
}

console.log(`Release v${version} (commit ${commit}) packed (3 release files):`);
console.log(`  1. ${mcpbPath} (${statSync(mcpbPath).size} bytes) sha256=${actualMcpbSha}`);
console.log(`  2. ${zipPath} (${statSync(zipPath).size} bytes, ${entries.length} entries) sha256=${actualZipSha}`);
console.log(`  3. ${manifestPath} (${statSync(manifestPath).size} bytes) sha256=${actualManifestSha}`);
