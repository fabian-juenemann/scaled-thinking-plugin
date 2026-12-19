import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "../../scripts/bundle.mjs";

const ROOT = resolve(import.meta.dirname, "..", "..");
const DIST = join(ROOT, "dist");
const IMAGE = "busybox@sha256:dc2d74b28e4cf8984fa52af1f39bc7c3d9c73760b41a74d629f5d11b1ab28616";
const MISSING_IMAGE = `busybox@sha256:${"0".repeat(64)}`;
const LINK_TYPE = process.platform === "win32" ? "junction" : "dir";
const DOCKER_PROBE = () => ({ available: true, runtime: "docker", version: "29.8.1" });
const LIVE_COMMAND = ["sh", "-c", "id -u && cat /workspace/hello.txt && test ! -e /workspace/.ENV && ! touch /workspace/pwned 2>/dev/null"];

function fixture(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "st-evolve-test-")));
  const project = join(base, "project");
  const state = join(base, "local-state");
  const urlFile = join(base, "gate-url.txt");
  mkdirSync(project);
  const env = {
    ...process.env,
    SCALED_THINKING_STATE_DIR: state,
    SCALED_THINKING_ASSETS_DIR: ROOT,
    SCALED_THINKING_TEST_URL_FILE: urlFile,
  };
  const timelineDir = (ref = "fixture") => join(state, "state", "evolve-git", ref);
  const cli = (command, fields = {}) => {
    const res = spawnSync(process.execPath, [join(DIST, "tools", "evolve.mjs"), command], {
      env, input: JSON.stringify({ project_ref: "fixture", project_dir: project, ...fields }),
      encoding: "utf8", timeout: 10_000, windowsHide: true,
    });
    assert.ifError(res.error);
    assert.ok(res.stdout, res.stderr);
    const result = JSON.parse(res.stdout);
    assert.equal(res.status, result.ok ? 0 : 1, res.stderr);
    return result;
  };
  const f = { base, project, state, urlFile, env, timelineDir, cli };
  t.after(async () => {
    try { await f.closeServer?.(); }
    finally { rmSync(base, { recursive: true, force: true, maxRetries: 5 }); }
  });
  return f;
}

function put(root, path, bytes) {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
  return file;
}

function storedFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name)).sort();
}

const storeBytes = (dir) => storedFiles(dir).map((path) => [relative(dir, path), readFileSync(path)]);
const timeline = (dir) => JSON.parse(readFileSync(join(dir, "timeline.json"), "utf8"));

function objectPath(dir, state, file) {
  const { sha256 } = state.files[file];
  return join(dir, "objects", sha256.slice(0, 2), sha256);
}

function assertOk(result) {
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
}

function assertRefused(result, error) {
  assert.deepEqual({ ok: result.ok, error: result.error }, { ok: false, error });
}

for (const [path, directory] of [[".git", true], [".git", false], [".GIT", true], ["app/.git", true], ["app/nested/.git", true], ["app/nested/.GIT", false]]) {
  test(`foreign ${path} ${directory ? "directory" : "worktree file"} refuses all timeline operations`, (t) => {
    const f = fixture(t);
    const work = put(f.project, "app/index.txt", "saved\r\n");
    assert.equal(assertOk(f.cli("snapshot")).state_id, "state-1");
    const before = storeBytes(f.timelineDir());
    const gitBytes = Buffer.from(directory ? "ref: refs/heads/fixture\r\n" : "gitdir: ../foreign/worktrees/fixture\r\n");
    const gitFile = put(f.project, directory ? `${path}/HEAD` : path, gitBytes);
    const manual = Buffer.from("working change\r\n");
    writeFileSync(work, manual);
    for (const action of ["snapshot", "list", "diff", "rollback"]) {
      assertRefused(f.cli(action, { state_id: "state-1" }), "foreign_repo_refused");
      assert.deepEqual(readFileSync(gitFile), gitBytes, action);
      if (directory) assert.deepEqual(readdirSync(join(f.project, path)), ["HEAD"], action);
      assert.deepEqual(readFileSync(work), manual, action);
      assert.deepEqual(storeBytes(f.timelineDir()), before, action);
    }
  });
}

test("snapshots and rollback leave excluded files and linked directories byte-exact", (t) => {
  const f = fixture(t);
  const app = join(f.project, "app");
  const original = Buffer.from("first line\r\nsecond line\r\n");
  const index = put(app, "index.txt", original);
  const protectedFiles = new Map();
  const protect = (root, path) => {
    const bytes = Buffer.from(`excluded:${path}\r\n`);
    protectedFiles.set(put(root, path, bytes), bytes);
  };
  protect(app, ".env");
  // Case-insensitive filesystems need a second folder to hold both spellings.
  protect(app, existsSync(join(app, ".ENV")) ? "caps/.ENV" : ".ENV");
  for (const path of [".env.local", ".envrc", "caps/.ENVRC", "secret.key", "cert.pem", "id_ed25519", "brief.json", "Thumbs.db", "node_modules/pkg.js"]) {
    protect(app, path);
  }
  const links = new Map();
  for (const [name, target] of [["outside", join(f.base, "outside-target")], ["sibling", join(app, "node_modules")]]) {
    protect(target, `${name}.txt`);
    const link = join(app, `${name}-link`);
    symlinkSync(target, link, LINK_TYPE);
    links.set(link, readlinkSync(link));
  }
  const assertExclusions = (expectedStates) => {
    const saved = timeline(f.timelineDir()).states;
    assert.equal(saved.length, expectedStates);
    for (const state of saved) assert.deepEqual(Object.keys(state.files), ["index.txt"]);
    const stored = storeBytes(f.timelineDir());
    for (const [file, bytes] of protectedFiles) {
      assert.deepEqual(readFileSync(file), bytes, file);
      assert.ok(stored.every(([, raw]) => !raw.includes(bytes.subarray(0, -2))), file);
    }
    for (const [link, target] of links) {
      assert.equal(lstatSync(link).isSymbolicLink(), true);
      assert.equal(readlinkSync(link), target);
    }
  };
  const skippedCount = 13;
  assert.equal(assertOk(f.cli("snapshot")).skipped_count, skippedCount);
  assertExclusions(1);
  writeFileSync(index, "changed\r\n");
  assert.equal(assertOk(f.cli("snapshot")).skipped_count, skippedCount);
  assertExclusions(2);
  assert.equal(assertOk(f.cli("rollback", { state_id: "state-1" })).new_state_id, "state-3");
  assert.deepEqual(readFileSync(index), original);
  assertExclusions(3);
});

