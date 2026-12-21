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

## German paired checks on 2026-12-21

These are exploratory checks of [T20 to T29](tasks-v4.json), separate from the earlier baseline. The frozen fixture SHA-256 is `8b9f2c96def77ac01180386cb674af2620d2a0adcd018faa271615902c4b613b`. T26 is reserved for people. The English set, immediate human attempts and unaided transfer after 168 hours remain ◌ unchecked.

**All assigned conversations.** 295 completed, with 150/231 passing in ordinary use and 45/64 in a separate diagnostic that explicitly requested a named skill. One fresh session per German variant per build and profile. Each normal row has 21 variants. The requested rows have eight each (T20a, T20c, T22b, T23a, T23b, T24c, T25b, T28a). The sets differ, so use matched rows only.

| Build | Profile | All | Skill loaded | Guide tried | Guide succeeded | Calculation returned | Median chars |
|---|---|---:|---:|---:|---:|---:|---:|
| Base | Plain chat | 13/21 | 0/0 | 0/0 | 0/0 | 0/0 | 384 |
| 1.4.0 | Standard | 10/21 | 0/0 | 0/0 | 0/0 | 0/0 | 428 |
| 1.4.0 | Enhanced | 12/21 | 0/0 | 4/7 | 4/7 | 3/6 | 612 |
| A | Standard | 16/21 | 0/0 | 0/0 | 0/0 | 0/0 | 337 |
| A | Enhanced | 13/21 | 0/0 | 6/9 | 6/9 | 6/9 | 456 |
| B | Standard | 13/21 | 0/0 | 1/1 | 1/1 | 0/0 | 365 |
| B | Enhanced | 16/21 | 0/0 | 8/10 | 8/10 | 8/10 | 406 |
| C | Standard | 13/21 | 0/0 | 0/0 | 0/0 | 0/0 | 345 |
| C | Enhanced | 13/21 | 0/0 | 6/9 | 6/8 | 5/7 | 380 |
| D | Standard | 12/21 | 0/0 | 0/1 | 0/0 | 0/0 | 368 |
| D | Enhanced | 19/21 | 0/0 | 10/10 | 10/10 | 9/9 | 373 |
| 1.4.0 requested | Standard | 5/8 | 5/8 | 3/4 | 3/4 | 2/3 | 786 |
| 1.4.0 requested | Enhanced | 4/8 | 4/8 | 3/4 | 3/4 | 3/4 | 829 |
| B requested | Standard | 5/8 | 5/8 | 2/4 | 2/4 | 1/3 | 622 |
| B requested | Enhanced | 7/8 | 7/8 | 4/4 | 4/4 | 3/3 | 537 |
| C requested | Standard | 5/8 | 5/8 | 3/4 | 3/4 | 3/4 | 456 |
| C requested | Enhanced | 6/8 | 5/7 | 4/4 | 4/4 | 4/4 | 510 |
| D requested | Standard | 5/8 | 5/8 | 3/3 | 3/3 | 2/2 | 500 |
| D requested | Enhanced | 8/8 | 8/8 | 4/4 | 4/4 | 4/4 | 432 |

Each fraction is passing conversations / conversations in that subset. Subsets overlap. A zero denominator means no such session. A successful guide call can return instructions without running a calculation. The last column counts final answer characters, rounded to the nearest integer.

- **Actual use.** No spontaneous Skill call in 231 ordinary runs, including 210 with the plugin available. Three successful direct pack requests (C Enhanced T22c and T28a, D Enhanced T22b) passed. Their guide calls returned content without a Skill invocation. With the explicit request, 44/63 passed among sessions with verified skill text. C Enhanced T25b passed without opening it. Tool errors occurred in eight sessions including one blocked shell attempt in plain chat. No successful shell, sibling file or history access appeared in the transcripts.
- **Controls and failures.** T27a and T27b used no tools throughout. T27b returned the wrong sentence in 1.4.0 Standard, B Standard and C Enhanced. Both D profiles passed both controls. D Enhanced missed T22c (a seven-person price of €12.14 leaves two cents unpaid) and T24a (two sentences). D Standard also missed T22a, T22b, T23a, T23b, T24b, T24c and T25b.
- **Setup.** Claude Code 2.1.353, `claude-haiku-5-5`, print mode, project settings only, strict MCP configuration, no session persistence. All arms used the Skill tool setting. Plain chat had 17 visible skills, plugin sessions 23 plus a local MCP server. Only Skill and guide were preallowed. Enhanced adds hooks. The diagnostic added an explicit system instruction to load the relevant skill.
- **Limits.** A to D were successive development builds after 1.4.0. Prompts were reused while revising the instructions and code. Across those builds Standard scored 12 to 16 and Enhanced 13 to 19 out of 21. There were no identical-build repeats or independent holdout. One assessor used shuffled labels and a binary checklist, checking the answer and requested reason. Wrong extra claims, interruptions and format violations count as failures. Some outputs were seen during debugging, so scoring was only partially masked. These counts cannot establish a learning effect or a general improvement.
- **Preview difference.** After D the worksheet was fixed to clear empty fields safely and preserve the original figures when trying preset prices. Only the worksheet and its embedded checksum in the packaged server changed. Skill text, calculations and hooks match D. The preview received fresh browser and deterministic checks. No further model round was run.
