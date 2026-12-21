#!/usr/bin/env node
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { writeZip } from "./zip.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const outIndex = process.argv.indexOf("--out-dir");
if (outIndex >= 0 && !process.argv[outIndex + 1]) throw new Error("--out-dir requires a directory");
const DIST = outIndex < 0 ? join(ROOT, "dist") : resolve(process.argv[outIndex + 1]);
mkdirSync(DIST, { recursive: true });

function walkFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const PKG_VERSION = String(pkg.version || "1.0.0");

function packSkills() {
  const manifestPath = join(ROOT, "packaging", "chat-plugin", `codex-plugin.en.json`);
  const assetFiles = ["logo-light-256.png", "logo-dark-256.png", "logo-light-64.png", "logo-dark-64.png"];
  if (!existsSync(manifestPath)) {
    throw new Error(`pack-plugin: missing ${manifestPath}`);
  }
  const manifestObj = JSON.parse(readFileSync(manifestPath, "utf8"));
  manifestObj.version = PKG_VERSION;

  // Skills-only ChatGPT/Codex plugin ZIP (0 mcp.json -> zero collision with local STDIO MCP in ~/.codex/config.toml)
  const entries = [
    { name: ".codex-plugin/plugin.json", data: Buffer.from(JSON.stringify(manifestObj, null, 2) + "\n", "utf8") },
  ];
  for (const doc of ["LICENSE", "LICENSE-CC-BY-4.0", "NOTICE"]) {
    const p = join(ROOT, doc);
    if (!existsSync(p)) throw new Error(`pack-plugin: missing ${doc}`);
    entries.push({ name: doc, data: readFileSync(p) });
  }
  for (const fname of assetFiles) {
    const p = join(ROOT, "assets", fname);
    if (!existsSync(p)) throw new Error(`pack-plugin: missing assets/${fname}`);
    entries.push({ name: `assets/${fname}`, data: readFileSync(p) });
  }

  const skillsRoot = join(ROOT, "skills");
  for (const child of readdirSync(skillsRoot).sort()) {
    const childDir = join(skillsRoot, child);
    if (!statSync(childDir).isDirectory()) continue;
    const skillSrc = join(childDir, "SKILL.md");
    if (!existsSync(skillSrc)) continue;
    entries.push({ name: `skills/${child}/SKILL.md`, data: readFileSync(skillSrc) });

    const refsDir = join(childDir, "references");
    if (existsSync(refsDir)) {
      for (const full of walkFiles(refsDir).sort()) {
        const relRef = relative(refsDir, full).replace(/\\/g, "/");
        if (/\.[a-z]{2,3}(?:[-_][a-z0-9]{2,8})*\.md$/i.test(relRef)) throw new Error("Duplicate reference: " + relRef);
        entries.push({ name: "skills/" + child + "/references/" + relRef, data: readFileSync(full) });
      }
    }
  }

  const packsRoot = join(ROOT, "packs");
  if (existsSync(packsRoot)) {
    for (const child of readdirSync(packsRoot).sort()) {
      const childDir = join(packsRoot, child);
      if (!statSync(childDir).isDirectory()) continue;
      const packSrc = join(childDir, "PACK.md");
      if (!existsSync(packSrc)) continue;
      entries.push({ name: `packs/${child}/PACK.md`, data: readFileSync(packSrc) });
    }
  }

  for (const full of walkFiles(join(ROOT, "cards")).sort()) {
    entries.push({ name: relative(ROOT, full).replaceAll("\\", "/"), data: readFileSync(full) });
  }

  const examplesDir = join(ROOT, "examples");
  if (existsSync(examplesDir)) {
    for (const full of walkFiles(examplesDir).sort()) {
      entries.push({ name: relative(ROOT, full).replace(/\\/g, "/"), data: readFileSync(full) });
    }
  }

  // Self-verify zero mcp.json, zero raw .de.md duplicates, required skills/packs/licences and zero broken relative references
  const entryNames = new Set(entries.map((e) => e.name));
  if (entryNames.has("mcp.json") || entryNames.has(".mcp.json")) {
    throw new Error(`pack-plugin: forbidden mcp.json detected in skills-only plugin`);
  }
  const skillCount = entries.filter((e) => /^skills\/[^/]+\/SKILL\.md$/.test(e.name)).length;
  const packCount = entries.filter((e) => /^packs\/[^/]+\/PACK\.md$/.test(e.name)).length;
  if (skillCount !== 6 || packCount !== 16) {
    throw new Error(`pack-plugin: expected 6 skills and 16 packs, got ${skillCount} skills and ${packCount} packs`);
  }
  for (const e of entries) {
    if (e.name.endsWith(".de.md")) {
      throw new Error(`pack-plugin: raw localized duplicate "${e.name}" leaked into single-language ZIP`);
    }
    if (!e.name.endsWith("/SKILL.md")) continue;
    const slug = e.name.split("/")[1];
    const text = e.data.toString("utf8");
    for (const m of text.matchAll(/\]\((references\/[^)\s]+)\)/g)) {
      const expected = `skills/${slug}/${m[1]}`;
      if (!entryNames.has(expected)) {
        throw new Error(`pack-plugin: broken link "${m[1]}" in ${e.name} (expected ${expected})`);
      }
    }
  }

  const outPath = join(DIST, `scaled-thinking-skills-en.zip`);
  const zipData = writeZip(entries);
  writeFileSync(outPath, zipData);
  console.log(`Packed ${outPath} (${zipData.length} bytes, ${entries.length} entries)`);
}

function packRemote() {
  const { version, homepage, author, license } = pkg;
  const entries = [
    { name: "README.md", data: readFileSync(join(ROOT, "docs/REMOTE.md")) },
    { name: "package.json", data: JSON.stringify({ private: true, type: "module", version, homepage, author, license }, null, 2) + "\n" },
  ];
  // Never walk dist. The desktop server, worksheets and local connectors are separate products.
  for (const name of ["dist/remote/worker.mjs", "dist/remote/wrangler.json", "scripts/online.mjs", "scripts/zip.mjs", "scripts/task-skills.mjs",
    "assets/logo.png", "LICENSE", "LICENSE-CC-BY-4.0", "NOTICE"]) {
    entries.push({ name, data: readFileSync(join(ROOT, name)) });
  }
  const out = join(DIST, "scaled-thinking-remote-v" + version + ".zip");
  writeFileSync(out, writeZip(entries));
  console.log("Packed " + out);
}

if (process.argv[2] === "--remote") packRemote();
else packSkills();
