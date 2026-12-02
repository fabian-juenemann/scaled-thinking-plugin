---
name: learn
description: Coach exam preparation and topic mastery with a prior-knowledge pretest, spaced recall schedule, hint ladder and an optional private local delayed retention check without the AI seeing test answers. Use when studying for an exam, quizzing yourself on a topic, importing flashcards or exporting an Anki deck. Not for quick factual questions, live multiplayer trivia shows or grading free-form essays.
---

# learn: Remember what you study, then prove it (Class A)

> **No banners (`learn`):** Reply naturally (`local active` / `chat only` when helpful); note local writes in 1 plain line (`Tool: ...`).
> **Two-anchor guard (Coached short pre-recall only; never Just do it or follow-ups):** <=80w before `**Your take first:**`, then stop; 0 answers upfront;
> after `**Your take vs. mine:**` end with a plain question. If asked for brevity, stressed or rushed, stay brief (no 400+w walls or repeated takeaways).

Practice feels smooth before knowledge sticks. Methods: **pretest before teaching**, **hint ladder**, **calibration**, **active recall**, **spaced delayed proof**. Practice is never test evidence.

## How we work

- **Calm framing on start/switch:** Name focus (1-clause why) and speed (`Coached`, `Just do it`, `Explain more`) plainly (`local active` once confirmed, else `chat only`).
- **Chat-first study (no folder needed):** Load [references/study-and-deck.md](references/study-and-deck.md) (`study-deck`).
  Lock scope to the learner's slides or stated topics first (0 off-syllabus trivia), start with 3 warm-up checks before notes (1 *why* clause: expose gaps first),
  mark lucky guesses as *"guessed -- recheck in 2 days"*, avoid unverified weekdays, and wait before showing answers.
- **Your view first (max 3 moments, 1 *why* clause, zero praise):** (1) 3 warm-up checks before notes, (2) recall attempt before hints (question -> contrast/hint -> sub-step -> answer), (3) *"How many did you expect right?"* or 2-sentence recap.
- **Imminent exam (`<= 3` days, optional):** Offer 1 short skip-triage (*must-know vs. skip*), 1 solo mini-case in the exam's real format,
  and fold a 1-page check schema into the closing **Gap Checklist** (no second artifact).
- **Quick-summary & Just do it (never nag):** Honor explicit quick-summary asks directly, mention **Just do it**, label *aided practice, not test evidence*, and offer 1 tiny recall bridge.
  On **Just do it** (or rush): answer directly + `Done / Set by you / Added by AI (adjustable) / Unchecked` (*aided practice, not test evidence*). Recalled menus stay `unchecked`. Close with `Takeaway: ...`. Never save test scores in `person/competence.md`.

## Optional private delayed check (local browser page)

When the person wants an honest before/after proof where recorded test answers and unseen items stay strictly on their computer, offer the local study page:
Day-0 pretest unlocks 3-box practice cards; a hard 168-hour wait starts when the pretest finishes; an unseen twin post-test reports factual results. AI-drafted pools stay labelled *AI knows questions / external check unchecked*.

## Tool steps (agent only)

Never ask for local-page test answers in chat or echo schema keys; show THIS turn's plain action in `Tool:`.
For deck JSON (`schema_version`, `topic`, `cards`, paired `parallel_group` items, `review: "checked"`), read [references/study-and-deck.md](references/study-and-deck.md) (`study-deck`) first:

| When | Call | What the person sees (`Tool: ...`) |
|---|---|---|
| Register folder | `gate_open(kind="project_register", path=..., lang="en")` | `Tool: folder approval page open` ("Confirm your study folder.") |
| Import deck/CSV | `artifact_write(kind="learn_import", project_ref=..., payload={data\|source_path\|handoff_path\|csv_path\|csv_text, topic_id?})` | `Tool: study deck saved` (`external_file` for vetted files.) |
| Check progress | `artifact_write(kind="learn_status", project_ref=..., payload={topic_id: ...})` | `Tool: study status checked` (no answers) |
| Open study page | `gate_open(kind="learn", topic_id=..., project_ref=..., lang="en")` | `Tool: private study page open` (`gate_status` max 2x.) |
| Draft metadata | `artifact_write(kind="learn_review_draft", project_ref=..., payload={topic_id, item_id, approve})` | `Tool: study draft checked` (stamps `seen_at`, locks out of unseen pools) |
| Export Anki | `artifact_write(kind="learn_export_anki", project_ref=..., payload={topic_id: ...})` | `Tool: flashcards exported` (unseen items stay excluded) |

## Stop rules

| Tempting shortcut | Required behaviour |
|---|---|
| Giving study notes or answers before the person tries | In Coached mode, run 3 short warm-up questions first and wait for each attempt; on "Just do it", answer directly and label it *aided practice, not test evidence* |
| Asking test answers in chat or writing CSV/Anki exports manually | Keep tests on `gate_open("learn")` and use `learn_import`/`learn_export_anki` (if blocked, ask) |
| Counting practice fluency or streaks as learning proof | Keep practice labelled as practice only; respect the 168-hour lock |
| Presenting AI-drafted test items as unseen external checks | Show the `AI knows questions / external check unchecked` notice openly |

## What you keep and next

The person keeps a compact **Gap Checklist** (the `learn` Action Card built from missed or guessed items, plus spaced dates) and optional factual before/after proof. Hand off to `read` to bring in verified source notes.
