<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:0d1117,45:1f1615,100:d97757&height=210&section=header&text=HHR&fontSize=72&fontColor=f8fafc&fontAlignY=38&desc=Hyper-Horizon%20Reasoning%20%E2%80%A2%20Terminal%20AI%20%26%20Native%20Studio&descSize=17&descAlignY=63&descColor=eb9f7f" width="100%" />

<br />

![Version](https://img.shields.io/badge/Version-3.5.0-d97757?style=for-the-badge)
![Codename](https://img.shields.io/badge/Codename-Obsidian--Foundry-1f2937?style=for-the-badge)
![Node](https://img.shields.io/badge/Node.js-%3E%3D18-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![C++20](https://img.shields.io/badge/C%2B%2B20-HHR--Studio-00599C?style=for-the-badge&logo=cplusplus&logoColor=white)
![Platforms](https://img.shields.io/badge/OS-Linux%20%7C%20macOS%20%7C%20Windows-0f172a?style=for-the-badge)

<p align="center">
  <strong>An AI-native terminal coding assistant, multi-agent workflow orchestrator, and C++20 studio runtime — built for relentless execution without hallucinations.</strong>
</p>

[Features](#-core-capabilities) • [Architecture](#-architecture) • [Quick Start](#-quick-start) • [Commands](#-slash-commands) • [Verification](#-verification--self-checks)

</div>

---

## ⚡ What is HHR?

**HHR (`hhr-ai`)** is a full-spectrum **Hyper-Horizon Reasoning** coding system combining a 60fps multi-session terminal UI, an adaptive multi-provider LLM gateway, an anti-hallucination grounding engine, a native **C++20** studio core (`hhr-studio`), and a Python desktop GUI.

Instead of treating an LLM like a stateless autocomplete box, HHR wraps model reasoning in **deterministic engineering primitives**: journaled atomic multi-file transactions, AST-level repair, LSP multiplexing, hybrid BM25/fuzzy indexing, bytecode VM verification, and checkpointed swarm workflows.

---

## 🧠 Core Capabilities

| Subsystem | What It Does |
| :--- | :--- |
| **Adaptive Multi-Provider Gateway** | Native Anthropic Messages API (streaming `tool_use` & thinking deltas), OpenAI, Google Gemini, OpenRouter, DeepSeek, Groq, Ollama, LM Studio, Kilo Code, and custom OpenAI/Anthropic endpoints with automatic `429`/`5xx` failover. |
| **Anti-Hallucination Grounding** | Live workspace repo snapshot per turn, strict Read-Before-Edit guard, closest-match `edit_file` diagnostics, sloppy-JSON tool-call repair, and post-response `file:line` claim auditing. |
| **Workflow & Swarm Orchestration** | Task-graph execution (`workflow.js`, `taskgraph.js`, `swarm-scheduler.js`) with disk checkpoints, `Ctrl+Z`/`Ctrl+X` pause/resume, and 12 built-in workflow presets (`bugfix`, `feature`, `refactor`, `security-audit`, `perf-profile`, etc.). |
| **Code Intelligence & Repair** | Hybrid BM25 + fuzzy search (`hybrid-search.js`), LSP multiplexer (`lsp-mux.js`), AST repair (`ast-repair.js`), bytecode VM verification (`bytecode-vm.js`), episodic memory write-back, and `/bugswatter` automated codebase sweeps. |
| **Atomic Transactions & Rollback** | Journaled multi-file patches (`tx.js`, `multiapply.js`) that commit together or roll back cleanly, paired with `/rewind`, `/undo`, and timeline/evidence views. |
| **60fps Multi-Session TUI** | Tabbed sessions, mode-colored composer, `@file`/`@dir` inline context attachment, word-level diffs, `Ctrl+R` history search, ANSI-256 fallback ladder, and auto context compaction at 70%/85% budget. |
| **Native C++20 Studio (`hhr-studio`)** | Compiled C++20 core (`hhr_studio_core`) with docking, editor, LSP integration, profiler, VCS, crash handler, and live preview subsystems. |

---

## 🏗️ Architecture

```mermaid
flowchart TB
    CLI["bin/hhr.js (CLI & TUI Entry)"] --> Router["CLI / Command Router"]
    Router --> TUI["60fps TUI Compositor & Multi-Session Tabs"]
    Router --> Headless["Headless & Studio Launchers"]

    TUI --> Agent["Agent Loop & Hyper-Horizon Reasoning"]
    Agent --> Gateway["Multi-Provider Gateway & Failover"]
    Agent --> Orchestrator["Workflow & Swarm Scheduler"]
    Agent --> Grounding["Grounding, Evidence & Claim Auditor"]

    Orchestrator --> Tools["Tool Contracts & Atomic TX Journal"]
    Tools --> Intel["AST Repair • LSP Mux • BM25 Search • Bytecode VM"]
    Tools --> DevTools["DevTools Suite (Security, Complexity, Callgraph, Probe)"]

    Headless --> Studio["Native C++20 hhr-studio (CMake)"]
    Headless --> GUI["Python Desktop GUI (gui/)"]
```

---

## 🚀 Quick Start

### 1. Terminal CLI & TUI (`Node.js >= 18`)

```bash
# Install dependencies
npm install

# Launch the interactive TUI
npm start
# or
node bin/hhr.js
```

Run a one-off or targeted CLI workflow:

```bash
node bin/hhr.js --help
node bin/hhr.js providers
node bin/hhr.js doctor
node bin/hhr.js run --provider <id> --mode build
```

### 2. Native C++20 Studio (`hhr-studio`)

```bash
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j
ctest --test-dir build --output-on-failure
```

---

## 🧪 Verification & Self-Checks

HHR ships with syntax linting, unit/integration tests, smoke tests, and subsystem self-checks:

```bash
# Full verification pipeline (lint + tests + all self-checks + manifest)
npm run verify

# Individual checks
npm run lint:all
npm test
npm run selfcheck:all
npm run smoke
```

---

## ⌨️ Slash Commands

HHR includes **70+ slash commands** and **34 built-in expert skills** (`$skill-name`), accessible from the scrollable `/` popup in the composer.

<details>
<summary><strong>Explore Command Categories</strong></summary>

- **Workflow & Planning**: `/workflow`, `/wf`, `/plan`, `/graph`, `/waves`, `/resume`, `/presets`, `/mode [build|plan|review|architect]`
- **Models & Providers**: `/provider`, `/models`, `/model`, `/permissions`, `/grounding [strict|standard|off]`, `/think`, `/think-trace`
- **Code & Diagnostics**: `/bugswatter`, `/quickfix`, `/find`, `/tree`, `/grep`, `/refs`, `/callgraph`, `/smells`, `/audit-sec`, `/risk`, `/schema`
- **Git, Diffs & Safety**: `/git`, `/gitlog`, `/branches`, `/diff`, `/stash`, `/undo`, `/rewind`, `/rollback`, `/evidence`, `/timeline`
- **Sessions & Context**: `/sessions`, `/new`, `/rename`, `/close`, `/context`, `/compact`, `/export`, `/copy`, `/history`, `/bookmarks`
- **Ops & Telemetry**: `/doctor`, `/health`, `/status`, `/cost`, `/bench`, `/microbench`, `/metrics`, `/ports`, `/deps`, `/env`, `/probe`, `/logs`, `/tests`, `/untested`, `/watch`

</details>

---

## 📁 Project Structure

```text
.
├── bin/               # CLI entrypoints (hhr.js)
├── src/               # Core agent, TUI compositor, gateway, workflow, reasoning, tools & devtools
│   ├── cli/           # CLI command router & subcommands
│   ├── reasoning/     # Context packer, tree-of-thought, hyper-horizon reasoning
│   ├── studio/        # Native C++20 studio engine (docking, editor, LSP, profiler, VCS)
│   ├── swarm/         # Multi-agent swarm coordination
│   ├── ui/            # TUI views (workflow, sidebar, transcript, pickers, overlays)
│   └── devtools/      # Security scanner, complexity radar, AST queries, HTTP probe, etc.
├── include/           # C++20 headers for hhr-studio
├── gui/               # Python desktop GUI & native bridge
├── hack/ & trade/     # Specialized runtime modules & bridges
├── rules/             # Built-in rule definitions
├── scripts/           # Manifest & build scripts
└── tests/             # JS test suite & C++ studio tests
```

---

<div align="center">
  <sub>Built by <a href="https://github.com/DaniPostma">Dani Postma</a> in the Netherlands 🇳🇱</sub>
</div>