test("rollback restores a case-only filename change", (t) => {
  const f = fixture(t);
  const original = Buffer.from("exact original\r\n");
  const lower = put(f.project, "app/Readme.md", original);
  assert.equal(assertOk(f.cli("snapshot")).state_id, "state-1");
  const intermediate = join(f.project, "app", "rename-temp");
  const upper = join(f.project, "app", "README.md");
  renameSync(lower, intermediate);
  renameSync(intermediate, upper);
  writeFileSync(upper, "changed under new spelling\r\n");
  assert.deepEqual(Object.keys(assertOk(f.cli("snapshot")).state.files), ["README.md"]);
  assert.equal(assertOk(f.cli("rollback", { state_id: "state-1" })).new_state_id, "state-3");
  assert.deepEqual(readdirSync(dirname(lower)), ["Readme.md"]);
  assert.deepEqual(readFileSync(lower), original);
});

test("rollback validates all objects before changing files or saving a rescue", (t) => {
  const f = fixture(t);
  const first = put(f.project, "app/a.txt", "first saved\r\n");
  const last = put(f.project, "app/z.txt", "last saved\r\n");
  const saved = assertOk(f.cli("snapshot")).state;
  const corrupt = objectPath(f.timelineDir(), saved, "z.txt");
  writeFileSync(corrupt, Buffer.alloc(saved.files["z.txt"].size, 88));
  const before = storeBytes(f.timelineDir());
  const manual = Buffer.from("manual edit\r\n");
  writeFileSync(first, manual);
  assertRefused(f.cli("rollback", { state_id: saved.id }), "evolve_object_corrupt");
  assert.deepEqual(readFileSync(first), manual);
  assert.deepEqual(readFileSync(last), Buffer.from("last saved\r\n"));
  assert.deepEqual(storeBytes(f.timelineDir()), before);
});

test("a file over 2 MiB leaves no partial timeline or objects", (t) => {
  const f = fixture(t);
  put(f.project, "app/a.txt", "valid file scanned first\r\n");
  put(f.project, "app/z.dat", Buffer.alloc(2 * 1024 ** 2 + 1));
  assertRefused(f.cli("snapshot"), "evolve_file_too_large");
  const store = join(f.state, "state", "evolve-git");
  assert.deepEqual(existsSync(store) ? storedFiles(store) : [], []);
  rmSync(join(f.project, "app", "z.dat"));
  assert.equal(assertOk(f.cli("snapshot")).state_id, "state-1");
});

test("diff labels binary files and truncates a 600-line text change", (t) => {
  const f = fixture(t);
  const lines = (prefix) => Array.from({ length: 600 }, (_, i) => `${prefix} ${i}\n`).join("");
  put(f.project, "app/notes.txt", lines("before"));
  assertOk(f.cli("snapshot"));
  put(f.project, "app/notes.txt", lines("after"));
  put(f.project, "app/raw.dat", Buffer.from([0, 1, 2, 0, 255]));
  const diff = assertOk(f.cli("diff", { state_id: "state-1", compare_to: "current" }));
  assert.deepEqual(diff.files.find(({ path }) => path === "raw.dat"), { path: "raw.dat", status: "binary" });
  const text = diff.files.find(({ path }) => path === "notes.txt");
  assert.equal(text.status, "modified");
  assert.equal(text.truncated, true);
  assert.equal(diff.truncated, true);
  assert.match(text.patch, /@@ /);
  assert.equal(diff.line_count, text.patch.split("\n").length);
  assert.ok(diff.line_count <= 400);
});

