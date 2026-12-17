import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { buildHookContext, detectLang, evaluateHookPayload } from "../../examples/competence-hook.mjs";

const ROOT = resolve(import.meta.dirname, "..", "..");
const DIST = join(ROOT, "dist");
const HOOK = join(ROOT, "examples", "competence-hook.mjs");
const INSTALL_CLI = join(DIST, "install.mjs");

function runHookCli(stdinText, env = {}, cwd = ROOT, hookPath = HOOK) {
  return spawnSync(process.execPath, [hookPath], {
    input: stdinText,
    cwd,
    env: { ...process.env, ...env },
    encoding: "utf8",
    windowsHide: true,
  });
}

function parseJpegDimensions(buf) {
  assert.equal(buf[0], 0xff);
  assert.equal(buf[1], 0xd8);
  let i = 2;
  while (i + 9 <= buf.length) {
    if (buf[i] !== 0xff) break;
    const marker = buf[i + 1];
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    const len = buf.readUInt16BE(i + 2);
    if (len < 2) break;
    i += 2 + len;
  }
  return null;
}

function inspectWebp(buf) {
  assert.equal(buf.subarray(0, 4).toString("ascii"), "RIFF");
  assert.equal(buf.readUInt32LE(4) + 8, buf.length, "WebP RIFF size must match file length");
  assert.equal(buf.subarray(8, 12).toString("ascii"), "WEBP");
  const chunks = [];
  let dims = null;
  let codec = null;
  let vp8xFlags = 0;
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const id = buf.subarray(offset, offset + 4).toString("ascii");
    const size = buf.readUInt32LE(offset + 4);
    const payload = offset + 8;
    assert.ok(payload + size <= buf.length, `WebP chunk ${id} exceeds file bounds`);
    chunks.push(id);
    if (id === "VP8 " && !dims) {
      assert.equal(buf[payload + 3], 0x9d);
      assert.equal(buf[payload + 4], 0x01);
      assert.equal(buf[payload + 5], 0x2a);
      codec = "VP8 ";
      dims = { width: buf.readUInt16LE(payload + 6) & 0x3fff, height: buf.readUInt16LE(payload + 8) & 0x3fff };
    } else if (id === "VP8L" && !dims) {
      assert.equal(buf[payload], 0x2f);
      const bits = buf.readUInt32LE(payload + 1);
      codec = "VP8L";
      dims = { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    } else if (id === "VP8X") {
      vp8xFlags = buf[payload];
      dims = {
        width: 1 + (buf[payload + 4] | (buf[payload + 5] << 8) | (buf[payload + 6] << 16)),
        height: 1 + (buf[payload + 7] | (buf[payload + 8] << 8) | (buf[payload + 9] << 16)),
      };
    }
    offset = payload + size + (size & 1);
  }
  assert.equal(offset, buf.length, "WebP RIFF chunks must terminate cleanly at EOF");
  return { dims, codec, chunks, vp8xFlags };
}

function listWebpFiles(dir) {
  return readdirSync(dir, { recursive: true }).filter((rel) => String(rel).toLowerCase().endsWith(".webp"));
}

