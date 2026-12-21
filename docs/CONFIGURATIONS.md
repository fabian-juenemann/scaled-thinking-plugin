# scaled-thinking | Standard and Enhanced

Choose one local plugin. Both use the same six task skills, 26 workflows and eight local tools. Your assistant can choose a workflow by meaning and answer in your language. You can ask for a direct answer, more explanation or a chance to try first.

**For ongoing practice, we recommend Enhanced** when your client supports its hooks and you want to enable them. The reminders help your assistant remember to give you a turn on real tasks. Standard offers the same workflows if you prefer to call on them yourself. Chat coaching is also available without local setup.

| | Standard | Enhanced |
|---|---|---|
| Task skills and Code Mode | Included | Included |
| Local source maps and interactive learning journals | Included | Included |
| Private worksheets, local approvals and undo | Included | Included |
| Extra workspace instructions | None required | Optional three-line preference |
| Local hooks | None | Prompt guidance, result comparison and an optional retry |

## Set up one local profile

Download the [Enhanced or Standard ZIP](https://github.com/fabian-juenemann/scaled-thinking-plugin/releases/tag/v1.5.0) and verify it against the release checksums. Choose Enhanced for optional reminders or Standard for the same workflows without hooks. Your client must support local plugins and a Node.js server. Use Node.js 22.19 or later. Enable the plugin in a fresh session. The client must allow the read-only `guide` tool. Keep write approvals enabled. Install only one copy of the server named `scaled-thinking`. Check for an older manual entry if `guide` rejects the `code` topic.

For a temporary [Claude Code session](https://code.claude.com/docs/en/cli-reference), pass the path to one local archive. These examples assume the ZIP is in the `dist` folder. Adjust the path to match your download.

```sh
claude --plugin-dir ./dist/scaled-thinking-standard-v1.5.0.zip
claude --plugin-dir ./dist/scaled-thinking-enhanced-v1.5.0.zip
```

For Codex CLI, extract one ZIP into its own empty folder and keep it there. The folder includes a [local marketplace](https://developers.openai.com/plugins/build/plugins) containing just this plugin. To install it, open a terminal in the extracted folder alongside `plugin.json` and run both commands.

```sh
codex plugin marketplace add .
codex plugin add scaled-thinking@scaled-thinking-local
```

Start a fresh session. The commands register a local source and install a plugin in your Codex profile. They leave workspace instructions and hook trust unchanged. A server-only setup exposes tools without activating native skills. Check that the installed plugin and the running server report the same version.

### Check the first result

Try asking, “My room costs €72, tickets are €18 and materials cost €6 per person. How many tickets pay for the room?” Six people cover the cost. Ask what changes if rent rises to €98 and there are eight seats. Nine people would be needed. The shortfall at capacity is €2. Check the tool history for a `guide` call with `topic: "code"` and an executed `pack:break-even` program. A correct answer alone does not establish tool use.

## Practise a decision using your own material

Ask for a source map, a journal, both, or an update. For example, “Use our opening log and survey to help me judge which day to keep. Let me try first. Show me which evidence would change my mind.”

Choose the originals and a separate notes folder. The assistant checks passages and identifies gaps. Open the saved HTML file offline. The explanation, a possible answer and a changed case each open separately. The evidence link jumps to the exact passage and its limit. You can save your own notes separately. Remembering the last question is optional.

To continue, ask for the journal by name or ask which journals are in the approved folder. Supply only the documents to compare. The assistant can save a new revision and tell you which judgements need another look. Previous files remain in place. Keep the files private because they contain excerpts and possible answers.

## Choose Enhanced for local guidance

Enhanced is for people who want to strengthen their own judgement while using AI. In a compatible local client, inspect the three hooks in `hooks/hooks.json` and their script before trusting them. In Codex, open `/hooks` and look for UserPromptSubmit, PostToolUse and Stop from this plugin. Review the exact commands before you trust them. An installation alone leaves them untrusted. The client must support plugin hooks. The plugin never edits workspace instructions or enables hooks on the person's behalf.

To make this a standing preference, copy the three lines from `AGENTS-SNIPPET.md` into the workspace instructions you use. Codex reads `AGENTS.md`. In Claude Code, use the active `CLAUDE.md` or import `@AGENTS.md` there once. Omit the older example prompt hook when using Enhanced to avoid duplicate reminders.

1. **Before a prompt**, a short cue reminds the assistant to use relevant confirmed facts, respect pace and pause for the person. A currency amount can bring up the field names for three cost workflows. Other reminders include brief examples for quotation checks, scan coverage and practice. These examples come from Code Mode. The hook passes no amounts and the assistant still chooses the task. This filter can miss requests or give an unnecessary reminder.
2. **After a program call**, the hook recalculates the preview in memory with the same local engine. It distinguishes a matching result, an intentional pause and an unconfirmed response. Looking up the directory, searching and reading a description cannot confirm a calculation. The check cannot verify user facts, the model's choice of task or the final wording.
3. **For one explicit check**, start a message with `[check]`. If the client reports no matching program or valid pause before the turn ends, the stop hook requests one corrective pass. It can ask for missing information or explain a limitation. Normal turns never trigger this retry. A missing hook event, disabled hook or unsupported client can prevent verification.

The hooks never send data over the network. The script processes prompt and tool events in memory. Only `[check]` needs a small pending marker in the client's private plugin data directory. It contains an opaque turn identifier and a 30-minute expiry. The next prompt, a confirmed response, a pause or the stop event clears it. An interrupted session can leave an expired marker on disk. No prompt, user answer or tool payload is saved by the hooks. The AI client has its own data settings. For private work, keep sensitive answers on the device.

## Interpret the result

- Use capacity only for a stated limit. Eight registrations and five payments tell you about demand and cash received. They leave the room limit unknown. The break-even workflow can calculate the threshold without that limit.
- A receipt labels the source of each input. A field marked `unspecified` has no source label. The program still received the value. Pass `origins` for known sources and keep raw private values out of the receipt.
- If the person has already given a view on a decision, pass it as `take`. Ask once when the view is missing. Respect a request for one line, one question or a single hint.

To switch versions in Claude Code, start a new session with the desired archive. In Codex CLI, use `codex plugin remove scaled-thinking@scaled-thinking-local` and then `codex plugin marketplace remove scaled-thinking-local` if you installed from the local source above. Install the other ZIP from its own folder. Remove only the preference lines you chose to add. Existing projects and approvals are independent of this choice.

## Packaging and boundaries

Build the checkout with `npm run build`, run `npm run check` and then `npm run pack:profiles`. The two plugin ZIPs in `dist` share a plugin identity and differ only by the optional hook files, the hook path in the OpenAI manifest extension and the preference snippet. Use the separate desktop installer for an existing launcher-based installation. Both profiles run locally. Building the archives leaves them on your computer.

The remote kit generates a separate read-only Standard client for public or anonymised inputs once a real URL is available. Web installation cannot deploy a local script. [OpenAI's submission rules](https://developers.openai.com/plugins/deploy/submission) exclude lifecycle hooks from public directory uploads. See [Codex hooks](https://learn.chatgpt.com/docs/hooks), [Claude Code hooks](https://code.claude.com/docs/en/hooks) and [Claude Code project instructions](https://code.claude.com/docs/en/memory).
