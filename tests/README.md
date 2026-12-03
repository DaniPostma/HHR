# HHR Test Suites (`tests/`)

Automated verification suites covering the Node.js CLI/TUI runtime, all subsystem self-checks, workbenches, and the C++20 `hhr-studio` core.

## Structure

- `tests/run-tests.js` — Main Node.js runner executing core integration checks (CLI version, view renderers, loader, frame diff, compositor, LSP mux, Bytecode VM, structural indexer, hybrid search, AST repair, swarm scheduler, episodic brain, TUI widgets, remote SHA-256 updater, DECSET 2004 paste coalescing, workflow views) plus 22 wired unit suites in `tests/unit/*.test.js`.
- `tests/unit/` — Focused modular suites including standalone `agent.test.js` (`node tests/unit/agent.test.js`), `github-patterns.test.js` (`node tests/unit/github-patterns.test.js`), `runtime-tools.test.js` (`node tests/unit/runtime-tools.test.js`), `hhr2.test.js` (`node tests/unit/hhr2.test.js`), `hhr2-subflows.test.js` (`node tests/unit/hhr2-subflows.test.js`), and `flow-and-ui.test.js` (`node tests/unit/flow-and-ui.test.js`), plus CLI, commands, devtools, workflows, DAG scheduler, reasoning, Tree-of-Thought, security/AST, macros/release, GUI bridge, Hack workbench, crawler, Forge, Swarm, Trade, websearch, `setup-shell`, and UI panels.
- `tests/studio/` — C++20 unit tests (`test_main.cpp` + 5 subsystem suites) compiled into `build/hhr_studio_tests` and executed via `ctest`.
- `../tui-smoke.sh` — Headless pipe/PTY TUI smoke test with a local stub SSE gateway (`npm run smoke`).

## Running Tests

```bash
npm run lint:all       # Syntax check all JS files
npm test               # Run tests/run-tests.js (core + 22 unit suites)
npm run selfcheck:all  # Run all subsystem self-checks
npm run smoke          # Run tui-smoke.sh

# C++20 hhr-studio tests
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j
ctest --test-dir build --output-on-failure
```

See [Testing, CI & Troubleshooting](../docs/testing-and-troubleshooting.md).
