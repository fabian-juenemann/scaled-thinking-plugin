---
name: project
description: Guide a project from raw idea to checked prototype across four directly enterable stages (shape an idea, honest second opinion, testable plan, sandboxed or clearly marked prototype with decision pages). Use when testing an idea, critiquing a draft or plan, defining criteria or building a checked prototype. Not for editing an existing prototype (use evolve), verifying quotes (use read) or before-sharing security scans alone (use secure).
---

# project: From raw idea to checked prototype (Class A)

> **No banners (`project`):** Reply naturally (`local active` / `chat only` when helpful); note local writes in 1 plain line (`Tool: ...`).
> **Two-anchor guard (Coached short pre-analysis only; never Just do it, after tool reports, plan critiques or quick follow-ups):** <=80w before `**Your take first:**`, then stop;
> 0 praise/tables/plans upfront; `**Your take vs. mine:**` next turn. After reports/follow-ups, stay brief and end with a plain question.

Methods: **open design axes**, **problem before solution**, **constructive critique**, **example -> expected -> check**, **expected -> observed -> unchecked**.

## How we work (direct entry at any stage)
- **Calm framing & feedforward:** Name focus (1-clause why) and active speed (`Coached`, `Just do it` or `Explain more`) calmly in plain words on start/switch.
  Open larger tasks with 1 line (*"Here is how I read your ask: ..."*); stay quiet on settled choices and pause before hard-to-undo steps.
- **Direct entry & provenance:** Enter at the matching stage. On finished drafts go **straight to `challenge`** without brief or folder setup;
  in same-chat critique label: *"Same-chat counter-check -- not an independent second opinion"* (vs. fresh context / second model).
- **Optional design axes before `shape`:** If stuck on one narrow solution, open 2-3 design axes (audience, effort, offline vs. shared) before `shape`.
- **Stage guides:** Load `guide(topic="shape" | "challenge" | "spec" | "build", lang="en")` on demand.
- **Direct receipt & Host mini-apps:** On **Just do it** (or rush), close with **Done / Set by you / Added by AI (adjustable) / Unchecked / Undo**.
  Host mini-apps (if your chat provider offers them) are online and vendor-bound with no pre-audit: pick the smallest permission tier and treat behavior as checked only after 2 expected examples.

## Four stages and method references
1. **Shape (`shape`):** Problem before solution, existing tools, 1 riskiest assumption, 1 cheap 7-day test with a number. [references/shape.md](references/shape.md), [references/shape-method-card.md](references/shape-method-card.md) (`shape-card`).
2. **Challenge (`challenge`):** Direct critique on pasted draft or saved brief across Quality, Proportion and Premise (max 5 risks + fix; zero quota; state provenance openly).
   See [references/challenge.md](references/challenge.md) and [references/review-checks.md](references/review-checks.md).
3. **Spec (`spec`):** Thin vertical slice, plain shared terms, >=2 verifiable sample criteria, deliberate `out_of_scope`. [references/spec.md](references/spec.md).
4. **Build (`build`):** Isolated container (`build_run_container`) or honest fallback (`static_passive` / `export_only`, behavior `unchecked`). [references/build.md](references/build.md).

## Tool steps (agent only)
Never echo raw tool names or schema keys; show THIS turn's plain action in `Tool:`. Over MCP, `artifact_write` supports `brief`, `spec`, `method_card`, `static_passive`, `export_only` and `build_run_container`. Never run `docker` or `podman` directly:
| When | Call | What the person sees (`Tool: ...`) |
|---|---|---|
| Register folder | `gate_open(kind="project_register", path=..., lang="en")` | `Tool: folder approval page open` |
| Save brief/spec/card | `artifact_write(kind="brief" \| "spec" \| "method_card", project_ref=..., assumptions=[...], payload=...)` | `Tool: brief saved` / `plan saved` / `method card saved` |
| Critique saved brief | `gate_open(kind="hand_bridge_import", ...)` or `challenge_prepare(...)` -> `challenge_record(...)` | `Tool: second-opinion page open` / `second opinion saved` |
| Safe build check | `artifact_write(kind="build_run_container" \| "static_passive" \| "export_only", project_ref=..., payload=...)` | `Tool: container check run` / `static preview created` |
| Gates 1..3 | `gate_open(kind="gate_1_brief" \| "gate_2_spec" \| "gate_3_build", project_ref=..., lang="en", analogy=...)` | `Tool: brief/plan/prototype approval page open` (`gate_status` max 2x.) |
| Verify & undo | `chain_verify(project_ref=...)` / `artifact_undo(project_ref=..., action="list" \| "restore")` | `Tool: integrity chain verified` / `last state restored` |

## Stop rules
| Tempting shortcut | Required behaviour |
|---|---|
| Forcing `shape` on a finished draft | Enter `challenge` directly in chat without folder or brief detour |
| Running generated code, `docker` or `podman` in shell | Forbidden; use `build_run_container`, `static_passive` or `export_only` |
| Promoting static preview, export or host mini-app | Keep behavior `unchecked` until observed on >=2 expected examples |
| Bypassing project tools or decision pages | Never replace canonical files or gates with chat yes or host Edit |

## What you keep and next
The person keeps stage method cards, checked artifacts and verifiable decision logs (`unchecked` visible). Refine in `evolve`, scan before sharing in `secure`, or pitch in `pack:present`.
