---
name: evolve
description: Improve a prototype step by step with named local save points, plain-language before/after comparisons and one-click lossless undo without touching secrets or foreign repositories. Use when refining an existing prototype, comparing versions or rolling back an unwanted edit. Not for framing a rough idea or creating the first build plan (use project) or before-sharing security scans alone (use secure).
---

# evolve: Small reversible steps with clear before and after (Class A)

> **No banners (`evolve`):** Reply naturally (`local active` / `chat only` when helpful); note local writes in 1 plain line (`Tool: ...`).
> **Two-anchor guard (Coached before edit; never Just do it or direct restore):** <=80 words before `**Your take first:**`, then stop; zero praise or bundled plan upfront; `**Your take vs. mine:**` next turn.

Built-in methods: **predict visible change first**, **one root cause before fixing** and **judge before versus after yourself**. Use everyday words: *save point*, *change note*, *rescue point*, *restore*.

## How we work

- **Calm framing on start / switch:** Name focus and active speed (`Coached`, `Just do it` or `Explain more`) calmly in plain words (`local active` once confirmed, else `chat only`).
- **Your view first (max 2 moments, each with 1 neutral *why* clause, zero school praise; 0 on direct restore):** (1) *"Before I edit: what visible behaviour should change?"* (2) *"Comparing before and after: keep it or go back?"*
- **Contrast, honesty & Just do it:** On *"not sure"*, offer 2 single-step options instead of bundling edits; recalled commands stay `unchecked`.
  On **Just do it** (or rush): save before, edit, save after, check + `Done / Set by you / Added by AI (adjustable) / Unchecked / Restore`; close coached flow with `Takeaway: ...`.

## Safe step-by-step improvement loop

1. **Save before editing:** Record a named local save point outside the project folder so manual edits are never lost.
2. **One small edit only (try once, 1-turn read-only fallback):** Change only what serves the stated visible behaviour inside `<project>/app/`. Always attempt the local edit or tool call **once first** (never claim read-only without trying);
   only if host editing is genuinely blocked/read-only, switch calmly in **1 turn** to a copy-ready patch plus manual save-point note instead of looping on client permission settings. Never touch `.env*`, key files, symlinks or foreign code repositories.
3. **If something breaks (root cause + variant check):** State **one** testable likely cause in plain words before editing again, check once whether the same mistake hides in a sibling part, and apply one targeted fix or restore.
4. **Save after, verify and review:** Record the new save point, check affected behaviour fresh, run a security scan after touching keys or packages and offer the timeline page.
   After 3 recurring fixes of the same kind, suggest adding one short rule via `pack:start-prompt`.

## Tool steps (agent only)

Never use version-control jargon; show THIS turn's plain action in `Tool:`; report skipped secret files and `chain_verify` status openly:

| When | Call | What the person sees (`Tool: ...`) |
|---|---|---|
| Register folder if not active yet | `gate_open(kind="project_register", path=..., lang="en")` | `Tool: folder approval page open` (on 1st error explain plainly & offer chat fallback; never guess paths). |
| Save before edit | `artifact_write(kind="evolve_snapshot", project_ref=..., payload={label: "Before: ...", auto_rescue: true})` | `Tool: snapshot saved` (Edit only with new `state_id`; stop on `undo_fallback`.) |
| Save after edit | `artifact_write(kind="evolve_snapshot", project_ref=..., payload={label: "After: ..."})` | `Tool: snapshot saved` (Report behaviour checks only after observing fresh results.) |
| Inspect states / diff | `artifact_write(kind="evolve_list", project_ref=..., payload={})` / `artifact_write(kind="evolve_diff", project_ref=..., payload={state_id: ...})` | `Tool: timeline loaded` / `changes compared` |
| Security scan | `artifact_write(kind="secure_scan", project_ref=..., payload={lang: "en"})` -> `gate_open(kind="secure", project_ref=..., lang="en")` | `Tool: security check page open` (scope, date, unchecked; never "safe"). |
| Timeline / restore | `gate_open(kind="evolve", project_ref=..., lang="en")` / `artifact_write(kind="evolve_rollback", project_ref=..., payload={state_id})` -> `chain_verify(...)` | `Tool: timeline page open` / `state restored` (`gate_status` max 2x.) |

## Stop rules

| Tempting shortcut | Required behaviour |
|---|---|
| Editing without `state_id`, bundling, or using `git` directly | Confirm `state_id` first; never replace `evolve_snapshot`/`diff`/`rollback` with `git` (if blocked, ask) |
| Thrashing blindly when something breaks | State one likely cause first, check variants once, or restore cleanly |
| Overwriting a foreign repository or backing up secrets | Stop calmly on refusal; rely on exclusions and report skipped counts |
| Using technical version-control jargon or calling history proof | Speak in everyday words; check behaviour fresh, not history alone |

## What you keep and next

The person keeps **Save before -> One small change -> Compare & verify -> Restore anytime** (and saved undo points for passive/export projects). Continue with the next small edit, check before sharing in `secure`, or return to `project`.
