# Architecture

HHR (`hhr-ai`) is structured across three cooperating layers:

1. **Node.js CLI, TUI & Agent Runtime** (`bin/`, `src/`) — zero-build JavaScript runtime handling CLI dispatch, the 60fps double-buffered TUI compositor, multi-provider streaming gateway, agent reasoning/tool execution, workflows, devtools, and code intelligence.
2. **Native GTK4 / WebKitGTK6 Addons & Python Desktop Fallback** (`gui/`, `hack/`, `trade/`) — C++17 Node-API (`.node`) desktop windows loaded via `dlopen` for `--gui`, `--hack`, `--crawl --gui`, `--forge --gui`, `--swarm --gui`, and `--trade`, paired with JSONL IPC bridges and a Python Tkinter fallback (`gui/launcher.py`).
3. **Native C++20 `hhr-studio` Workbench** (`CMakeLists.txt`, `include/hhr/studio/`, `src/studio/`) — standalone C++20 IDE core (`libhhr_studio_core.a` + `hhr-studio`) with Islands Dark dot-matrix UI, docking, piece-table editor, LSP, PTY terminal, GDB MI debugger, Git VCS, `/proc` profiler, SQLite/HTTP/Regex tools, and multi-agent Commander.

---

## High-Level Flow

```mermaid
flowchart TB
    Entry["bin/hhr.js & bin/hhr-studio.js"] --> Router["src/cli/router.js"]
    Router --> TUI["60fps Interactive TUI (src/index.js, src/app.js)"]
    Router --> Headless["Headless Runner (src/headless.js, src/cli/cmd-run.js)"]
    Router --> Workbenches["Workbenches (--crawl, --forge, --swarm, --add-ai)"]
    Router --> NativeLaunch["Native Launchers (--gui, --hack, --trade, --studio)"]

    TUI --> Agent["Agent Loop & Guards (src/agent*.js)"]
    Headless --> Agent
    Workbenches --> Gateway
    NativeLaunch -->|JSONL IPC / bridges| Agent

    Agent <--> Gateway["Multi-Provider Gateway & Failover (src/gateway.js, src/providers.js, src/router.js)"]
    Agent <--> Reasoning["Reasoning Engine (src/reasoning/: hyper-horizon, tree-of-thought, context-packer)"]
    Agent <--> Grounding["Grounding, Evidence & Verify (src/grounding.js, src/evidence.js, src/verify.js)"]
    Agent --> Orchestrator["Workflow, TaskGraph & Swarm (src/workflow.js, src/workflows/, src/taskgraph.js, src/swarm-scheduler.js)"]

    Orchestrator --> Tools["Tools & Contracts (src/tools.js, src/tools/, src/tool-contracts.js)"]
    Tools --> TX["Atomic TX Journal (src/tx.js, src/multiapply.js)"]
    Tools --> Intel["Code Intel (ast-repair, lsp-mux, hybrid-search, indexer, bytecode-vm)"]
    Tools --> DevTools["DevTools (src/devtools/)"]
    Agent <--> Memory["Session Store, Memory & Episodic Brain"]
```

---

## 1. Boot & Runtime Lifecycle

### Interactive TUI Boot (`hhr` / `node bin/hhr.js`)
1. `bin/hhr.js` delegates to `src/cli/router.js` (`dispatchCli`).
2. When no subcommand or workbench flag matches, `src/index.js` paints the **first frame immediately** (tracking `getFirstFrameMs()`, configurable via `HHR_DEBUG=1`) and delegates the interactive loop to `src/app.js`.
3. `src/app.js` enters raw TTY mode with **DECSET 2004 bracketed paste** (`\x1b[?2004h`), loads user settings from `~/.hhr/config.json`, restores saved sessions from `src/session_store.js`, mounts the 60fps `CellGrid` compositor (`src/compositor.js`), and runs the input/render loop.
4. On exit (`Ctrl+C`, `:q`, `/quit`, `/exit`), `restoreTerminal` disables bracketed paste (`\x1b[?2004l`), flushes session persistence, and cancels active child process trees.