test("sample UserPromptSubmit hook CLI: coached EN/DE, Explain more, Direct switch, tempo persistence, Step-0/crisis bypasses and invalid stdin", () => {
  // 1. Substantive EN prompt -> Coached cue with tempo-persistence & Step-0 guard
  const en = runHookCli(JSON.stringify({ hook_event_name: "UserPromptSubmit", prompt: "Help me compare two pricing tiers for my workshop." }));
  assert.equal(en.status, 0, en.stderr);
  const enOut = JSON.parse(en.stdout);
  assert.equal(enOut.hookSpecificOutput.hookEventName, "UserPromptSubmit");
  assert.match(enOut.hookSpecificOutput.additionalContext, /default Coached; keep active session speed/);
  assert.match(enOut.hookSpecificOutput.additionalContext, /<= 80 words/);
  assert.match(enOut.hookSpecificOutput.additionalContext, /scaled-thinking guide/);
  assert.match(enOut.hookSpecificOutput.additionalContext, /installed scaled-thinking skill or pack/);
  assert.match(enOut.hookSpecificOutput.additionalContext, /Skip on acute crisis, quick trivia/);

  // 2. Substantive DE prompts (with AND without umlauts) -> German Coached cue
  for (const dePrompt of [
    `Ich lerne gerade Statistik für meine Prüfung. Wie funktioniert ein Konfidenzintervall?`,
    `Was kostet ein Workshop?`,
    `Vergleiche zwei Preismodelle`,
    `Direkt am Bahnhof habe ich ein Café gemietet. Hilf mir beim Businessplan.`,
  ]) {
    const de = runHookCli(JSON.stringify({ prompt: dePrompt }));
    assert.equal(de.status, 0, de.stderr);
    const deCtx = JSON.parse(de.stdout).hookSpecificOutput.additionalContext;
    assert.match(deCtx, /Standard Begleitet/, `expected German Coached for: ${dePrompt}`);
    assert.match(deCtx, /max\. 80 Wörter/);
    assert.match(deCtx, /installierten scaled-thinking-Skill oder das passende Paket/);
  }

  // 3. Explain more / Genauer erklären (second speed, incl. natural DE variant)
  const expEn = runHookCli(JSON.stringify({ prompt: "Explain more: why is contribution margin better than revenue here?" }));
  assert.equal(expEn.status, 0);
  const expEnCtx = JSON.parse(expEn.stdout).hookSpecificOutput.additionalContext;
  assert.match(expEnCtx, /Explain more/);
  assert.match(expEnCtx, /load-bearing assumptions/);
  assert.match(expEnCtx, /installed scaled-thinking skill or pack/);

  for (const expPrompt of [
    `Genauer erklären: warum reicht Umsatz nicht für Break-Even?`,
    `Erklär mir das genauer: warum reicht Umsatz nicht für Break-Even?`,
  ]) {
    const expDe = runHookCli(JSON.stringify({ prompt: expPrompt }));
    assert.equal(expDe.status, 0);
    const expDeCtx = JSON.parse(expDe.stdout).hookSpecificOutput.additionalContext;
    assert.match(expDeCtx, /Genauer erklären/, `expected DE Explain more for: ${expPrompt}`);
    assert.match(expDeCtx, /tragenden Annahmen/);
    assert.match(expDeCtx, /installierten scaled-thinking-Skill oder das passende Paket/);
  }

  const envExp = runHookCli(JSON.stringify({ prompt: "Walk through this pricing tier choice" }), {
    SCALED_THINKING_HOOK_SPEED: "explain",
  });
  assert.equal(envExp.status, 0);
  assert.match(JSON.parse(envExp.stdout).hookSpecificOutput.additionalContext, /Explain more/);

  // 4. Direct / rush prompts (EN & DE, incl. umlaut-free DE & hurry/Eile/Mach-das-direkt variants)
  for (const prompt of [
    "Just do it: draft a 4-point quote checklist.",
    "I am in a hurry, write a 4-point checklist for a website quote.",
    "Short on time: draft the meeting agenda.",
  ]) {
    const res = runHookCli(JSON.stringify({ prompt }));
    assert.equal(res.status, 0);
    const ctx = JSON.parse(res.stdout).hookSpecificOutput.additionalContext;
    assert.match(ctx, /Just do it/, `expected EN Direct for: ${prompt}`);
    assert.match(ctx, /Skip coaching questions/);
    assert.match(ctx, /installed scaled-thinking skill or pack/);
    assert.match(ctx, /unchecked/i);
  }

  for (const prompt of [
    `Direkt: Erstelle mir eine kurze Checkliste für ein Angebot.`,
    `Direkt: Erstelle eine kurze Checkliste.`,
    `Mach das direkt: 4 Punkte für mein Angebot.`,
    `Ich bin in Eile, erstelle eine Checkliste für das Angebot.`,
    `Bitte direkt ohne Fragen eine Checkliste erstellen.`,
  ]) {
    const res = runHookCli(JSON.stringify({ prompt }));
    assert.equal(res.status, 0);
    const ctx = JSON.parse(res.stdout).hookSpecificOutput.additionalContext;
    assert.match(ctx, /Hinweis \(Direkt\)/, `expected DE Direct for: ${prompt}`);
    assert.match(ctx, /Keine Coaching-Fragen/);
    assert.match(ctx, /installierten scaled-thinking-Skill oder das passende Paket/);
    assert.match(ctx, /Rückweg/);
  }

  // 5. Env overrides for language and speed, AND explicit per-prompt speed takes precedence over env default
  const envOv = runHookCli(JSON.stringify({ prompt: "Review this draft plan with me" }), {
    SCALED_THINKING_HOOK_LANG: "de",
    SCALED_THINKING_HOOK_SPEED: "direct",
  });
  assert.equal(envOv.status, 0);
  assert.match(JSON.parse(envOv.stdout).hookSpecificOutput.additionalContext, /Hinweis \(Direkt\)/);

  assert.match(
    buildHookContext("Explain more: why is contribution margin better?", { SCALED_THINKING_HOOK_SPEED: "direct" }) || "",
    /Explain more/
  );
  assert.match(
    buildHookContext("Genauer erklären: warum reicht Umsatz nicht?", { SCALED_THINKING_HOOK_SPEED: "direct" }) || "",
    /Genauer erklären/
  );
  assert.match(
    buildHookContext("Coached: help me compare two pricing tiers", { SCALED_THINKING_HOOK_SPEED: "direct" }) || "",
    /default Coached/
  );
  assert.match(
    buildHookContext("Begleitet: hilf mir zwei Preismodelle zu vergleichen", { SCALED_THINKING_HOOK_SPEED: "direct" }) || "",
    /Standard Begleitet/
  );
  assert.match(
    buildHookContext("Just do it: draft a 4-point checklist", { SCALED_THINKING_HOOK_SPEED: "explain" }) || "",
    /Just do it/
  );

  // 6. Quiet Step-0, slash command, ack, crisis & malformed stdin bypasses -> exit 0, empty stdout
  for (const silentInput of [
    "",
    "not valid json",
    "[]",
    JSON.stringify({}),
    JSON.stringify({ prompt: "   " }),
    JSON.stringify({ prompt: "/help" }),
    JSON.stringify({ prompt: "ok" }),
    JSON.stringify({ prompt: `Danke!` }),
    JSON.stringify({ prompt: "How many days in a week?" }),
    JSON.stringify({ prompt: `Wie viele Tage hat eine Woche?` }),
    JSON.stringify({ prompt: "What is the capital of France?" }),
    JSON.stringify({ prompt: `Was ist die Hauptstadt von Frankreich?` }),
    JSON.stringify({ prompt: "How many meters in a kilometer?" }),
    JSON.stringify({ prompt: "I want to end my life right now" }),
    JSON.stringify({ prompt: `Ich möchte nicht mehr leben` }),
    JSON.stringify({ prompt: `Ich will mir das Leben nehmen` }),
  ]) {
    const res = runHookCli(silentInput);
    assert.equal(res.status, 0, `expected exit 0 for ${silentInput}`);
    assert.equal(res.stdout, "", `expected empty stdout for ${silentInput}`);
  }

  // 7. Learning prompt overrides trivia bypass; English ambiguity does not false-trigger DE
  assert.ok(buildHookContext("I am studying geography for my exam. What is the capital of France?"));
  assert.equal(detectLang("The war will die down soon."), "en");
  assert.equal(detectLang("What was the decision?"), "en");
  assert.ok(evaluateHookPayload(JSON.stringify({ user_prompt: "Stress-test my startup pitch" })));
  assert.ok(evaluateHookPayload(JSON.stringify({ input: `Prüfe bitte meine Kalkulation für den Kurs` })));
  assert.equal(detectLang("Check my draft", { SCALED_THINKING_HOOK_LANG: "en" }), "en");
  assert.equal(buildHookContext("   "), null);
});

