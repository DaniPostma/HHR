# HHR Slash Command Handlers (`src/commands/`)

Extended TUI slash-command dispatchers invoked by `src/app.js` after core commands.

## Modules

- `extra-commands.js` — `EXTRA_COMMANDS`, `runExtraCommandAction`, `handleExtraCommand`, `findWorkspaceMatches` (`/grep`), `listGitBranches` (`/branches`), `manageBookmarks` (`/bookmarks`, `/bm`), `formatHistoryReport` (`/history`), `formatShortcutsSummary` (`/shortcuts`), plus DevTools, Horizon, Tree-of-Thought, macro, and release handlers.
- `inspect-commands.js` — `runInspectExtraCommand` dispatching `/todos`, `/budget`, `/licenses`, and `/dead-exports`.

See [CLI & Commands](../../docs/cli-and-commands.md).
