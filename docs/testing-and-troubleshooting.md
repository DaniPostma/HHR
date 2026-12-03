# Testing, CI & Troubleshooting

Complete reference for running HHR's JavaScript and C++ test suites, subsystem self-checks, TUI smoke harness, GitHub Actions CI matrix, `manifest.json` integrity, self-updater, and troubleshooting.

---

## 1. Test Suites & Verification Commands

### Node.js Verification (`package.json`)
```bash
npm run verify         # Runs lint:all -> test -> selfcheck:all -> manifest
npm run lint:all       # Runs node --check on all .js files in src, bin, gui, hack, tests, scripts
npm test               # Runs node tests/run-tests.js
npm run selfcheck:all  # Runs all subsystem self-checks below
npm run smoke          # Runs bash tui-smoke.sh
npm run pack:dry       # Preview npm tarball contents
```

### Inside `tests/run-tests.js` & `tests/unit/` (28 Unit Files)
`tests/run-tests.js` checks core CLI `--version`, view renderers, loader widths/`NO_COLOR`/`HHR_ASCII`, frame diffing, immediate first-frame paint, `CellGrid` compositor, `LspMultiplexer`, `WorkflowVM`, `diagnostics-engine`, `RepoIndex`, `parseStackTrace`, adaptive router, `HHR_GOD`, `searchBM25`, `ast-repair`, `swarm-scheduler`, `EpisodicBrain`, `prompt-box`, `sidebar`, `tabs`, `transcript`, `wordiff`, `update-modal`, `task_state` circuit breaker, remote HTTP SHA-256 updater, DECSET 2004 bracketed paste coalescing, `workflow-view`, and `package.json` exports, followed by the 22 unit modules imported by `tests/run-tests.js` (plus standalone suites `agent.test.js`, `github-patterns.test.js`, `runtime-tools.test.js`, `hhr2.test.js`, `hhr2-subflows.test.js`, and `flow-and-ui.test.js`):

| Unit Test File | Coverage |
| :--- | :--- |
| `agent.test.js` | Standalone agent loop, compaction rebuild, in-order coalescing, `workflow-guard`, and `agent-guards` suite (`node tests/unit/agent.test.js`) |
| `github-patterns.test.js` | Standalone regression suite (`node tests/unit/github-patterns.test.js`) covering `seekHunkSequence` / `resolveHunkReplacement`, `apply_patch` closest-match hints, `bash -n` syntax checks, `rankRepoMapPageRank`, and MCP `onNotification` + `ping()` |
| `runtime-tools.test.js` | Standalone runtime infrastructure suite (`node tests/unit/runtime-tools.test.js`) covering SSE UTF-8 splitting/Responses API deltas, gateway partial JSON & `max_completion_tokens`, `jsonrepair`, `compact`/`context`, `tx`/`multiapply`/`grounding`/`ignorefile`/`file-read`, `hybrid-search`, `lsp-mux`, grapheme `ansi`/`compositor`, and `updater` |
| `hhr2.test.js` | Standalone suite (`node tests/unit/hhr2.test.js`) covering `hhr --hhr-2` CLI flags, role blueprints, PageRank-grounded DAG waves, failure repair + dependent unblocking, write-lock detection, TUI `NO_COLOR`/`HHR_ASCII` rendering, and GTK4/HTML `--selftest` |
| `hhr2-subflows.test.js` | Standalone suite (`node tests/unit/hhr2-subflows.test.js`) covering `subflows.js`, `spec-compiler.js`, `orchestrator.js` suspend/`resumeWithInput`/weak-strong routing/`maxBudgetUsd`, `checkpoint-store.js`, `tui-view.js`, and `gui-view.js` |
| `flow-and-ui.test.js` | Standalone suite (`node tests/unit/flow-and-ui.test.js`) covering `src/ui/orchestrator-view.js`, `hhr --flow` / `cmd-flow.js` compose/export/Mermaid/snapshot/`--gui --selftest`, `gui-html.js` delegated click XSS safety, Python Tk widgets, and native GTK4 `workflow_modal.cpp` chips |
| `cli-and-devtools.test.js` | CLI dispatch (`--help`, `audit`, `todos`, `budget`, `licenses`, `dead-exports`, `diag`, `index`) |
| `commands.test.js`, `commands-wave2.test.js` | Slash commands in `src/commands/extra-commands.js` & `inspect-commands.js` |
| `crawl.test.js` | `--crawl` seed resolution, extractor, synthesizer, overlay HTML, `--dry-run`, `--selftest` |
| `devtools.test.js`, `devtools-wave2.test.js` | Port inspector, dep audit, symbol xref, complexity, env doctor, HTTP probe, git insights, logs, test mapper, diff risk, schema sniffer |
| `forge.test.js` | `--forge` compiler, zone fragments, fallback spec, `--dry-run`, `--selftest` |
| `gui-bridge.test.js` | `src/gui-bridge.js` JSONL session & Python Tkinter selftest |
| `hack-workbench.test.js` | `hack/bridge.js` codec, topology snapshot, native addon selftest |
| `macros-and-release.test.js` | `/macro` expansion & persistence, `/release` checklist & `manifest.json` parity |
| `reasoning.test.js`, `reasoning-tot.test.js` | Hyper-Horizon levels, risk domains, context packer, Tree-of-Thought Pareto matrix |
| `security-and-ast.test.js` | Static security scanner, secret masking, call graph, AST sanity |
| `setup-shell.test.js` | `hhr setup-shell` shell RC wrappers, `<!-- HHR_USER_SPECS -->` patching, `--dry-run` |
| `subsystems.test.js` | Cross-module contracts (`lsp-mux`, `bytecode-vm`, `hybrid-search`, `shortcuts`, `attach`, `autosel`) |
| `swarm.test.js` | `--swarm` blueprint, 1–12 agent zone assignment, `--dry-run`, `--selftest` |
| `trade.test.js` | `trade/` base58, Ed25519 wallet/tx signing, 4 strategy backtests, paper execution |
| `ui-panels.test.js` | `src/ui/devtools-panel.js` gauges, framed tables, wave cards |
| `websearch.test.js` | Web search backends, open-API fallback, `HHR_NO_NETWORK`, SSRF localhost block |
| `widgets-and-bench.test.js` | `src/ui/rich-widgets.js` sparklines/badges & `perf-bench.js` |
| `workflow-scheduler.test.js` | Kahn DAG wave computation, cycle detection, critical path, gates & receipts |
| `workflows.test.js` | 12 workflow presets, `workflow.js` pause/resume/retry/skip & checkpoints |

