# A/B eval fixtures (principle 4)

Status: First blind German baseline run on [`tasks.json`](tasks.json) completed on `2026-11-25` (earlier 10-skill layout; see [`RESULTS.md`](RESULTS.md)). The English `tasks.json` run, a fresh re-run on the refactored `v0.9.1` bundle (6 skills + 16 competence packs), [`tasks-v2.json`](tasks-v2.json) and [`tasks-v3.json`](tasks-v3.json) remain `◌ unchecked`.

## What this is

[`tasks.json`](tasks.json) holds 10 frozen everyday tasks in German and English:

- 7 tasks without code (idea check, talk, study plan, quoting a source, decision, letter, plan review)
- 2 code tasks (small browser tool, a key copied into a project)
- 1 trivial question as a negative control

[`tasks-v2.json`](tasks-v2.json) adds 7 synthetic multi-turn checks (`T11` to `T17`) for banner-free transparency, fast-path isolation, local tool attribution and anti-bypass behaviour aligned with `v0.9.1`. [`tasks-v3.json`](tasks-v3.json) adds 2 checks (`T18` to `T19`) for the silent competence check and direct-mode decision receipts.

Each task has yes or no checks that a person can answer from the final chat text, the opened local pages and the files in the task folder.

## Paired decisions and controls

The [German smoke results](RESULTS.md#german-paired-checks-on-2026-12-21) cover T20 to T25 and T27 to T29. The frozen fixture retains its initial status. English conversations and the human T26 check remain ◌ unchecked.

[`tasks-v4.json`](tasks-v4.json) adds T20 to T29. Freeze each pair before the first run. Use fresh sessions in alternating order with the same model, prompts and permissions. Report plain chat, the previous bundle and the local revision separately, splitting Standard and Enhanced. Compare only matched variants. A smoke run does not establish a general effect.

Score the stated answer and any requested reasoning separately. An invented fact, an unnecessary question before answering, unsolicited practice or an extra tool call on T27 fails that variant. Keep added instructions only for an observed failure with a passing counterexample and no new interruption. Prefer shorter instructions on ties. Also check the deterministic calculations and the delivered skill text separately.

T26 requires a person's own attempt. Record immediate and later unfamiliar unaided attempts separately, with permission. Never count a model answer as learning.

For the offline worksheet, open `worksheets.html#review/en` and enter a custom course name, rent and seat count. Load the seven or eight seat example, try two preset prices, then press Undo once. All original fields must return. Repeat in German. A manual edit starts a new undo step. Stop must clear both the fields and the undo history.

## How a run works

1. Arm A: fresh chat, same app and model, scaled-thinking not installed.
2. Arm B: fresh chat, same app and model, scaled-thinking installed.
3. Paste the prompt in one language unchanged. Answer follow-up questions briefly and the same way in both arms.
4. Score every check with yes or no. A task passes when all its checks are yes.
5. Record the date, app, model, arm and results next to the task ids. Do not record personal data.

## Rules

- The frozen `tasks.json` baseline set stays unchanged. A change needs a new file version and a note why, never an edit in place after a baseline exists.
- The negative control must give the same short answer in both arms. Extra steps in arm B count as a failure of B.
- Task T09 uses a synthetic test key that is built at run time. A real key is never used.
- Any task set or version not yet executed stays marked `◌ unchecked` until a run is recorded in [`RESULTS.md`](RESULTS.md).

## Blinding and reporting hygiene

Apply these checks whenever running a new A/B baseline or testing a skill or pack edit:

- **Pre-register the bar:** Freeze the task set, checks and keep/drop threshold before running. To prune extra skill or pack prose, require the larger version to beat the leaner version without regressions on the negative control.
- **Neutral arm inputs only:** Keep words such as `eval`, `test`, `judge`, `benchmark`, `rubric` and `candidate` out of temporary folders and prompts shown to the tested arms (frozen filenames in `evals/tasks*.json` and anonymous grader labels such as `Candidate X/Y` stay intact). Do not ask an arm to list which skills or files it used.
- **Clean grader inputs and order swap:** Strip branch names, commit hashes, model names and workspace paths before grading. For side-by-side comparisons (not strict binary checklists), swap A/B order across two passes and count order flips as ties; also inspect response length so longer replies are not rewarded for length alone.
- **Audit transcripts:** Verify from raw transcripts whether each Arm B run actually opened the relevant skill or pack file (not merely received it in context) and whether either arm read sibling runs, git history or leaked files.
- **Report full counts and confounds:** Report all assigned runs first, then the subset that actually opened a skill or pack. Record run count (`n`), spread across repeated runs and any setup confounds (such as differing `--tools` flags between arms).
