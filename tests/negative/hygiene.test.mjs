import test from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..", "..");

test("public hygiene: 0 em-dashes, 0 prose exclamations, 0 hype words, 0 local paths", () => {
  // Cover new, untracked source files too. Exclude tracked removals from the working tree.
  const list = (flags) => execSync("git ls-files -z " + flags, { cwd: ROOT, encoding: "utf8" }).split("\0").filter(Boolean);
  const removed = new Set(list("--deleted"));
  const tracked = list("--cached --others --exclude-standard").filter(rel => !removed.has(rel));

  const hypeRe = /\b(simply|seamless|powerful|cutting-edge|revolutionary|unlock|game-changing|supercharge|effortless|AI-powered)\b/gi;
  const localPathRe = new RegExp(`(C:\\\\${"Users"}\\\\|\\/Users\\/[a-zA-Z0-9._-]+\\/)`);
  const issues = [];

  for (const rel of tracked) {
    if (/\.(ttf|png|jpg|jpeg|webp|ico)$/i.test(rel)) continue;
    const txt = readFileSync(resolve(ROOT, rel), "utf8");
    if (localPathRe.test(txt) && rel !== "scripts/anti-overengineering-gate.mjs" && !rel.startsWith("tests/")) {
      issues.push(`LOCAL_PATH: ${rel}`);
    }
    if (!/\.(md|json|html|css)$/.test(rel) || rel === "package-lock.json") continue;
    if (txt.includes("\u2014")) issues.push(`EM_DASH: ${rel}`);

    const isPublicProse =
      rel === "README.md" ||
      rel === "PROMPT.md" ||
      rel === "INSTALL.md" ||
      rel === "docs/CARD.md" ||
      rel.startsWith("examples/") ||
      rel.startsWith("skills/") ||
      rel.startsWith("packs/") ||
      rel.startsWith("cards/") ||
      rel.startsWith("ui/i18n/");

    if (isPublicProse) {
      const noCode = txt
        .replace(/```[\s\S]*?```/g, "")
        .replace(/`[^`]*`/g, "")
        .replace(/^>\s*\[!(?:NOTE|IMPORTANT|WARNING|TIP|CAUTION)\]\s*$/gm, "");
      const mHype = noCode.match(hypeRe);
      if (mHype) issues.push(`HYPE(${mHype.join(",")}): ${rel}`);
      if (/!(?!=)/.test(noCode)) issues.push(`PROSE_EXCLAMATION: ${rel}`);
      for (const m of noCode.matchAll(/\bjust\b/gi)) {
        const snippet = noCode.slice(m.index, m.index + 12).toLowerCase();
        if (!snippet.startsWith("just do it")) {
          issues.push(`HYPE_JUST: ${rel}`);
          break;
        }
      }
    }
  }

  assert.deepEqual(issues, [], `Hygiene violations:\n${issues.join("\n")}`);
});
