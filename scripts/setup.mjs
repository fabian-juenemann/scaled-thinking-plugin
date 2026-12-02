#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const res = spawnSync("git", ["config", "core.hooksPath", ".githooks"], {
  cwd: ROOT,
  encoding: "utf8",
});
if (res.status !== 0) {
  process.stderr.write(`setup failed: ${res.stderr || "git config core.hooksPath failed"}\n`);
  process.exit(res.status ?? 1);
}
const preCommit = join(ROOT, ".githooks", "pre-commit");
if (process.platform !== "win32" && existsSync(preCommit)) {
  try { chmodSync(preCommit, 0o755); } catch { /* ignore if filesystem forbids chmod */ }
}
process.stdout.write("Configured git core.hooksPath -> .githooks (Cross-OS Node pre-commit active).\n");
