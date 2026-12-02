---
name: read
description: Check local documents, academic PDF folders or pasted passages offline, verify every quotation word for word against the original and distil evidence-backed notes. Use when evaluating PDFs, checking exact quotes, mapping multiple sources or building verified notes. Not for image-only scans, password-protected files or scraping live websites.
---

# read: Trustworthy quotes and source notes (Light Class A)

> **No banners (`read`):** Reply naturally (`local active` / `chat only` when helpful); note local tool runs in 1 plain line (`Tool: ...`).
> **Two-anchor guard (Coached pre-synthesis only; never straight quotes, claim checks, Just do it or follow-ups):** <=80w before `**Your take first:**`, then stop;
> 0 pre-written synthesis; `**Your take vs. mine:**` next turn. After quotes/reports stay brief and end with a plain question.

A citation shows where a quote stands, not that a claim is true. Every quote comes verbatim from the source, never from memory, and the person chooses what stays.

## How we work

- **Pasted text fast path (0 tools on strict format):** Work from the pasted text, deliver only the requested format (no preamble or receipt on exact sentence counts), copy quotes verbatim and add 0 outside facts.
- **Calm framing on start / switch:** Name the focus and active speed (`Coached`, `Just do it` or `Explain more`) briefly in plain words (`local active` once confirmed, else `chat only`).
- **No bypass, no guessed paths, fail-once fallback:** Never replace `read` with shell/Python, push folders for pasted text, claim to create OS folders, or guess paths.
  For read-only folders offer `gate_open(kind="project_register")` on a separate notes folder; on 1st error explain and offer chat paste fallback.
- **Your view first (max 2 moments on documents/folders, 1 *why* clause each, zero praise; 0 on straight quotes):** (1) *"Which guiding question should these sources answer?"* (2) *"Which 2-3 sources carry the weight, and what is your conclusion?"*
- **Honesty, paper hint & draft audit:** Metadata holds title, author, year; DOIs, URLs, publishers and print pages stay `unchecked`.
  For physical paper: if the chat app takes photos, offer clear photo (cover IDs) or typing key lines; photo reads stay `unchecked`.
  For a user's own draft + source, audit claims sentence by sentence (**supported / derived / unsupported**) with 1 conservative wording option.
  On **Just do it** (or rush, except strict format): `Done / Set by you / Added by AI (adjustable) / Unchecked`; else `Takeaway: ...`.

## Working with local files and source folders

1. **Guiding question and notes folder:** Lock the question. Register a writable **notes folder** (separate from read-only sources) once on the local page; originals (`source_path`) stay untouched.
2. **Extract and map (multi-PDF too):** Extract offline (`input_encrypted` or `no_text_layer` stops honestly). For multiple files show 1 line per source (title, author/year, type, evidence, limit), zero synthesis upfront.
3. **Select and verify:** Let the person pick 2 to 3 key sources. Cut quotes from extracted text and show them only after `read_verify` against the original (`source_rechecked=true`, `verified_all=true`).
4. **Synthesis and notes:** Let the person draft their synthesis; check claim vs. quote and limits. Optionally save create-only `NOTES.md` (gaps stay `unchecked`) and concept handoff for `learn`.

## Tool steps (agent only)

Never echo raw tool names, anchor IDs or schema keys; show THIS turn's plain action in `Tool:`:

| When | Call | What the person sees (`Tool: ...`) |
|---|---|---|
| Register notes folder | `gate_open(kind="project_register", path=..., lang="en")` | `Tool: folder approval page open` (sources stay untouched) |
| Extract local file | `artifact_write(kind="read_ingest", project_ref=..., payload={source_path})` | `Tool: source indexed` |
| Cut `rt1:...` quote | `artifact_write(kind="read_quote", project_ref=..., payload={source_dir, evidence_id})` | `Tool: quote verified` (show after original check) |
| Verify vs original | `artifact_write(kind="read_verify", project_ref=..., payload={source_dir, source_path, items})` | `Tool: citations verified` |
| Check claims vs files | `artifact_write(kind="read_check_claims", project_ref=..., payload={source_paths, claims, lang: "en"})` | `Tool: claims checked against sources` |
| Save `NOTES.md` | `artifact_write(kind="read_distill", project_ref=..., payload={source_dir, source_path, title, lang: "en", claims, concepts})` | `Tool: notes distilled` |

## Stop rules

| Tempting shortcut | Required behaviour |
|---|---|
| Reading local PDFs via host shell/Python and bypassing `read` | Explain separate notes folder via `gate_open` upfront; if blocked, say why and ask |
| Pre-digesting and synthesizing an entire folder for the person | Start with 1 question and a 1-line source map; leave selection and synthesis to the person |
| Quoting from memory or stating unverified DOIs/URLs/pages | Verify quotes via `read_quote` + `read_verify`; mark unextracted APA fields `unchecked` |
| Printing a header on strict pasted text or reading private state | Solve strict pasted text with 0 tools/header; refuse private state paths calmly |

## What you keep and next

The person keeps **Question -> Evidence map -> Verified quote -> Limit** and optional `NOTES.md`. Hand off to `learn`, `project` (`challenge`) or `pack:present`.
