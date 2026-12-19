#!/usr/bin/env node
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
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

const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const version = String(pkg.version || "1.0.0");
const manifestPath = join(ROOT, "packaging", "mcpb", "manifest.json");
const serverPath = join(DIST, "server.mjs");
if (!existsSync(manifestPath) || !existsSync(serverPath)) {
  console.error("pack-mcpb: run `npm run build` first; missing manifest.json or dist/server.mjs");
  process.exit(1);
}

const manifestObj = JSON.parse(readFileSync(manifestPath, "utf8"));
manifestObj.version = version;
const manifestBuf = Buffer.from(JSON.stringify(manifestObj, null, 2) + "\n", "utf8");

const entries = [
  { name: "manifest.json", data: manifestBuf },
  { name: "CODE-MODE.md", data: readFileSync(join(ROOT, "CODE-MODE.md")) },
  { name: "code-mode.mjs", data: readFileSync(join(DIST, "code-mode.mjs")) },
  { name: "worksheets.html", data: readFileSync(join(DIST, "worksheets.html")) },
  { name: "code-mode.d.mts", data: readFileSync(join(DIST, "code-mode.d.mts")) },
  { name: "server.mjs", data: readFileSync(serverPath) },
];
for (const doc of ["LICENSE", "LICENSE-CC-BY-4.0", "NOTICE"]) {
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
    if (rel.endsWith("social-preview.jpg") || /^ui\/(?:worksheet|journal|i18n\/(?:worksheets|journal)\.json)/.test(rel)) continue;
    entries.push({ name: rel, data: readFileSync(full) });
  }
}

const zipData = writeZip(entries);
const outIdx = process.argv.indexOf("--out");
if (outIdx >= 0 && process.argv[outIdx + 1]) {
  const customOut = resolve(process.argv[outIdx + 1]);
  mkdirSync(dirname(customOut), { recursive: true });
  writeFileSync(customOut, zipData);
  console.log(`Packed ${customOut} (${zipData.length} bytes, ${entries.length} entries, v${version})`);
} else {
  const outPath = join(DIST, "scaled-thinking.mcpb");
  const versionedPath = join(DIST, `scaled-thinking-v${version}.mcpb`);
  writeFileSync(outPath, zipData);
  writeFileSync(versionedPath, zipData);
  console.log(`Packed ${outPath} and ${versionedPath} (${zipData.length} bytes, ${entries.length} entries, v${version})`);
}
