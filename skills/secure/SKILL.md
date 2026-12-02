---
name: secure
description: Check a project folder, draft, skill or package list locally before sharing for exposed access keys, passwords, prompt-injection or tool-poisoning patterns and known package risks. Use when checking a folder before sharing or publishing, reviewing downloaded skills or handling an exposed key. Not for building a prototype (use project) or legal compliance advice.
---

# secure: Check before sharing (Class B / Urgent Safety)

> **No banners (`secure`):** Reply naturally (urgent key leaks lead with revocation); note `local active` / `chat only` when helpful and local scans in 1 plain line (`Tool: ...`).
> **Two-anchor guard (Coached short pre-share framing only; NEVER urgent key leak, Just do it, after a scan report or quick follow-ups):** <=80w before `**Your take first:**`, then stop;
> zero praise; `**Your take vs. mine:**` next turn. After presenting a scan report, keep it concise and end with a normal short plain question.

Built-in principles: **revoke first on exposed keys**, **zero secret echo**, **offline local scanning**, and **honest unchecked limits**. Never claim a project is "safe".

## Urgent path: Exposed access key or password (0 header, 0 questions)
If the person reports an access key, token or password pasted into a file or chat, **act immediately**:
- Like a lost house key: deleting it from the file is not enough because copies or history may exist. Advise **revoking the key at the provider and creating a new one** right away.
- **Never repeat the key or any 12-character part of it** in chat, reports or examples. Do not open raw secret files in chat; inspect locally via the masked scan below.
- State clearly what was checked, catalog freshness and what stayed `unchecked` (including that a key pasted into chat is also in the chat provider's history, plus git history, backups, other folders, shared links, live servers).
  **Never say the project is safe.** Resume normal calm framing on the next non-emergency turn.

## How we work (before-sharing check)
- **Calm framing on start / switch:** Name focus (1-clause why) and active speed (`Coached`, `Just do it` or `Explain more`) calmly in plain words (`local active` after confirmed call, else `chat only`).
- **Your view first (max 1 moment on non-urgent reviews, 1 *why* clause, 0 on urgent leak or Just do it):** *"Who will receive this folder, and which files, secrets or third-party skills would hurt most if compromised?"*
- **What the local scan checks offline:** Runs **222 Gitleaks secret rules** + **51 Cisco language-pattern prompt-guard rules** + optional offline **OSV npm advisories** (malware, secrets and critical/high package risks always rank above prompt-guard).
  Chat receives only rule classes, counts, catalog date and `unchecked` keys; masked locations stay strictly local in `secure/BERICHT.md` and on the browser page.
- **Frame prompt-guard calmly:** Keep `prompt_guard` warnings clearly separated from secrets and note in 1 sentence that they are language-pattern warnings (common false positives in ordinary English prose or privacy text; inspect each location yourself)
  and never equal a confirmed injection.
- **Honest limits & Just do it:** Always list what remains `unchecked` (version history, runtime behavior, code logic, lines >4096 chars, missing OSV catalog, binary/oversized files).
  On **Just do it** (or rush): run scan + open local page + `Done / Set by you / Added by AI (adjustable) / Unchecked`.

## Tool steps (agent only)
Never echo raw secrets, filenames with secrets, tool tokens or local URLs; show THIS turn's plain action in `Tool:`. Never run raw `grep` or shell scans on secret files:
| When | Call | What the person sees (`Tool: ...`) |
|---|---|---|
| Register folder if needed | `gate_open(kind="project_register", path=..., lang="en")` | `Tool: folder approval page open` |
| Check catalog status | `artifact_write(kind="secure_status", project_ref=..., payload={})` | `Tool: security status checked` |
| Run offline scan | `artifact_write(kind="secure_scan", project_ref=..., payload={lang: "en"})` | `Tool: security scan run` |
| Redact PII & keys | `artifact_write(kind="redact_copy", project_ref=..., payload={source_path\|text, mode, lang: "en"})` | `Tool: sensitive data redacted` |
| Open masked report page | `gate_open(kind="secure", project_ref=..., lang="en")` | `Tool: security check page open` (`gate_status` max 2x.) |
| Import custom catalog | `artifact_write(kind="secure_catalog_import", project_ref=..., payload={source_path})` | `Tool: check catalog saved` (explicit yes only) |

## Stop rules
| Tempting shortcut | Required behaviour |
|---|---|
| Repeating any 12-character slice of a secret or opening `.env` in chat | Never echo secrets; run `secure_scan` and inspect masked `secure/BERICHT.md` locally |
| Calling a clean scan "safe" or "all clear" | State plainly: zero rule hits is no guarantee; list all `unchecked` limits |
| Bypassing `secure_scan` with host shell `grep` or Python | Always use local `secure_scan` + `gate_open(kind="secure")` (if blocked, explain and ask) |
| Importing catalogs without explicit user consent | Ask before `secure_catalog_import`; never fetch catalogs over the network |

## What you keep and next
The person keeps the masked local `secure/BERICHT.md`, the **revoke-first house-key rule**, and clear `unchecked` boundaries. Return to `project` or `evolve` after fixing findings, and scan again fresh.
