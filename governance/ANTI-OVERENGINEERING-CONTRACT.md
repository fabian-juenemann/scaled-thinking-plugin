# Anti-Overengineering Contract

This contract applies to every code, planning and review task in `scaled-thinking-plugin`.
A violation of these rules is itself a defect.

## 1. Principle 7 (Lean on an ordinary PC, lean in code and scope)

**7. Lean on an ordinary PC, lean in code and scope.** Modules use little RAM (measured, not guessed) and run only while needed on Windows, macOS and Linux. We build only what solves a current non-developer task in the smallest form that works: a plain text skill before new code, a simple function before an abstraction, an existing file before a new one. Anything for later phases or theoretical edge cases is parked in one line, not built.

**Mechanical reject test:** Reject any proposal that (a) does not name a concrete user step or security/data-loss case in the current milestone that fails without it, (b) introduces a runtime dependency in the core, a 9th MCP tool, a second network listener, a background daemon or a single-implementation abstraction, (c) builds TypeScript code where a `SKILL.md` or `PACK.md` suffices, or (d) raises a gate limit instead of trimming first.

## 2. Hard technical limits (enforced mechanically by `scripts/anti-overengineering-gate.mjs`)

- **0 runtime dependencies in core:** Root `package.json` `"dependencies"` must stay empty (only devDependencies `esbuild`, `typescript`, `@types/node`).
- **Core cap `src/` (Phase `2a` baseline, owner-approved 2026-11-27):** `<= 6,000` own TS-LOC, max **40 TS files**, max **350 LOC per TS file**, max **8 MCP tools**, max **1 `createServer`** (loopback `127.0.0.1`), **0 outbound network calls**, **0 imports from `modules/`**. *(Pure Phase-0 / Phase-1 cores continue to use `300/8` and `3,000/22` respectively.)*
- **Isolated flagship modules (`modules/`):**
  - `modules/read/`: `<= 1,100` TS-LOC, `<= 8` files
  - `modules/learn/`: `<= 1,100` TS-LOC, `<= 8` files, `0` OSS packages in v1
  - `modules/evolve/`: `<= 1,300` TS-LOC, `<= 8` files
  - `modules/secure/`: `<= 900` TS-LOC, `<= 8` files
  - All modules: `<= 350` LOC/file, `0` `createServer`, `0` cross-imports between modules (`modules -> src/store/*` allowed), `0` outbound network calls, OSS packages only via `governance/oss-allowlist.json` (`MIT | Apache-2.0 | BSD-2-Clause | BSD-3-Clause | ISC | Zlib`) + `NOTICE`, `0` native `.node` addons.
- **Forbidden enterprise patterns and bloat building blocks (all phases):** No `*Factory*`, `*Strategy*`, `*Manager*`, `*Middleware*`, `*Provider*`, `*Abstract*`, `*Singleton*`, `*Container*`, `*Dispatcher*` filenames; no `sqlite`, `better-sqlite3`, `tombstone`, `events.jsonl`, `due.jsonl`, `state/blobs`, `O_NOFOLLOW`, `openat`, `--bundle-dir`.
- **Drift protection:** Edits to the gate script, `governance/`, `.claude/settings.json` and `.githooks/` require `ST_OWNER_UNLOCK=1`. Writing to `modules/<next>/` requires a committed `governance/gates/phase-<N>.pass.json`.

## 3. Mandatory filter for reviewers

Before reporting **any** finding, answer the **5-person question**:
> *"If we leave this out, does the real end-user test fail this week, or does a real security or data-loss bug arise in the current scope?"*

- **Yes** -> valid finding (`HIGH` / `MEDIUM`), short and concrete with the smallest possible fix.
- **No** -> **NOT a blocker**, at most 1 short line under `DEFER (do not build now)`.
- **Round-2 law:** A second review round checks **exclusively** the closure of Round-1 findings and real regressions.

## 4. Hygiene, skill and future conventions

- `0` Unicode em-dashes (`U+2014`), `0` exclamation marks in prose, headings or UI, `0` personal names or local user paths, `0` technical jargon (`Git`, `MCP`, `SHA`, `JSON`, `Commit`, `Provenance`) in `ui/i18n/**` and skill/pack descriptions.
- Skills and packs: portable frontmatter keys only (`name`, `description`; plus `label` for packs), `Use when`/`Not for`, `<= 6` skills, `<= 16` packs, one English source per skill, pack, reference and card, zero broken `references/` links, zero `mcp.json` in skills-only ZIPs. The assistant replies in the user’s requested or current language. Browser interface translations are independent.
- Future conventions (`0` TS-LOC): `person/` outside project and `state/` for personal files (`compass.md`); external modules write only into `<project>/<module>/`; no third-party personal data in `decisions.jsonl` or `consequence_note`.
- Mark anything unverified honestly as `◌ unchecked`.
