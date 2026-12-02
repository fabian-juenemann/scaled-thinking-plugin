import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const VERSION_RE = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const HEX64_RE = /^[0-9a-f]{64}$/;

function fail(msg: string): never {
  process.stderr.write(`scaled-thinking launcher error: ${msg}\n`);
  process.exit(1);
}

async function main(): Promise<void> {
  const appDir = dirname(fileURLToPath(import.meta.url));
  const currentPath = join(appDir, "current.json");
  const receiptPath = join(appDir, "..", "install-receipt.json");
  if (!existsSync(currentPath) || !existsSync(receiptPath)) {
    fail("missing current.json or install-receipt.json");
  }
  const current = JSON.parse(readFileSync(currentPath, "utf8")) as { active?: string };
  const receipt = JSON.parse(readFileSync(receiptPath, "utf8")) as {
    versions?: Record<string, { server_sha256?: string }>;
  };
  const active = current.active ?? "";
  if (!VERSION_RE.test(active)) fail(`invalid active version "${active}"`);
  const expected = receipt.versions?.[active]?.server_sha256?.toLowerCase() ?? "";
  if (!HEX64_RE.test(expected)) fail(`missing valid server_sha256 for ${active}`);

  const target = resolve(appDir, active, "server.mjs");
  const rel = relative(appDir, target);
  if (rel.startsWith("..") || !existsSync(target)) fail(`missing server bundle for ${active}`);

  const actual = createHash("sha256").update(readFileSync(target)).digest("hex");
  if (!timingSafeEqual(Buffer.from(actual, "utf8"), Buffer.from(expected, "utf8"))) {
    fail(`SHA-256 mismatch for ${active}/server.mjs`);
  }
  await import(pathToFileURL(target).href);
}

main().catch((err: unknown) => {
  fail(err instanceof Error ? err.message : String(err));
});
