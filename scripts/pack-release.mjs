#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

const ROOT = resolve(import.meta.dirname, "..");
const DIST = join(ROOT, "dist");
mkdirSync(DIST, { recursive: true });

function writeZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name.replace(/\\/g, "/"), "utf8");
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const compressed = deflateRawSync(raw, { level: 6 });
    const checksum = crc32(raw) >>> 0;

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x5421, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);
    localParts.push(local, compressed);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x5421, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);
    offset += local.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralBuf, eocd]);
}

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
  const git = spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8", windowsHide: true });
  const head = (git.stdout || "").trim();
  return /^[0-9a-f]{40}$/i.test(head) ? head.toLowerCase() : "0".repeat(40);
}

const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const version = String(pkg.version || "0.9.1");
const commit = resolveCommit(process.argv.slice(2));

for (const req of ["launcher.mjs", "server.mjs", "install.mjs"]) {
  if (!existsSync(join(DIST, req))) {
    console.error(`pack-release: missing dist/${req}; run \`npm run build\` first.`);
    process.exit(1);
  }
}

// 1. Artifact 1: .mcpb (Claude Desktop + Cherry Studio)
const mcpbRun = spawnSync(process.execPath, [join(ROOT, "scripts", "pack-mcpb.mjs")], {
  cwd: ROOT,
  encoding: "utf8",
  windowsHide: true,
});
if (mcpbRun.status !== 0) {
  console.error(mcpbRun.stderr || mcpbRun.stdout || "pack-release: pack-mcpb failed");
  process.exit(1);
}
const mcpbPath = join(DIST, `scaled-thinking-v${version}.mcpb`);
if (!existsSync(mcpbPath)) {
  console.error(`pack-release: expected ${mcpbPath} after pack-mcpb`);
  process.exit(1);
}

// 2. Artifact 2: Full release ZIP with collision-free thin plugin manifests
const jsonBuf = (obj) => Buffer.from(JSON.stringify(obj, null, 2) + "\n", "utf8");
const author = { name: "scaled-thinking.com", url: "https://scaled-thinking.com" };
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
        developerName: "scaled-thinking.com",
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
  for (const full of walkFiles(join(ROOT, folder))) {
    const rel = relative(ROOT, full).replace(/\\/g, "/");
    if (rel.endsWith("social-preview.jpg")) continue;
    entries.push({ name: rel, data: readFileSync(full) });
  }
}

const zipPath = join(DIST, `scaled-thinking-v${version}.zip`);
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

const manifestPath = join(DIST, "manifest.json");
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
