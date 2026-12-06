# Skills, `AGENTS.md` Snippet and Sample Hook Setup

Modern AI models are trained through human feedback (**RLHF**) to hand out polished, ready-made answers right away. Against that reflex, a plugin or skill on its own often slips back into doing the thinking for you a few turns into a real conversation.

These optional, standalone templates pair the `scaled-thinking` plugin, the **6 bilingual portable skills** (`skills/`) and the **16 competence packs** (`packs/`) with **three short lines in `AGENTS.md`** and an **optional offline `UserPromptSubmit` prompt hook**. Working together, those layers make your AI assistant far more consistent at pausing, asking for your view first and leaving you with a reusable method, while staying quiet on quick everyday asks. Everything here works with both the local MCP server and skills-only setups (no hook-on vs. hook-off percentage has been measured yet, and live host GUI hook adherence remains `◌ unchecked`).

## 1. Connect the `scaled-thinking` skills (full plugin or skills-only)

Choose the setup that fits your assistant:
- **Full local plugin + MCP (`INSTALL.md`):** Installing `scaled-thinking-v<version>.zip` or `.mcpb` connects the local `STDIO` MCP server, which serves all **6 bilingual skills** (`start`, `project`, `evolve`, `read`, `learn`, `secure`) and **16 competence packs** automatically through `guide` (the six skills also through the MCP Skills Extension) alongside local file checks, private study pages, approval gates and 1-click undo.
- **Skills-only plugin ZIP (zero MCP collision):** If you want native skills in Codex / ChatGPT without local MCP, or alongside an existing local MCP entry in `~/.codex/config.toml` without duplicating MCP servers, import `dist/scaled-thinking-skills-en.zip` or `dist/scaled-thinking-skills-de.zip` (built via `npm run pack:plugin`, zero `mcp.json`, bundling all 6 localised `skills/`, all 16 localised `packs/`, `examples/` and licence files).
- **Portable `skills/` folders:** You can also copy the 6 skill subfolders (`start`, `project`, `evolve`, `read`, `learn`, `secure`) directly into your agent's local skills directory (for example `.claude/skills/` or `.codex/skills/`, without nesting an extra `skills/` folder) and keep `packs/` alongside them. For German portable folders, unpack `scaled-thinking-skills-de.zip` first so `SKILL.md` and `references/*.md` are already localised to German (raw repository `skills/` keeps English in `SKILL.md` and German in `SKILL.de.md`).

## 2. Copy the three lines into `AGENTS.md` (or `CLAUDE.md`)

Open [`AGENTS-SNIPPET.md`](AGENTS-SNIPPET.md) and paste either the English or German three-line block into your workspace `AGENTS.md` (or global agent instruction file). The snippet tells the assistant to load the matching `scaled-thinking` skill or pack via `guide` or installed `skills/` and `packs/` before answering substantive tasks.

## 3. Enable the optional `UserPromptSubmit` sample hook

The sample script [`competence-hook.mjs`](competence-hook.mjs) runs locally on Node.js 22.2+ with zero external packages, zero network calls and zero file writes. It reads the prompt JSON from `stdin` and emits `hookSpecificOutput.additionalContext` on `stdout` (`exit 0`).

What it does per prompt:
- **Substantive prompts (default `Coached`, preserves active session pace):** Adds a short, banner-free cue to call `scaled-thinking` `guide` when local tools are available (or apply the matching installed `scaled-thinking` skill or pack in skills-only setups), keep an already switched session speed (`Just do it` or `Explain more`), ask for your own take first (`<= 80` words) at new open decisions, skip Step-0 everyday trivia/letters/crisis, and apply the silent four-point competence check (own thinking first, reusable method without AI, person/AI/unchecked split, one AI-free next step).
- **`Explain more` / `Genauer erklären`:** Switches the cue to unpack load-bearing assumptions, show alternatives and counter-examples, and close with one brief check question.
- **`Just do it` / `Direkt` or stated rush:** Switches the cue to direct mode (zero coaching questions; keeps the reusable method, decision receipt and undo across follow-up turns).
- **Exposed access key:** Never repeats the key; emits an immediate revoke-and-replace safety cue with zero coaching (also checked on oversized pasted prompts across chunk boundaries).
- **Quiet bypass (zero output):** Empty input, slash commands (`/help`, `/clear`), short confirmations/greetings (`ok`, `thanks`, `continue`), simple one-line trivia (unless in an active learning/exam prompt) and acute crisis phrases pass through untouched.

