# HHR Reasoning Engines (`src/reasoning/`)

Cognitive complexity analysis, Tree-of-Thought evaluation, and query-ranked context packing.

## Modules

- `hyper-horizon.js` — 4 thinking tiers (`fast`, `balanced`, `deep`, `hyper`), 7 risk domains (`analyzePromptHorizon`), system directive builder (`buildHorizonSystemDirective`), `<think>` stream splitting, and `/think-trace` telemetry.
- `tree-of-thought.js` — Weighted multi-criteria scoring (`correctness: 0.30`, `simplicity: 0.22`, `safety: 0.20`, `performance: 0.14`, `testability: 0.14`) and Pareto dominance pruning (`evaluateThoughtBranches`, `parseQuickDecisionPrompt`, `formatDecisionReport`) powering `/decide` and `decide_architecture`.
- `context-packer.js` — `packRelevantContext` scoring files by query keywords, path hits, and `git status` dirtiness to emit signature digests inside character budgets (`/pack`).

See [Workflows, Grounding & Safety](../../docs/workflows-and-grounding.md).
