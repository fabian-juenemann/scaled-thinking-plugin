#!/usr/bin/env node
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
    central.writeUInt16LE(0, 38);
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
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

const PKG_VERSION = String(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version || "0.9.1");

function packLang(lang) {
  const manifestPath = join(ROOT, "packaging", "chat-plugin", `codex-plugin.${lang}.json`);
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
    const skillSrc = lang === "de" ? join(childDir, "SKILL.de.md") : join(childDir, "SKILL.md");
    if (!existsSync(skillSrc)) continue;
    entries.push({ name: `skills/${child}/SKILL.md`, data: readFileSync(skillSrc) });

    const refsDir = join(childDir, "references");
    if (existsSync(refsDir)) {
      for (const full of walkFiles(refsDir).sort()) {
        const relRef = relative(refsDir, full).replace(/\\/g, "/");
        if (lang === "en") {
          if (relRef.endsWith(".de.md")) continue;
          entries.push({ name: `skills/${child}/references/${relRef}`, data: readFileSync(full) });
        } else {
          if (relRef.endsWith(".de.md")) {
            const target = relRef.replace(/\.de\.md$/, ".md");
            entries.push({ name: `skills/${child}/references/${target}`, data: readFileSync(full) });
          } else {
            const deSibling = full.replace(/\.md$/, ".de.md");
            if (!existsSync(deSibling)) {
              entries.push({ name: `skills/${child}/references/${relRef}`, data: readFileSync(full) });
            }
          }
        }
      }
    }
  }

  const packsRoot = join(ROOT, "packs");
  if (existsSync(packsRoot)) {
    for (const child of readdirSync(packsRoot).sort()) {
      const childDir = join(packsRoot, child);
      if (!statSync(childDir).isDirectory()) continue;
      const packSrc = lang === "de" ? join(childDir, "PACK.de.md") : join(childDir, "PACK.md");
      if (!existsSync(packSrc)) continue;
      entries.push({ name: `packs/${child}/PACK.md`, data: readFileSync(packSrc) });
    }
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
    throw new Error(`pack-plugin(${lang}): forbidden mcp.json detected in skills-only plugin`);
  }
  const skillCount = entries.filter((e) => /^skills\/[^/]+\/SKILL\.md$/.test(e.name)).length;
  const packCount = entries.filter((e) => /^packs\/[^/]+\/PACK\.md$/.test(e.name)).length;
  if (skillCount !== 6 || packCount !== 16) {
    throw new Error(`pack-plugin(${lang}): expected 6 skills and 16 packs, got ${skillCount} skills and ${packCount} packs`);
  }
  for (const e of entries) {
    if (e.name.endsWith(".de.md")) {
      throw new Error(`pack-plugin(${lang}): raw localized duplicate "${e.name}" leaked into single-language ZIP`);
    }
    if (!e.name.endsWith("/SKILL.md")) continue;
    const slug = e.name.split("/")[1];
    const text = e.data.toString("utf8");
    for (const m of text.matchAll(/\]\((references\/[^)\s]+)\)/g)) {
      const expected = `skills/${slug}/${m[1]}`;
      if (!entryNames.has(expected)) {
        throw new Error(`pack-plugin(${lang}): broken link "${m[1]}" in ${e.name} (expected ${expected})`);
      }
    }
  }

  const outPath = join(DIST, `scaled-thinking-skills-${lang}.zip`);
  const zipData = writeZip(entries);
  writeFileSync(outPath, zipData);
  console.log(`Packed ${outPath} (${zipData.length} bytes, ${entries.length} entries)`);
}

packLang("de");
packLang("en");
