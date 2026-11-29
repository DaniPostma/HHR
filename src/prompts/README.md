# src/prompts

Prompt files bundled with the hhr CLI.

## `sys-prompt.md` — the main system prompt

This is the **base system prompt** sent to the model every turn. It is a
template: the static wording lives here, and `runTurnCore()` in
`src/agent.js` fills the `{{PLACEHOLDER}}` slots at runtime.

```
src/agent.js  ──loadMainSystemPromptTemplate()──▶  src/prompts/sys-prompt.md
              ──fillMainSystemPromptTemplate()──▶  final system message
```

Edit only the prose here to change normal agent behaviour; you do not need to
touch `agent.js` unless you add or rename a placeholder.

### Placeholders

| Placeholder            | Filled from                                                           |
| ---------------------- | --------------------------------------------------------------------- |
| `{{IDENTITY}}`         | Default hhr identity, or the `offense` persona identity.              |
| `{{MODE_BLOCKS}}`      | Plan/recon, code-review/security, and architect mode paragraphs.      |
| `{{HORIZON}}`          | `reasoning/hyper-horizon` directive (empty when unavailable).         |
| `{{REPO_SNAPSHOT}}`    | `grounding.buildRepoSnapshot()` — live tree/git/commands snapshot.    |
| `{{INJECTED_CONTEXT}}` | `AGENTS.md`/`CLAUDE.md`/`.hhr/rules.md`, subagent note, skill catalog, and the optional custom profile. |

Notes:

- `systemPromptOverride` (e.g. headless `--system-prompt`) still replaces the
  entire prompt and bypasses this template.
- `{{REPO_SNAPSHOT}}` and the injected context can be empty; leftover blank
  lines are harmless.
- If this file is missing, `agent.js` falls back to a short inline template.

## `installer-shell.md`

System prompt for the one-time shell-integration installer
(`cli/cmd-setup-shell.js`), loaded the same way.

## Not the same as `gui/sys_prompts/`

`gui/sys_prompts/*.md` (loaded by `prompts/sys-prompt-loader.js`) are
**optional, user-selectable custom profiles** appended after the base prompt.
They are separate from `sys-prompt.md`, which is always active.

## Manifest

`manifest.json` hashes every file returned by `git ls-files`. After editing or
adding a prompt file, refresh it:

```sh
git add src/prompts/sys-prompt.md   # new/changed files must be tracked
npm run manifest
```

`README.md` files are intentionally excluded from the manifest.
