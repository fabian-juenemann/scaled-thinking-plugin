#!/usr/bin/env node
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "esbuild";

const ROOT = resolve(import.meta.dirname, "..");
const DIST = join(ROOT, "dist");
mkdirSync(DIST, { recursive: true });

const toolHashes = {};
const modulesDir = join(ROOT, "modules");
if (existsSync(modulesDir)) {
  const toolsDist = join(DIST, "tools");
  for (const modName of readdirSync(modulesDir).sort()) {
    const entry = join(modulesDir, modName, "cli.ts");
    if (!existsSync(entry)) continue;
    mkdirSync(toolsDist, { recursive: true });
    const out = join(toolsDist, `${modName}.mjs`);
    const metaOut = join(toolsDist, `${modName}.meta.json`);
    const modNodeModules = join(modulesDir, modName, "node_modules");
    const res = await build({
      entryPoints: [entry],
      outfile: out,
      bundle: true,
      format: "esm",
      platform: "node",
      target: "node22",
      loader: { ".toml": "text" },
      nodePaths: existsSync(modNodeModules) ? [modNodeModules] : [],
      metafile: true,
      sourcemap: false,
      logLevel: "warning",
    });
    writeFileSync(metaOut, JSON.stringify(res.metafile, null, 2) + "\n", "utf8");
    const raw = readFileSync(out);
    toolHashes[`${modName}.mjs`] = createHash("sha256").update(raw).digest("hex");
    console.log(`Built tool ${out} (${raw.length} bytes)`);
  }
}

const targets = [
  { entry: join(ROOT, "src", "launcher.ts"), out: join(DIST, "launcher.mjs") },
  { entry: join(ROOT, "src", "server.ts"), out: join(DIST, "server.mjs"), define: { __ST_TOOLS_SHA256__: JSON.stringify(JSON.stringify(toolHashes)) } },
  { entry: join(ROOT, "src", "install", "cli.ts"), out: join(DIST, "install.mjs") },
];

for (const t of targets) {
  await build({
    entryPoints: [t.entry],
    outfile: t.out,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22",
    ...(t.define ? { define: t.define } : {}),
    sourcemap: false,
    logLevel: "warning",
  });
  const bytes = statSync(t.out).size;
  console.log(`Built ${t.out} (${bytes} bytes)`);
}
