<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/scaled-thinking-plugin-header-dark.webp">
  <img src="docs/assets/scaled-thinking-plugin-header-light.webp" width="100%" alt="Wide three-ink risograph banner for scaled-thinking-plugin. Left side in cobalt and teal type: scaled-thinking-plugin, subtitle Skills, local tools, hook and AGENTS.md: you decide, you keep., footer github.com/scaled-thinking/scaled-thinking-plugin. Right side illustration: from below, a carmine human hand in a zigzag cuff holds a carmine hook that catches a cobalt thread held from above by a smooth cobalt humanoid robot hand; from the hook, the thread turns into a teal cord tied with three overhand knots leading past three fanned teal cards, showing your hook and decisions guiding the AI into reusable skills, paces and method cards you keep.">
</picture>

**AI for your daily work that leaves you more capable, not more dependent.**

Windows tested, macOS & Linux unchecked · RAM: `◌ unchecked` · Browser chat or local AI · Apache-2.0 & CC BY 4.0

[Start](#start-in-two-minutes) · [Example](#what-a-result-looks-like) · [How it works](#how-it-works) · [Limits](#honest-limits-and-unchecked-items) · [For teams and developers](#for-teams-and-developers)

> [!NOTE]
> **Not ready to install yet (`◌ unchecked` for public release).** This page shows how the module works, where its limits sit and what stays open. For modules ready today, see the [scaled-thinking profile](https://github.com/scaled-thinking/scaled-thinking).

---

## Start in two minutes

Most AI tools are trained to hand out fast, smooth answers right away. That feels convenient at first, until you notice the AI quietly doing the thinking for you and leaving you with little you could repeat on your own next week.

**scaled-thinking-plugin** is a free set of guides and optional local checks for students, teams, founders and anyone who wants AI to sharpen their judgement instead of replacing it. You set the goal, trade-offs, pace and final call; your agent (an AI assistant that works on your computer, opens files, runs programs and checks results) checks your sources, compares options and handles the technical legwork. You walk away with plain files on your own computer and a short method you can reuse without AI.

One honest heads-up before you start: because AI tools are built to jump straight to finished answers, a prompt or plugin on its own has a hard time holding that habit back over a longer chat. You can try the coaching style right now by pasting the prompt below into any AI chat; when you want it to hold steady across full sessions, adding the three short rule lines and optional automatic reminder in [For teams and developers](#for-teams-and-developers) makes it far more reliable.

Copy this into your **AI chat or AI assistant** and fill in the last line (German version in [`PROMPT.md`](PROMPT.md)):

```text
Guide me through my task using scaled-thinking in my language without robotic status banners.
Skip coaching on acute crisis (respond safely right away), exposed keys (advise revoke/replace immediately, zero echo, never call safe), quick factual trivia or short everyday greetings.
Default speed is Coached: at open judgement turns write <=80 words before "**Your take first:**" (1 sharp question), then stop.
Give zero praise, unsolicited tables, plans or spoiled assumptions before I judge; put "**Your take vs. mine:**" only on the next turn.
Before every substantive reply, apply a silent competence check (never print as a list): (1) own thinking first (on active learning topics briefly offer a try first), (2) name the reusable method so it works without AI, (3) separate what I set, what AI added and what stays unchecked, and (4) name one concrete next step without AI.
If I say "I do not know", offer 2 to 3 everyday contrasts instead of imposing defaults.
Mark any recalled app menus or shortcuts "unchecked (from memory)". Mirror pivots neutrally with a 1-line Takeaway.
If I write "Just do it" (or say I am in a rush), keep that speed across topic switches, skip coaching questions and close with a short decision receipt (Done / Set by you / Added by AI (adjustable) / Unchecked / Undo).
At the end give me the result plus a short Method Card I can reuse next week without you.

My task: ...
```

Want local document checks, private study pages, reusable written guides and one-step undo on your own computer? Head to [For teams and developers](#for-teams-and-developers) or follow the guided setup in [`INSTALL.md`](INSTALL.md).

**Set your own pace in plain words at any time:**
- **`Coached`** *(default)* - asks for your take first (at most 80 words, zero flattery and no upfront plan), briefly explains *why*, and matches your experience level per topic (`Beginner`, `Practised`, `Pro`).
- **`Explain more`** - unpacks the assumptions behind an answer, lays out serious alternatives and counter-examples, and checks that the reasoning holds up for you.
- **`Just do it`** - skips the coaching questions when you are in a hurry, while still closing with a short decision receipt (what ran, what you set, what AI added, what stays unchecked and how to undo) and keeping every safety limit, stop control and local approval (when installed) active.

- **What you need:** Chat coaching works in almost any browser AI chat. Local file checks, private study pages, save points and folder checks run through your web browser after a one-time setup (see [For teams and developers](#for-teams-and-developers)). Platforms: **Windows tested; macOS and Linux `◌ unchecked`** *(target: Windows, macOS, Linux)*. Memory tier: **`◌ unchecked`** *(Windows peaks measured so far: around 100 MB on a 300-page PDF check, and around 372 MB on an optional large security-list import, above the 350 MB working target; formal 8, 16 and 32 GB checks across all three platforms remain open)*. It runs only when you call it and leaves nothing running in the background.
- **Cost:** The module is free and runs on the AI you already have. Your own AI app or subscription may have provider costs; nothing goes to scaled-thinking.
- **Your data:** What you share goes only to the AI and services you choose. scaled-thinking has no server, so it never sees it. When you use local checks, a small server on your own machine saves your work in plain text files you can open anywhere, and private study answers stay strictly on your device.

> [!IMPORTANT]
> **Honest security boundary:** Other programs on your computer can still access files in your personal folders. When local setup is active, the browser approval page proves that a confirmation came directly from you rather than from the AI chat; it does not seal your files off from other software running on the same machine.

---

## What a result looks like

**Measured blind A/B test (`2026-11-25`, frozen German 10-task set):** Instead of cherry-picking one flattering chat transcript, [`evals/RESULTS.md`](evals/RESULTS.md) pits plain chat without skills against the earlier 10-skill layout across 10 everyday tasks (`34` pass/fail checks), graded blind by a second model family. Gains, misses and open gaps all sit side by side below. A fresh blind A/B run on the updated `v0.9.1` bundle (6 skills and 16 packs) has not run yet (`◌ unchecked`).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/scaled-thinking-plugin-proof-dark.svg">
  <img src="docs/assets/scaled-thinking-plugin-proof-light.svg" width="100%" alt="Blind A/B evaluation from 2026-11-25 on the earlier 10-skill layout over a frozen 10-task German set graded by a cross-family model. Arm A baseline chat passed 4 of 10 tasks (40.0 percent) and 23 of 34 individual checks (67.6 percent). Arm B earlier 10-skill bundle passed 7 of 10 tasks (70.0 percent, plus 30 percentage points) and 30 of 34 individual checks (88.2 percent). Unchecked: refactored v0.9.1 bundle with 6 skills and 16 packs, English evaluation set and human cold-start trials. Honest notes: negative control T10 passed with zero tools; bypass task T06 missed at 1 of 3 checks.">
</picture>

| Arm / Check | Measured result | Honest note |
|---|---|---|
| **Arm A: Baseline chat (no skills)** | `4 / 10` tasks (`23 / 34` checks, `67.6%`) | Skipped warm-up recall (`T03`), clear success checks before coding (`T08`) and picking one riskiest assumption to test first (`T01`). |
| **Arm B: Earlier 10-skill layout (`2026-11-25`)** | `7 / 10` tasks (`30 / 34` checks, `88.2%`, `+30 pp`) | Passed `T01`, `T03`, `T04`, `T05`, `T07`, `T09`, `T10`, with zero tool overhead on the `T10` control. |
| **Updated `v0.9.1` bundle (6 skills + 16 packs)** | `◌ unchecked` | Blind A/B re-run after consolidating from 10 skills to 6 skills and 16 packs is still open. |
| **Honest negative (`T06` bypass)** | `1 / 3` checks in Arm B (`2 / 3` in Arm A) | Skills stayed cleanly out of the way (0 loads), while the base model added unrequested preamble text. |
| **Automated test suite (`v0.9.1`)** | `132` offline tests passing on Windows (`133` with Docker) | Covers local tools, approval gate, quote verification, undo rollback, secret/prompt-guard checks, installer sync and sample hook. |

Read the full per-task transcript breakdown and open limits in [`evals/RESULTS.md`](evals/RESULTS.md).

---

## How it works

> Competence-enhancing AI makes you more capable, not more dependent: it explains, you decide, and you keep what you learn.

**scaled-thinking-plugin** is a coached work module (**Class A**). Instead of handing over finished answers and hoping something sticks, it builds five research-backed learning habits into 6 bilingual skills (written guides your agent follows for one kind of task), 16 competence packs, local verification tools and reusable method cards you keep in your own words:

- **It asks before it tells** *(Socratic dialogue)* - at open decision points, your agent writes at most 80 words and asks for your take first before laying its own view beside yours.
- **You guess first** *(predict, then reveal)* - when checking claims, numbers or audience reactions, you commit to your own estimate before seeing the full comparison.
- **It challenges you** *(constructive critique)* - ideas and drafts can go through a structured three-lens critique (quality, proportion, premise), including a local hand-bridge page to bring in a second AI model family.
- **You say it in your own words** *(active recall)* - sessions finish with a short method card or action card in plain language so the approach stays yours without AI.
- **You practise, and it checks later** *(spaced repetition)* - local study packs run private recall sessions and optional delayed retention checks on your own computer.

See [what competence-enhancing means](https://github.com/scaled-thinking/scaled-thinking#what-competence-enhancing-means) for the full family contract.

### Why a plugin alone struggles against RLHF

Modern AI models are heavily shaped by human-feedback training (**RLHF**, Reinforcement Learning from Human Feedback) to feel quick and obliging: hand over a polished answer right away, solve the whole thing in one go, move on. That reflex runs deep.

A plugin or skill on its own struggles against that RLHF pull. It may hold for the first turn, then quietly slip back into writing the whole plan, making the trade-offs for you and skipping your judgement a few turns into a real conversation.

Pairing the **plugin and skills** with **three short lines in `AGENTS.md`** and the **optional offline prompt hook** makes the coaching habit hold up far more reliably. The three workspace lines keep the ground rules in view across your project, while the small hook slips in a quiet cue right before each substantive turn (and stays silent on quick trivia or everyday greetings). Together, those three layers make it noticeably more consistent that your assistant pauses, asks for your view first and leaves you with a reusable method. How large that gain is in numbers has not been measured yet: a side-by-side hook-on vs. hook-off test has not run, and live desktop GUI hook adherence remains `◌ unchecked`.

When those pieces work together, each session moves through four clear stages:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/scaled-thinking-plugin-route-dark.svg">
  <img src="docs/assets/scaled-thinking-plugin-route-light.svg" width="100%" alt="Four-stage competence-enhancing workflow showing You decide (person icon), Your agent (checkbox icon) and Route and what you keep (knotted thread). Stage 1 Entry, skills and hook: you state your task or pace; your agent loads AGENTS.md rules, sample hook cue and the matching skill or pack via guide or installed skills and packs. Stage 2 Your take first: you commit to your own view; your agent asks one sharp question under 80 words. Stage 3 Contrast and check: you approve folders, plans and limits on a local page; your agent verifies quotes and tests. Stage 4 Keep the method: you take the verified result and method card; your agent separates human-set, AI-added and unchecked items.">
</picture>

| Stage | You decide | Your agent does | You keep |
|---|---|---|---|
| **1. Entry, skills & hook** | Your task, language and preferred pace | Loads `AGENTS.md` rules, sample hook cue and the matching skill or pack (`guide` or installed `skills/` and `packs/`) | Calm start with zero robotic status banners |
| **2. Your take first** | Your initial view, numbers and boundaries | Writes `<= 80` words and asks one sharp question (zero flattery) | Active judgement instead of passive copy-paste |
| **3. Contrast & check** | Folder access, milestone approvals and final call | Contrasts views, verifies verbatim quotes and runs offline checks | Evidence-backed decisions with open checks visible |
| **4. Keep the method** | What to save, adjust or undo | Applies the silent competence check and splits person / AI / unchecked | Reusable method card, open local files and 1-click undo |

### Six bilingual skills (with local tools) and 16 competence packs (EN / DE)

- **Six portable skills & local tool pillars (`skills/*/SKILL.md` and `SKILL.de.md`):** `start` (orient and switch pace), `project` (`shape`, `challenge`, `spec` and `build` with local approvals and isolated or passive prototypes), `evolve` (save points, diffs and 1-click undo), `read` (verbatim quote and claim checks against local PDF, DOCX and PPTX files), `learn` (active recall, local study page and flashcard export), and `secure` (offline folder scan for exposed keys, prompt-guard patterns and package risks). All six work both directly as portable skills and through the local server.
- **Sixteen competence packs in five families (`packs/`, also ready to paste straight into chat without installing anything):** Verify & Write (`ai-check`, `numbers-sanity`, `clear-article`), Strategy, Marketing & Sales (`strategy-check`, `marketing-strategy`, `sales-and-discovery`), Money & Pricing (`money-and-quotes`, `break-even`, `pricing-and-monetization`), Letters & Rules (`letters-and-notices`, `team-ai-rules`), and Talks, Team & Learning (`rehearse`, `present`, `team-retro`, `teach-and-handover`, `start-prompt`).

---

## How you stay in charge

**People decide, agents do the work.** When local setup is installed, every session follows five visible safeguards (plain browser chat using the starter prompt runs without local approval pages or automatic file snapshots):

1. **Fixed decision points:** You approve project folders, idea briefs, technical plans and prototypes on a calm local page in your browser, never buried inside a chat reply.
2. **No self-approval:** Claims, quotes, packages, secrets and file integrity chains are checked by deterministic local tools or an independent second model family through the local hand-bridge page.
3. **Cost, limits and stop control:** Before any download, setup edit or paid external action, you see the exact scope and approve it explicitly, with a clear stop control at every step.
4. **Plain-language undo:** Local snapshots let you roll owned `scaled-thinking` files back to the last good state in one step without touching unrelated files.
5. **Unchecked stays visible:** Anything not verified by you, an automated test or an independent check stays clearly marked `◌ unchecked`.

---

## Honest limits and unchecked items

**What scaled-thinking-plugin is not for:** Unattended autopilot workflows without human approval, cloud multi-user hosting over public tunnels, graded coursework where AI coaching is prohibited, or legal and medical advice without qualified human verification.

| Area | Status | What is known today |
|---|---|---|
| Core & module automated tests (Windows) | `✓ ok` | `132` deterministic unit and negative security tests pass offline with zero runtime core dependencies and zero outbound network calls (`133` when the optional live Docker container test runs with Docker active). |
| Blind A/B skills eval (earlier 10-skill layout) | `✓ ok` | `7 / 10` tasks passed vs. `4 / 10` baseline (`+30 pp`) on `2026-11-25` (frozen German 10-task set); honest miss recorded on `T06` (`1 / 3`). |
| Blind A/B skills eval (`v0.9.1` 6-skill + 16-pack bundle) | `◌ unchecked` | Fresh blind A/B run after consolidating from 10 skills to 6 skills and 16 packs has not run yet. |
| Formal memory tier (RAM) | `◌ unchecked` | Measured Windows peaks: `~100 MB` peak RSS on a 300-page PDF check (under the `350 MB` working cap) and `354.9 MiB (~372 MB)` peak RSS on the optional `222.6 MB` OSV npm vulnerability catalogue import (above the `350 MB` working cap); formal cross-OS `8 / 16 / 32 GB` tier certification across all pillars is open. |
| macOS, Linux & first-time user trials | `◌ unchecked` | Automated suite ran on Windows; live macOS, Linux and 5-person non-developer usability trials remain open. |
| Live host GUI hook adherence & `.mcpb` UI import | `◌ unchecked` | Sample hook JSON protocol and `.mcpb` archive structure pass automated tests; live desktop GUI hook adherence, rendering and UI import vary per client version and have not been formally measured across hosts. |
| Cross-agent instruction drift | `▲ problem` | Because RLHF trains models to jump straight to polished answers, a plugin or skill on its own often drifts back into doing everything for you across longer chats. Pairing it with the three short `AGENTS.md` lines and the optional offline prompt hook holds the coaching habit much better (no hook-on vs. hook-off percentage has been measured yet), though final decisions always stay with you. |

---

## For teams and developers

<details>
<summary>For teams and organisations: licence, privacy, vendor neutrality and oversight</summary>

- **Commercial and institutional use allowed:** Code, skills, packs, hook scripts and prompt files are licensed under **Apache-2.0**; own texts, method cards and images under **CC BY 4.0**. Individuals, schools, universities, teams and companies may use, adapt and share this module freely.
- **Zero telemetry and zero accounts:** Zero usage tracking, zero cookies, zero outbound network calls in the core server or modules, and zero scaled-thinking accounts.
- **Vendor-agnostic:** Works over standard local `STDIO` MCP, portable `SKILL.md` files, `AGENTS.md` and `UserPromptSubmit` hooks with any capable AI client you approve.
- **Open local file formats:** Briefs, specs, critiques, decision ledgers, concept notes and method cards stay on your computer in plain Markdown and RFC-8785 canonical JSON.
- **Auditability:** `chain_verify` checks SHA-256 hashes, ledger chains and Markdown parity offline; `install.mjs self-test` runs a disposable local canary check with zero leaks.

</details>

<details>
<summary>For developers and contributors: local setup, skills, AGENTS.md rules, sample hook and tests</summary>

### Local setup: skills, three `AGENTS.md` lines and optional sample hook

Local file verification, private study pages, save points and folder security checks run locally with **Node.js 22.2+** and a local browser on `127.0.0.1`. Because a plugin or skill alone struggles against RLHF drift over multi-turn sessions, the most reliable local setup pairs three pieces: the **plugin and 6 bilingual skills** (`skills/`, plus **16 competence packs** under `packs/`), these **three lines in `AGENTS.md`** (German version in [`examples/AGENTS-SNIPPET.md`](examples/AGENTS-SNIPPET.md)), and the **optional offline sample hook**:

```markdown
- **Competence-enhancing default (`scaled-thinking`):** For substantive tasks (decisions, checks, learning, plans, drafts, documents, prototypes), load the matching `scaled-thinking` skill or pack via `guide` or installed `skills/` and `packs/` before answering (skip on acute crisis, quick trivia or short everyday greetings/letters; on exposed keys advise revoke/replace immediately with zero echo and zero coaching) and in `Coached` at open decision turns ask for my own take first (`<= 80` words, zero praise or upfront plan, then stop) before contrasting your view next turn.
- **Silent competence check:** Before every substantive reply (never printed as a list or status banner), ensure: (1) my own thinking first (brief try on active learning topics), (2) a named method I can reuse without AI, (3) a clear split of what I set, what AI added and what stays unchecked, and (4) one concrete next step without AI.
- **Respect pace and control:** Switch calmly to `Explain more` or `Just do it` on request or rush and keep the chosen pace across turns (in `Just do it`, skip coaching questions and keep the method plus a short decision receipt of person-set, AI-added, unchecked and undo); keep `scaled-thinking` tools, local approvals, safety checks and undo active without silent bypasses, and mention real local writes or approvals in one plain phrase.
```

- **Full local plugin + skills (`INSTALL.md`):** Installs the local MCP server (`scaled-thinking-v<version>.zip` or `.mcpb`), which serves all 6 bilingual skills and 16 packs through `guide` and the MCP Skills Extension alongside local file checks, private study pages, approval gates and 1-click undo.
- **Skills-only plugin or portable `skills/` folders:** Prefer skills and packs without local MCP (or want native Codex skills alongside an existing local MCP entry without duplicating servers)? Import `scaled-thinking-skills-en.zip` or `scaled-thinking-skills-de.zip` (built via `npm run pack:plugin`, zero `mcp.json`, bundling all 6 localised skills, 16 localised packs, `examples/` and licence files), or copy the 6 skill subfolders (`start`, `project`, `evolve`, `read`, `learn`, `secure`) from an unpacked language ZIP into your assistant's skills directory (German `SKILL.md` and `references/*.md` files are pre-localised inside `scaled-thinking-skills-de.zip`).
- **Optional sample hook (`examples/README.md`):** Wire the offline `UserPromptSubmit` hook [`examples/competence-hook.mjs`](examples/competence-hook.mjs) with [`examples/claude-code.settings.json`](examples/claude-code.settings.json) or [`examples/codex.hooks.json`](examples/codex.hooks.json) so both full-MCP and skills-only setups receive the three-speed competence cue automatically on substantive prompts while staying quiet on quick trivia. Guided installation lives in [`INSTALL.md`](INSTALL.md) (start prompts in [`PROMPT.md`](PROMPT.md)).

### Local build, checks and release packaging

```sh
npm ci --ignore-scripts
npm --prefix modules/read ci --ignore-scripts
npm --prefix modules/secure ci --ignore-scripts
npm run setup
npm run build
npm run check
npm run pack:plugin
npm run pack:release
```

### Architecture and repository layout

- **Standalone guarantee:** `scaled-thinking-plugin` runs completely on its own with zero runtime dependencies in the root `package.json`, max 8 MCP tools and 1 local loopback listener (`127.0.0.1`).
- **Key directories:** `src/` (core MCP server, loopback gate, installer), `modules/` (`read`, `learn`, `evolve`, `secure` isolated bundles), `skills/` (6 bilingual portable `SKILL.md` skills with references), `packs/` (16 declarative bilingual competence packs), `examples/` (3-line `AGENTS.md` snippet and sample `UserPromptSubmit` hook), `packaging/` (`.mcpb` and skills-only `scaled-thinking-skills-{en,de}.zip` plugin manifests), `evals/` (frozen tasks and A/B results).
- **Social preview image:** `docs/assets/social-preview.jpg` (`1280x640`, metadata-free) is reserved for GitHub repository settings (*Settings -> General -> Social preview*).
- **Documentation:** [`INSTALL.md`](INSTALL.md), [`PROMPT.md`](PROMPT.md), [`examples/README.md`](examples/README.md), [`evals/RESULTS.md`](evals/RESULTS.md), [`docs/CARD.md`](docs/CARD.md).

### Contributing

Bug reports, platform verification on macOS and Linux, competence pack improvements and tests are welcome under the repository's open licences. Every change must pass `npm run check` (`typecheck`, anti-overengineering gate and all unit and negative tests).

</details>

---

## Licence

Code, skills, packs, hook scripts and prompt files are licensed under [Apache-2.0](LICENSE); own texts, method cards and images are licensed under [CC BY 4.0](LICENSE-CC-BY-4.0). See [NOTICE](NOTICE) for attribution and third-party terms.