test("pure-TS unified diff covers identical, added, deleted, modified, multi-hunk, EOF newlines and maxEditLength", async (t) => {
  const f = fixture(t);
  const bundle = join(f.base, "unified-diff-test.mjs");
  await build({
    entryPoints: [join(ROOT, "modules", "evolve", "unified-diff.ts")],
    outfile: bundle, bundle: true, format: "esm", platform: "node", target: "node22",
  });
  const { createTwoFilesPatch } = await import(pathToFileURL(bundle).href);

  // Identical (empty & non-empty, including maxEditLength: 0) -> header only, zero hunks
  for (const text of ["", "alpha\nbeta\n", "no-eol"]) {
    const same = createTwoFilesPatch("a.txt", "a.txt", text, text, { context: 3, maxEditLength: 0 });
    assert.equal(same, "Index: a.txt\n===================================================================\n--- a.txt\n+++ a.txt\n");
  }

  // Added and deleted files
  assert.equal(
    createTwoFilesPatch("/dev/null", "new.txt", "", "one\ntwo\n", { context: 3, maxEditLength: 4000 }),
    "===================================================================\n--- /dev/null\n+++ new.txt\n@@ -0,0 +1,2 @@\n+one\n+two\n",
  );
  assert.equal(
    createTwoFilesPatch("old.txt", "/dev/null", "one\ntwo\n", "", { context: 3, maxEditLength: 4000 }),
    "===================================================================\n--- old.txt\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-one\n-two\n",
  );

  // Modified single hunk (preserving CRLF)
  assert.equal(
    createTwoFilesPatch("f.txt", "f.txt", "a\r\nb\r\nc\r\n", "a\r\nB\r\nc\r\n", { context: 3, maxEditLength: 4000 }),
    "Index: f.txt\n===================================================================\n--- f.txt\n+++ f.txt\n@@ -1,3 +1,3 @@\n a\r\n-b\r\n+B\r\n c\r\n",
  );

  // Multi-hunk with context=3: 7 equal lines split into 2 hunks; 6 equal lines merge into 1 hunk
  const splitPatch = createTwoFilesPatch(
    "m.txt", "m.txt",
    "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11\n",
    "1\nX\n3\n4\n5\n6\n7\n8\n9\nY\n11\n",
    { context: 3, maxEditLength: 4000 },
  );
  assert.equal(
    splitPatch,
    "Index: m.txt\n===================================================================\n--- m.txt\n+++ m.txt\n@@ -1,5 +1,5 @@\n 1\n-2\n+X\n 3\n 4\n 5\n@@ -7,5 +7,5 @@\n 7\n 8\n 9\n-10\n+Y\n 11\n",
  );
  const mergedPatch = createTwoFilesPatch(
    "m.txt", "m.txt",
    "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n",
    "1\nX\n3\n4\n5\n6\n7\n8\nY\n10\n",
    { context: 3, maxEditLength: 4000 },
  );
  assert.equal((mergedPatch.match(/^@@ /gm) || []).length, 1);

  // Missing trailing newline cases
  assert.equal(
    createTwoFilesPatch("e.txt", "e.txt", "a\n", "a", { context: 3, maxEditLength: 4000 }),
    "Index: e.txt\n===================================================================\n--- e.txt\n+++ e.txt\n@@ -1,1 +1,1 @@\n-a\n+a\n\\ No newline at end of file\n",
  );
  assert.equal(
    createTwoFilesPatch("e.txt", "e.txt", "a", "a\n", { context: 3, maxEditLength: 4000 }),
    "Index: e.txt\n===================================================================\n--- e.txt\n+++ e.txt\n@@ -1,1 +1,1 @@\n-a\n\\ No newline at end of file\n+a\n",
  );
  assert.equal(
    createTwoFilesPatch("e.txt", "e.txt", "1\n2", "X\n2", { context: 3, maxEditLength: 4000 }),
    "Index: e.txt\n===================================================================\n--- e.txt\n+++ e.txt\n@@ -1,2 +1,2 @@\n-1\n+X\n 2\n\\ No newline at end of file\n",
  );
  // Missing trailing newline far outside hunk must not emit EOF marker
  const farNoEol = createTwoFilesPatch("e.txt", "e.txt", "1\n2\n3\n4\n5\n6\n7\n8", "X\n2\n3\n4\n5\n6\n7\n8", { context: 3 });
  assert.equal(farNoEol.includes("No newline at end of file"), false);

  // Exact maxEditLength boundary (5 deletes + 5 inserts = 10)
  const left5 = "1\n2\n3\n4\n5\n";
  const right5 = "a\nb\nc\nd\ne\n";
  assert.equal(createTwoFilesPatch("b.txt", "b.txt", left5, right5, { context: 3, maxEditLength: 9 }), undefined);
  assert.match(createTwoFilesPatch("b.txt", "b.txt", left5, right5, { context: 3, maxEditLength: 10 }), /@@ -1,5 \+1,5 @@/);

  // Non-finite options keep DoS safety (NaN -> default 4000, -Infinity -> 0; only +Infinity unbounded)
  const disjoint2200A = Array.from({ length: 2200 }, (_, i) => `left-${i}\n`).join("");
  const disjoint2200B = Array.from({ length: 2200 }, (_, i) => `right-${i}\n`).join("");
  assert.equal(createTwoFilesPatch("b.txt", "b.txt", disjoint2200A, disjoint2200B, { maxEditLength: Number.NaN }), undefined);
  assert.equal(createTwoFilesPatch("b.txt", "b.txt", left5, right5, { maxEditLength: -Infinity }), undefined);
  assert.match(createTwoFilesPatch("b.txt", "b.txt", left5, right5, { maxEditLength: Infinity, context: Infinity }), /@@ -1,5 \+1,5 @@/);
  assert.match(createTwoFilesPatch("b.txt", "b.txt", "1\n2\n3\n", "1\nX\n3\n", { context: -Infinity }), /@@ -2,1 \+2,1 @@\n-2\n\+X\n/);
});

