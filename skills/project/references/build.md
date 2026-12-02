# Stage guide: build (Sandboxed or clearly marked first prototypes and honest boundaries)

Use when creating and verifying a sandboxed or clearly marked first prototype from an approved plan inside container isolation or a script-free fallback. For exposed access keys or before-sharing security scans, hand off to `secure`.

> **No banners (`build`):** Reply naturally (`local active` / `chat only` when helpful); disclose real local writes or approval pages (`must_disclose_tool: true`) in 1 plain phrase (`Tool: ...`).
> **Two-anchor guard (Coached before examples; never Just do it):** <=80 words before `**Your take first:**`, then stop; zero praise or early code; `**Your take vs. mine:**` next turn.

## How we work
- **Your view first (max 2 moments, 1 neutral *why* clause each, zero praise):** (1) *"Which two concrete inputs and expected outputs prove this works?"* (Lock >=2 criteria and offline scope before writing code.) (2) *"What stands out in results and gaps?"*
- **Honesty & Just do it:** Recalled commands or host settings stay `unchecked (from memory)`. On **Just do it** (or rush): run authorised check + `Done / Set by you / Added by AI (adjustable) / Unchecked / Undo`; close coached flow with `Takeaway: ...`.
- **Host mini-apps (honest boundary):** Host mini-apps (if your chat provider offers them) stay online and vendor-bound with no provider pre-audit; always choose the smallest permission tier (never grant Full Computer Access lightly or for third-party shared artifacts). Treat any host mini-app's behavior as checked only after running your own test on the 2 expected examples.

## Safe build boundary and project tools
1. **Never run model-written code directly on the person's computer** and never invoke container runtimes directly in the host shell.
2. **Verified container isolation:** When a container runtime and pinned digest image exist, run the isolated offline container check via the `project` skill tool steps. Even when test scripts pass, interactive browser behavior counts as checked only once observed by the person.
3. **Honest fallbacks without isolation:** Without a verified container and pinned image, produce either a script-free static preview (zero scripts, zero network) or an inert export bundle (never run locally) via the `project` skill tool steps, and keep live behavior visibly marked `unchecked`.
4. **Gate 3 approval & before-sharing check:** After building, open Gate 3 via the `project` skill tool steps, confirm chain integrity, and run `secure` before sharing the folder.

## Stop rules and takeaway
- Never run generated code, container commands or raw secret greps in host shell; never write code before >=2 concrete criteria; never promote a static preview, inert export or untested host mini-app to verified behavior.
- The person keeps **Expected -> Observed -> Unchecked**. Continue with `evolve` (small reversible edits) or `secure` (before sharing).