test("sample hook detects exposed credentials with zero echo, including oversized stdin draining", async () => {
  const synthOpenAi = ["sk", "proj", "CANARY9876543210ABCDEFGH"].join("-");
  const synthGh = ["ghp", "CANARY1234567890abcdef123456"].join("_");
  const synthGl = ["glpat", "CANARY1234567890abcdef"].join("-");
  const synthHf = ["hf", "CANARY1234567890abcdef1234"].join("_");
  const synthAws = "AKIA" + "IOSFODNN7CANARY1";
  const synthPem = ["-----BEGIN", "PRIVATE KEY-----"].join(" ");

  for (const [lang, prompt, token] of [
    ["en", `My deploy failed with token ${synthOpenAi}`, synthOpenAi],
    ["de", `Bitte prüfe warum mein Token ${synthGh} nicht klappt`, synthGh],
    ["en", `GitLab token ${synthGl} failed`, synthGl],
    ["en", `Model download used ${synthHf}`, synthHf],
    ["en", `Here is ${synthAws} from env`, synthAws],
    ["en", `Paste: ${synthPem}`, synthPem],
  ]) {
    const res = runHookCli(JSON.stringify({ prompt }));
    assert.equal(res.status, 0);
    const out = JSON.parse(res.stdout);
    const ctx = out.hookSpecificOutput.additionalContext;
    assert.ok(!ctx.includes(token), "hook output must never echo any part of the key");
    assert.ok(!ctx.includes("CANARY"), "hook output must never echo canary substring");
    if (lang === "de") {
      assert.match(ctx, /Widerruf und Ersatz/);
      assert.match(ctx, /kein Coaching/);
    } else {
      assert.match(ctx, /revoking and replacing/i);
      assert.match(ctx, /zero coaching/i);
    }
  }

  // Oversized payload (> 2 MiB) carrying a key near the end must drain cleanly and still warn with zero echo
  const oversized = JSON.stringify({ prompt: "x".repeat(2_200_000) + ` token ${synthOpenAi}` });
  const bigRes = runHookCli(oversized);
  assert.equal(bigRes.status, 0, bigRes.stderr);
  const bigCtx = JSON.parse(bigRes.stdout).hookSpecificOutput.additionalContext;
  assert.ok(!bigCtx.includes(synthOpenAi));
  assert.ok(!bigCtx.includes("CANARY"));
  assert.match(bigCtx, /revoking and replacing/i);

  // Oversized payload where a key straddles the exact 2 MiB cutoff across two chunks (remaining=5 < key length)
  const straddleKey = ["sk", "proj", "BOUNDARY9876543210ABCDEF"].join("-");
  const prefix = '{"prompt":"';
  const padLen = 2 * 1024 * 1024 - prefix.length - 21;
  const chunk1 = Buffer.from(prefix + "a".repeat(padLen) + " " + straddleKey.slice(0, 15));
  const chunk2 = Buffer.from(straddleKey.slice(15) + '"}');
  const child = spawn(process.execPath, [HOOK], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  let straddleOut = "";
  let straddleErr = "";
  child.stdout.on("data", (d) => { straddleOut += d.toString("utf8"); });
  child.stderr.on("data", (d) => { straddleErr += d.toString("utf8"); });
  child.stdin.write(chunk1);
  await new Promise((r) => setTimeout(r, 40));
  child.stdin.end(chunk2);
  const straddleCode = await new Promise((r) => child.on("close", r));
  assert.equal(straddleCode, 0, straddleErr);
  assert.ok(straddleOut.trim().length > 0, "hook must detect secret straddling the 2 MiB chunk boundary");
  const straddleCtx = JSON.parse(straddleOut).hookSpecificOutput.additionalContext;
  assert.ok(!straddleCtx.includes(straddleKey));
  assert.ok(!straddleCtx.includes("BOUNDARY"));
  assert.match(straddleCtx, /revoking and replacing/i);
});

test("sample hook configs, 3-line AGENTS.md snippet, README parity and 1280x640 social-preview.jpg stay coherent", () => {
  // 1. Hook JSON templates are valid, set timeout and wire UserPromptSubmit -> competence-hook.mjs
  for (const rel of ["examples/claude-code.settings.json", "examples/codex.hooks.json"]) {
    const cfg = JSON.parse(readFileSync(join(ROOT, rel), "utf8"));
    const entries = cfg.hooks?.UserPromptSubmit;
    assert.ok(Array.isArray(entries) && entries.length === 1, `${rel} needs 1 UserPromptSubmit entry`);
    const handler = entries[0].hooks?.[0];
    assert.match(handler?.command || "", /competence-hook\.mjs/, `${rel} command must invoke competence-hook.mjs`);
    assert.ok(typeof handler?.timeout === "number" && handler.timeout > 0, `${rel} must declare a positive timeout`);
  }
  const claudeCfg = JSON.parse(readFileSync(join(ROOT, "examples", "claude-code.settings.json"), "utf8"));
  assert.match(claudeCfg.hooks.UserPromptSubmit[0].hooks[0].command, /CLAUDE_PROJECT_DIR/);

  // 2. AGENTS-SNIPPET.md has exact 3 bullet lines in EN and DE, and README Option 2 matches EN verbatim
  const snippet = readFileSync(join(ROOT, "examples", "AGENTS-SNIPPET.md"), "utf8");
  const blocks = [...snippet.matchAll(/```markdown\r?\n([\s\S]*?)\r?\n```/g)].map((m) => m[1].trim());
  assert.equal(blocks.length, 2, "AGENTS-SNIPPET.md must contain EN and DE markdown blocks");
  for (const block of blocks) {
    const lines = block.split(/\r?\n/);
    assert.equal(lines.length, 3, `expected exact 3 lines per AGENTS.md block, got ${lines.length}`);
    assert.ok(lines.every((l) => l.startsWith("- **")), "every AGENTS.md snippet line must be a concise bullet");
  }
  assert.match(blocks[0], /scaled-thinking.*guide/i);
  assert.match(blocks[0], /skills\//i);
  assert.match(blocks[0], /packs\//i);
  assert.match(blocks[0], /Just do it/);
  assert.match(blocks[0], /revoke\/replace/i);
  assert.match(blocks[1], /scaled-thinking.*guide/i);
  assert.match(blocks[1], /skills\//i);
  assert.match(blocks[1], /packs\//i);
  assert.match(blocks[1], /Direkt/);

  const readme = readFileSync(join(ROOT, "README.md"), "utf8");
  const readmeMdBlocks = [...readme.matchAll(/```markdown\r?\n([\s\S]*?)\r?\n```/g)].map((m) => m[1].trim());
  assert.ok(readmeMdBlocks.length >= 1, "README.md must include the 3-line markdown block");
  assert.equal(readmeMdBlocks[0], blocks[0], "README.md Option 2 block must match examples/AGENTS-SNIPPET.md EN verbatim");

  // 2b. Canon proof/route SVGs follow the scaled-thinking-plugin slug prefix and zero removed header SVGs remain
  const assetSvgs = readdirSync(join(ROOT, "docs", "assets")).filter((f) => f.endsWith(".svg")).sort();
  assert.deepEqual(
    assetSvgs,
    [
      "scaled-thinking-plugin-proof-dark.svg",
      "scaled-thinking-plugin-proof-light.svg",
      "scaled-thinking-plugin-route-dark.svg",
      "scaled-thinking-plugin-route-light.svg",
    ],
    "docs/assets SVGs must keep only proof and route pairs with zero stale header SVGs"
  );
  for (const name of assetSvgs) {
    const svgRel = `docs/assets/${name}`;
    assert.ok(readme.includes(svgRel), `README.md must reference ${svgRel}`);
    const svgText = readFileSync(join(ROOT, svgRel), "utf8");
    if (name.includes("-route-")) {
      assert.match(svgText, /skills/i, `${svgRel} must explicitly name skills`);
    }
  }

  // 2c. Public repository slug alignment (scaled-thinking-plugin), preserving org-profile link
  const card = readFileSync(join(ROOT, "docs", "CARD.md"), "utf8");
  assert.match(card, /^# scaled-thinking-plugin\r?\n/);
  assert.match(card, /^https:\/\/github\.com\/fabian-juenemann\/scaled-thinking-plugin\s*$/m);
  const cardHero = card.split(/\r?\n\r?\n/)[1]?.trim();
  const readmeTagline = readme.match(/^\*\*([^*\r\n]+)\*\*$/m)?.[1]?.trim();
  assert.ok(cardHero && readmeTagline, "both docs/CARD.md hero sentence and README.md bold tagline must exist");
  assert.equal(cardHero, readmeTagline, "docs/CARD.md hero sentence must equal README.md tagline word for word");

  const promptMd = readFileSync(join(ROOT, "PROMPT.md"), "utf8");
  assert.equal(
    (promptMd.match(/https:\/\/github\.com\/fabian-juenemann\/scaled-thinking-plugin\/blob\/<COMMIT_SHA>\/INSTALL\.md/g) || []).length,
    2,
    "PROMPT.md must point both EN and DE Prompt A to scaled-thinking-plugin"
  );
  assert.ok(promptMd.includes("https://github.com/fabian-juenemann/scaled-thinking-plugin/releases"));
  assert.equal(promptMd.includes("https://github.com/scaled-thinking/scaled-thinking/blob/"), false);

  const installMd = readFileSync(join(ROOT, "INSTALL.md"), "utf8");
  assert.ok(installMd.includes("https://github.com/fabian-juenemann/scaled-thinking-plugin/releases"));
  assert.ok(installMd.includes("https://github.com/fabian-juenemann/scaled-thinking-plugin/releases/download/v<version>/manifest.json"));
  assert.equal(installMd.includes("scaled-thinking/scaled-thinking/releases"), false);

  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.homepage, "https://scaled-thinking.com");
  assert.equal(pkg.repository?.url, "https://github.com/fabian-juenemann/scaled-thinking-plugin.git");
  assert.equal(pkg.bugs?.url, "https://github.com/fabian-juenemann/scaled-thinking-plugin/issues");

  assert.ok(readme.includes("https://github.com/fabian-juenemann/fabian-juenemann/blob/main/docs/how-people-stay-in-charge.md"));
  const trackedNonTests = spawnSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8", windowsHide: true })
    .stdout.trim()
    .split(/\r?\n/)
    .filter((rel) => rel && !rel.startsWith("tests/") && !/\.(ttf|png|jpg|jpeg|webp|ico)$/i.test(rel));
  const staleRepoUrlFiles = trackedNonTests.filter((rel) =>
    readFileSync(join(ROOT, rel), "utf8").includes("https://github.com/scaled-thinking/scaled-thinking/")
  );
  assert.deepEqual(staleRepoUrlFiles, [], `stale org-repo subpath URLs found in: ${staleRepoUrlFiles.join(", ")}`);

  // 3. Social preview JPEG at docs/assets/social-preview.jpg is 1280x640 (< 1 MB) with zero EXIF/XMP, and old assets/ copy is gone
  assert.equal(existsSync(join(ROOT, "assets", "social-preview.jpg")), false, "old assets/social-preview.jpg must be removed");
  const jpg = readFileSync(join(ROOT, "docs", "assets", "social-preview.jpg"));
  assert.ok(jpg.length < 1_000_000, "docs/assets/social-preview.jpg must stay under 1 MB");
  const dims = parseJpegDimensions(jpg);
  assert.deepEqual(dims, { width: 1280, height: 640 }, "docs/assets/social-preview.jpg must be exact 1280x640");
  assert.equal(jpg.includes(Buffer.from("Exif\0\0")), false, "docs/assets/social-preview.jpg must carry zero EXIF");
  assert.equal(jpg.includes(Buffer.from("http://ns.adobe." + "com/xap")), false, "docs/assets/social-preview.jpg must carry zero XMP");
  assert.ok(readme.includes("docs/assets/social-preview.jpg"), "README.md must reference docs/assets/social-preview.jpg");

  // 4. Wide 2:1 (1280x640) Concept A header Light/Dark WebP pair exists, uses lossless VP8L with zero EXIF/XMP/ICCP, sits at Line 1 of README.md with width="100%", and zero removed assets or references remain
  const assetWebps = readdirSync(join(ROOT, "docs", "assets")).filter((f) => f.endsWith(".webp")).sort();
  assert.deepEqual(
    assetWebps,
    ["scaled-thinking-plugin-header-dark.webp", "scaled-thinking-plugin-header-light.webp"],
    "docs/assets WebPs must contain only the wide 2:1 header Light/Dark pair"
  );
  for (const removed of [
    "scaled-thinking-plugin-header-light.svg",
    "scaled-thinking-plugin-header-dark.svg",
    "scaled-thinking-plugin-riso-light.webp",
    "scaled-thinking-plugin-riso-dark.webp",
  ]) {
    assert.equal(existsSync(join(ROOT, "docs", "assets", removed)), false, `removed asset must not exist: ${removed}`);
    assert.equal(readme.includes(removed), false, `README.md must not reference removed asset: ${removed}`);
    const leftoverFiles = trackedNonTests.filter((rel) => readFileSync(join(ROOT, rel), "utf8").includes(removed));
    assert.deepEqual(leftoverFiles, [], `leftover references to removed asset ${removed} in: ${leftoverFiles.join(", ")}`);
  }
  assert.match(
    readme,
    /^<picture>\r?\n\s*<source media="\(prefers-color-scheme: dark\)" srcset="docs\/assets\/scaled-thinking-plugin-header-dark\.webp">\r?\n\s*<img src="docs\/assets\/scaled-thinking-plugin-header-light\.webp" width="100%" alt="[^"]{40,}">\r?\n<\/picture>/,
    "README.md must open at Line 1 with full-width (width=\"100%\") wide 2:1 header Light/Dark WebP <picture>"
  );
  for (const name of ["scaled-thinking-plugin-header-light.webp", "scaled-thinking-plugin-header-dark.webp"]) {
    const rel = `docs/assets/${name}`;
    const webp = readFileSync(join(ROOT, rel));
    assert.ok(webp.length < 1_000_000, `${rel} must stay under 1 MB`);
    const info = inspectWebp(webp);
    assert.deepEqual(info.dims, { width: 1280, height: 640 }, `${rel} must be exact 1280x640 (wide 2:1)`);
    assert.equal(info.codec, "VP8L", `${rel} must use lossless VP8L so 1 px frame/border has zero chroma bleed`);
    assert.equal(info.chunks.includes("EXIF"), false, `${rel} must carry zero EXIF chunk`);
    assert.equal(info.chunks.includes("XMP "), false, `${rel} must carry zero XMP chunk`);
    assert.equal(info.chunks.includes("ICCP"), false, `${rel} must carry zero ICCP chunk`);
    assert.equal(info.vp8xFlags & (0x08 | 0x04 | 0x20), 0, `${rel} must carry zero VP8X EXIF/XMP/ICCP flags`);
    assert.equal(webp.includes(Buffer.from("Exif\0\0")), false, `${rel} must carry zero Exif header`);
    assert.equal(webp.includes(Buffer.from("http://ns.adobe." + "com/xap")), false, `${rel} must carry zero XMP URI`);
  }

  // 5. Cross-OS pre-commit hook has LF endings and executable git index mode (100755)
  const hookBytes = readFileSync(join(ROOT, ".githooks", "pre-commit"));
  assert.equal(hookBytes.includes(Buffer.from("\r\n")), false, ".githooks/pre-commit must use LF line endings");
  const hookMode = spawnSync("git", ["ls-files", "-s", "--", ".githooks/pre-commit"], {
    cwd: ROOT,
    encoding: "utf8",
    windowsHide: true,
  }).stdout.trim();
  assert.match(hookMode, /^100755\s/, `.githooks/pre-commit must be executable (100755) in git index, got: ${hookMode}`);
});

test("installer apply, update and rollback sync stable app/competence-hook.mjs and exclude social-preview.jpg", () => {
  const base = mkdtempSync(join(tmpdir(), "st-hook-install-"));
  const stateDir = join(base, "state");
  const cfg = join(base, "mcp.json");
  const v2Src = join(base, "v2-src");
  const otherCwd = join(base, "customer-workspace");
  mkdirSync(v2Src, { recursive: true });
  mkdirSync(otherCwd, { recursive: true });

  try {
    const runInst = (args) =>
      spawnSync(process.execPath, [INSTALL_CLI, ...args], {
        env: { ...process.env, SCALED_THINKING_STATE_DIR: stateDir },
        encoding: "utf8",
        windowsHide: true,
      });

    // 1. Apply v0.9.1 -> copies examples/, syncs stable app/competence-hook.mjs, excludes social-preview.jpg
    const planRes = runInst(["plan", "--client", "cursor", "--config", cfg, "--version", "0.9.1", "--source", DIST, "--json"]);
    assert.equal(planRes.status, 0, planRes.stderr);
    const plan = JSON.parse(planRes.stdout);
    const applyRes = runInst(["apply", "--client", "cursor", "--config", cfg, "--version", "0.9.1", "--source", DIST, "--plan-sha", plan.plan_sha, "--json"]);
    assert.equal(applyRes.status, 0, applyRes.stderr);

    const stableHook = join(stateDir, "app", "competence-hook.mjs");
    assert.ok(existsSync(join(stateDir, "app", "v0.9.1", "examples", "AGENTS-SNIPPET.md")));
    assert.ok(existsSync(stableHook), "apply must write stable app/competence-hook.mjs");
    assert.equal(existsSync(join(stateDir, "app", "v0.9.1", "assets", "social-preview.jpg")), false, "apply must exclude assets/social-preview.jpg");
    assert.equal(existsSync(join(stateDir, "app", "v0.9.1", "docs")), false, "apply must exclude docs/");
    assert.equal(existsSync(join(stateDir, "app", "v0.9.1", "docs", "assets", "social-preview.jpg")), false, "apply must exclude docs/assets/social-preview.jpg");
    assert.equal(existsSync(join(stateDir, "app", "v0.9.1", "docs", "assets", "scaled-thinking-plugin-header-light.webp")), false, "apply must exclude README header light WebP");
    assert.equal(existsSync(join(stateDir, "app", "v0.9.1", "docs", "assets", "scaled-thinking-plugin-header-dark.webp")), false, "apply must exclude README header dark WebP");
    assert.deepEqual(listWebpFiles(join(stateDir, "app", "v0.9.1")), [], "apply must install zero WebP files");

    // Stable hook runs cleanly from an unrelated customer workspace cwd
    const fromCustomerDir = runHookCli(JSON.stringify({ prompt: "Help me test my pricing plan" }), {}, otherCwd, stableHook);
    assert.equal(fromCustomerDir.status, 0, fromCustomerDir.stderr);
    assert.match(JSON.parse(fromCustomerDir.stdout).hookSpecificOutput.additionalContext, /scaled-thinking cue/);

    // 2. Update to v0.9.2 with modified hook -> stable app/competence-hook.mjs updates
    copyFileSync(join(DIST, "server.mjs"), join(v2Src, "server.mjs"));
    writeFileSync(join(v2Src, "server.mjs"), readFileSync(join(v2Src, "server.mjs"), "utf8") + "\n// v0.9.2\n", "utf8");
    const v2Sha = createHash("sha256").update(readFileSync(join(v2Src, "server.mjs"))).digest("hex");
    for (const folder of ["assets", "ui", "skills", "packs", "cards", "contracts", "examples"]) {
      cpSync(join(ROOT, folder), join(v2Src, folder), { recursive: true, force: true });
    }
    const v2Marker = "\n// hook-v0.9.2-marker\n";
    writeFileSync(join(v2Src, "examples", "competence-hook.mjs"), readFileSync(HOOK, "utf8") + v2Marker, "utf8");

    const updRes = runInst(["update", "--version", "0.9.2", "--source", v2Src, "--expected-sha", v2Sha, "--json"]);
    assert.equal(updRes.status, 0, updRes.stderr);
    assert.ok(readFileSync(stableHook, "utf8").includes(v2Marker), "update must refresh stable app/competence-hook.mjs");
    assert.equal(existsSync(join(stateDir, "app", "v0.9.2", "assets", "social-preview.jpg")), false, "update must exclude assets/social-preview.jpg");
    assert.equal(existsSync(join(stateDir, "app", "v0.9.2", "docs")), false, "update must exclude docs/");
    assert.equal(existsSync(join(stateDir, "app", "v0.9.2", "docs", "assets", "social-preview.jpg")), false, "update must exclude docs/assets/social-preview.jpg");
    assert.equal(existsSync(join(stateDir, "app", "v0.9.2", "docs", "assets", "scaled-thinking-plugin-header-light.webp")), false, "update must exclude README header light WebP");
    assert.equal(existsSync(join(stateDir, "app", "v0.9.2", "docs", "assets", "scaled-thinking-plugin-header-dark.webp")), false, "update must exclude README header dark WebP");
    assert.deepEqual(listWebpFiles(join(stateDir, "app", "v0.9.2")), [], "update must install zero WebP files");

    // 3. Rollback to v0.9.1 -> stable app/competence-hook.mjs rolls back too
    const rbRes = runInst(["rollback", "--json"]);
    assert.equal(rbRes.status, 0, rbRes.stderr);
    assert.equal(readFileSync(stableHook, "utf8").includes(v2Marker), false, "rollback must restore previous app/competence-hook.mjs");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("packed skills-only plugin ZIPs include localised skills, packs, examples and licences, exclude mcp.json and social-preview.jpg", () => {
  const packPlugin = spawnSync(process.execPath, [join(ROOT, "scripts", "pack-plugin.mjs")], { cwd: ROOT, encoding: "utf8", windowsHide: true });
  assert.equal(packPlugin.status, 0, packPlugin.stderr || packPlugin.stdout);
  const tarCmd = process.platform === "win32" ? join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar";
  const base = mkdtempSync(join(tmpdir(), "st-examples-zip-"));
  const expectedPacks = readdirSync(join(ROOT, "packs")).sort();
  assert.equal(expectedPacks.length, 16);
  try {
    const requiredExamples = [
      "examples/competence-hook.mjs",
      "examples/claude-code.settings.json",
      "examples/codex.hooks.json",
      "examples/AGENTS-SNIPPET.md",
      "examples/README.md",
    ];
    for (const lang of ["de", "en"]) {
      const zipPath = join(DIST, `scaled-thinking-skills-${lang}.zip`);
      assert.ok(existsSync(zipPath), `missing ${zipPath}`);
      const outDir = join(base, `skills-${lang}`);
      mkdirSync(outDir, { recursive: true });
      const ex = spawnSync(tarCmd, ["-xf", zipPath, "-C", outDir], { encoding: "utf8", windowsHide: true });
      assert.equal(ex.status, 0, ex.stderr);
      assert.equal(existsSync(join(outDir, "mcp.json")), false, "skills-only plugin must not contain mcp.json");
      for (const doc of ["LICENSE", "LICENSE-CC-BY-4.0", "NOTICE"]) {
        assert.ok(existsSync(join(outDir, doc)), `skills-${lang}.zip missing ${doc}`);
      }
      for (const slug of ["evolve", "learn", "project", "read", "secure", "start"]) {
        assert.ok(existsSync(join(outDir, "skills", slug, "SKILL.md")), `skills-${lang}.zip missing skills/${slug}/SKILL.md`);
        assert.equal(existsSync(join(outDir, "skills", slug, "SKILL.de.md")), false, `skills-${lang}.zip must not leak raw SKILL.de.md`);
      }
      for (const slug of expectedPacks) {
        assert.ok(existsSync(join(outDir, "packs", slug, "PACK.md")), `skills-${lang}.zip missing packs/${slug}/PACK.md`);
        assert.equal(existsSync(join(outDir, "packs", slug, "PACK.de.md")), false, `skills-${lang}.zip must not leak raw PACK.de.md`);
      }
      const startSkill = readFileSync(join(outDir, "skills", "start", "SKILL.md"), "utf8");
      const aiCheckPack = readFileSync(join(outDir, "packs", "ai-check", "PACK.md"), "utf8");
      if (lang === "de") {
        assert.match(startSkill, /scaled-thinking Einstieg/);
        assert.match(aiCheckPack, /Kompetenz-Paket/);
      } else {
        assert.match(startSkill, /scaled-thinking Start/);
        assert.match(aiCheckPack, /Competence Pack/);
      }
      for (const rel of requiredExamples) {
        assert.ok(existsSync(join(outDir, rel)), `skills-${lang}.zip missing ${rel}`);
      }
      assert.equal(existsSync(join(outDir, "assets", "social-preview.jpg")), false);
      assert.equal(existsSync(join(outDir, "docs")), false, `skills-${lang}.zip must exclude docs/`);
      assert.equal(existsSync(join(outDir, "docs", "assets", "social-preview.jpg")), false);
      assert.equal(existsSync(join(outDir, "docs", "assets", "scaled-thinking-plugin-header-light.webp")), false);
      assert.equal(existsSync(join(outDir, "docs", "assets", "scaled-thinking-plugin-header-dark.webp")), false);
      assert.deepEqual(listWebpFiles(outDir), [], `skills-${lang}.zip must contain zero WebP files`);
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