test("evolve CLI diff handles added, deleted, multi-hunk, missing EOF newline and maxEditLength too_complex", (t) => {
  const f = fixture(t);
  const seq = (prefix, count) => Array.from({ length: count }, (_, i) => `${prefix}-${i}\n`).join("");
  put(f.project, "app/same.txt", "unchanged\n");
  put(f.project, "app/gone.txt", "to be removed\n");
  put(f.project, "app/multi.txt", "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11");
  put(f.project, "app/huge.txt", seq("old", 2200));
  assertOk(f.cli("snapshot"));

  rmSync(join(f.project, "app", "gone.txt"));
  put(f.project, "app/added.txt", "brand new");
  put(f.project, "app/multi.txt", "1\nX\n3\n4\n5\n6\n7\n8\n9\nY\n11");
  put(f.project, "app/huge.txt", seq("new", 2200));

  const diff = assertOk(f.cli("diff", { state_id: "state-1", compare_to: "current" }));
  assert.equal(diff.files.find(({ path }) => path === "same.txt"), undefined);
  const added = diff.files.find(({ path }) => path === "added.txt");
  assert.equal(added.status, "added");
  assert.match(added.patch, /@@ -0,0 \+1,1 @@\n\+brand new\n\\ No newline at end of file/);
  const gone = diff.files.find(({ path }) => path === "gone.txt");
  assert.equal(gone.status, "deleted");
  assert.match(gone.patch, /@@ -1,1 \+0,0 @@\n-to be removed/);
  const multi = diff.files.find(({ path }) => path === "multi.txt");
  assert.equal(multi.status, "modified");
  assert.equal((multi.patch.match(/^@@ /gm) || []).length, 2);
  assert.match(multi.patch, /\\ No newline at end of file$/);
  const huge = diff.files.find(({ path }) => path === "huge.txt");
  assert.deepEqual(huge, { path: "huge.txt", status: "too_complex", truncated: true });
  assert.equal(diff.truncated, true);

  // diff_files CLI: identical vs diff_too_complex vs Markdown '---'/'++' lines inside hunks
  const leftA = put(f.project, "a.txt", "hello");
  const rightA = put(f.project, "b.txt", "hello");
  const sameRes = assertOk(f.cli("diff_files", { left_path: leftA, right_path: rightA, save: false }));
  assert.equal(sameRes.identical, true);
  assert.equal(sameRes.changed_hunks, 0);
  const mdLeft = put(f.project, "md1.md", "# Heading\n---\nBody\n");
  const mdRight = put(f.project, "md2.md", "# Heading\nBody\n");
  const mdRes = assertOk(f.cli("diff_files", { left_path: mdLeft, right_path: mdRight, output_name: "md-dashes" }));
  assert.equal(mdRes.identical, false);
  assert.equal(mdRes.removed_lines, 1);
  assert.equal(mdRes.added_lines, 0);
  assert.equal(mdRes.changed_hunks, 1);
  assert.match(readFileSync(mdRes.report_path, "utf8"), /```diff\n[\s\S]*\n----\n/);
  const plusRight = put(f.project, "md3.md", "# Heading\nBody\n++note\n");
  const plusRes = assertOk(f.cli("diff_files", { left_path: mdRight, right_path: plusRight, save: false }));
  assert.equal(plusRes.identical, false);
  assert.equal(plusRes.added_lines, 1);
  assert.equal(plusRes.removed_lines, 0);
  assert.equal(plusRes.changed_hunks, 1);
  const big1 = put(f.project, "big1.txt", seq("left", 2200));
  const big2 = put(f.project, "big2.txt", seq("right", 2200));
  assertRefused(f.cli("diff_files", { left_path: big1, right_path: big2, save: false }), "diff_too_complex");
});

// The MCP server uses the real runner and receives a deterministic Docker exit status.
const DOCKER_125 = `
  import cp from "node:child_process";
  import { syncBuiltinESMExports } from "node:module";
  const realSpawn = cp.spawnSync;
  cp.spawnSync = (command, args, options) => {
    if (command !== "docker") return realSpawn(command, args, options);
    if (args[0] === "info") return { status: 0, stdout: "29.8.1", stderr: "" };
    if (args[0] === "run" && args.includes("--pull=never")) return { status: 125, stdout: "", stderr: "local image missing" };
    throw new Error("unexpected Docker invocation");
  };
  syncBuiltinESMExports();
`;

async function startMcp(f, preload) {
  const args = preload ? ["--import", `data:text/javascript,${encodeURIComponent(preload)}`] : [];
  const child = spawn(process.execPath, [...args, join(DIST, "server.mjs")], {
    env: f.env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
  });
  const closed = once(child, "close");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  child.stdin.on("error", (error) => { stderr += error.message; });
  f.closeServer = async () => { child.stdin.end(); child.kill(); await closed; };
  let id = 0;
  const rpc = async (method, params) => {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n");
    const { value } = await lines.next();
    assert.ok(value, stderr);
    const reply = JSON.parse(value);
    assert.equal(reply.id, id);
    assert.equal(reply.error, undefined, value);
    return reply.result;
  };
  await rpc("initialize", {
    protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "evolve-test", version: "1" },
  });
  const call = async (name, args) => JSON.parse((await rpc("tools/call", { name, arguments: args })).content[0].text);
  const write = (project_ref, kind, payload = {}) => call("artifact_write", { project_ref, kind, payload });
  const status = (gate_id) => call("gate_status", { gate_id, wait_ms: 0 });
  const open = async (args) => {
    rmSync(f.urlFile, { force: true });
    const gate = await call("gate_open", { ...args, wait_ms: 0 });
    assert.equal(gate.status, "pending", JSON.stringify(gate));
    const url = new URL(readFileSync(f.urlFile, "utf8"));
    assert.equal(url.hostname, "127.0.0.1");
    const page = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    const html = await page.text();
    assert.equal(page.status, 200, html);
    assert.ok(page.headers.get("content-security-policy"));
    const token = /name="gate_token"\s+value="([0-9a-f]+)"/.exec(html)?.[1];
    assert.ok(token, html);
    const post = async (path, fields) => {
      const res = await fetch(new URL(path, url), {
        method: "POST", headers: { Origin: url.origin, "Sec-Fetch-Site": "same-origin" },
        body: new URLSearchParams({ gate_token: token, ...fields }), signal: AbortSignal.timeout(10_000),
      });
      const html = await res.text();
      assert.equal(res.status, 200, html);
      return html;
    };
    return { gate, url, html, post };
  };
  const approve = async (args) => {
    const page = await open(args);
    await page.post("/decide", { decision: "approve" });
    const result = await status(page.gate.gate_id);
    assert.deepEqual([result.status, result.decision], ["decided", "approve"], JSON.stringify(result));
    return result;
  };
  return { call, write, status, open, approve };
}

async function approvedSpec(mcp, project) {
  const registered = await mcp.approve({ kind: "project_register", path: project });
  const ref = registered.project_ref;
  assert.match(ref, /^prj_[a-z0-9]+$/);
  assertOk(await mcp.write(ref, "brief", {
    title: "Local calculator", problem: "Workshop sums are hard to check", audience: "Workshop teams",
    must_not: ["Send data to a server"], riskiest_assumption: "Teams need the same operations",
    cheapest_test: "Try two sample sums", pass_threshold: "Both sums correct", evidence_level: "desk", risk_level: "medium",
  }));
  await mcp.approve({ kind: "gate_1_brief", project_ref: ref });
  assertOk(await mcp.write(ref, "spec", {
    title: "Calculator plan", requirements: ["Show two sums"], acceptance_criteria: ["Both sums are readable offline"],
    test_references: ["Preview check"], out_of_scope: ["Cloud sync"],
  }));
  await mcp.approve({ kind: "gate_2_spec", project_ref: ref });
  return ref;
}

async function passiveBuild(mcp, ref) {
  const result = assertOk(await mcp.write(ref, "static_passive", {
    title: "Calculator preview", summary: "Two offline examples.", sections: [{ heading: "Sums", items: ["2 + 3", "4 + 5"] }],
  }));
  assert.equal(result.status, "static_checked_behavior_unchecked");
}

function checkPage(html) {
  assert.doesNotMatch(html, /<script\b/i);
  const visible = html.replace(/<details class="tech">[\s\S]*?<\/details>/g, "");
  assert.doesNotMatch(visible, /\b(Git|Commit|SHA|Branch|HEAD)\b/);
}

async function openTimeline(mcp, ref, lang) {
  const page = await mcp.open({ kind: "evolve", project_ref: ref, lang });
  assert.equal(page.gate.kind, "evolve");
  assert.match(page.url.pathname, /^\/m\/evolve\/[0-9a-f]+$/);
  checkPage(page.html);
  assert.match(page.html, new RegExp(`<html lang="${lang}"`));
  let currentHtml = page.html;
  const actionForm = (action, targetId) => {
    const forms = [...currentHtml.matchAll(/<form method="POST" action="([^"]+)">([\s\S]*?)<\/form>/g)];
    const form = forms.map(([, path, body]) => ({ path, fields: Object.fromEntries(
      [...body.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)].map(([, name, value]) => [name, value]),
    ) })).find(({ fields }) => fields.action === action && (fields.state_id ?? fields.snapshot_id) === targetId);
    assert.ok(form, `Missing ${action} form for ${targetId ?? "the page"}`);
    assert.equal(form.path, "/m/evolve/action");
    assert.match(form.fields.gate_token, /^[0-9a-f]+$/);
    return form;
  };
  const act = async (action, targetId) => {
    const form = actionForm(action, targetId);
    currentHtml = await page.post(form.path, form.fields);
    checkPage(currentHtml);
    return currentHtml;
  };
  return { ...page, act, actionForm };
}

test("MCP saves five edits, rescues manual changes, and restores exact bytes through MCP and HTTP", { timeout: 45_000 }, async (t) => {
  const f = fixture(t);
  const mcp = await startMcp(f, DOCKER_125);
  const ref = await approvedSpec(mcp, f.project);
  const report = join(f.project, "build-report.json");
  assertRefused(await mcp.write(ref, "build_run_container", { image: MISSING_IMAGE, command: ["true"] }), "container_not_started");
  assert.equal(existsSync(report), false);
  await passiveBuild(mcp, ref);
  await mcp.approve({ kind: "gate_3_build", project_ref: ref });
  const verify = async () => assertOk(await mcp.call("chain_verify", { project_ref: ref }));
  await verify();

  const content = (n) => Buffer.from(`total=${n}\r\nready\r\n`);
  const calc = put(f.project, "app/calc.txt", content(0));
  const evolve = (action, payload) => mcp.write(ref, `evolve_${action}`, payload).then(assertOk);
  // The starting state precedes the five edits, so rescue and rollback occupy states 7 and 8.
  assert.equal((await evolve("snapshot", { label: "Starting point" })).state_id, "state-1");
  for (let n = 1; n <= 5; n++) {
    writeFileSync(calc, content(n));
    put(f.project, `app/edit-${n}.txt`, `edit ${n}\r\n`);
    assert.equal((await evolve("snapshot", { label: `Edit ${n}` })).state_id, `state-${n + 1}`);
  }
  const dir = f.timelineDir(ref);
  const oldStates = timeline(dir).states;
  const manualCalc = Buffer.from("total=manual\r\nready\r\n");
  const manualNote = Buffer.from("Remember the carry\r\n");
  writeFileSync(calc, manualCalc);
  const note = put(f.project, "app/manual-note.txt", manualNote);
  assert.equal((await evolve("list")).has_unsaved_edits, true);
  const rollback = await evolve("rollback", { state_id: "state-2" });
  assert.equal(rollback.restored_state_id, "state-2");
  assert.equal(rollback.rescue_state_id, "state-7");
  assert.equal(rollback.new_state_id, "state-8");
  assertOk(rollback.chain_verify);
  const saved = timeline(dir).states;
  assert.equal(saved.length, 8);
  assert.deepEqual(saved.slice(0, 6), oldStates);
  const [rescue, restored] = saved.slice(6);
  assert.deepEqual([rescue.id, rescue.kind, restored.id, restored.kind, restored.source_state_id],
    ["state-7", "rescue", "state-8", "rollback", "state-2"]);
  assert.deepEqual(readFileSync(objectPath(dir, rescue, "calc.txt")), manualCalc);
  assert.deepEqual(readFileSync(objectPath(dir, rescue, "manual-note.txt")), manualNote);
  assert.deepEqual(restored.files, oldStates[1].files);
  assert.deepEqual(readFileSync(calc), content(1));
  assert.deepEqual(readFileSync(note), manualNote);
  assert.deepEqual(readdirSync(join(f.project, "app")).sort(), ["calc.txt", "edit-1.txt", "manual-note.txt"]);
  await verify();

  const de = await openTimeline(mcp, ref, "de");
  assert.match(de.html, /<h1>Projektverlauf<\/h1>/);
  assert.match(de.html, /<h2>Stand 8/);
  const diff = await de.act("diff", "state-2");
  assert.match(diff, /class="diff-block"/);
  assert.match(diff, /class="diff-line diff-hunk">@@/);
  assert.match(diff, /class="diff-line diff-add">\+total=1/);
  assert.match(diff, /class="diff-line diff-del">-total=0/);
  await de.act("view");
  const restoredPage = await de.act("rollback", "state-1");
  assert.match(restoredPage, /Der gewählte Stand wurde wiederhergestellt\./);
  assert.match(restoredPage, /Zusätzliche eigene Dateien, die nicht zu diesem Stand gehörten, wurden bewusst behalten/);
  const after = await evolve("list");
  assert.equal(after.state_count, 10);
  assert.deepEqual([after.states[0].id, after.states[0].kind, after.states[0].source_state_id], ["state-10", "rollback", "state-1"]);
  assert.deepEqual(readFileSync(calc), content(0));
  assert.deepEqual(readFileSync(note), manualNote);

  const expectedSummary = {
    state_count: 10, latest_state_id: "state-10", restored_state_id: "state-1", fallback_undo: false, skipped_count: 0, chain_ok: true,
  };
  const finish = async (page) => {
    await page.act("finish");
    const done = await mcp.status(page.gate.gate_id);
    assert.deepEqual([done.status, done.decision], ["decided", "approve"]);
    assert.deepEqual(done.module_summary, expectedSummary);
  };
  await finish(de);
  const en = await openTimeline(mcp, ref, "en");
  assert.match(en.html, /<h1>Project timeline<\/h1>/);
  assert.match(en.html, /<h2>State 10/);
  assert.match(await en.act("diff", "state-2"), /<h1>Before and after<\/h1>/);
  await finish(en);
  await verify();
});

test("the timeline falls back to usable document backups without an app directory", { timeout: 30_000 }, async (t) => {
  const f = fixture(t);
  const mcp = await startMcp(f);
  const ref = await approvedSpec(mcp, f.project);
  const olderExport = "<!-- scaled-thinking:export_only/v1 -->\nOlder export\n";
  const exportPath = put(f.project, "BUILD-EXPORT.md", olderExport);
  await passiveBuild(mcp, ref);
  const savedExport = `${olderExport}Newer export\n`;
  writeFileSync(exportPath, savedExport);
  const output = join(f.project, "PREVIEW-PASSIVE.html");
  const report = join(f.project, "build-report.json");
  const savedPreview = readFileSync(output, "utf8");
  const savedReport = readFileSync(report, "utf8");
  await passiveBuild(mcp, ref);
  assert.equal(existsSync(join(f.project, "app")), false);
  const result = assertOk(await mcp.write(ref, "evolve_list"));
  assert.equal(result.mode, "undo_fallback");
  assert.equal(result.state_count, 0);
  const older = result.undo_snapshots.at(-2);
  const clicked = result.undo_snapshots.at(-1);

  const page = await openTimeline(mcp, ref, "en");
  assert.match(page.html, /There are no project files to save\./);
  assert.match(page.html, /<ul class="notes">/);
  assert.equal([...page.html.matchAll(/<li>Backup · <time datetime=/g)].length, result.undo_snapshots.length);
  const clickedForm = page.actionForm("undo_restore", clicked.id);
  const olderForm = page.actionForm("undo_restore", older.id);
  assert.equal(clickedForm.fields.expected_head, clicked.id);
  assert.equal(olderForm.fields.expected_head, clicked.id);
  const manualExport = `${savedExport}Manual edit\r\n`;
  writeFileSync(exportPath, manualExport);
  const restored = await page.act("undo_restore", clicked.id);
  assert.match(restored, /The project documents were restored\./);
  assert.match(restored, /A rescue point holds your files from before the restore\./);
  assert.equal(readFileSync(exportPath, "utf8"), savedExport);
  assert.equal(readFileSync(output, "utf8"), savedPreview);
  assert.equal(readFileSync(report, "utf8"), savedReport);
  const listUndoSnapshots = async () => assertOk(await mcp.call("artifact_undo", { project_ref: ref, action: "list" })).snapshots;
  const afterRestore = await listUndoSnapshots();
  assert.deepEqual(afterRestore.slice(0, -1), result.undo_snapshots.slice(0, -1));
  const rescue = afterRestore.at(-1);
  assert.equal(rescue?.reason, "evolve_undo_rescue");
  assert.ok(rescue.present.includes("BUILD-EXPORT.md"));
  assert.equal(readFileSync(join(f.state, "state", "artifact-undo", ref, rescue.id, "BUILD-EXPORT.md"), "utf8"), manualExport);
  assert.match(restored, /<li>Rescue point · <time datetime=/);
  assert.equal([...restored.matchAll(/<button class="button" type="submit">Restore this state<\/button>/g)].length, afterRestore.length);
  assert.equal(page.actionForm("undo_restore", rescue.id).fields.expected_head, rescue.id);
  assert.equal(page.actionForm("undo_restore", older.id).fields.expected_head, rescue.id);
  for (const stale of [clickedForm, olderForm]) {
    assert.match(await page.post(stale.path, stale.fields), /The restore was stopped\./);
  }
  assert.deepEqual(await listUndoSnapshots(), afterRestore);
  assert.equal(readFileSync(exportPath, "utf8"), savedExport);

  assert.match(await page.act("undo_restore", older.id), /The project documents were restored\./);
  assert.equal(readFileSync(exportPath, "utf8"), olderExport);
  assert.equal(existsSync(output), false);
  assert.equal(existsSync(report), false);
});

async function loadRunner(t, f) {
  const previous = process.env.SCALED_THINKING_STATE_DIR;
  process.env.SCALED_THINKING_STATE_DIR = f.state;
  t.after(() => {
    if (previous === undefined) delete process.env.SCALED_THINKING_STATE_DIR;
    else process.env.SCALED_THINKING_STATE_DIR = previous;
  });
  const bundle = join(f.base, "runner-test.mjs");
  await build({
    stdin: {
      contents: `export { runIsolatedBuildTests } from "./src/build/runner.ts";
        export { probeContainerRuntime } from "./src/build/container-probe.ts";
        export { getStateRoot } from "./src/store/paths.ts";`,
      resolveDir: ROOT,
    },
    outfile: bundle, bundle: true, format: "esm", platform: "node", target: "node22",
  });
  return import(pathToFileURL(bundle).href);
}

function runnerInput(workdir) {
  return { workdir, projectRef: "fixture", specSha256: "a".repeat(64), image: IMAGE, command: ["true"] };
}

function mountSource(argv) {
  const index = argv.indexOf("-v");
  assert.ok(index > 0);
  const mount = argv[index + 1];
  const suffix = ":/workspace:ro";
  assert.ok(mount.endsWith(suffix), mount);
  return mount.slice(0, -suffix.length);
}

test("runner refuses host execution and leaves no reports for Docker 125 or timeout", async (t) => {
  const f = fixture(t);
  const { runIsolatedBuildTests } = await loadRunner(t, f);
  const input = runnerInput(f.project);
  const report = join(f.project, "build-report.json");
  assertRefused(runIsolatedBuildTests({
    ...input, probe: () => ({ available: false, runtime: null, reason: "test unavailable" }),
    exec: () => assert.fail("runner executed without a container runtime"),
  }), "host_execution_forbidden");
  assert.equal(existsSync(report), false);
  for (const outcome of [{ status: 125 }, { status: null, errorCode: "ETIMEDOUT" }]) {
    let mounted;
    assertRefused(runIsolatedBuildTests({
      ...input, probe: DOCKER_PROBE,
      exec: (_runtime, argv) => {
        mounted = mountSource(argv);
        assert.ok(existsSync(mounted));
        return { stdout: "", stderr: "", ...outcome };
      },
    }), "container_not_started");
    assert.ok(mounted);
    assert.equal(existsSync(mounted), false);
    assert.equal(existsSync(report), false);
    assert.equal(existsSync(join(f.state, "state", "decisions.jsonl")), false);
  }
});

test("runner mounts a sanitized read-only copy outside the state root and removes it", async (t) => {
  const f = fixture(t);
  const { getStateRoot, runIsolatedBuildTests } = await loadRunner(t, f);
  const hello = Buffer.from("hello-isolated\r\n");
  put(f.project, "hello.txt", hello);
  put(f.project, ".ENV", "TOP_SECRET=1");
  const envrc = put(f.project, ".envrc", "export FIXTURE=1\r\n");
  put(f.project, "secret.key", "private key fixture");
  put(f.project, "id_ecdsa", "ECDSA fixture");
  put(f.project, "ID_DSA.pub", "DSA fixture");
  const outside = join(f.base, "outside");
  put(outside, "linked.txt", "only in the target");
  symlinkSync(outside, join(f.project, "linked"), LINK_TYPE);
  let mounted;
  const result = assertOk(runIsolatedBuildTests({
    ...runnerInput(f.project), probe: DOCKER_PROBE,
    exec: (runtime, argv) => {
      assert.equal(runtime, "docker");
      mounted = mountSource(argv);
      assert.equal(basename(mounted), "work");
      const parent = dirname(mounted);
      assert.match(basename(parent), /^st-ro-/);
      if (process.platform !== "win32") {
        assert.equal(lstatSync(parent).mode & 0o777, 0o700);
        assert.equal(lstatSync(mounted).mode & 0o777, 0o755);
      }
      assert.notEqual(realpathSync(mounted), f.project);
      const rel = relative(getStateRoot(), realpathSync(mounted));
      assert.ok(isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`), mounted);
      assert.deepEqual(readdirSync(mounted), ["hello.txt"]);
      assert.deepEqual(readFileSync(join(mounted, "hello.txt")), hello);
      assert.ok(argv.includes("--pull=never"));
      assert.ok(argv.includes("--read-only"));
      assert.equal(argv[argv.indexOf("--network") + 1], "none");
      assert.equal(argv[argv.indexOf("--user") + 1], "10001:10001");
      return { status: 0, stdout: "hello-isolated", stderr: "" };
    },
  }));
  assert.equal(existsSync(dirname(mounted)), false);
  assert.equal(readFileSync(envrc, "utf8"), "export FIXTURE=1\r\n");
  assert.equal(result.report.isolation_verified, true);
  assert.equal(result.report.status, "tests_passed");
  assert.deepEqual(JSON.parse(readFileSync(join(f.project, "build-report.json"), "utf8")).body, result.report);
});

