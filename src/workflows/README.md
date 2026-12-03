# HHR Workflow Engines (`src/workflows/`)

Deterministic presets, Kahn DAG wave scheduling, verification gates, checkpoint inspection, and parameterized slash macros used alongside `src/workflow.js` and `src/taskgraph.js`.

## Modules

- `presets.js` — 12 structured playbooks (`bugfix`, `feature`, `refactor`, `review`, `security-audit`, `perf-profile`, `migration`, `test-hardening`, `hotfix`, `release-prep`, `docs-sync`, `cleanup`) plus keyword scoring (`suggestPresetForGoal`) powering `/presets` and `/workflow <goal>`.
- `scheduler.js` — `validateWorkflowGraph` (duplicate IDs, unknown deps, Kahn cycle detection) and `computeExecutionWaves` (topological parallel waves + weighted critical path) powering `/waves`.
- `pipeline-runner.js` — `PipelineRunner` executing step DAGs with configurable concurrency (`1–8`), retries, blackboard outputs, pause/resume/cancel, and event traces.
- `hooks-runner.js` — `WorkflowGateRunner` (`files-exist`, `no-conflict-markers`, `json-valid`, custom gates) and `createStepReceipt` (deterministic SHA-256 step receipts).
- `checkpoint-manager.js` — `normalizeCheckpointWorkflow`, `exportWorkflowMarkdown`, and `listResumableCheckpoints` powering `/resume` and `/workflow export`.
- `macro-recorder.js` — Parameterized `;;`-separated slash-command macros with `{{param}}` substitution stored in `macros.json` (`/macro`).

See [Workflows, Grounding & Safety](../../docs/workflows-and-grounding.md).