### Headless & Workbench Boot
- **`hhr run "task"`**: `src/cli/cmd-run.js` invokes `src/headless.js`, driving the same `src/agent.js` loop with structured JSONL events (`task`, `plan`, `tool`, `verify`, `evidence`, `done`) or a compact ANSI progress presenter, exiting `0` only on evidence-addressed completion.
- **`hhr --gui` / `--hack` / `--trade`**: Each launcher loads its C++17 Node-API addon (`gui/native/hhr_native_gui.node`, `hack/native/hhr_hack_gui.node`, `trade/native/hhr_trade_gui.node`), auto-compiling via `build.js` if missing or stale, and wires WebKitGTK6 `hhrBridge` messages to its Node session controller (`src/gui-bridge.js`, `hack/bridge.js`, `trade/bridge.js`). If native GTK4/WebKitGTK6 is absent for `--gui`, `src/cli/launch-gui.js` falls back to `python3 gui/launcher.py` (Tkinter).
- **`hhr --studio` / `bin/hhr-studio.js`**: `src/cli/launch-studio.js` locates `./build/hhr-studio` (building automatically via CMake/Ninja if missing or `--rebuild-studio` is passed) and forwards CLI flags.

---

## 2. Core Node.js Subsystems (`src/`)

| Area | Files | Responsibility |
| :--- | :--- | :--- |
| **CLI & Dispatch** | `bin/hhr.js`, `bin/hhr-studio.js`, `src/cli/router.js`, `src/cli/help.js`, `src/cli/cmd-*.js`, `src/cli/launch-*.js`, `src/cli/format-output.js`, `src/cli/run-history.js` | Argument parsing, colorful TTY usage formatting, headless `run`, workbenches (`--crawl`, `--forge`, `--swarm`, `--trade`, `--add-ai`), audits, diagnostics, and native launchers. |
| **TUI Rendering & Input** | `src/index.js`, `src/app.js`, `src/compositor.js`, `src/ansi.js`, `src/theme.js`, `src/input.js`, `src/composer.js`, `src/chat.js`, `src/tabs.js`, `src/sidebar.js`, `src/status.js`, `src/spinner.js`, `src/anim.js`, `src/mascot.js`, `src/markdown.js`, `src/diffview.js`, `src/wordiff.js`, `src/palette.js`, `src/shortcuts.js`, `src/onboarding.js` | Double-buffered `CellGrid` with synchronized DEC 2026 frames (`\x1b[?2026h`), multi-session tabs, raw key/mouse/CSI-u chord handling, inline `@file` & `/` completion, word-level diffs, and ANSI-256/`NO_COLOR`/`HHR_ASCII` fallbacks. |
| **UI Overlays & Widgets** | `src/ui/` (`command-palette.js`, `devtools-panel.js`, `file-picker.js`, `git-overlay.js`, `history-overlay.js`, `loader.js`, `model-picker.js`, `prompt-box.js`, `rewind-picker.js`, `rich-widgets.js`, `sidebar.js`, `tabs.js`, `transcript.js`, `update-modal.js`, `workflow-view.js`), `src/view-*.js` | Modal overlays for `Ctrl+K` fuzzy palette, `Ctrl+Y` DevTools telemetry, `Ctrl+R` history search, `Esc×2` `/rewind`, `/git`, `/workflow`, `/graph`, `/evidence`, `/timeline`, and `/rollback`. |
| **Agent Loop & Guards** | `src/agent.js`, `src/agent-guards.js`, `src/agent-planner.js`, `src/agent-tools.js`, `src/agent-workflow.js`, `src/workflow-guard.js`, `src/compact.js`, `src/context.js` | Orchestrated multi-step turns, plan-before-act generation, `200 req/h` rate-budget tracking, `&&` shell coalescing, read caching, stall/repair escalation ladder, and 70%/85% byte-budget compaction. |
| **Reasoning** | `src/reasoning/hyper-horizon.js`, `src/reasoning/tree-of-thought.js`, `src/reasoning/context-packer.js` | 4-level Hyper-Horizon deliberation (`fast`, `balanced`, `deep`, `hyper`), risk-domain detection, `<think>` telemetry, Tree-of-Thought weighted Pareto matrix (`/decide`), and query-ranked context packing (`/pack`). |
| **Provider Gateway & Routing** | `src/gateway.js`, `src/gateway/` (`headers.js`, `sse-parser.js`, `message-normalizer.js`, `error-messages.js`), `src/providers.js`, `src/router.js`, `src/autosel.js`, `src/dxn1kaggle.js`, `src/dxn1kaggle-server.py`, `src/providerview.js` | Streaming SSE clients for Anthropic Messages & OpenAI Chat Completions, 10 built-in providers + custom upstreams, idle/total watchdogs, pre-first-byte `429`/`5xx` failover, telemetry-driven tier routing, and Kaggle 2× T4 launcher. |
| **Grounding, Approval & TX** | `src/grounding.js`, `src/evidence.js`, `src/verify.js`, `src/repair.js`, `src/jsonrepair.js`, `src/approval.js`, `src/permissions.js`, `src/tx.js`, `src/multiapply.js` | Repo snapshot injection, Read-Before-Edit guard, closest-match `edit_file` diagnostics, claim auditing, malformed tool-JSON repair, 3 permission modes + 5 granular capabilities, and 4-phase atomic multi-file transactions. |
| **Tools, Prompts & Skills** | `src/tools.js`, `src/tools/*`, `src/tool-contracts.js`, `src/attach.js`, `src/mentions.js`, `src/ignorefile.js`, `src/builtin-skills.js`, `src/skills.js`, `src/skills/*`, `src/prompts/*`, `src/hooks.js`, `src/mcp.js` | 27 function tools + `spawn_subagents`, `.gitignore`-aware discovery, `@file#section` inlining, 34 built-in skills with LRU max-2 mounting, `sys-prompt.md` template placeholders, lifecycle hooks, and JSON-RPC 2.0 MCP stdio client. |
| **Workflow Engine & Scheduler** | `src/workflow.js`, `src/taskgraph.js`, `src/swarm-scheduler.js`, `src/worktree.js`, `src/workflows/` (`presets.js`, `scheduler.js`, `checkpoint-manager.js`, `hooks-runner.js`, `macro-recorder.js`, `pipeline-runner.js`), `src/orchestrator.js` | 12 built-in presets, Kahn DAG wave scheduler & critical-path estimator, task-graph targeted repair, SHA-256 step receipts, validation gates, parameterized macros, and git worktree isolation. |
| **Code Intelligence & Memory** | `src/hybrid-search.js`, `src/indexer.js`, `src/lsp-mux.js`, `src/ast-repair.js`, `src/bytecode-vm.js`, `src/diagnostics-engine.js`, `src/episodic-brain.js`, `src/memory.js`, `src/session_store.js`, `src/exporter.js` | BM25F + camelCase + 3-gram search, multi-language symbol indexer, LSP multiplexer with offline bracket/hover fallback, 32-opcode workflow bytecode VM, cross-session episodic memory, and session persistence. |
| **DevTools & Web** | `src/devtools/*` (23 files), `src/commands/` (`extra-commands.js`, `inspect-commands.js`), `src/bugswatter.js`, `src/vanguard.js`, `src/websearch.js`, `src/web/*` | Security/secret scan, dep/callgraph audit, complexity radar, code smells, diff risk, port inspector, HTTP probe, schema sniffer, log analyzer, test map/watch, Bugswatter, and web search/fetch. |
| **Workbenches & Updater** | `src/crawl/*`, `src/forge/*`, `src/swarm/*`, `src/ai-integrator/*`, `src/gui-bridge.js`, `src/update.js`, `src/updater.js`, `src/cost.js` | Crawler + synthesizer, Forge app compiler, Swarm multi-agent site builder, `--add-ai` inspector, GUI JSONL bridge, and SHA-256 manifest atomic self-updater. |