test("live Docker serves a read-only sanitized workspace, never pulls, and removes timed-out containers", { timeout: 90_000 }, async (t) => {
  const inspect = spawnSync("docker", ["image", "inspect", IMAGE], { encoding: "utf8", timeout: 10_000, windowsHide: true });
  if (inspect.status !== 0) {
    const reason = (inspect.stderr || inspect.error?.message || `exit ${inspect.status}`).trim().split(/\r?\n/).at(-1);
    return t.skip(`Pinned local image inspection failed: ${reason}`);
  }
  const f = fixture(t);
  const { probeContainerRuntime, runIsolatedBuildTests } = await loadRunner(t, f);
  const probe = () => {
    const result = probeContainerRuntime();
    assert.equal(result.available, true, JSON.stringify(result));
    assert.equal(result.runtime, "docker");
    return result;
  };
  put(f.project, "hello.txt", "hello-isolated");
  put(f.project, ".ENV", "TOP_SECRET=1");
  const input = { ...runnerInput(f.project), command: LIVE_COMMAND, timeoutMs: 30_000, probe };
  const result = assertOk(runIsolatedBuildTests(input));
  assert.equal(result.report.mode, "container_verified");
  assert.equal(result.report.status, "tests_passed", result.output);
  assert.equal(result.report.isolation_verified, true);
  assert.match(result.output, /^10001\r?\n/m);
  assert.match(result.output, /hello-isolated/);
  assert.ok(result.argv.includes("--pull=never"));
  assert.equal(existsSync(join(f.project, "pwned")), false);
  assert.equal(readFileSync(join(f.project, ".ENV"), "utf8"), "TOP_SECRET=1");
  assert.equal(existsSync(mountSource(result.argv)), false);
  assert.ok(existsSync(join(f.project, "build-report.json")));

  const namedContainers = () => {
    const ps = spawnSync("docker", ["ps", "-aq", "--filter", "name=st-run-"], { encoding: "utf8", timeout: 10_000, windowsHide: true });
    assert.ifError(ps.error);
    assert.equal(ps.status, 0, ps.stderr);
    return ps.stdout.trim().split(/\s+/).filter(Boolean);
  };
  const beforeTimeout = new Set(namedContainers());
  const timeoutProject = join(f.base, "timeout-project");
  mkdirSync(timeoutProject);
  const timedOut = runIsolatedBuildTests({ ...input, workdir: timeoutProject, command: ["sleep", "60"], timeoutMs: 1500 });
  assertRefused(timedOut, "container_not_started");
  assert.equal(timedOut.reason, "ETIMEDOUT");
  assert.equal(existsSync(join(timeoutProject, "build-report.json")), false);
  assert.deepEqual(namedContainers().filter((id) => !beforeTimeout.has(id)), []);

  const missingProject = join(f.base, "missing-image-project");
  mkdirSync(missingProject);
  assertRefused(runIsolatedBuildTests({ ...input, workdir: missingProject, image: MISSING_IMAGE }), "container_not_started");
  assert.equal(existsSync(join(missingProject, "build-report.json")), false);
});

