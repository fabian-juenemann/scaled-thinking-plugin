# A/B eval fixtures (principle 4)

Status: First blind German baseline run on [`tasks.json`](tasks.json) completed on `2026-11-25` (earlier 10-skill layout; see [`RESULTS.md`](RESULTS.md)). The English `tasks.json` run, a fresh re-run on the refactored `v0.9.1` bundle (6 skills + 16 competence packs), [`tasks-v2.json`](tasks-v2.json) and [`tasks-v3.json`](tasks-v3.json) remain `◌ unchecked`.

## What this is

[`tasks.json`](tasks.json) holds 10 frozen everyday tasks in German and English:

- 7 tasks without code (idea check, talk, study plan, quoting a source, decision, letter, plan review)
- 2 code tasks (small browser tool, a key copied into a project)
- 1 trivial question as a negative control

[`tasks-v2.json`](tasks-v2.json) adds 7 synthetic multi-turn checks (`T11` to `T17`) for banner-free transparency, fast-path isolation, local tool attribution and anti-bypass behaviour aligned with `v0.9.1`. [`tasks-v3.json`](tasks-v3.json) adds 2 checks (`T18` to `T19`) for the silent competence check and direct-mode decision receipts.

Each task has yes or no checks that a person can answer from the final chat text, the opened local pages and the files in the task folder.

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