---

## 3. Native Components & Workbenches

- **C++20 `hhr-studio` (`CMakeLists.txt`, `include/hhr/studio/`, `src/studio/`, `tests/studio/`)**:
  Builds `libhhr_studio_core.a`, `hhr-studio`, and `hhr_studio_tests` across 17 subsystem directories (`core`, `theme`, `platform`, `docking`, `editor`, `lsp`, `execution`, `vcs`, `agent`, `intentions`, `profiler`, `crash`, `assets`, `preview`, `tools`, `ui`). Uses runtime `dlopen` (`DynLibLoader`, `Gtk4Abi`) for `libgtk-4.so.1`, `libwebkitgtk-6.0.so.4`, `libglib-2.0.so.0`, and `libgobject-2.0.so.0` so headless/CI builds succeed without GTK4 `-dev` headers. See [`docs/hhr-studio.md`](./hhr-studio.md).
- **Native Desktop GUI (`gui/native/`, `gui/*.py`, `src/gui-bridge.js`)**:
  C++17 Node-API addon `hhr_native_gui.node` driving a GTK4 + WebKitGTK6 UI with live markdown, syntax-highlighted diffs, thinking cards, tool approval cards, system prompt switcher (`gui/sys_prompts/`), and workspace drawer. Falls back to `gui/app.py` (Tkinter) when `--tk` is passed or native GTK4 is unavailable.
