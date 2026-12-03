# HHR Documentation Hub (`docs/`)

Welcome to the documentation for **HHR (`hhr-ai`)** — the Hyper-Horizon Reasoning terminal coding agent, multi-provider orchestrator, interactive GTK4/WebKitGTK6 workbenches, and native C++20 `hhr-studio` IDE.

> **Version:** `v3.5.3` (`hhr-ai`) · `v1.0.0` (`hhr-studio`)  
> **Repository:** [`DaniPostma/HHR`](https://github.com/DaniPostma/HHR) · **License:** [MIT](../LICENSE)

---

## Reading Paths

- **New to HHR?** Start with [Quick Start](../README.md#quick-start) → [CLI & Commands](./cli-and-commands.md) → [Providers & Configuration](./providers-and-config.md).
- **Power Users & Operators:** Read [Workflows, Grounding & Safety](./workflows-and-grounding.md) → [Tools & Agent Loop](./tools-and-agent-loop.md) → [Skills & Plugins](./skills-and-plugins.md).
- **GUI & Specialized Workbenches:** Read [Workbenches & GUIs](./workbenches-and-gui.md) (`--gui`, `--hack`, `--crawl`, `--forge`, `--swarm`, `--trade`, `--add-ai`).
- **Codebase & Security Analysis:** Read [DevTools & Code Intelligence](./devtools-and-intelligence.md).
- **C++20 IDE & Native Contributors:** Read [Architecture](./architecture.md) → [Building Native Components](./building-native.md) → [`hhr-studio` Reference](./hhr-studio.md) → [Testing & Troubleshooting](./testing-and-troubleshooting.md).

---

## Core Guides

| Document | Scope |
| :--- | :--- |
| [Architecture](./architecture.md) | 3-layer system topology, Node.js subsystems, IPC bridges, native addons, `hhr-studio`, and on-disk storage layout (`~/.hhr/`, `~/.local/share/hhr-ai/`). |
| [CLI & Commands](./cli-and-commands.md) | Every CLI flag, headless `hhr run` JSONL protocol, all workspace subcommands, TUI keybindings, mouse interactions, and all 70+ slash/colon commands. |
| [Providers & Configuration](./providers-and-config.md) | All 10 built-in providers (`kilocode`, `anthropic`, `openai`, `gemini`, `openrouter`, `deepseek`, `groq`, `ollama`, `lmstudio`, `dxn1kaggle`), custom upstreams, `~/.hhr/config.json`, permissions, lifecycle hooks, `.gitignore` filtering, and environment variables. |
| [Workflows, Grounding & Safety](./workflows-and-grounding.md) | Hyper-Horizon Reasoning, Tree-of-Thought (`/decide`), anti-hallucination grounding, atomic transactions (`tx.js`, `apply_multi`), DAG wave scheduling, checkpoints, macros, `200 req/h` workflow guard, and `/bugswatter`. |
| [Building Native Components](./building-native.md) | Building C++20 `hhr-studio`, Linux GTK4/WebKitGTK6 Node-API addons (`gui/native`, `hack/native`, `trade/native`), Python Tk fallback, `dlopen` runtime deps, and self-checks. |

---

## Deep-Dive References

| Document | Scope |
| :--- | :--- |
| [Tools & Agent Loop](./tools-and-agent-loop.md) | `runTurnCore`, `agent-planner`, `agent-tools`, `agent-guards`, all 27 function tools + `spawn_subagents`, context compaction (70%/85%), and system prompt templates. |
| [Gateway, Streaming & Routing](./gateway-and-streaming.md) | `src/gateway/` SSE/headers/normalizer/errors, watchdogs, failover, telemetry router, complexity profiler (`autosel.js`), `/cost`, and `dxn1kaggle` GPU server. |
| [TUI Internals & Rendering](./tui-internals.md) | Lean boot (`src/index.js`), `CellGrid` compositor, ANSI/width utilities (`src/ansi.js`), themes, `@file` attachment & secret redaction, cockpit views, and `KeymapRegistry`. |
| [Session Storage & State](./session-storage-and-state.md) | Atomic write invariants, retention caps for `~/.hhr/` & `~/.hhr-ai/`, checkpoints, TX journals, `EpisodicBrain`, run history, and deterministic session exporter. |
| [Programmatic Node.js API](./api-exports.md) | Complete directory of `package.json#exports` CommonJS subpath entrypoints and primary exported functions/classes. |
| [Cookbook & Recipes](./cookbook-and-recipes.md) | Copy-paste guardrails (`beforeTool`/`afterTool` hooks), MCP stdio server starter, trigger-optimized `SKILL.md`, GitHub Actions `hhr run --json` CI workflow, and `AGENTS.md` templates. |
| [Architecture & Design Patterns](./architecture-patterns.md) | Cross-ecosystem design map linking HHR modules (`seekHunkSequence`, `rankRepoMapPageRank`, `CellGrid` DEC 2026, `apply_multi`, hooks, MCP) to Codex, OpenCode, Claude Code, Aider, Cline, Gemini CLI, and `pi-tui`. |
| [Skills, Prompts, Hooks & MCP](./skills-and-plugins.md) | Catalog of all 34 built-in skills, progressive mounting (`load_skill`/`unload_skill`), `$skill-name` & `/skill-export`, local `SKILL.md` discovery, `gui/sys_prompts/`, shell hooks, and MCP stdio client. |
| [DevTools & Code Intelligence](./devtools-and-intelligence.md) | All `src/devtools/` static & runtime analyzers, Hybrid BM25F/fuzzy search, structural repo indexer, LSP multiplexer, AST repair, 32-opcode Bytecode VM, Episodic Brain, and Web Search/Fetch stack. |
| [Workbenches & GUIs](./workbenches-and-gui.md) | 60fps TUI Compositor & overlays, Desktop GUI (`--gui`), Hack Workbench (`--hack`), Web Crawler (`--crawl`), Forge (`--forge`), Site Swarm (`--swarm`), Solana Trade (`--trade`), and `--add-ai`. |
| [`hhr-studio` C++20 Reference](./hhr-studio.md) | Architecture of `hhr-studio` v1.0.0 (`"Obsidian Islands"`): all 17 `include/hhr/studio/` & `src/studio/` subsystems, design tokens, IntelliJ/VSCode/Vim keymaps, `dlopen` ABI, and CTest suites. |
| [Testing, CI & Troubleshooting](./testing-and-troubleshooting.md) | `tests/run-tests.js`, all 22 unit test modules, `tui-smoke.sh`, `npm run selfcheck:*`, CI workflow, `manifest.json` & atomic self-updater, and diagnostics. |

---

## Subsystem & Project Documents

- [Repository README](../README.md) — Project overview, previews, quick start, and layout
- [AGENTS Guide](../AGENTS.md) — Concise AI agent & contributor contract, verification commands, and invariants
- [Contributing Guide](../CONTRIBUTING.md) — Prerequisites, verification commands, and PR checklist
- [Security Policy](../SECURITY.md) — Supported versions and private vulnerability reporting
- [Patch Notes](../PATCHNOTES.md) & [Changes](../CHANGES.md) — Release history and changelog
- [Studio Execution Plan](../STUDIO_EXECUTION_PLAN.md) — `hhr-studio` v1.0.0 subsystem blueprint
- [Prompts README](../src/prompts/README.md) — Base system prompt template (`sys-prompt.md`) & placeholders
- [Custom System Prompts README](../gui/sys_prompts/README.md) — User-selectable `gui/sys_prompts/*.md` profiles
- [Desktop GUI README](../gui/README.md) · [Hack Workbench README](../hack/README.md) · [Trade Studio README](../trade/README.md) · [C++20 Studio README](../src/studio/README.md) · [Test Suite README](../tests/README.md)
- [CLI Router README](../src/cli/README.md) · [DevTools README](../src/devtools/README.md) · [Workflows README](../src/workflows/README.md) · [Crawler README](../src/crawl/README.md) · [Forge README](../src/forge/README.md) · [Swarm README](../src/swarm/README.md)
- [Tools README](../src/tools/README.md) · [HHR-2 Orchestrator README](../src/hhr2/README.md) · [Reasoning README](../src/reasoning/README.md) · [Gateway Helpers README](../src/gateway/README.md) · [Skills README](../src/skills/README.md) · [Commands README](../src/commands/README.md) · [Web Stack README](../src/web/README.md) · [TUI Helpers README](../src/tui/README.md) · [AI Integrator README](../src/ai-integrator/README.md)
- [Scripts README](../scripts/README.md) · [Assets README](../assets/README.md)
