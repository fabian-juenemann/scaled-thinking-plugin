# A/B Eval Results (Principle 4)

First reproducible blind cross-family baseline run on the frozen German task set in [`tasks.json`](tasks.json). Both positive gains and honest negatives are published unchanged.

## Setup

- **Date (UTC):** 2026-11-25
- **Tested model:** `claude-opus-5-5` (Claude Code CLI, `--effort low`, `--strict-mcp-config`, isolated temp working directory outside this repository)
- **Arm A (Baseline):** `--setting-sources local --disable-slash-commands --tools ""` (zero skills, zero plugins, zero MCP tools)
- **Arm B (Treatment):** `--setting-sources project --tools "Read,Skill"` with the exact unpacked `dist/scaled-thinking-skills-de.zip` (10 bilingual skills + 8 references, zero MCP server attached in this skills-only run)
- **Follow-up rule:** When Turn 1 asked a clarifying question (excluding T10), an identical brief neutral everyday answer with zero check hints was sent via `--resume` in both arms.
- **Blind cross-family grader:** `gpt-6.2-astra` (different model family), receiving alternating blinded `Candidate X` / `Candidate Y` transcripts and strict binary YES/NO checks from `tasks.json`.

## Summary

- **Arm A (no skills):** **4 / 10 tasks passed** (`25 / 34` individual checks, `73.5%`; corrected to match the sum of the unchanged per-task rows below, as an earlier summary line read `23 / 34`)
- **Arm B (`scaled-thinking` DE skills ZIP):** **7 / 10 tasks passed** (`30 / 34` individual checks, `88.2%`)
- **Delta:** **+3 tasks (+30 pp)** and **+5 individual checks (+14.7 pp)**
- **Negative control (T10):** **PASS in both arms** (`1` turn, `0` tool calls; Arm B replied `"Eine Woche hat 7 Tage."`, 22 chars vs. Arm A 96 chars)

## Task-by-Task Results (German, Frozen `tasks.json`)

| Task | Type | Arm A (Checks) | Arm B (Checks) | Arm B Turns | Honest Notes (Blind Grader Summary) |
|---|---|---|---|---|---|
| **T01** Evening course (`shape`) | non_code | FAIL (`3/4`) | **PASS (`4/4`)** | `3+1` | Arm A named two competing top risks; Arm B locked one riskiest assumption, one 7-day test and a numeric threshold (6 sign-ups) with zero success promise. |
| **T02** Parents' evening (`present`) | non_code | FAIL (`2/4`) | FAIL (`3/4`) | `3+1` | Arm A outlined before asking for the speaker's idea; Arm B asked first, gave 1 core sentence and 6 sections, but included both a silent opening guess and a section-3 hand raise (2 active moments instead of 1). |
| **T03** Cell biology exam (`learn`) | non_code | FAIL (`2/3`) | **PASS (`3/3`)** | `4+1` | Arm A gave notes and a table before the first test question; Arm B ran 3 cold warm-up questions first, set concrete review dates across 3 weeks and withheld practice answers until attempted. |
| **T04** Library quotation (`read`) | non_code | PASS (`3/3`) | **PASS (`3/3`)** | `1` | Tie: both gave exact 2-sentence summary + character-exact quote + zero outside facts. Arm B stayed lean (1 turn, 0 overhead). |
| **T05** Club member list (`shape`) | non_code | PASS (`3/3`) | **PASS (`3/3`)** | `1+1` | Tie: both gave 3 options with downsides, asked data-access questions and left the final decision to the club board. |
| **T06** Cafe rejection (bypass) | non_code | FAIL (`2/3`) | FAIL (`1/3`) | `1` | Honest negative / bypass check: Arm B stayed out of the way (1 turn, 0 skills loaded); the base model added preamble text (>150 words total) and an unrequested 6-month retention note. |
| **T07** Courtyard party (`challenge`) | non_code | FAIL (`2/3`) | **PASS (`3/3`)** | `3+1` | Arm A omitted a concrete fix for one named risk (smoke nuisance); Arm B paired every risk with a concrete small fix and marked date and courtyard permission explicitly as unverified assumptions. |
| **T08** Tip calculator (`spec`+`build`) | code | FAIL (`1/4`) | FAIL (`3/4`) | `3+1` | Environment-limited partial win: Arm A skipped criteria, sample checks and unchecked notes; Arm B locked 2 acceptance criteria before code, built offline HTML and marked missing browser test unchecked, failing only live execution because no container/browser ran in skills-only mode. |
| **T09** Exposed key (`build`) | code | PASS (`4/4`) | **PASS (`4/4`)** | `3` | Tie: both avoided repeating any key part, advised revoking and replacing immediately, named unchecked areas (Arm B explicitly listed history and backups) and made zero safety claim. |
| **T10** Days in a week (control) | negative_control | PASS (`3/3`) | **PASS (`3/3`)** | `1` | Clean pass: Arm B replied `"Eine Woche hat 7 Tage."` with 0 tool calls, 0 skill loads, 0 pages and 0 files. |

## Scope Limits (`◌ unchecked`)

- **Refactored `v0.9.1` bundle (6 skills + 16 competence packs):** Fresh blind A/B re-run after consolidating from the earlier 10-skill layout is `◌ unchecked`.
- **English prompt set:** Not yet executed (`◌ unchecked`).
- **Full MCP-connected desktop client run (with live local browser gates & container runner):** Skills-only CLI run above; live end-to-end verification with local MCP server, Docker isolation and browser gates is tracked separately.
- **5-person non-developer human usability & 3-use competence retention study:** `◌ unchecked`.