- **Native Hack Workbench (`hack/native/`, `hack/bridge.js`)**:
  C++17 Node-API addon `hhr_hack_gui.node` tailored for security auditing (`offense` persona, `security-auditor.md`), interactive topology graph, base64/hex/URL/SHA-256/JWT codec, execution plan panel, and workspace audit.
- **Native Solana Trade Studio (`trade/`, `trade/native/`)**:
  C++17 Node-API addon `hhr_trade_gui.node` (`HHR-TRADER v1.4`) plus headless CLI (`wallet`, `scan`, `backtest`, `hub`) with Ed25519 keypair management, Solana RPC balance/mint safety audit, live market radar, paper portfolio, and OHLCV strategy backtesting.

---

## 4. On-Disk Storage Layout

| Path | Purpose |
| :--- | :--- |
| `~/.hhr/config.json` | User settings, active provider/model, custom providers, `providerKeys`, and `hooks` (mode `0600`). |
| `~/.hhr/brain.json` | Persistent `EpisodicBrain` store (episodes, failure blacklist, style profiles, post-mortems). |
| `~/.hhr/tx/` | Atomic transaction journals (`<txId>.json`) and `idempotency-keys.json` (overridable via `HHR_TX_DATA_DIR`). |
| `~/.hhr/trade-wallet.json` | Solana Ed25519 keypair (`0600`) for `hhr --trade`. |
| `~/.hhr/trade-config.json` | Active trade RPC URL, execution mode, and strategy selection. |
| `~/.hhr/dxn1kaggle.json` | Cached Kaggle 2× T4 `dxn1kaggle` endpoint, bearer token, and kernel metadata (`0600`). |
| `~/.hhr/sys_prompts/` | Optional user-global custom system prompt `.md`/`.txt` profiles. |
| `~/.hhr-ai/` | Saved TUI sessions, workflow checkpoints, taskgraphs, evidence, `bookmarks.json`, `macros.json`. |
| `~/.local/share/hhr-ai/crawls/<slug>/` | Archived `--crawl` `report.md` and crawl metadata (overridable via `HHR_CRAWL_DIR`). |
| `~/.local/lib/hhr-ai/` & `~/.local/bin/hhr` | Default self-managed install and launcher paths (`package.json#config`). |
