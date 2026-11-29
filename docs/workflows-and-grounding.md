# Workflows, Grounding & Safety

## Grounding Engine (`src/grounding.js`, `src/evidence.js`)

HHR enforces concrete verification checks on model actions and claims:

- **Live Repo Snapshot**: Workspace structure and git state are injected into turns so the agent works against real files.
- **Read-Before-Edit Guard**: Editing a file without reading it first is blocked.
- **Closest-Match Edit Diagnostics**: Failed `edit_file` targets surface closest matching snippets so the agent self-heals on the next step instead of retrying blindly.
- **Tool-Call JSON Repair (`src/jsonrepair.js`)**: Repairs malformed model JSON arguments and safely rejects truncated payloads.
- **Claim Auditing**: Post-response checks flag phantom edit claims and non-existent `file:line` citations.

Toggle modes in the TUI with `/grounding [strict|standard|off]`.

## Atomic File Transactions (`src/tx.js`, `src/multiapply.js`)

Multi-file edits stage through a journaled transaction:
- Either every file in a patch commits cleanly, or the entire transaction rolls back.
- Use `/undo`, `/rewind`, or `/rollback` in the TUI to step back through recorded states, and `/evidence` or `/timeline` to inspect what changed.

## Workflow Engine & Presets (`src/workflow.js`, `src/taskgraph.js`)

Multi-step tasks run as tracked workflows with disk checkpoints:
- **Pause / Resume**: `Ctrl+Z` pauses, `Ctrl+X` (or `/resume`) resumes across restarts.
- **Repair Escalation**: Failures escalate `retry → targeted repair → replan → user escalation` instead of looping on the same broken command.
- **12 Built-in Presets** (`/presets`): `bugfix`, `feature`, `refactor`, `review`, `security-audit`, `perf-profile`, `migration`, `test-hardening`, `hotfix`, `release-prep`, `docs-sync`, `cleanup`.

## Bugswatter (`/bugswatter`, `hhr bugswatter`)

Automated codebase sweep that:
1. Scans target folders for `HIGH` / `MEDIUM` / `LOW` bug hotspots (`assign-in-if`, `unsafe-repeat`, `unsafe-shell-interp`, `unguarded-json`, `unhandled-then`, `empty-catch`).
2. Runs smoke tests and syntax checks.
3. Writes `BUGSWATTER.md` with prioritized findings and applies targeted fixes.
