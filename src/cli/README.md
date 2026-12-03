# HHR CLI Router, Subcommands & Launchers (`src/cli/`)

Dispatches all CLI flags, headless execution, workspace audits, diagnostics, shell setup, and native workbench launchers invoked from `bin/hhr.js` and `bin/hhr-studio.js`.

## Structure

- **Dispatch & Presentation**: `router.js`, `help.js` (truecolor/256/plain usage builders), `format-output.js` (CLI spinners, answers, error hints, closest-token suggestions).
- **Execution & History**: `cmd-run.js` (`hhr run` + JSONL/TTY presenter), `run-history.js` (`~/.hhr/run-history.json`, max 24 workspaces / 16 messages).
- **Workbenches & Setup**: `cmd-crawl.js`, `cmd-forge.js`, `cmd-swarm.js`, `cmd-hhr2.js` (`--hhr-2` / `hhr-2` AI workflow orchestrator), `cmd-flow.js` (`--flow` / `flow` composable pipeline DAG studio), `cmd-add-ai.js`, `cmd-setup-shell.js` (shell RC + `<!-- HHR_USER_SPECS -->` patcher), `launch-gui.js`, `launch-hack.js`, `launch-studio.js`, `launch-trade.js`.
- **Workspace & Diagnostics**: `cmd-audit.js`, `cmd-bugswatter.js`, `cmd-diagnostics.js` (`diag`, `index`, `compositor-check`, `verify-ast`, `dag-check`, `brain`), `cmd-doctor.js`, `cmd-inspect.js` (`todos`, `budget`, `licenses`, `dead-exports`), `cmd-providers.js`, `cmd-search.js`, `cmd-sessions.js`, `cmd-skills.js`.

See [CLI & Commands](../../docs/cli-and-commands.md).
