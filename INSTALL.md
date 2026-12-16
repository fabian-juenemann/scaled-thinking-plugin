# Guided Setup, Updates and Removal (`INSTALL.md`)

> Instructions for the person's AI agent. Never download, run or change anything before the person's clear approval. Reply in the person's language in everyday words.

## Official Release Files (3 files, identical full features)

1. **`scaled-thinking-v<version>.mcpb`:** 1-file desktop bundle for **Claude Desktop** and **Cherry Studio**.
2. **`scaled-thinking-v<version>.zip`:** Full local bundle for **ChatGPT Desktop / Codex**, **Google Antigravity**, **Claude Code**, **Cursor**, and open-source desktop or local agent apps (**DeepChat**, **Jan**, **Goose Desktop**, **AnythingLLM Desktop**, **LM Studio**, **Msty**, **OpenCode**, **Cline**, **Zed**, **Continue**). Contains `launcher.mjs`, `server.mjs`, `install.mjs`, all modules, UI, bilingual skills (also served automatically through `guide()`), collision-free thin plugin manifests, and the optional `examples/` drop-in folder (`AGENTS-SNIPPET.md` and `competence-hook.mjs`).
3. **`manifest.json`:** Signed-style `scaled-thinking/manifest/v1` checksum record with exact SHA-256 hashes and byte sizes for both release files, `INSTALL.md`, and official OpenJS Node.js LTS archives.

## Step 1 · Read-only capability check (0 downloads, 0 changes)

Check only what you can actually do right now (never guess):
1. Can you fetch files from GitHub?
2. Can you run local commands on the person's computer?
3. Can you open a local browser on `127.0.0.1`?
4. Which client are you running in?

Explain what you found in three short sentences, then follow the matching branch:

### Branch 1 · Browser chat, mobile, or Docker / remote self-hosted web app
Includes browser chats, iOS / Android, and Docker or multi-user web hosts (**Open WebUI** in Docker, **LibreChat** in Docker, **AnythingLLM** Docker, **LobeChat**). Do not install anything locally. Start coaching immediately in this chat using Prompt B. State openly: single AI provider, no local decision page on `127.0.0.1`, no automatic undo.

### Branch 2 · Cloud or remote agent (shell exists, no local browser)
A local decision page on `127.0.0.1` cannot open on the person's computer. Switch openly to pure chat coaching without installing locally.

### Branch 3 · 1-file `.mcpb` desktop apps (Claude Desktop / Cowork, Cherry Studio)
Guide the person through three plain steps:
1. Download `scaled-thinking-v<version>.mcpb` and `manifest.json` from the verified GitHub Release page (`https://github.com/fabian-juenemann/scaled-thinking-plugin/releases`), verify `manifest.json` against the verification code from the start prompt (when provided), and check that the `.mcpb` SHA-256 matches `manifest.json`.
2. Import the `.mcpb` file:
   - **Claude Desktop:** Settings -> Extensions -> Import `.mcpb` file.
   - **Cherry Studio (`v2.2.0+`):** Settings -> MCP -> Add -> Import MCPB Bundle.
3. Restart if asked, then write `Continue` (or `Weiter`). Call `guide("status")` to verify the live start.

### Branch 4 · Local agent or desktop app with local `STDIO` MCP (Windows, macOS, Linux)
Works with **ChatGPT Desktop / Codex**, **Google Antigravity**, **Claude Code**, **Cursor**, **DeepChat**, **Jan**, **Goose Desktop**, **AnythingLLM Desktop**, **LM Studio**, **Msty**, **OpenCode**, **Cline**, **Zed**, **Continue**, and any other local `STDIO` MCP client. (Note: ChatGPT Desktop on Windows/macOS reads `[mcp_servers.scaled-thinking]` directly from `~/.codex/config.toml` over local `STDIO`; do not register a second duplicate entry with the same server name.)

