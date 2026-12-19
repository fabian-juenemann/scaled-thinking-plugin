import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "../../scripts/bundle.mjs";

const ROOT = resolve(import.meta.dirname, "..", "..");

// Load store helpers directly via a tiny in-memory/temp esbuild bundle so we test the real TS code
const tmpBundleDir = mkdtempSync(join(tmpdir(), "st-store-unit-"));
const storeEntry = join(tmpBundleDir, "store-bundle.mjs");
await build({
  stdin: {
    contents: `
      export * from ${JSON.stringify(join(ROOT, "src", "store", "canonical.ts"))};
      export * from ${JSON.stringify(join(ROOT, "src", "store", "paths.ts"))};
      export * from ${JSON.stringify(join(ROOT, "src", "store", "lock.ts"))};
      export * from ${JSON.stringify(join(ROOT, "src", "store", "ledger.ts"))};
      export * from ${JSON.stringify(join(ROOT, "src", "store", "privacy.ts"))};
      export * from ${JSON.stringify(join(ROOT, "src", "store", "undo.ts"))};
      export * from ${JSON.stringify(join(ROOT, "src", "gate", "render.ts"))};
      export * from ${JSON.stringify(join(ROOT, "src", "gate", "server.ts"))};
      export * from ${JSON.stringify(join(ROOT, "src", "gate", "tokens.ts"))};
      export * from ${JSON.stringify(join(ROOT, "src", "install", "uninstall.ts"))};
    `,
    resolveDir: ROOT,
    loader: "ts",
  },
  outfile: storeEntry,
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
});

const store = await import("file:///" + storeEntry.replace(/\\/g, "/"));

test.after(() => {
  rmSync(tmpBundleDir, { recursive: true, force: true });
});

test("RFC 8785 canonicalJson sorts keys by UTF-16 code units including Non-BMP surrogate pairs", () => {
  // RFC 8785 Section 3.2.3 sorting test vector:
  // "\r" (0x000D) < "1" (0x0031) < "\u0080" (0x0080) < "€" (0x20AC) < "😀" (\uD83D\uDE00) < "\ufb33" (0xFB33)
  const input = {
    "\ufb33": "hebrew-presentation",
    "😀": "non-bmp-surrogate-pair",
    "€": "euro",
    "\u0080": "control",
    "1": "digit",
    "\r": "cr",
    skip: undefined,
    negZero: -0,
  };
  const out = store.canonicalJson(input);
  assert.equal(
    out,
    '{"\\r":"cr","1":"digit","negZero":0,"\u0080":"control","€":"euro","😀":"non-bmp-surrogate-pair","\ufb33":"hebrew-presentation"}'
  );
  assert.throws(() => store.canonicalJson({ bad: Number.NaN }), /non-finite/);
  assert.throws(() => store.canonicalJson({ bad: Number.POSITIVE_INFINITY }), /non-finite/);
});

