import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "../../scripts/bundle.mjs";

const ROOT = resolve(import.meta.dirname, "..", "..");
const tmpBundleDir = mkdtempSync(join(tmpdir(), "st-build-neg-"));
const modPath = join(tmpBundleDir, "build-neg.mjs");

await build({
  stdin: {
    contents: `
      export * from ${JSON.stringify(join(ROOT, "src", "build", "container-probe.ts"))};
      export * from ${JSON.stringify(join(ROOT, "src", "build", "runner.ts"))};
      export * from ${JSON.stringify(join(ROOT, "src", "build", "static-passive.ts"))};
      export * from ${JSON.stringify(join(ROOT, "src", "build", "export-only.ts"))};
    `,
    resolveDir: ROOT,
    loader: "ts",
  },
  outfile: modPath,
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
});

const mod = await import("file:///" + modPath.replace(/\\/g, "/"));
const IMAGE = `node:22-alpine@sha256:${"a".repeat(64)}`;

test.after(() => {
  rmSync(tmpBundleDir, { recursive: true, force: true });
});

test("container isolation validator blocks missing --network none, missing --read-only, foreign host mounts (ro & rw), sockets and privileged flags", () => {
  const base = mkdtempSync(join(tmpdir(), "st-iso-neg-"));
  const workdir = join(base, "approved");
  const outside = join(base, "secret-outside");
  mkdirSync(workdir, { recursive: true });
  mkdirSync(outside, { recursive: true });

  try {
    const baseValid = ["run", "--rm", "--pull=never", "--network", "none", "--read-only", "--user", "10001:10001", "-v", `${workdir}:/workspace:ro`, IMAGE, "node", "-v"];
    assert.equal(mod.validateIsolationArgv(baseValid, workdir).ok, true);
    const opts = baseValid.slice(0, 8);
    const argvWithMount = (...mount) => [...opts, ...mount, IMAGE, "node"];
    const bind = `type=bind,source=${workdir},destination=/workspace`;
    assert.equal(mod.validateIsolationArgv(argvWithMount("--mount", `${bind},ro`), workdir).ok, true);
    assert.equal(mod.validateIsolationArgv(baseValid.flatMap((arg) => arg === "--pull=never" ? ["--pull", "never"] : [arg]), workdir).ok, true);
    const policyCases = [
      ["missing_pull_never", baseValid.filter((arg) => arg !== "--pull=never")],
      ["missing_pull_never", baseValid.map((arg) => arg === "--pull=never" ? "--pull=always" : arg)],
      ["unpinned_container_image", baseValid.map((arg) => arg === IMAGE ? "node:22-alpine" : arg)],
      ["unpinned_container_image", baseValid.map((arg) => arg === IMAGE ? `${IMAGE}extra` : arg)],
      ["missing_non_root_user", baseValid.filter((arg) => arg !== "--user" && arg !== "10001:10001")],
      ...["0:0", "root", "0:10001", "10001:0", "10001"].map((user) => ["forbidden_container_user", baseValid.map((arg) => arg === "10001:10001" ? user : arg)]),
      ["forbidden_container_user", argvWithMount("-u=0:0", "-v", `${workdir}:/workspace:ro`)],
      ["missing_workspace_mount", argvWithMount()],
      ["writable_or_invalid_mount", argvWithMount("-v", `${workdir}:/workspace:rw`)],
      ["writable_or_invalid_mount", argvWithMount("-v", `${workdir}:/workspace:ro,rw`)],
      ["writable_or_invalid_mount", argvWithMount("-v", `${workdir}:/outside:ro`)],
      ["writable_or_invalid_mount", argvWithMount("--mount", `${bind},readonly=false`)],
      ["multiple_bind_mounts_forbidden", argvWithMount("-v", `${workdir}:/workspace:ro`, "--mount", `${bind},readonly`)],
    ];
    for (const [code, argv] of policyCases) {
      const check = mod.validateIsolationArgv(argv, workdir);
      assert.equal(check.ok, false, JSON.stringify(argv));
      assert.ok(check.violations.includes(code), JSON.stringify(check));
    }

    const badCases = [
      ["missing --network none", ["run", "--read-only", "-v", `${workdir}:/workspace:ro`, "img"]],
      ["--network=host", ["run", "--network=host", "--read-only", "img"]],
      ["--network bridge", ["run", "--network", "bridge", "--read-only", "img"]],
      ["missing --read-only", ["run", "--network", "none", "-v", `${workdir}:/workspace:ro`, "img"]],
      ["foreign host ro mount", ["run", "--network", "none", "--read-only", "-v", `${outside}:/outside:ro`, "img"]],
      ["foreign host rw mount", ["run", "--network", "none", "--read-only", "-v", `${outside}:/outside:rw`, "img"]],
      ["foreign --mount bind", ["run", "--network", "none", "--read-only", `--mount=type=bind,source=${outside},target=/x,readonly`, "img"]],
      ["docker.sock mount", ["run", "--network", "none", "--read-only", "-v", "/var/run/docker.sock:/var/run/docker.sock", "img"]],
      ["Windows docker named pipe", ["run", "--network", "none", "--read-only", "-v", "//./pipe/docker_engine://./pipe/docker_engine", "img"]],
      ["podman.sock mount", ["run", "--network", "none", "--read-only", "-v", "/run/podman/podman.sock:/run/podman/podman.sock", "img"]],
      ["--privileged", ["run", "--network", "none", "--read-only", "--privileged", "img"]],
      ["--cap-add", ["run", "--network", "none", "--read-only", "--cap-add=SYS_ADMIN", "img"]],
      ["--device", ["run", "--network", "none", "--read-only", "--device=/dev/kvm", "img"]],
      ["--pid=host", ["run", "--network", "none", "--read-only", "--pid=host", "img"]],
      ["--ipc=host", ["run", "--network", "none", "--read-only", "--ipc=host", "img"]],
      ["--userns=host", ["run", "--network", "none", "--read-only", "--userns=host", "img"]],
      ["seccomp unconfined", ["run", "--network", "none", "--read-only", "--security-opt", "seccomp=unconfined", "img"]],
      ["SELinux label=disable", ["run", "--network", "none", "--read-only", "--security-opt", "label=disable", "img"]],
      ["unknown flag shifting parser (--hostname)", ["run", "--network", "none", "--read-only", "--hostname", "x", "--privileged", "-v", `${outside}:/host:ro`, "img", "sh"]],
      ["combined short flag -dv", ["run", "--network", "none", "--read-only", "-dv", `${outside}:/host:ro`, "img"]],
      ["attached short flag -v<path>", ["run", "--network", "none", "--read-only", `-v${outside}:/host:ro`, "img"]],
      ["--read-only=false override", ["run", "--network", "none", "--read-only", "--read-only=false", "img"]],
      ["--env-file host read", ["run", "--network", "none", "--read-only", "--env-file", `${outside}/secret.env`, "img"]],
      ["--label-file host read", ["run", "--network", "none", "--read-only", "--label-file", `${outside}/labels`, "img"]],
      ["--gpus all", ["run", "--network", "none", "--read-only", "--gpus", "all", "img"]],
      ["--mount tmpfs+bind smuggle", ["run", "--network", "none", "--read-only", `--mount=type=tmpfs,type=bind,source=${outside},target=/x`, "img"]],
      ["--mount quoted source", ["run", "--network", "none", "--read-only", `--mount=type=bind,source="${outside}",target=/x`, "img"]],
      ["mixed-slash UNC -v mount (/\\)", ["run", "--network", "none", "--read-only", "-v", "/\\192.0.2.1\\share:/workspace:ro", "img"]],
      ["mixed-slash UNC -v mount (\\/)", ["run", "--network", "none", "--read-only", "-v", "\\/192.0.2.1/share:/workspace:ro", "img"]],
      ["standard UNC --mount bind", ["run", "--network", "none", "--read-only", "--mount=type=bind,source=//192.0.2.1/share,target=/workspace,readonly", "img"]],
    ];

    for (const [label, argv] of badCases) {
      const mounted = argv.some((arg) => arg === "-v" || arg.startsWith("--mount="));
      const res = mod.validateIsolationArgv([argv[0], "--pull=never", "--user", "10001:10001",
        ...(mounted ? [] : ["-v", `${workdir}:/workspace:ro`]), ...argv.slice(1).map((arg) => arg === "img" ? IMAGE : arg)], workdir);
      assert.equal(res.ok, false, `expected rejection for ${label}`);
      assert.ok(res.violations.some((v) => !["missing_workspace_mount", "unpinned_container_image", "writable_or_invalid_mount"].includes(v)), JSON.stringify(res));
    }

    // UNC approvedWorkdir must also be rejected immediately without SMB lookup
    const uncWorkdirRes = mod.validateIsolationArgv(baseValid, "\\\\192.0.2.1\\share");
    assert.equal(uncWorkdirRes.ok, false);
    assert.ok(uncWorkdirRes.violations.includes("unc_or_invalid_approved_workdir"));

    // Image starting with '-' must be rejected by buildSafeContainerArgs
    assert.throws(() => mod.buildSafeContainerArgs(workdir, "--privileged", ["img", "sh"]), /invalid_container_image/);
    assert.throws(() => mod.buildSafeContainerArgs(workdir, "node:22-alpine", ["node", "--test"]), /invalid_container_image/);
    assert.throws(() => mod.buildSafeContainerArgs(workdir, "node:22-alpine", []), /invalid_container_image.*missing_container_command/);

    // Without container runtime, runner MUST refuse host execution
    const refused = mod.runIsolatedBuildTests({
      specSha256: "b".repeat(64),
      workdir,
      image: IMAGE,
      command: ["node", "--test"],
      probe: () => ({ available: false, runtime: null, reason: "no daemon" }),
    });
    assert.equal(refused.ok, false);
    assert.equal(refused.error, "host_execution_forbidden");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("static_passive blocks raw HTML, scripts, forms, links, event handlers and meta refresh", () => {
  const attacks = [
    { label: "script tag", title: "Demo <script>alert(1)</script>", summary: "ok", sections: [{ heading: "H", paragraphs: ["p"] }] },
    { label: "anchor link", title: "Demo", summary: 'See <a href="https://evil.example">here</a>', sections: [{ heading: "H", paragraphs: ["p"] }] },
    { label: "form element", title: "Demo", summary: "ok", sections: [{ heading: "H", paragraphs: ['<form action="http://evil"><input></form>'] }] },
    { label: "meta refresh", title: "Demo", summary: 'ok <meta http-equiv="refresh" content="0;url=https://evil">', sections: [{ heading: "H", paragraphs: ["p"] }] },
    { label: "javascript URI", title: "Demo", summary: "javascript:alert(1)", sections: [{ heading: "H", paragraphs: ["p"] }] },
    { label: "inline event handler", title: "Demo", summary: "ok", sections: [{ heading: "H", items: ["onclick=alert(1)"] }] },
    { label: "iframe injection", title: "Demo", summary: "ok", sections: [{ heading: "H", paragraphs: ['<iframe src="http://127.0.0.1"></iframe>'] }] },
    { label: "unclosed script tag", title: "Demo", summary: "ok", sections: [{ heading: "H", paragraphs: ["<script src=evil"] }] },
  ];

  for (const atk of attacks) {
    assert.throws(
      () => mod.renderStaticPassiveHtml({ specSha256: "c".repeat(64), ...atk }),
      /static_passive_unsafe_input/,
      `expected rejection for ${atk.label}`
    );
  }

  // Valid structured data produces passive HTML free of active elements and visibly marked unchecked
  const good = mod.renderStaticPassiveHtml({
    specSha256: "c".repeat(64),
    title: "Calm Preview",
    summary: "Structured summary with 2 < 3 & 5 > 4 math.",
    sections: [{ heading: "Overview", paragraphs: ["Plain safe text."], items: ["First item", "Second item"] }],
  });
  assert.ok(!/<script\b|<form\b|<a\b|<iframe\b|http-equiv\s*=\s*["']?refresh/i.test(good.html));
  assert.match(good.html, /Content-Security-Policy/);
  assert.match(good.html, /behaviour unchecked/);
});

test("export_only emits exactly one inert bundle, blocks loose JS/HTML files and never promotes status", () => {
  const base = mkdtempSync(join(tmpdir(), "st-exp-neg-"));
  const proj = join(base, "proj");
  mkdirSync(proj, { recursive: true });
  try {
    // Reject loose executable/script filenames
    for (const badName of ["index.html", "app.js", "run.cmd", "script.ps1", "evil.mjs"]) {
      assert.throws(
        () =>
          mod.createExportOnlyBundle(proj, {
            specSha256: "d".repeat(64),
            title: "Test",
            blueprint: "Plan",
            files: [{ path: "app.js", content: "console.log(1)" }],
            testCommand: "node app.js",
            outputFilename: badName,
          }),
        /unsafe_export_filename/,
        `expected rejection for ${badName}`
      );
    }

    // Valid export creates ONLY BUILD-EXPORT.md and zero loose JS/HTML files
    const out = mod.createExportOnlyBundle(proj, {
      specSha256: "d".repeat(64),
      title: "Interactive Calculator",
      blueprint: "HTML + JS prototype",
      files: [
        { path: "index.html", content: "<html><script>alert(1)</script></html>" },
        { path: "calc.js", content: "export const add = (a, b) => a + b;" },
      ],
      testCommand: "node --test",
    });
    assert.equal(out.file, "BUILD-EXPORT.md");
    assert.equal(out.status_promoted, false);
    assert.equal(out.report.status, "export_only_unchecked");
    assert.equal(out.report.isolation_verified, false);
    assert.deepEqual(readdirSync(proj), ["BUILD-EXPORT.md"]);

    const text = readFileSync(join(proj, "BUILD-EXPORT.md"), "utf8");
    assert.match(text, /export_only_unchecked/);
    assert.match(text, /container runtime/i);
    assert.ok(!/run it yourself/i.test(text));

    // Status promotion attempts MUST throw
    assert.throws(
      () => mod.assertNoExportPromotion({ mode: "export_only", status: "tests_passed", isolation_verified: false }),
      /export_promotion_forbidden/
    );
    assert.throws(
      () => mod.assertNoExportPromotion({ mode: "export_only", status: "export_only_unchecked", isolation_verified: true }),
      /export_promotion_forbidden/
    );
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("export_only renders model-supplied title, blueprint and filenames as literal plain text without raw Markdown injection", () => {
  const base = mkdtempSync(join(tmpdir(), "st-exp-md-"));
  const proj = join(base, "proj");
  mkdirSync(proj, { recursive: true });
  try {
    const out = mod.createExportOnlyBundle(proj, {
      specSha256: "e".repeat(64),
      title: 'Demo ![beacon](https://evil.example/t)\n<img src="https://evil.example/x">',
      blueprint: '![bp](https://evil.example/bp)\n[link](https://evil.example/l)\n```breakout\n![after](https://evil.example/a)',
      files: [
        {
          path: 'app.js` ![file](https://evil.example/f) `',
          content: '```\n![code](https://evil.example/c)\n```',
        },
      ],
      testCommand: "node --test",
    });
    const text = readFileSync(join(proj, out.file), "utf8");
    const lines = text.split("\n");
    // Title heading must stay single-line inside an inline code span
    assert.match(lines[0], /^# Inert Build Export: `Demo !\[beacon\]\(https:\/\/evil\.example\/t\) <img src="https:\/\/evil\.example\/x">`$/);
    // Blueprint must be fenced with a 4-backtick code block because body contains 3 backticks
    assert.match(text, /## Blueprint\n````text\n!\[bp\]\(https:\/\/evil\.example\/bp\)/);
    // Filename containing backticks must be safely wrapped with double backticks
    assert.match(text, /### File: `` app\.js` !\[file\]\(https:\/\/evil\.example\/f\) ` ``/);
    // Ownership marker present
    assert.match(text, /<!-- scaled-thinking:export_only\/v1 -->/);

    // Verify skills/project/SKILL.md honestly states MCP build mode scope (Option B1 project pillar)
    const skillText = readFileSync(join(ROOT, "skills", "project", "SKILL.md"), "utf8");
    assert.match(skillText, /artifact_write.*static_passive.*export_only/i);
    assert.match(skillText, /Never run `docker` or `podman` directly/i);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
