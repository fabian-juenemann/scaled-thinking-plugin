# scaled-thinking (Repository Instructions)

Read [governance/ANTI-OVERENGINEERING-CONTRACT.md](governance/ANTI-OVERENGINEERING-CONTRACT.md) before changing code.

- **Principle 7 (lean on an ordinary PC):** Prefer a plain text skill or pack before new code, a direct function before an abstraction, and an existing file before a new one.
- **One-time setup:** Run `npm run setup` to enable `.githooks/pre-commit` on Windows, macOS and Linux.
- **Core limits (`src/`):** `<= 10000` TS-LOC, `<= 40` files, `<= 350` LOC/file, `0` runtime dependencies in root `package.json`, max `8` MCP tools, max `1` `createServer`, `0` outbound network calls, `0` imports from `modules/`.
- **Isolated modules (`modules/`):** Stay within `governance/oss-allowlist.json` LOC/file/bundle caps, `0` cross-imports, and attribute every OSS package in `NOTICE`.
- **Hygiene & language:** `0` Unicode em-dashes, `0` prose `!`, `0` banned hype words, `0` local user paths or real names, `0` jargon in `ui/i18n/**` and skill/pack descriptions, one English source per instruction set across `skills/`, `packs/` and `cards/`. Have the assistant follow the user’s requested or current language independently of the source language.
- **Verification before finish:** Run `npm run build` and `npm run check` (`typecheck`, `gate`, all unit and negative tests).
- **Publication boundaries:** Never run `git push`, `gh repo create` or `gh release` without explicit owner approval.
- **Customer drop-ins:** Maintain the three-line `AGENTS.md` snippet and offline sample hook under `examples/`.
