# Architecture

HHR is split across three layers: a Node.js CLI/TUI agent runtime, a native C++20 studio engine (`hhr-studio`), and a C++17/GTK4 native GUI addon (`gui/native/`).

## High-Level Flow

```mermaid
flowchart TB
    Entry["bin/hhr.js"] --> Router["src/cli/router.js"]
    Router --> TUI["Interactive TUI (src/index.js, src/app.js)"]
    Router --> Headless["Headless Runner (src/headless.js, src/cli/cmd-run.js)"]
    Router --> Crawl["Live Crawler (src/cli/cmd-crawl.js, src/crawl/)"]
    Router --> Launchers["GUI / Studio / Hack Launchers"]

    TUI --> Agent["Agent Loop (src/agent.js)"]
    Headless --> Agent
    Launchers -->|IPC / gui-bridge| Agent

    Agent <--> Gateway["Multi-Provider Gateway (src/gateway.js, src/providers.js)"]
    Agent <--> Reasoning["Reasoning (src/reasoning/)"]
    Agent <--> Grounding["Grounding & Verify (src/grounding.js, src/evidence.js, src/verify.js)"]
    Agent --> Orchestrator["Workflow & Swarm (src/workflow.js, src/taskgraph.js, src/swarm-scheduler.js)"]

    Orchestrator --> Tools["Tool Executor & Contracts (src/tools.js, src/tool-contracts.js)"]
    Tools --> TX["Atomic TX Journal (src/tx.js, src/multiapply.js)"]
    Tools --> Intel["Code Intel (ast-repair, lsp-mux, hybrid-search, bytecode-vm)"]
    Tools --> DevTools["DevTools (src/devtools/)"]
```

## Core Node.js Subsystems

| Module | Responsibility |
| :--- | :--- |
| `bin/hhr.js`, `src/cli/router.js` | CLI dispatch for interactive TUI, headless `run`, crawler, audits, diagnostics, and native launchers. |
| `src/compositor.js`, `src/ui/` | 60fps terminal compositor, multi-session tabs, sidebar, transcript, word-level diffs, `@file` picker, overlays, and ANSI-256 fallback. |
| `src/agent.js`, `src/agent-planner.js` | Tool-calling loop, plan-before-act step generation, in-turn context compaction (70% / 85% budget), and repair escalation ladder. |
| `src/gateway.js`, `src/providers.js`, `src/router.js` | Unified streaming client for Anthropic Messages API, OpenAI-compatible endpoints, Gemini, local Ollama/LM Studio, and `429`/`5xx` failover. |
| `src/grounding.js`, `src/evidence.js`, `src/jsonrepair.js` | Repo snapshot injection, Read-Before-Edit guard, closest-match `edit_file` diagnostics, broken tool-call JSON repair, and post-response `file:line` auditing. |
| `src/tx.js`, `src/multiapply.js` | Journaled multi-file patch staging with atomic commit and full rollback (`/undo`, `/rewind`, `/rollback`). |
| `src/workflow.js`, `src/taskgraph.js`, `src/swarm-scheduler.js` | DAG task execution, disk checkpoints, pause/resume (`Ctrl+Z`/`Ctrl+X`), and multi-agent swarm scheduling. |
| `src/hybrid-search.js`, `src/lsp-mux.js`, `src/ast-repair.js`, `src/bytecode-vm.js` | BM25 + fuzzy search, LSP multiplexing, AST repair, and bytecode VM verification. |
| `src/episodic-brain.js`, `src/memory.js`, `src/session_store.js` | Persistent workspace sessions and verified solution/failure write-back. |
| `src/devtools/` | Static security scanner, complexity radar, AST queries, dead-export detector, bundle budget, license audit, port inspector, HTTP probe, and diff risk analyzer. |

## Native Components

- **C++20 Studio (`CMakeLists.txt`, `src/studio/`, `include/`)**: Static core library (`hhr_studio_core`) and `hhr-studio` executable covering docking, editor, LSP, profiler, VCS, crash handling, execution, and live preview.
- **Native GTK4/WebKitGTK6 Addon (`gui/native/`)**: C++17 Node-API addon (`hhr_native_gui.node`) compiled on demand via `gui/native/build.js` for `hhr --gui` and `hhr --crawl --gui`.
- **Python GUI (`gui/app.py`, `gui/bridge_client.py`)**: Tk/desktop fallback and IPC bridge to the Node runtime.