1. **Approval A (before any download):** Show the exact release sources, file sizes, target folder, backup location and removal command:
   - Windows: `%LOCALAPPDATA%\scaled-thinking\`
   - macOS: `~/Library/Application Support/scaled-thinking/`
   - Linux: `${XDG_STATE_HOME:-~/.local/state}/scaled-thinking/`
   Wait for one clear "Yes".
2. **Download and OS hash check (stop on any mismatch):**
   - Download `manifest.json` from `https://github.com/fabian-juenemann/scaled-thinking-plugin/releases/download/v<version>/manifest.json` and verify its SHA-256 against the verification code from the start prompt (stop on any mismatch), then download `scaled-thinking-v<version>.zip` and (unless Node 22+ is already available) the official signed OpenJS Node.js LTS archive for this OS/architecture from the verified `manifest.json`.
   - **Sandboxed desktop Download Bridge (for example ChatGPT Desktop on Windows):** If the local shell blocks outbound requests to `github.com`, ask the person to download `scaled-thinking-v<version>.zip` and `manifest.json` from `https://github.com/fabian-juenemann/scaled-thinking-plugin/releases` (plus the matching Node.js LTS archive if needed) in their regular browser into `Downloads`. Then inspect the downloaded files locally and still run the exact OS SHA-256 check below before unpacking.
   - Verify SHA-256 strictly via OS exit code (stop immediately on non-zero exit):
     - Windows (`cmd.exe`): `curl.exe -fsSL -o "<file>" "<url>"`, then `certutil -hashfile "<file>" SHA256 | findstr /i /x /c:"<EXPECTED_SHA256>" >nul` (exits `0` only on exact match, `1` on mismatch or missing file), then `%SystemRoot%\System32\tar.exe -xf "<file>" -C "<dir>"`
     - macOS: `curl -fsSL -o "<file>" "<url>"`, `printf '%s  %s\n' "<EXPECTED_SHA256>" "<file>" | shasum -a 256 -c -`, `tar -xf "<file>" -C "<dir>"`
     - Linux: `curl -fsSL -o "<file>" "<url>"`, `printf '%s  %s\n' "<EXPECTED_SHA256>" "<file>" | sha256sum -c -`, `tar -xf "<file>" -C "<dir>"`
   - Unpack Node into `<root>/runtime/` (when bundled) and unpack `scaled-thinking-v<version>.zip` into a staging folder `<staging>` (for example `<root>/staging/v<version>/`, leaving `<root>/app/` untouched until Approval B).
3. **Dry-run plan (changes nothing):** Run `<node> <staging>/install.mjs plan --client <client> --version <version> --source <staging>` and show the person the exact target config entry (pointing permanently to `app/launcher.mjs`), backup path and removal command.
4. **Approval B (before any config change):** Wait for one clear "Yes", then run with matching flags:
   `<node> <staging>/install.mjs apply --client <client> --version <version> --source <staging> --plan-sha <sha>`
   (refuses any change that differs from the shown plan; copies release files into `<root>/app/v<version>/` and `<root>/app/launcher.mjs`, writes `app/current.json` and `install-receipt.json`, and updates the client config). You may remove `<staging>` afterward.
5. **Restart and resume:** If the client requires a restart, ask the person to restart and write `Continue` (or `Weiter`). Call `guide("status")` to confirm version, `state_id` and fresh `probe_nonce`, then continue their task without repeating earlier steps.

## Client registration summary (all point to `app/launcher.mjs`)

- **Claude Code:** `claude mcp add --scope user --transport stdio scaled-thinking -- <node> <root>/app/launcher.mjs`
- **ChatGPT Desktop / Codex:** `codex mcp add scaled-thinking -- <node> <root>/app/launcher.mjs` (or key-exact `[mcp_servers.scaled-thinking]` entry in `~/.codex/config.toml`)
- **Google Antigravity:** Key-exact atomic JSON merge into `~/.gemini/config/mcp_config.json` (other entries untouched)
- **Cursor:** Key-exact atomic JSON merge into `~/.cursor/mcp.json` (other entries untouched)
- **Standard `mcpServers` desktop and agent apps (DeepChat, Jan, AnythingLLM Desktop, LM Studio, Msty, Cline, Askimo, Witsy, 5ire):** Use the generated 5-line JSON snippet pointing to `<node>` and `<root>/app/launcher.mjs`. All 6 bilingual pillars and 16 competence packs load automatically through `guide()`.
- **OpenCode (`opencode.json`):** `{"mcp":{"scaled-thinking":{"type":"local","command":["<node>","<root>/app/launcher.mjs"],"enabled":true}}}`
- **Goose Desktop (`config.yaml`):** Add `extensions.scaled-thinking` with `type: stdio`, `cmd: "<node>"`, `args: ["<root>/app/launcher.mjs"]`, `enabled: true`.
- **Zed (`settings.json`):** `{"context_servers":{"scaled-thinking":{"command":{"path":"<node>","args":["<root>/app/launcher.mjs"]}}}}`
- **Continue (`.continue/mcpServers/scaled-thinking.yaml`, Agent Mode):** `name: scaled-thinking`, `command: "<node>"`, `args: ["<root>/app/launcher.mjs"]`.

