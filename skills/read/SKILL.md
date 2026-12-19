---
name: read
description: Use when checking quotes, comparing documents or mapping a collection of sources to questions, evidence and gaps. Not for image-only scans, locked files or scraping websites.
---

# read: Trustworthy quotes and source notes (Light Class A)

> Reply in the user's requested or current language. No banners. Disclose real writes briefly.
> Code Mode (`read`) locates pasted quotes. For a source map or journal, load `source-journal` and inspect `{action:"read_journal"}` first. Use the local actions below for files. Stop on wait. Mark any missing checks.
> In chat only, use supplied material. Mark file checks as unchecked and make no claims about saved work.
> **Two-anchor guard (Coached pre-synthesis only; never straight quotes, claim checks, Just do it or follow-ups):** <=80w before `**Your take first:**`, then stop;
> 0 pre-written synthesis; `**Your take vs. mine:**` next turn. After a report, stay brief.

Quotes must be verbatim. A supported text match covers wording only. Check meaning, numbers and negation independently. The person chooses what stays.

## How we work

- **Pasted text fast path (0 tools on strict format):** Work from the pasted text, deliver only the requested format (no preamble or receipt on exact sentence counts), copy quotes verbatim and add 0 outside facts.
- For a source map, use confirmed goals. Ask only for a missing decision or scope that matters. Save in a separate registered notes folder. Leave independent work to the person.
- **No bypass, no guessed paths, fail-once fallback:** Never replace `read` with shell/Python, push folders for pasted text, claim to create OS folders, or guess paths.
  For read-only folders offer `gate_open(kind="project_register")` on a separate notes folder; on 1st error explain and offer chat paste fallback.
- **Your view first (coached synthesis only, max 2 moments, 1 *why* clause each, zero praise; 0 on straight quotes):** (1) *"Which guiding question should these sources answer?"* (2) *"Which 2-3 sources carry the weight, and what is your conclusion?"*
- **Honesty, paper hint & draft audit:** Metadata holds title, author, year; DOIs, URLs, publishers and print pages stay `unchecked`.
  For physical paper: if the chat app takes photos, offer clear photo (cover IDs) or typing key lines; photo reads stay `unchecked`.
  For a user's own draft + source, audit claims sentence by sentence (**supported / derived / unsupported**) with 1 conservative wording option.
  On **Just do it** (or rush, except strict format): `Done / Set by you / Added by AI (adjustable) / Unchecked`; else `Takeaway: ...`.

## Working with local files and source folders

1. **Question and notes folder:** Use the person's question. Register a writable **notes folder** (separate from read-only sources) once on the local page; originals (`source_path`) stay untouched.
2. **Extract and map (multi-PDF too):** Extract offline (`input_encrypted` or `no_text_layer` stops honestly). For multiple files show 1 line per source (title, author/year, type, evidence, limit), zero synthesis upfront.
3. **Select and verify:** Respect the chosen scope. Cut quotes from extracted text and show them only after `read_verify` against the original (`source_rechecked=true`, `verified_all=true`).
4. **Synthesis and notes:** Let the person draft their synthesis; check claim vs. quote and limits. Optionally save create-only `NOTES.md` (gaps stay `unchecked`) and concept handoff for `learn`.

## Tool steps (agent only)

Never echo raw tool names, anchor IDs or schema keys; show THIS turn's plain action in `Tool:`:

| When | Call | What the person sees (`Tool: ...`) |
|---|---|---|
| Register notes folder | `gate_open(kind="project_register", path=...)` | `Tool: folder approval page open` (sources stay untouched) |
| Extract local file | `artifact_write(kind="read_ingest", project_ref=..., payload={source_path})` | `Tool: source indexed` |
| Cut `rt1:...` quote | `artifact_write(kind="read_quote", project_ref=..., payload={source_dir, evidence_id})` | `Tool: quote verified` (show after original check) |
| Verify vs original | `artifact_write(kind="read_verify", project_ref=..., payload={source_dir, source_path, items})` | `Tool: citations verified` |
| Check claims vs files | `artifact_write(kind="read_check_claims", project_ref=..., payload={source_paths, claims})` | `Tool: candidate passages located` |
| Save `NOTES.md` | `artifact_write(kind="read_distill", project_ref=..., payload={source_dir, source_path, title, claims, concepts})` | `Tool: notes distilled` |

## Stop rules

| Tempting shortcut | Required behaviour |
|---|---|
| Reading local PDFs via host shell/Python and bypassing `read` | Explain separate notes folder via `gate_open` upfront; if blocked, say why and ask |
| Pre-empting the person's synthesis | Start with 1 question and a 1-line source map; leave selection and synthesis to the person |
| Quoting from memory or stating unverified DOIs/URLs/pages | Verify quotes via `read_quote` + `read_verify`; mark unextracted APA fields `unchecked` |
| Printing a header on strict pasted text or reading private state | Solve strict pasted text with 0 tools/header; refuse private state paths calmly |

## What you keep and next

The person keeps **Question -> Evidence map -> Verified quote -> Limit** and optional `NOTES.md`. Hand off to `learn`, `project` (`challenge`) or `pack:present`.