test("validateProjectPath rejects drive root, home root, UNC paths, and private state root", () => {
  const stateDir = mkdtempSync(join(tmpdir(), "st-path-state-"));
  const prev = process.env.SCALED_THINKING_STATE_DIR;
  process.env.SCALED_THINKING_STATE_DIR = stateDir;
  try {
    assert.throws(() => store.validateProjectPath("   "), /empty/);
    assert.throws(() => store.validateProjectPath("\t\n"), /empty/);
    assert.throws(() => store.validateProjectPath(process.platform === "win32" ? "C:\\" : "/"), /root/);
    assert.throws(() => store.validateProjectPath(homedir()), /profile root/);
    assert.throws(() => store.validateProjectPath("\\\\server\\share\\folder"), /UNC/);
    assert.throws(() => store.validateProjectPath(stateDir), /private state/);
  } finally {
    if (prev === undefined) delete process.env.SCALED_THINKING_STATE_DIR;
    else process.env.SCALED_THINKING_STATE_DIR = prev;
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test("state.lock handles pending Windows deletion without ever bypassing exclusive creation", () => {
  const stateDir = mkdtempSync(join(tmpdir(), "st-lock-pending-"));
  const prev = process.env.SCALED_THINKING_STATE_DIR;
  process.env.SCALED_THINKING_STATE_DIR = stateDir;
  const open = fs.openSync;
  const file = join(stateDir, "state", "state.lock");
  const pending = Object.assign(new Error("pending deletion"), { code: "EPERM", syscall: "open" });
  let attempts = 0, runs = 0, remaining = 1;
  try {
    fs.openSync = (path, flags, ...rest) => {
      if (path === file && flags === "wx") {
        attempts++;
        if (remaining-- > 0) throw pending;
      }
      return open(path, flags, ...rest);
    };
    syncBuiltinESMExports();
    const execute = () => { runs++; assert.ok(existsSync(file)); };
    if (process.platform === "win32") {
      store.withStateLock(execute);
      assert.equal(attempts, 2);
    } else {
      assert.throws(() => store.withStateLock(execute), e => e === pending);
      assert.equal(attempts, 1);
    }
    assert.ok(!existsSync(file));
    remaining = 10;
    attempts = 0;
    assert.throws(() => store.withStateLock(execute), e => e === pending);
    assert.ok(attempts > 0 && attempts <= 4);
    attempts = 0;
    assert.throws(() => store.withStateLock(execute, { timeoutMs: 0 }), e => e === pending);
    assert.equal(attempts, 1);
    assert.equal(runs, process.platform === "win32" ? 1 : 0);
    assert.ok(!existsSync(file));
  } finally {
    fs.openSync = open;
    syncBuiltinESMExports();
    if (prev === undefined) delete process.env.SCALED_THINKING_STATE_DIR;
    else process.env.SCALED_THINKING_STATE_DIR = prev;
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test("state.lock serializes two concurrent ledger writers and recovers from stale lock & torn tail", async () => {
  const stateDir = mkdtempSync(join(tmpdir(), "st-lock-race-"));
  const prev = process.env.SCALED_THINKING_STATE_DIR;
  process.env.SCALED_THINKING_STATE_DIR = stateDir;
  try {
    // Plant a stale lock (mtime 60s ago) and a torn trailing line
    const stSub = join(stateDir, "state");
    mkdirSync(stSub, { recursive: true });
    const lockFile = join(stSub, "state.lock");
    writeFileSync(lockFile, JSON.stringify({ token: "crashed", acquired_at_ms: Date.now() - 60_000 }), "utf8");
    const old = new Date(Date.now() - 60_000);
    utimesSync(lockFile, old, old);
    writeFileSync(join(stSub, "decisions.jsonl"), '{"broken_torn_line": true', "utf8");

    // Spawn 2 concurrent child workers appending 8 entries each
    const workerCode = `
      const s = await import(${JSON.stringify("file:///" + storeEntry.replace(/\\/g, "/"))});
      const id = process.argv[1];
      for (let i = 0; i < 8; i++) {
        s.appendDecision({
          gate_id: id + "-" + i,
          kind: "project_register",
          decision: "approve",
          rendered_sha256: "a".repeat(64)
        });
      }
    `;
    const runWorker = (label) =>
      new Promise((resolveRun, rejectRun) => {
        const child = spawn(process.execPath, ["--input-type=module", "-e", workerCode, label], {
          env: { ...process.env, SCALED_THINKING_STATE_DIR: stateDir },
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        });
        let err = "";
        child.stderr.on("data", (d) => (err += d.toString("utf8")));
        child.on("close", (code) => (code === 0 ? resolveRun() : rejectRun(new Error(`worker ${label} failed: ${err}`))));
      });

    await Promise.all([runWorker("w1"), runWorker("w2")]);

    const check = store.verifyLedgerChain();
    assert.equal(check.valid, true, JSON.stringify(check));
    assert.equal(check.count, 16);
    assert.equal(existsSync(lockFile), false);

    // Schema version > supported must fail with state_newer_than_app
    writeFileSync(join(stSub, "meta.json"), JSON.stringify({ state_id: "x", state_schema_version: 99 }), "utf8");
    assert.throws(() => store.readMetaStrict(), /state_newer_than_app/);
  } finally {
    if (prev === undefined) delete process.env.SCALED_THINKING_STATE_DIR;
    else process.env.SCALED_THINKING_STATE_DIR = prev;
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test("UNC pre-check, dangling symlink rejection, ledger newline vs corrupt line, tampered registration, rendered_sha256 & mobile status pages", () => {
  const base = mkdtempSync(join(tmpdir(), "st-store-sec-"));
  const stateDir = join(base, "state");
  const projA = join(base, "projA");
  const projB = join(base, "projB");
  const outside = join(base, "outside");
  mkdirSync(projA, { recursive: true });
  mkdirSync(projB, { recursive: true });
  mkdirSync(outside, { recursive: true });
  const prev = process.env.SCALED_THINKING_STATE_DIR;
  const prevAssets = process.env.SCALED_THINKING_ASSETS_DIR;
  process.env.SCALED_THINKING_STATE_DIR = stateDir;
  process.env.SCALED_THINKING_ASSETS_DIR = ROOT;

  try {
    // Item 5: UNC paths rejected BEFORE any fs call in privacy.ts and paths.ts
    const t0 = Date.now();
    for (const unc of ["\\\\192.0.2.1\\share\\proj", "//192.0.2.1/share/proj", "  \\\\192.0.2.1\\share"]) {
      assert.throws(() => store.assertNotPrivatePath(unc), /UNC/);
      assert.throws(() => store.resolveRealPathBestEffort(unc), /UNC/);
      assert.throws(() => store.validateProjectPath(unc), /UNC/);
    }
    assert.ok(Date.now() - t0 < 2000, "UNC rejection must be immediate without SMB dial");

    // Item 17: unused BUILD-REPORT.md removed from OWNED_ARTIFACTS
    assert.equal(store.OWNED_ARTIFACTS.has("BUILD-REPORT.md"), false);

    // Item 6: dangling symlink rejected by verifyOwnedFilePath via lstatSync
    const outsideTarget = join(outside, "escaped-brief.json");
    const danglingLink = join(projA, "brief.json");
    try {
      symlinkSync(outsideTarget, danglingLink);
      assert.equal(existsSync(danglingLink), false, "precondition: symlink is dangling");
      assert.throws(() => store.verifyOwnedFilePath(projA, "brief.json"), /symlink_forbidden/);
      assert.equal(existsSync(outsideTarget), false);
    } catch (err) {
      if (err && err.code !== "EPERM") throw err;
    }

    // Item 12(a): valid JSON entry without trailing newline -> next append prepends '\n' (never glues objects)
    const first = store.appendDecision({
      gate_id: "g-reg-1",
      kind: "project_register",
      decision: "approve",
      project_ref: "prj_alpha",
      project_realpath: projA,
      rendered_sha256: "a".repeat(64),
    });
    const ledgerPath = join(stateDir, "state", "decisions.jsonl");
    const noTrailingNl = readFileSync(ledgerPath, "utf8").replace(/\r?\n$/, "");
    writeFileSync(ledgerPath, noTrailingNl, "utf8");
    store.appendDecision({
      gate_id: "g-2",
      kind: "gate_1_brief",
      decision: "approve",
      project_ref: "prj_alpha",
      rendered_sha256: "b".repeat(64),
    });
    const checkAfterNoNl = store.verifyLedgerChain();
    assert.equal(checkAfterNoNl.valid, true, JSON.stringify(checkAfterNoNl));
    assert.equal(checkAfterNoNl.count, 2);
    assert.ok(store.resolveRegisteredProject("prj_alpha"));

    // Item 7: tampered registration entry breaks hash chain -> resolveRegisteredProject refuses it
    const savedValidLedger = readFileSync(ledgerPath, "utf8");
    writeFileSync(ledgerPath, savedValidLedger.replace(projA.replace(/\\/g, "\\\\"), projB.replace(/\\/g, "\\\\")), "utf8");
    assert.equal(store.resolveRegisteredProject("prj_alpha"), null);
    assert.equal(store.findRegisteredProjectByRealpath(projB), null);
    assert.equal(store.verifyLedgerChain().valid, false);

    // Item 12(b): corrupted '\n'-terminated line MUST fail integrity and MUST NOT be silently dropped by appendDecision
    writeFileSync(ledgerPath, savedValidLedger + '{"corrupted_terminated": true\n', "utf8");
    assert.throws(() => store.readLedger(), /ledger_corrupt/);
    assert.throws(
      () => store.appendDecision({ gate_id: "g-3", kind: "gate_1_brief", decision: "stop", rendered_sha256: "c".repeat(64) }),
      /ledger_corrupt/
    );
    const corruptCheck = store.verifyLedgerChain();
    assert.equal(corruptCheck.valid, false);
    assert.ok(corruptCheck.issues.some((i) => i.includes("ledger_corrupt")));
    assert.ok(first.entry_sha256);

    // Item 13: rendered_sha256 binds recommendation and displayed analogy (in guided mode)
    const baseSession = {
      gate_id: "g-render",
      kind: "gate_1_brief",
      nonce: "n1",
      form_token: "t1",
      port: 12345,
      lang: "de",
      speed: "guided",
      theme: "auto",
      status: "pending",
      project_ref: "prj_alpha",
      project_realpath: projA,
      brief_sha256: "a".repeat(64),
      open_high_findings: 0,
      recommendation: "Approve after small check",
      analogy: "Like checking brakes before cycling downhill",
      summary_lines: ["Idea: Test"],
      detail_lines: ["Detail: 1"],
      rendered_sha256: "",
      last_activity_ms: Date.now(),
      inactivity_ms: 60000,
      waiters: [],
    };
    const rGuided1 = store.renderGatePage(baseSession);
    const rDiffRec = store.renderGatePage({ ...baseSession, recommendation: "Stop and rethink" });
    const rDiffAnalogy = store.renderGatePage({ ...baseSession, analogy: "Different analogy" });
    const rCompact1 = store.renderGatePage({ ...baseSession, speed: "compact" });
    const rCompactDiffAnalogy = store.renderGatePage({ ...baseSession, speed: "compact", analogy: "Hidden analogy" });
    assert.notEqual(rGuided1.renderedSha256, rDiffRec.renderedSha256, "rendered_sha256 must bind recommendation");
    assert.notEqual(rGuided1.renderedSha256, rDiffAnalogy.renderedSha256, "rendered_sha256 must bind guided analogy");
    assert.notEqual(rGuided1.renderedSha256, rCompact1.renderedSha256, "hiding analogy in compact mode must update rendered_sha256");
    assert.equal(rCompact1.renderedSha256, rCompactDiffAnalogy.renderedSha256, "unrendered analogy in compact mode should not alter hash");

    // Item 17: renderDonePage & renderExpiredPage wrap in responsive .status-page with overflow guards in gate.css
    const doneHtml = store.renderDonePage("de", "auto", "VeryLongUnbrokenVendorIdentifierWithoutSpaces".repeat(4));
    const expiredHtml = store.renderExpiredPage("de");
    assert.match(doneHtml, /<div class="status-page"><main id="main" class="page">/);
    assert.match(expiredHtml, /<div class="status-page"><main id="main" class="page">/);
    const css = readFileSync(join(ROOT, "ui", "gate.css"), "utf8");
    assert.match(css, /\.status-page\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;[^}]*overflow-wrap:\s*anywhere;/s);
    assert.match(css, /\.kept\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;[^}]*overflow-wrap:\s*anywhere;/s);
    assert.match(css, /\.notice\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;[^}]*overflow-wrap:\s*anywhere;/s);

    // Mixed-slash UNC paths (/\\ and \\/) and extended UNC rejected immediately before fs calls
    for (const unc of ["/\\192.0.2.1\\share", "\\/192.0.2.1/share", "\\\\?\\UNC\\192.0.2.1\\share", "//?/UNC/192.0.2.1/share"]) {
      assert.throws(() => store.assertNotUncPath(unc), /UNC/);
      assert.throws(() => store.assertNotPrivatePath(unc), /UNC/);
      assert.throws(() => store.validateProjectPath(unc), /UNC/);
    }

    // Recomputed entry-0 registration tamper (breaking entry 1 prev_sha256) must NEVER resolve or throw invalid_project_path
    const origEntries = savedValidLedger.trim().split(/\r?\n/).map((l) => JSON.parse(l));
    const forgedE0Base = { ...origEntries[0], project_realpath: join(base, "nonexistent-attacker-dir") };
    delete forgedE0Base.entry_sha256;
    const forgedE0 = { ...forgedE0Base, entry_sha256: store.canonicalSha256(forgedE0Base) };
    writeFileSync(ledgerPath, store.canonicalJson(forgedE0) + "\n" + store.canonicalJson(origEntries[1]) + "\n", "utf8");
    assert.equal(store.resolveRegisteredProject("prj_alpha"), null);
    const tamperedRefReport = store.verifyProjectByRefOrDir("prj_alpha");
    assert.equal(tamperedRefReport.ok, false);
    assert.equal(tamperedRefReport.ledger_valid, false);
    assert.ok(tamperedRefReport.issues.includes("chain_break_at_index_1"));

    // Ledger edge cases: CRLF + trailing whitespace after corrupted terminated line throws ledger_corrupt;
    // truncated UTF-8 multibyte torn tail at EOF (no newline) recovers cleanly on appendDecision
    writeFileSync(ledgerPath, savedValidLedger.replace(/\n/g, "\r\n") + '{"bad":true\r\n   ', "utf8");
    assert.throws(() => store.readLedger(), /ledger_corrupt/);
    writeFileSync(ledgerPath, Buffer.concat([Buffer.from(savedValidLedger, "utf8"), Buffer.from('{"torn":"', "utf8"), Buffer.from([0xc3])]));
    const utf8Torn = store.readLedger();
    assert.equal(utf8Torn.torn_tail, true);
    assert.equal(utf8Torn.entries.length, 2);
    store.appendDecision({ gate_id: "g-after-utf8-torn", kind: "gate_1_brief", decision: "approve", project_ref: "prj_alpha", rendered_sha256: "d".repeat(64) });
    assert.equal(store.verifyLedgerChain().valid, true);
    assert.equal(store.verifyLedgerChain().count, 3);

    // Schema compatibility fails closed on invalid non-integer/string state_schema_version
    const metaPath = join(stateDir, "state", "meta.json");
    const savedMeta = readFileSync(metaPath, "utf8");
    for (const badVer of ["99", 0, null]) {
      writeFileSync(metaPath, JSON.stringify({ state_id: "x", state_schema_version: badVer }) + "\n", "utf8");
      assert.throws(() => store.assertStateSchemaCompatible(), /invalid_state_meta/);
    }
    writeFileSync(metaPath, savedMeta, "utf8");

    // Undo robustness: failed snapshot (dir colliding with owned artifact) leaves NO orphan snapshot dir;
    // foreign file conflict on 2nd file during restore does NOT partially overwrite 1st file
    const undoProj = join(base, "undo-proj");
    mkdirSync(undoProj, { recursive: true });
    const ownedBriefJson = JSON.stringify({ schema: "scaled-thinking/brief/v1", prev_sha256: null, body: { title: "v1" } }) + "\n";
    const ownedBriefMd = "# Idea Brief: v1\n\n<!-- canonical_sha256: " + "a".repeat(64) + " -->\n";
    writeFileSync(join(undoProj, "brief.json"), ownedBriefJson, "utf8");
    writeFileSync(join(undoProj, "BRIEF.md"), ownedBriefMd, "utf8");
    store.snapshotOwnedArtifacts("prj_undo", undoProj, "good_snap");
    // Plant a subdirectory named SPEC.md so snapshotOwnedArtifacts throws
    mkdirSync(join(undoProj, "SPEC.md"));
    assert.throws(() => store.snapshotOwnedArtifacts("prj_undo", undoProj, "bad_snap"), /symlink_forbidden/);
    rmSync(join(undoProj, "SPEC.md"), { recursive: true, force: true });
    // Overwrite brief.json with owned v2, and replace BRIEF.md with a FOREIGN user file -> restore must fail atomically without overwriting brief.json!
    const ownedBriefV2 = JSON.stringify({ schema: "scaled-thinking/brief/v1", prev_sha256: null, body: { title: "v2" } }) + "\n";
    writeFileSync(join(undoProj, "brief.json"), ownedBriefV2, "utf8");
    writeFileSync(join(undoProj, "BRIEF.md"), "# User hand-edited notes without marker\n", "utf8");
    assert.throws(() => store.restoreLastSnapshot("prj_undo", undoProj), /foreign_file_conflict/);
    assert.equal(readFileSync(join(undoProj, "brief.json"), "utf8"), ownedBriefV2, "failed restore must not partially overwrite earlier files");

    // PID command line matching: require node(.exe) Token 0 + executed script argument; reject editors, wrong scripts, flags & boundary collisions
    assert.equal(store.matchesOwnScriptCommandLine("node /backup/tmp/st/app/launcher.mjs", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node /tmp/st/app/v0.1.0/server.mjs.bak", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node /tmp/st/app/v0.1.0-RC1/server.mjs", "/tmp/st", "linux"), true);
    assert.equal(store.matchesOwnScriptCommandLine("/usr/bin/node --no-warnings /tmp/st/app/launcher.mjs", "/tmp/st", "linux"), true);
    assert.equal(store.matchesOwnScriptCommandLine("node -- /tmp/st/app/launcher.mjs", "/tmp/st", "linux"), true);
    assert.equal(
      store.matchesOwnScriptCommandLine(
        "/opt/homebrew/bin/node /Users/alice/Library/Application Support/scaled-thinking/app/launcher.mjs",
        "/Users/alice/Library/Application Support/scaled-thinking",
        "darwin"
      ),
      true
    );
    const winUserRoot = ["C:", "Users", "Max Müller (1)"].join("\\");
    assert.equal(
      store.matchesOwnScriptCommandLine(`"C:\\Program Files\\nodejs\\node.exe" "${winUserRoot}\\app\\launcher.mjs"`, winUserRoot, "win32"),
      true
    );
    assert.equal(store.matchesOwnScriptCommandLine('NODE.EXE "C:\\st\\app\\v0.1.0\\server.mjs"', "C:\\st", "win32"), true);
    assert.equal(store.matchesOwnScriptCommandLine('notepad.exe "C:\\st\\app\\launcher.mjs"', "C:\\st", "win32"), false);
    assert.equal(store.matchesOwnScriptCommandLine('"C:\\Windows\\System32\\notepad.exe" "C:\\st\\app\\launcher.mjs"', "C:\\st", "win32"), false);
    assert.equal(store.matchesOwnScriptCommandLine("code /tmp/st/app/launcher.mjs", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("/usr/bin/code /usr/bin/node /tmp/st/app/launcher.mjs", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine('C:\\tools\\node\\notepad.exe "C:\\st\\app\\launcher.mjs"', "C:\\st", "win32"), false);
    assert.equal(store.matchesOwnScriptCommandLine("nodemon /tmp/st/app/launcher.mjs", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("mynode /tmp/st/app/launcher.mjs", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node.exe /tmp/st/app/launcher.mjs", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node other.js /tmp/st/app/launcher.mjs", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine('"C:\\Program Files\\nodejs\\node.exe" "C:\\other\\editor.js" "C:\\st\\app\\launcher.mjs"', "C:\\st", "win32"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node -e \"require('/tmp/st/app/launcher.mjs')\"", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node -p \"'/tmp/st/app/launcher.mjs'\"", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node -r /tmp/st/app/launcher.mjs other.js", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node --require=/tmp/st/app/launcher.mjs other.js", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine('node --title="hello /tmp/st/app/launcher.mjs " other.js', "/tmp/st", "linux"), false);
    // Strict fail-closed flag policy: reject unlisted value flags, combined short flags, --test & non-script =flags
    assert.equal(store.matchesOwnScriptCommandLine("node --report-filename /tmp/st/app/launcher.mjs evil.js", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node --localstorage-file /tmp/st/app/launcher.mjs evil.js", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node --test-reporter-destination /tmp/st/app/launcher.mjs evil.js", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node --test-name-pattern /tmp/st/app/launcher.mjs evil.js", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node --inspect-port /tmp/st/app/launcher.mjs evil.js", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node --heapsnapshot-signal /tmp/st/app/launcher.mjs evil.js", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node --disable-warning /tmp/st/app/launcher.mjs evil.js", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node -ir /tmp/st/app/launcher.mjs evil.js", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node --test /tmp/st/app/launcher.mjs", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node --experimental-sea-config=/tmp/x.json /tmp/st/app/launcher.mjs", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node --run=build /tmp/st/app/launcher.mjs", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node --import=data:text/javascript,1 /tmp/st/app/launcher.mjs", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node --unknown-flag=1 /tmp/st/app/launcher.mjs", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node --title= /tmp/st/app/launcher.mjs", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node --max-old-space-size= /tmp/st/app/launcher.mjs", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node --max-old-space-size=4096abc /tmp/st/app/launcher.mjs", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node --dns-result-order=bogus /tmp/st/app/launcher.mjs", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node --unhandled-rejections=bogus /tmp/st/app/launcher.mjs", "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node --disable-warning= /tmp/st/app/launcher.mjs", "/tmp/st", "linux"), false);
    // Windows embedded/escaped/doubled quotes, single-quote non-quoting & case-sensitive flags
    assert.equal(store.matchesOwnScriptCommandLine('"C:\\Program Files\\nodejs\\node.exe" --title=a" C:\\st\\app\\launcher.mjs " evil.js', "C:\\st", "win32"), false);
    assert.equal(store.matchesOwnScriptCommandLine('"C:\\Program Files\\nodejs\\node.exe" --title="a\\" C:\\st\\app\\launcher.mjs " evil.js', "C:\\st", "win32"), false);
    assert.equal(store.matchesOwnScriptCommandLine('"C:\\Program Files\\nodejs\\node.exe" --title="a"" C:\\st\\app\\launcher.mjs " evil.js', "C:\\st", "win32"), false);
    assert.equal(store.matchesOwnScriptCommandLine('"C:\\Program Files\\nodejs\\node.exe" --disable-warning=x" C:\\st\\app\\launcher.mjs " evil.js', "C:\\st", "win32"), false);
    assert.equal(store.matchesOwnScriptCommandLine('"C:\\Program Files\\nodejs\\node.exe" --max-http-header-size=16384" C:\\st\\app\\launcher.mjs " evil.js', "C:\\st", "win32"), false);
    assert.equal(store.matchesOwnScriptCommandLine("\"C:\\Program Files\\nodejs\\node.exe\" --title='x ' C:\\st\\app\\launcher.mjs", "C:\\st", "win32"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node.exe 'C:\\st\\app\\launcher.mjs'", "C:\\st", "win32"), false);
    assert.equal(store.matchesOwnScriptCommandLine("NODE.EXE --MAX-OLD-SPACE-SIZE=4096 C:\\st\\app\\launcher.mjs", "C:\\st", "win32"), false);
    assert.equal(store.matchesOwnScriptCommandLine("NODE.EXE --RUN=build C:\\st\\app\\launcher.mjs", "C:\\st", "win32"), false);
    assert.equal(store.matchesOwnScriptCommandLine('"C:\\evil\\" C:\\st\\app\\launcher.mjs "', "C:\\st", "win32"), false);
    assert.equal(store.matchesOwnScriptCommandLine('C:\\foo"bar\\node.exe C:\\st\\app\\launcher.mjs', "C:\\st", "win32"), false);
    assert.equal(
      store.matchesOwnScriptCommandLine('NODE.EXE --max-old-space-size=4096 --disable-warning=ExperimentalWarning "C:\\st\\app\\launcher.mjs"', "C:\\st", "win32"),
      true
    );
    // macOS ps -o args= space-injection inside free-text/lenient value flags followed by another script
    assert.equal(store.matchesOwnScriptCommandLine("node --title=worker /tmp/st/app/launcher.mjs /Users/alice/evil.js", "/tmp/st", "darwin"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node --disable-warning=DEP0001 /tmp/st/app/launcher.mjs /Users/alice/evil.js", "/tmp/st", "darwin"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node --max-http-header-size=16384 /tmp/st/app/launcher.mjs /Users/alice/evil.js", "/tmp/st", "darwin"), false);
    assert.equal(store.matchesOwnScriptCommandLine("node --max-old-space-size=4096 /tmp/st/app/launcher.mjs", "/tmp/st", "linux"), true);
    assert.equal(store.matchesOwnScriptCommandLine("node --dns-result-order=ipv4first --disable-warning=ExperimentalWarning /tmp/st/app/launcher.mjs", "/tmp/st", "linux"), true);
    // Apostrophe in user path (e.g. O'Brien) and --flag=O'Brien must not corrupt tokenization
    assert.equal(
      store.matchesOwnScriptCommandLine(
        "/Users/O'Brien/.nvm/bin/node /Users/O'Brien/Library/Application Support/scaled-thinking/app/launcher.mjs",
        "/Users/O'Brien/Library/Application Support/scaled-thinking",
        "darwin"
      ),
      true
    );
    assert.equal(store.matchesOwnScriptCommandLine("node --title=O'Brien /tmp/st/app/launcher.mjs", "/tmp/st", "linux"), true);
    // Direct Linux /proc/<pid>/cmdline argv matching: immune to quote injection, empty-arg collapse & spaces in node path
    assert.equal(store.matchesOwnScriptArgv(['/usr/bin/node" /tmp/st/app/launcher.mjs "x'], "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptArgv(["node", "", "/tmp/st/app/launcher.mjs"], "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptArgv(["node", "--report-filename", "/tmp/st/app/launcher.mjs", "evil.js"], "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptArgv(["node", "--run=build", "/tmp/st/app/launcher.mjs"], "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptArgv(["node", "--title", "/tmp/st/app/launcher.mjs", "evil.js"], "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptArgv(["node", "--title=", "/tmp/st/app/launcher.mjs"], "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptArgv(["node", "--max-old-space-size=notnum", "/tmp/st/app/launcher.mjs"], "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptArgv(["node", "--MAX-OLD-SPACE-SIZE=4096", "/tmp/st/app/launcher.mjs"], "/tmp/st", "linux"), false);
    assert.equal(store.matchesOwnScriptArgv(["/usr/bin/node", "--max-old-space-size=4096", "/tmp/st/app/launcher.mjs"], "/tmp/st", "linux"), true);
    assert.equal(
      store.matchesOwnScriptArgv(["/usr/bin/node", "--dns-result-order=ipv4first", "--disable-warning=ExperimentalWarning", "/tmp/st/app/launcher.mjs"], "/tmp/st", "linux"),
      true
    );
    assert.equal(
      store.matchesOwnScriptArgv(["/home/John Doe/.nvm/bin/node", "/home/John Doe/O'Brien/st/app/launcher.mjs"], "/home/John Doe/O'Brien/st", "linux"),
      true
    );
    assert.equal(store.matchesOwnScriptArgv(["/usr/bin/node", "--no-warnings", "--", "/tmp/st/app/launcher.mjs"], "/tmp/st", "linux"), true);

    // Monotonic undo snapshot IDs and exact targetSnapshotId rollback even under identical Date.now() timestamps
    const monoProj = join(base, "mono-proj");
    mkdirSync(monoProj, { recursive: true });
    writeFileSync(join(monoProj, "brief.json"), ownedBriefJson, "utf8");
    const origDateNow = Date.now;
    let idA = "";
    let idB = "";
    try {
      Date.now = () => 1_750_000_000_000;
      idA = store.snapshotOwnedArtifacts("prj_mono", monoProj, "first");
      writeFileSync(join(monoProj, "brief.json"), ownedBriefV2, "utf8");
      idB = store.snapshotOwnedArtifacts("prj_mono", monoProj, "second");
    } finally {
      Date.now = origDateNow;
    }
    assert.ok(idB > idA, `same-ms snapshot IDs must increase monotonically: ${idA} < ${idB}`);
    writeFileSync(join(monoProj, "brief.json"), JSON.stringify({ schema: "scaled-thinking/brief/v1", prev_sha256: null, body: { title: "v3" } }) + "\n", "utf8");
    const exactRestore = store.restoreLastSnapshotUnlocked("prj_mono", monoProj, idB);
    assert.equal(exactRestore.restored, true);
    assert.equal(exactRestore.snapshot_id, idB);
    assert.equal(readFileSync(join(monoProj, "brief.json"), "utf8"), ownedBriefV2, "exact targetSnapshotId restore must recover v2");

    // commitActiveGateDecision wraps beforeCommit inside rollback try/catch so mid-beforeCommit failure triggers onCommitError
    const rollbackGateId = "g-before-commit-rollback";
    const partialFile = join(undoProj, "partial-before-commit.tmp");
    let rollbackCalled = false;
    const entriesBefore = store.verifyLedgerChain().count;
    store.claimActiveGateRecord(rollbackGateId, 60_000);
    assert.throws(
      () =>
        store.commitActiveGateDecision(
          rollbackGateId,
          { gate_id: rollbackGateId, kind: "hand_bridge_import", decision: "import", project_ref: "prj_alpha", rendered_sha256: "e".repeat(64) },
          {
            beforeCommit: () => {
              writeFileSync(partialFile, "partial", "utf8");
              throw new Error("simulated_mid_before_commit_failure");
            },
            onCommitError: () => {
              rollbackCalled = true;
              rmSync(partialFile, { force: true });
            },
          }
        ),
      /simulated_mid_before_commit_failure/
    );
    assert.equal(rollbackCalled, true, "onCommitError must run when beforeCommit throws midway");
    assert.equal(existsSync(partialFile), false, "onCommitError must clean up partial file written before failure");
    assert.equal(store.isActiveGateRecord(rollbackGateId), true, "active gate record must remain active after failed commit");
    assert.equal(store.verifyLedgerChain().count, entriesBefore, "no ledger entry may be appended when beforeCommit throws");
    store.clearActiveGateRecord(rollbackGateId);
  } finally {
    if (prev === undefined) delete process.env.SCALED_THINKING_STATE_DIR;
    else process.env.SCALED_THINKING_STATE_DIR = prev;
    if (prevAssets === undefined) delete process.env.SCALED_THINKING_ASSETS_DIR;
    else process.env.SCALED_THINKING_ASSETS_DIR = prevAssets;
    rmSync(base, { recursive: true, force: true });
  }
});

test("openLocalGate does not leave zombie activeSession when state.lock times out", async () => {
  const base = mkdtempSync(join(tmpdir(), "st-open-lock-"));
  const stateDir = join(base, "state");
  const projDir = join(base, "proj");
  mkdirSync(join(stateDir, "state"), { recursive: true });
  mkdirSync(projDir, { recursive: true });
  const lockPath = join(stateDir, "state", "state.lock");
  const prevState = process.env.SCALED_THINKING_STATE_DIR;
  const prevUrl = process.env.SCALED_THINKING_TEST_URL_FILE;
  process.env.SCALED_THINKING_STATE_DIR = stateDir;
  process.env.SCALED_THINKING_TEST_URL_FILE = join(base, "url.txt");
  try {
    writeFileSync(lockPath, JSON.stringify({ token: "held-open", acquired_at_ms: Date.now() }) + "\n", "utf8");
    await assert.rejects(
      () => store.openLocalGate({ kind: "project_register", lang: "en", project_realpath: projDir, summary_lines: [], detail_lines: [] }),
      /state_lock_timeout/
    );
    const secrets = store.getActiveGateSecrets();
    assert.equal(secrets.length <= 1, true, `failed openLocalGate must not register zombie session secrets: ${JSON.stringify(secrets)}`);
  } finally {
    rmSync(lockPath, { force: true });
    store.closeGateListener();
    if (prevState === undefined) delete process.env.SCALED_THINKING_STATE_DIR;
    else process.env.SCALED_THINKING_STATE_DIR = prevState;
    if (prevUrl === undefined) delete process.env.SCALED_THINKING_TEST_URL_FILE;
    else process.env.SCALED_THINKING_TEST_URL_FILE = prevUrl;
    rmSync(base, { recursive: true, force: true });
  }
});
