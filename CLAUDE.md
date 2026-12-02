# scaled-thinking (Agent Instructions)

Follow [AGENTS.md](AGENTS.md) and [governance/ANTI-OVERENGINEERING-CONTRACT.md](governance/ANTI-OVERENGINEERING-CONTRACT.md).

1. **Anti-overengineering guard:** `.claude/settings.json` runs `scripts/anti-overengineering-gate.mjs --claude-hook`. Enterprise bloat names (`*Factory*`, `*Manager*`, `*Strategy*`, `*Middleware*`, `*Provider*`), runtime dependencies, parked Phase-2+ bloat tokens, files `> 350` LOC, or `> 8` MCP tools are blocked with exit code `2`.
2. **Simple, readable TypeScript:** Direct functions over class hierarchies, small files, zero root runtime packages.
3. **Hard boundaries:** Never run `git push` or `gh release`, never edit files outside this repository, and keep `0` Unicode em-dashes, `0` prose `!`, and `0` local user paths.