### Stable hook path after local installation (`INSTALL.md`)

When you install `scaled-thinking` via `install.mjs apply`, the installer keeps a stable, version-independent copy of `competence-hook.mjs` alongside `launcher.mjs` (updated automatically on `update` and `rollback`):
- Windows: `%LOCALAPPDATA%\scaled-thinking\app\competence-hook.mjs`
- macOS: `~/Library/Application Support/scaled-thinking/app/competence-hook.mjs`
- Linux: `${XDG_STATE_HOME:-~/.local/state}/scaled-thinking/app/competence-hook.mjs`

Use that stable path in user-level settings so your hook works across every project folder and survives version updates. If you use a pure skills-only ZIP without `install.mjs apply`, copy `examples/competence-hook.mjs` into a stable local folder (or into your project's `examples/` folder) and point `command` to that file.

### Claude Code

Merge the `UserPromptSubmit` block from [`claude-code.settings.json`](claude-code.settings.json) into `.claude/settings.json` (project scope, uses `$CLAUDE_PROJECT_DIR`) or `~/.claude/settings.json` (user scope, point `command` to your stable `competence-hook.mjs` path).

### OpenAI Codex CLI

Merge the `UserPromptSubmit` block from [`codex.hooks.json`](codex.hooks.json) into `.codex/hooks.json` (project scope) or `~/.codex/hooks.json` (user scope), point `command` to your stable `competence-hook.mjs` path when working outside this repository, and approve the hook when prompted by Codex CLI.

Optional environment variables:
- `SCALED_THINKING_HOOK_LANG=de` or `en` (default: automatic detection from the prompt)
- `SCALED_THINKING_HOOK_SPEED=coached`, `explain` or `direct` (default: `coached`; explicit per-prompt requests for `Explain more`, `Genauer erklären`, `Just do it`, `Direkt`, `Coached` or `Begleitet` always take precedence over the environment default)

## 4. Verify the sample hook locally in 10 seconds

Run these offline checks from the repository or unpacked release folder:

```sh
# 1. Substantive prompt -> returns Coached competence cue
printf '{"prompt":"Help me evaluate two pricing models for my workshop"}\n' | node examples/competence-hook.mjs

# 2. Explain more prompt -> returns Explain-more cue
printf '{"prompt":"Explain more: why is contribution margin better than revenue here?"}\n' | node examples/competence-hook.mjs

# 3. Direct / rush prompt -> returns Direct receipt cue
printf '{"prompt":"Just do it: draft a 4-point checklist for a website quote"}\n' | node examples/competence-hook.mjs

# 4. Quick trivia -> stays silent (empty stdout, exit 0)
printf '{"prompt":"What is the capital of France?"}\n' | node examples/competence-hook.mjs
```

## Honest limits (`◌ unchecked`)

- **Automated CLI tests:** `✓ ok` (input/output schema, DE/EN detection with and without umlauts, all three speeds, multi-turn pace preservation, Step-0/crisis quiet bypass, oversized stdin drain and zero-echo key-leak guard are covered by automated unit tests).
- **Live host GUI hook adherence & rendering:** `◌ unchecked` (no formal hook-on vs. hook-off adherence percentage has been measured yet, and how each client displays injected `additionalContext` varies by client version; verify once in your own app after enabling).
