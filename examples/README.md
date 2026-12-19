# Skills, `AGENTS.md` Snippet and Sample Hook Setup

Standard includes six task skills and Code Mode. Enhanced adds a shorter prompt cue, local comparison of program results and an optional single retry for a message starting with `[check]`. The older standalone hook below supplies prompt guidance only. Use one prompt hook at a time.

The assistant reads English instructions and replies in the user’s current or requested language. Each example works with portable skills. The full plugin also supports Code Mode.

## 1. Connect the `scaled-thinking` skills (full plugin or skills-only)

Choose the setup that fits your assistant:
- **Full local plugin + MCP (`INSTALL.md`):** Installing `scaled-thinking-v<version>.zip` or `.mcpb` connects the local `STDIO` MCP server, which serves all **6 skills** (`start`, `project`, `evolve`, `read`, `learn`, `secure`) and **16 competence packs** automatically through `guide` (the six skills also through the MCP Skills Extension) alongside local file checks, private study pages, approval gates and 1-click undo.
- **Skills-only plugin ZIP (zero MCP collision):** If you want native skills in Codex / ChatGPT without local MCP, or alongside an existing local MCP entry in `~/.codex/config.toml` without duplicating MCP servers, import `dist/scaled-thinking-skills-en.zip` (built via `npm run pack:plugin`, zero `mcp.json`, bundling all 6 `skills/`, all 16 `packs/`, `examples/` and licence files).
- **Portable `skills/` folders:** You can also copy the 6 skill subfolders (`start`, `project`, `evolve`, `read`, `learn`, `secure`) directly into your agent's local skills directory (for example `.claude/skills/` or `.codex/skills/`, without nesting an extra `skills/` folder) and keep `packs/` alongside them. Keep `cards/` alongside the packs for presentations.

## 2. Copy the three lines into `AGENTS.md` (or `CLAUDE.md`)

Open [`AGENTS-SNIPPET.md`](AGENTS-SNIPPET.md) and paste the three-line block into your workspace `AGENTS.md` (or global agent instruction file). The snippet tells the assistant to load the matching `scaled-thinking` skill or pack via `guide` or installed `skills/` and `packs/` before answering substantive tasks.

## 3. Enable the optional `UserPromptSubmit` sample hook

The sample script [`competence-hook.mjs`](competence-hook.mjs) runs locally on Node.js 22.2+ with zero external packages, zero network calls and zero file writes. It reads the prompt JSON from `stdin` and emits `hookSpecificOutput.additionalContext` on `stdout` (`exit 0`).

The hook always sends English instructions and leaves language selection to the assistant. It recognizes common English and German pace requests. Other languages rely on the assistant to interpret intent.

- **Coached** preserves the current pace and asks for the user’s view at an open judgment. When available, use `guide` with `topic: "code"`. Otherwise use the installed skill or pack.
- **Explain more** asks for assumptions, alternatives, a counterexample and one brief check.
- **Just do it** skips coaching questions and keeps the decision receipt and undo active.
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

Set `SCALED_THINKING_HOOK_SPEED` to `coached` (default), `explain` or `direct`. An explicit request for a different pace takes precedence.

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

- **Automated CLI tests:** `✓ ok` (input/output schema, one English cue across different prompt languages, all three speeds, multi-turn pace preservation, Step-0/crisis quiet bypass, oversized stdin drain and zero-echo key-leak guard are covered by automated unit tests).
- **Live host GUI hook adherence & rendering:** `◌ unchecked` (no formal hook-on vs. hook-off adherence percentage has been measured yet, and how each client displays injected `additionalContext` varies by client version; verify once in your own app after enabling).
