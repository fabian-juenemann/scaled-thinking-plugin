# Where does my data go? Trust and data flow

Factual reference for preview `v1.4.0` (code, skills and competence packs under Apache-2.0; own texts, method cards and illustrations under CC BY 4.0). Use when a person, data-protection officer, works council or IT lead asks what stays local, what the AI model sees, and what remains unchecked.

Code Mode evaluates supplied fields locally. It does not open files, call a model or approve changes. The assistant and its host can see the inputs and results they pass to the plugin. Only send the minimum needed. Keep secrets out of requests. The separate `connect` adapter sends explicit action calls through the host's transport.

Enhanced hooks process prompt and tool events locally. Their brief guidance and comparison outcome can reach the assistant. For an explicit `[check]`, the optional one-retry marker contains only an opaque turn identifier and expiry. It stores no prompts or answers. Standard has no registered hooks.

## 1. Local on your computer vs. sent to your AI provider
- **What stays strictly on your computer:** All local approval and study pages (`127.0.0.1` loopback only, never exposed on the network), private learner answers and test scores (`state/privat/`), full local security reports (`secure/BERICHT.md`), snapshot timelines, and the hash-chained local decision log (`decisions.jsonl`).
- **What your AI provider sees:** Everything you type into your AI chat client, plus the compact structured JSON returned by local tool calls (which strips `privat_*` fields, hides local URLs/ports/tokens, redacts secret values and secret-bearing filenames to `***`, and never sends study test answers or item scores).
- **Zero outbound network calls from scaled-thinking:** The local server has `0` runtime dependencies, `8` tools, `1` loopback listener, and makes `0` outbound network calls. Only your chosen AI client talks to your AI provider.

## 2. Exact tool data-flow summary
- **Offline worksheets.** The launcher receives a sheet name and optional language. It opens a bundled file and returns a launch status without an answer channel. The page keeps entries in memory. It does not call the server or store browser preferences.
- **What you can share.** Copying a draft puts text on your clipboard. Quantities can reveal limits. A saved rule or workshop file contains readable numbers and a name. Anyone with access to the file can read it. Stop clears the page. Downloads and clipboard contents remain under your control. Device monitoring, synced folders and browser extensions are outside the page’s control.
- **Guides and competence packs (read-only):** Reads bundled Markdown text from your local install; writes `0` files.
- **Folder approval and decision pages:** Opens a one-time local browser page on `127.0.0.1`; waits for your explicit click; returns only approval status and opaque project ID (`prj_...`).
- **Brief, plan, and second opinion:** Saves canonical JSON and rendered Markdown inside your approved project folder only; private fields (`privat_*`) are removed before rendering or exporting a second-opinion prompt.
- **Source verification:** Reads documents locally and returns only verified verbatim quotes and anchor metadata for passages you check.
- **Private study:** Imports decks locally; practice answers, test questions and per-item scores stay on the local browser page and inside `state/privat/` (never returned to chat).
- **Security scan:** Runs the bundled Gitleaks `v8.30.1` secret catalog (`222` active rules, pinned `2026-11-25`, flagged stale after `30` days) and the bundled Cisco MCP Scanner prompt-guard catalog (`51` pure-OR rules under Apache-2.0 for prompt injection, tool poisoning and coercive injection) locally; returns only rule classes and counts to chat while keeping redacted samples in local `secure/BERICHT.md`.

## 3. Container isolation and explicit unchecked limits
- **Isolated build tests (optional Docker or Podman):** Runs only pinned `@sha256:` images with `--network none`, `--read-only`, `--pull=never`, `--user 10001:10001`, `--cap-drop ALL`, `--security-opt no-new-privileges`, and a read-only sanitized copy of the workspace (excluding `.git`, `.env*`, `*.pem`, `node_modules` and symlinks). Without a container runtime, falls back honestly to static preview or inert export (never executes host code).
- **What stays explicitly unchecked:** Git commit history, lines over `4096` characters (reported as partly checked), dependency lockfiles without an offline-imported OSV catalog, interactive app behavior on static previews, and any text pasted directly by the user into their AI chat client.

## 4. Verify it yourself locally in two seconds
- Do not take prose on faith. Run `node dist/install.mjs self-test --json` (or against your installed `install.mjs`).
- It boots your local server against a disposable temp folder with a synthetic canary key, runs a real security scan, verifies positive detection and zero canary leakage in both raw tool output and `secure/BERICHT.md`, checks container availability honestly, deletes the temp folder, and prints the exact redacted response.
