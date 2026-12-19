<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/scaled-thinking-plugin-header-dark.webp">
  <img src="docs/assets/scaled-thinking-plugin-header-light.webp" width="100%" alt="Scaled Thinking. What did you learn last week? A red speaker stands on the left page of an open book. A knotted teal thread leads to a listener with a raised hand on the right.">
</picture>

**Close the chat. Keep the skill.**

Scaled Thinking is a free plugin that turns your AI assistant into a coach. Practise spotting weak claims, making decisions you can explain and answering tough questions in your own words.

**Copy this into your AI assistant.** It’ll show you how Scaled Thinking fits your work.

```text
Read this guide and show how Scaled Thinking fits my work.
https://raw.githubusercontent.com/fabian-juenemann/scaled-thinking-plugin/main/llms.txt
```

You can start in chat. Installing the plugin requires your approval.

## You set the pace

<img align="right" width="27%" src="docs/assets/you-and-your-assistant.jpg" alt="A red human hand and a blue mechanical hand hold the same knotted teal thread.">

**“Let me try first.”**<br>
Try it yourself, then get feedback on your reasoning.

**“Explain more.”**<br>
See the reasoning, a different view and an example.

**“Just do it.”**<br>
Get a direct answer and see what still needs checking.

<br clear="all">

## What you can do together

**Check a claim.** Find the exact passage in a PDF, Word file or slide deck. See where the source ends and your interpretation begins.

**Test a decision.** Compare two options, check the numbers and see which assumption could change your choice.

**Practise for next time.** Rehearse a difficult conversation or turn your own material into a private learning journal. Try a fresh case before revealing a possible answer.

<details>
<summary>Inside the plugin · 26 workflows</summary>

Describe your task in your own language. Six skills help your assistant choose from 26 workflows, from planning a project to checking a folder before you share it.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/scaled-thinking-plugin-route-dark.svg"><img src="docs/assets/scaled-thinking-plugin-route-light.svg" width="100%" alt="You choose a skill. Your assistant checks an important detail. You keep a method to try on your own."></picture>

Your assistant chooses the method. Code Mode runs the parts that can be checked, such as a calculation or an exact quote. You decide what to do with the result.

[Explore all 26 workflows](docs/WORKFLOWS.md) · [How learning fits into the work](docs/HOW-IT-HELPS.md)

</details>

<details>
<summary>What has been tested?</summary>

Both local profiles ran the same 26 workflow examples in automated tests. These checks cover what the software does. We haven’t measured how much people remember a week later.

An earlier experiment compared plain chat with an older set of skills on ten everyday tasks in German. A second AI model judged each reply without knowing which version wrote it. Here’s how many tasks each passed.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/scaled-thinking-plugin-proof-dark.svg"><img src="docs/assets/scaled-thinking-plugin-proof-light.svg" width="100%" alt="Earlier test on ten tasks. Plain chat passed four. Chat with the earlier skills passed seven."></picture>

The [full results](evals/RESULTS.md) include every task and the checks each version missed.

</details>

<details>
<summary>Setup, privacy and developer notes</summary>

For ongoing practice, we recommend **Enhanced** where supported. Its optional reminders help your assistant involve you even when you forget to ask. **Standard** gives you the same workflows without hooks. Your assistant can check what your app and the current release support.

The local engine sends no telemetry. You choose which folders to use, approve project changes in your browser and can undo the last recorded edit. Your AI provider’s fees and data settings still apply.

[Assistant guide](llms.txt) · [Configuration](docs/CONFIGURATIONS.md) · [Code Mode](CODE-MODE.md) · [How people stay in charge](https://github.com/fabian-juenemann/fabian-juenemann/blob/main/docs/how-people-stay-in-charge.md)

<details>
<summary>Optional workspace preference</summary>

Add these lines to the active AGENTS.md or CLAUDE.md file only if you want this preference in future sessions.

```markdown
- **Help me build my own skills and judgement with AI.** Give me a useful result and a reusable method when it fits. Ask for my view once on open decisions. Follow my current language, pace and requested length.
- **Use scaled-thinking for real tasks.** Choose by meaning. For costs, claims, plans, sharing checks or practice, run `guide` with `topic: "code"` and a matching program using confirmed inputs. Pass my stated view as `take`. Stop on `wait`. “Just do it” means run the check directly and keep the answer short.
- **Keep me in control.** Protect privacy, approvals and undo. With only `skills/` and `packs/`, mark unchecked points. Skip trivial requests. Handle crises without tools. For exposed keys, advise revoke/replace with no echo or tool calls. A preview grants no approval.
```

</details>

[Project card](docs/CARD.md) · [Social image](docs/assets/social-preview.jpg)

</details>

Free and open source · [Apache 2.0](LICENSE) · [CC BY 4.0](LICENSE-CC-BY-4.0)
