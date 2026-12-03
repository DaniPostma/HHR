# AGENTS.md — Contributor & AI Agent Guide for `hhr-ai`

> Concise repository contract for coding agents and contributors working in `/home/dxn1/mysite/tui`. Deep references live under [`docs/README.md`](./docs/README.md).

---

## Architecture Overview
- **Zero-Runtime-Dep Node.js Core (`bin/hhr.js`, `src/`):** Pure CommonJS (`'use strict'`), Node.js `>=18` (only runtime dependency in `package.json` is `chalk`).
  - CLI & launch routers: `src/cli/` (`router.js`, `cmd-*.js`, `launch-*.js`)
  - Agent loop & guards: `src/agent.js`, `src/agent-guards.js`, `src/agent-tools.js`, `src/agent-workflow.js`, `src/agent-planner.js`, `src/workflow-guard.js`
  - Tools & atomic edits: `src/tools.js`, `src/tools/`, `src/tx.js`, `src/multiapply.js`, `src/grounding.js`
  - TUI compositor & widgets: `src/index.js`, `src/app.js`, `src/compositor.js`, `src/ansi.js`, `src/ui/*`
  - Repo intelligence: `src/indexer.js`, `src/hybrid-search.js`, `src/lsp-mux.js`, `src/devtools/*`
- **Desktop GUI & Specialized Workbenches:**
  - `gui/` (`--gui`: GTK4/WebKitGTK6 N-API addon + Python Tkinter fallback)
  - `src/hhr2/` (`--hhr-2` / `hhr-2`: multi-agent DAG workflow orchestrator TUI & GTK4 studio)
  - `hack/` (`--hack`), `trade/` (`--trade`), `src/crawl/` (`--crawl`), `src/forge/` (`--forge`), `src/swarm/` (`--swarm`), `src/ai-integrator/` (`--add-ai`)
- **C++20 `hhr-studio` IDE (`--studio`):** `CMakeLists.txt`, `include/hhr/studio/`, `src/studio/`, `tests/studio/`.

---

## Exact Verification Commands

Run relevant checks after your final edit (never skip verification before reporting done):

```bash
# Node.js syntax check, integration suite, standalone unit tests, and 7 subsystem self-checks
npm run lint:all
npm test
node tests/unit/agent.test.js
npm run selfcheck:all

# If you created or edited standalone unit suites
node tests/unit/github-patterns.test.js
node tests/unit/hhr2.test.js

# If touching C++20 studio code (CMakeLists.txt, include/, src/studio/, tests/studio/)
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j
ctest --test-dir build --output-on-failure
./build/hhr-studio --headless-check
```

---

## Coding Conventions & Invariants

### Always
- Inspect target files, callers, and tests before editing; preserve existing comments and public exports.
- Match repository style: CommonJS (`require`/`module.exports`), zero new npm dependencies, guarded `try { require(...) }` for optional sibling modules.
- Preserve `NO_COLOR=1` / `HHR_NO_COLOR=1` and `HHR_ASCII=1` terminal compatibility in TUI output.
- Use atomic temp-file + rename writes (or `tx.js` / `apply_multi`) when mutating persistent state.
- Add or update regression tests for every bugfix or behavior change and run them after your final edit.

### Never
- Never add runtime npm dependencies to `package.json`.
- Never log non-JSON debug text to `stdout` inside stdio MCP/LSP paths or `--json` headless mode.
- Never stage/commit or run `npm run manifest` while multiple agents have uncoordinated edits in flight (`manifest.json` hashes tracked `git ls-files` paths).
- Never claim checks passed unless you ran them after your final edit and observed 0 failures.

---

## Documentation Map
- Hub & reading paths: [`docs/README.md`](./docs/README.md)
- Architecture & storage: [`docs/architecture.md`](./docs/architecture.md), [`docs/session-storage-and-state.md`](./docs/session-storage-and-state.md)
- Tools, workflows & safety: [`docs/tools-and-agent-loop.md`](./docs/tools-and-agent-loop.md), [`docs/workflows-and-grounding.md`](./docs/workflows-and-grounding.md)
- Cookbook & industry patterns: [`docs/cookbook-and-recipes.md`](./docs/cookbook-and-recipes.md), [`docs/architecture-patterns.md`](./docs/architecture-patterns.md)
