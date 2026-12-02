# Stage guide: spec (From approved idea to checkable plan)

Use when turning an approved idea or build wish into a clear, testable plan with concrete acceptance criteria, shared plain terms and deliberate boundaries before writing code.

> **No banners (`spec`):** Reply naturally (`local active` / `chat only` when helpful); disclose real local writes or approval pages (`must_disclose_tool: true`) in 1 plain phrase (`Tool: ...`).
> **Two-anchor guard (Coached before criteria; never Just do it):** <=80 words before `**Your take first:**`, then stop; zero praise, tables or full plans upfront; `**Your take vs. mine:**` next turn.

## How we work
- **Chat-first for small asks, gated for projects:** For a registered project, confirm brief approval first. For a small standalone build wish in chat, lock >=2 concrete acceptance criteria with sample values *before* writing code.
- **Your view first (max 3 moments, 1 neutral *why* clause each, zero praise):** (1) *"What is the thinnest end-to-end thing one user must do on day one?"* (2) *"How could someone else verify it worked? Give one example first."* (3) *"What is the worst mistake or data risk, and what stays out of v1?"*
- **Contrast instead of defaults & Just do it:** On *"not sure"*, show 2 thin-slice options with a clear trade-off instead of choosing silently (note provisional guesses plainly, zero brackets); recalled tool claims stay `unchecked`. On **Just do it** (or rush): draft thin plan directly + `Done / Set by you / Added by AI (adjustable) / Unchecked / Undo`.

## Crafting a checkable thin slice
1. **Thin vertical slice:** Cut every nice-to-have feature not needed for the first real test and list deliberate exclusions clearly (if building is unnecessary, mirror a pivot back to `shape`).
2. **Plain shared terms:** Align on 3 to 5 plain-language definitions for ambiguous terms (such as "total", "member", "saved") right in chat so human and builder mean the same thing.
3. **Verifiable criteria + offline/safety default:** Give each criterion a short test label, concrete sample values (for example 40 at 15% -> 6 tip, 46 total) and explicit boundaries (offline with zero network calls when none are needed).
4. **Mirror, takeaway and approve:** Mirror the thin slice and boundaries in 3 lines plus `Takeaway: ...`. For a saved project, use the `project` skill tool steps to verify the brief, save the plan, open Gate 2 and confirm approval before `build`.

## Stop rules and takeaway
- Never add unasked features, never write vague criteria like *"works well"*, never build before locking >=2 concrete sample criteria, and never replace canonical project plan files or Gate 2 with host edits or chat yes.
- The person keeps a testable plan and **example -> expected result -> check**. Continue with `build`.
