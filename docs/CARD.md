# scaled-thinking-plugin

AI for your daily work that leaves you more capable, not more dependent.

## What it does
It combines six bilingual skills and local tool pillars (`start`, `project`, `evolve`, `read`, `learn` and `secure`), 16 bilingual competence packs, a three-line `AGENTS.md` snippet and an optional `UserPromptSubmit` sample hook so your AI assistant asks for your judgement first, names reusable methods without AI, verifies verbatim quotes and local checks, and leaves you with open files and 1-click undo.

## Interfaces
- Skill: `skills/*/SKILL.md` and `skills/*/SKILL.de.md` (six bilingual portable skills plus 16 declarative packs under `packs/`, also packaged as `scaled-thinking-skills-{en,de}.zip` without `mcp.json`), paired with `examples/AGENTS-SNIPPET.md` and `examples/competence-hook.mjs`.
- MCP: local `STDIO` server (`dist/server.mjs` via `dist/launcher.mjs`) exposing eight tools and the MCP Skills Extension.
- CLI: `dist/install.mjs` for dry-run plan, apply, verify, self-test, update, rollback and clean removal.

## Works best with
Any local AI assistant that can open project files, run local tools and read workspace instructions alongside your web browser (tested on Windows; macOS and Linux `◌ unchecked`), or almost any browser AI chat with zero local setup for pure chat coaching.

## Who it suits
Students, teams, founders and everyday users who want checked work results and lasting competence rather than black-box answers.

## Status
in progress

## Install
- Claude Code: follow `INSTALL.md` for local MCP setup, paste the three lines from `examples/AGENTS-SNIPPET.md` into your `CLAUDE.md` or `AGENTS.md`, and optionally enable `examples/claude-code.settings.json` (live GUI hook rendering is `◌ unchecked`).
- Codex: follow `INSTALL.md` for local MCP setup (or import the skills-only plugin ZIP without duplicating MCP), paste the three lines from `examples/AGENTS-SNIPPET.md` into `AGENTS.md`, and optionally enable `examples/codex.hooks.json` (live GUI hook rendering is `◌ unchecked`).
- Other apps: import the versioned `.mcpb` desktop bundle (for example `scaled-thinking-v0.9.1.mcpb`; live desktop UI import is `◌ unchecked`) or follow `INSTALL.md` for local MCP clients, or paste Prompt B from `PROMPT.md` directly into any browser chat.

## Licence
Apache-2.0 for code, skills, packs, hook scripts and prompt files; CC BY 4.0 for own texts, method cards and images. Third-party notices are listed in NOTICE.

## Link
https://github.com/fabian-juenemann/scaled-thinking-plugin