test("standalone timeline rollback without brief.json reports timeline_only integrity clearly", { timeout: 30_000 }, async (t) => {
  const f = fixture(t);
  const mcp = await startMcp(f, DOCKER_125);
  const reg = await mcp.approve({ kind: "project_register", path: f.project });
  const ref = reg.project_ref;
  const appFile = put(f.project, "app/index.html", "<h1>v1</h1>\n");
  assertOk(await mcp.write(ref, "evolve_snapshot", { label: "Start" }));
  writeFileSync(appFile, "<h1>v2</h1>\n");
  assertOk(await mcp.write(ref, "evolve_snapshot", { label: "Edit" }));
  const rb = assertOk(await mcp.write(ref, "evolve_rollback", { state_id: "state-1" }));
  assert.equal(rb.chain_verify.ok, false);
  assert.equal(rb.chain_verify.scope, "timeline_only");
  assert.equal(rb.chain_verify.timeline_ok, true);
  assert.deepEqual(rb.chain_verify.issues, ["missing_brief_json"]);
  const page = await openTimeline(mcp, ref, "de");
  assert.match(page.html, /Verlauf geprüft \(kein Steckbrief in diesem Ordner\)/);
  assert.doesNotMatch(page.html, /Offen oder fehlgeschlagen/);
  await page.act("finish");
});

test("uninstall --purge-state removes saved timelines and reports the purge", (t) => {
  const f = fixture(t);
  const source = put(f.project, "app/hello.txt", "project file\r\n");
  assertOk(f.cli("snapshot"));
  assert.ok(existsSync(join(f.timelineDir(), "timeline.json")));
  const res = spawnSync(process.execPath, [join(DIST, "install.mjs"), "uninstall", "--purge-state", "--json"], {
    env: f.env, encoding: "utf8", timeout: 10_000, windowsHide: true,
  });
  assert.ifError(res.error);
  assert.equal(res.status, 0, res.stderr);
  const result = assertOk(JSON.parse(res.stdout));
  assert.equal(result.purged_state, true);
  assert.match(result.purged_note, /timelines/i);
  assert.equal(existsSync(f.timelineDir()), false);
  assert.equal(readFileSync(source, "utf8"), "project file\r\n");
});
