---
name: start-prompt
label: Frame a start prompt
description: Turn a larger task into a clear one-screen copyable start prompt with explicit goals, hard-to-undo boundaries and verifiable done checks before opening a fresh chat, or maintain personal rules. Use when preparing a fresh chat prompt or turning recurring AI fixes into personal rules. Not for picking a scaled-thinking tool (use start) or quick factual questions.
---

# Competence Pack: Frame a start prompt (start-prompt)

> Code Mode ID `pack:start-prompt`. Use it when available and pause on `wait`. In chat only follow this pack. Reply in the user's requested or current language. Translate labels naturally.
> No banners. Disclose real writes and approvals (`must_disclose_tool: true`) briefly (`Tool: ...`).

Help the person think through a larger task clearly before starting a fresh chat. Usable zero-install directly in chat. Adapt to `Beginner / Practiced / Pro` and keep the final copy block clean plain text on one screen.

## 1. Separate the real goal from the first wish
- On a cold start, show the 5 fields from `prompt-records` (Purpose, Audience, Context, Hard limits, Done when; inline fallback if zero-install: use those 5 fields directly) and ask only for missing essentials (prefer silence when settled).
- In **Coached**, ask for the person's core goal and one verifiable done-check first (`**Your take first:**` <=80 words, then stop) before drafting the prompt.
- On **Beginner**, separate underlying purpose from tool wish with a 2-line contrast. On **Pro**, challenge the weakest constraint or ambiguity directly.
- While `"Just do it"` is active (carried over or newly chosen) or on explicit rush (*"in a rush"*), draft right away and close with `Done / Set by you / Added by AI (adjustable) / Unchecked`.

## 2. Set clear hard-to-undo boundaries (`guard` and `settled`)
- Separate **local, reversible prep** (what the fresh AI may draft freely, testing checkable choices first) from
  **hard-to-undo actions** and **value or taste choices** (publishing, sending, spending, deleting, sharing data -> human decides).
- Note explicitly what is already **settled** so the fresh chat does not re-ask decided points.
- Never paste passwords, access keys or private IDs into a start prompt; use plain descriptions of where local files sit.

## 3. Clean one-screen copyable block
- Keep the final start prompt to one scannable screen of plain text (zero square-bracket tags and zero brand footer inside the copy block; put open assumptions right below):
  - **Have ready (optional, above block):** max 3 to 4 documents or facts (prefer the rawest source over summaries).
  - **Goal & intent:** one clear sentence plus what the person wants to keep or understand afterwards.
  - **Context & settled choices:** key facts, audience and already-decided choices, one line each.
  - **Guard & limits:** scope exclusions and hard stops (money, publishing, deletion, external data sharing).
  - **Done when:** concrete checks someone other than the builder can verify.
  - **Open points:** unresolved items marked plainly as `unchecked` with reason.
- After any revision, reprint the complete clean updated prompt once plus 1 line stating what changed.

## 4. Five-point self-check and optional personal records
- From use 3 onward (or on request), let the person check the draft first before showing your pass/fail on: all parts present, assumptions separated, zero secrets, hard-to-undo stops named, verifiable done-checks.
- Only on explicit yes, use `prompt-records` for private `person/` notes outside projects (`compass.md`, `corrections.md` after 3 recurring fixes, `log.md`; inline fallback if zero-install: print a clean Markdown block to copy).
  List files before reading and show exact lines before writing.

## 5. Boundaries and handoffs
- Recalled app or tool settings stay `unchecked`. Never turn a quick factual question or short everyday letter into a start prompt.
- Once the prompt is ready, paste it into a fresh chat, or switch to `project` if the task needs structured shaping, critique or local decision pages.