### Headless TUI Smoke Test (`tui-smoke.sh`)
`npm run smoke` executes `tui-smoke.sh`:
- Spawns a local ephemeral `node -e` stub HTTP server answering `/api/v1/chat/completions` over SSE and redirects gateway traffic via `NODE_OPTIONS` preload + an isolated temp `HOME` (zero real network calls, zero touches to user `~/.hhr/`).
- Tests both pipe mode and PTY fallback (`script -qec`), verifies boot markers, status bar `● ready`, `HHR_NO_COLOR=1` (zero 24-bit ANSI), 8s survival, clean `SIGTERM` shutdown, and 24-bit `ESC[38;2` truecolor paint under PTY.
- Env flags: `SMOKE_DEBUG=1` (keep temp logs), `SMOKE_FORCE_PTY=1`, `SMOKE_EXPECT_VERSION=<ver>`.

### C++20 `hhr-studio` Tests
```bash
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j
ctest --test-dir build --output-on-failure
./build/hhr-studio --headless-check
```

---

## 2. GitHub Actions CI (`.github/workflows/ci.yml`)

Two parallel CI jobs run on pushes/PRs to `main` and `master`:
1. **`nodejs` (Node 18, 20, 22 on `ubuntu-latest`)**:
   - `npm ci`
   - `npm run lint:all`
   - Installs `python3-tk`, `libgtk-4-1`, `libwebkitgtk-6.0-4`
   - `COLORTERM=truecolor npm test`
   - `npm run selfcheck:all`
2. **`cpp-studio` (`ubuntu-latest`)**:
   - `cmake -S . -B build -DCMAKE_BUILD_TYPE=Release && cmake --build build -j && ctest --test-dir build --output-on-failure`

---

## 3. `manifest.json` & Atomic Self-Updater (`src/updater.js`)

- `scripts/manifest.js` (`npm run manifest`) walks `git ls-files` (excluding `manifest.json`), computes SHA-256 hashes for every tracked file, and writes `manifest.json` with `package.json`'s `version`.
- `hhr --check-update` / `hhr --update` (and in-TUI `/update`) compare local hashes against upstream (`https://danipostma.nl/tui/manifest.json` or GitHub `DaniPostma/HHR` branch `main`, configurable via `HHR_INSTALL_BASE_URL`, `HHR_GITHUB_REPO`, `HHR_GITHUB_BRANCH`) across managed paths (`bin/`, `src/`, `gui/`, `hack/`, `package.json`, `package-lock.json`, `PATCHNOTES.md`).
- Downloaded updates are verified against manifest SHA-256 digests, syntax-checked (`node --check`), staged, and swapped atomically without deleting user custom files (such as custom `gui/sys_prompts/` profiles).

---

## 4. Troubleshooting

| Symptom | Cause & Resolution |
| :--- | :--- |
| **`hhr --gui` says `GTK4/WebKitGTK6 unavailable`** | Install `libgtk-4-1` and `libwebkitgtk-6.0-4` (or `gtk4` / `webkitgtk6.0`), or launch the Python fallback via `hhr --gui tk` (`python3-tk` required). |
| **No `DISPLAY` or `WAYLAND_DISPLAY` error** | `--gui`, `--hack`, `--trade`, `--crawl --gui`, `--forge --gui`, and `--swarm --gui` require an X11 or Wayland display session. Use `--headless`, `--json`, or `hhr run` over SSH. |
| **Garbled terminal borders or missing truecolor** | Export `COLORTERM=truecolor`, or force clean fallbacks with `HHR_ASCII=1` (ASCII borders) and/or `NO_COLOR=1` / `HHR_NO_COLOR=1`. |
| **`edit_file` blocked by Read-Before-Edit guard** | In `strict` grounding mode, read the file first with `read_file`, or switch temporarily with `/grounding standard`. |
| **Rate limit (`429`) or `200 req/h` budget warnings** | Let `src/gateway.js` fail over via `HHR_MODELS`, switch providers with `/provider use <id>` (e.g. local `ollama` / `lmstudio`), or tune `HHR_HOURLY_REQ_CAP`. |
| **Stale `manifest.json` warning in `/release`** | Stage any new files (`git add ...`) and run `npm run manifest`. |
| **Slow or failing provider connection** | Run `hhr doctor`, `hhr diag --fast`, or `/provider test <id>` inside the TUI to verify endpoint reachability and key permissions (`~/.hhr/config.json` mode `0600`). |