## Optional: `AGENTS.md` three-line snippet, portable skills and sample hook (`examples/`)

For the most consistent competence-enhancing behaviour in clients that read workspace instructions, load local skill folders or support `UserPromptSubmit` hooks (for example Claude Code and OpenAI Codex CLI), the unpacked bundle includes an opt-in `examples/` folder (`<root>/app/v<version>/examples/`), and `install.mjs apply` / `update` / `rollback` keep a stable, version-independent copy of the hook at `<root>/app/competence-hook.mjs` alongside `<root>/app/launcher.mjs`:

1. **Three lines for `AGENTS.md` / `CLAUDE.md` (`examples/AGENTS-SNIPPET.md`):** Show the exact three lines (English or German) and ask for the person's OK before adding them to their project or global `AGENTS.md` / `CLAUDE.md`. They load the matching `scaled-thinking` skill or pack via `guide` or installed `skills/` and `packs/`.
2. **Sample `UserPromptSubmit` hook (`<root>/app/competence-hook.mjs`, source in `examples/competence-hook.mjs`):** Zero-dependency offline Node script that injects the banner-free `Coached` / `Explain more` / `Just do it` competence cue on substantive prompts while preserving the active session speed across turns (covering both MCP `guide` and installed skills/packs), stays silent on quick trivia, greetings, slash commands and acute crisis, and triggers an immediate zero-echo revoke cue on exposed keys. Sample configs are included in `examples/claude-code.settings.json` and `examples/codex.hooks.json` (see `examples/README.md` for local verification commands). Never edit a user's `AGENTS.md` or hook config without showing the exact diff and receiving a clear "Yes".
3. **Portable skills (`skills/` or `scaled-thinking-skills-{en,de}.zip`):** All six bilingual skills (`start`, `project`, `evolve`, `read`, `learn`, `secure`) and 16 packs are served automatically through `guide()` when the local MCP server is connected; the MCP Skills Extension exposes the six skills. If you also want native skill folders or a skills-only Codex plugin without duplicating MCP entries, import `scaled-thinking-skills-en.zip` or `scaled-thinking-skills-de.zip` (built via `npm run pack:plugin`, zero `mcp.json`, bundling the 6 localised skills, 16 localised packs, `examples/` and licence files) or copy the 6 skill subfolders from the unpacked language ZIP into your assistant's skills directory (for German, unpack `scaled-thinking-skills-de.zip` so `SKILL.md` and `references/*.md` are already localised to German).

## Security and local-model boundaries

- Never install via unpinned `npx -y` and never expose `server.mjs` over `mcpo --host 0.0.0.0`, HTTP tunnels, or remote/multi-user servers. Local decision pages belong strictly on `127.0.0.1` on the person's own desktop.
- Keep confirmation prompts for write tools active in your client, and call `gate_open` strictly one step at a time (never in parallel).
- If a small local model struggles with multi-step tool calls, switch openly to Prompt B in chat instead of retrying broken tool calls.

## Updates and Rollback (on request only, never in the background)

- **Update:** Unpacks the new version alongside the current one (`app/v<new>/`), verifies SHA-256 and switches `app/current.json` atomically. Zero edits to client configs; `config.json`, `state/` and all project folders remain untouched.
- **Rollback:** Run `<node> <root>/app/v<current>/install.mjs rollback` to switch `app/current.json` back to `previous` without overwriting `state/`.

## Clean Removal

- **Shell and local desktop clients:** Run `<node> <root>/app/v<current>/install.mjs uninstall` (stops own running `node` processes first to avoid Windows file locks, removes only unmodified own config keys, leaves foreign MCP entries untouched).
- **Claude Desktop / Cherry Studio:** Remove `scaled-thinking` in Extensions / MCP settings, optionally remove the local data folder.
