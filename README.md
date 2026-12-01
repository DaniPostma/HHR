<div align="center">

<img src="./assets/banner.svg" alt="HHR — Hyper-Horizon Reasoning" width="100%" />

<br />

![Version](https://img.shields.io/badge/v3.5.3-38bdf8?style=flat-square)
[![CI](https://github.com/DaniPostma/HHR/actions/workflows/ci.yml/badge.svg)](https://github.com/DaniPostma/HHR/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/Node-%3E%3D18-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![C++20](https://img.shields.io/badge/C%2B%2B20-hhr--studio-00599C?style=flat-square&logo=cplusplus&logoColor=white)
![OS](https://img.shields.io/badge/Linux%20%7C%20macOS%20%7C%20Windows-111827?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)

</div>

Terminal coding agent, multi-provider orchestrator, and native C++20 studio (`hhr-studio`).

Built around a 60fps multi-session TUI, journaled atomic multi-file edits, AST/JSON repair, LSP multiplexing, hybrid BM25 + fuzzy code search, and checkpointed workflows.

## Hyper-Horizon-Reasoning (HHR)

**HHR** stands for **Hyper-Horizon-Reasoning** — its default baseline architecture where every request automatically reasons across three horizons before executing write or shell tools:

1. **Immediate impact** — exact target files, symbols, and call sites.
2. **Downstream ripple effects** — imports/exports, state and cache invariants, CLI flags, tests, and edge cases.
3. **Failure-mode pre-mortem** — what could break and the minimal verification command that proves correctness.

Core harness capabilities built into the default loop:
- **Ephemeral Prompt Caching & Token Compaction** — cache-control breakpoints on system/tools/turn boundaries, ANSI/log stripping, head+tail truncation, and automatic deduplication of superseded file reads.
- **`200 req/h` Anti-Spam & `&&` Command Coalescing** — merges consecutive shell calls into a single chained execution, caches unchanged reads, and grounds file paths/symbols before edits.
- **Progressive Skill Mounting & TTL Eviction** — keeps a compact metadata index in the stable prompt, mounts up to 2 active skills on demand (`load_skill`), and evicts idle or unloaded skills (`unload_skill`) back to 1-line stubs.
- **Auto-Verify on Write & Diff Self-Review** — runs fast syntax checks (`node --check`, `py_compile`, JSON validation) inside `edit_file`/`write_file` and performs an in-loop `git diff` sanity check before finalizing.

> Built this locally over ~3 weeks before pushing it here. Used to have ~60 repos before my old GitHub account got suspended for pushing too many commits — fresh account, back at it, and starting with HHR.
>
> **Heads up:** Don't expect every side module to work out of the box — a lot of the extra stuff is just stubs/scaffolding left for others to build on. The actual TUI AI and GUI agent are the main focus and should be solid.

---

## Previews

### 60fps TUI (`hhr`)

Mode-colored composer, `@file` autocomplete, `/workflow` progress, word-level diffs, and atomic TX commits:

<p align="center">
  <img src="./assets/tui-demo.svg" alt="HHR 60fps TUI preview" width="100%" />
</p>

### Native GTK4 GUI (`hhr --gui`)

Desktop agent workspace with quick-action chips and live session composer:

<p align="center">
  <img src="./assets/gui-preview.png" alt="HHR Native GTK4 GUI preview" width="100%" />
</p>

### Built-in Crawler (`hhr --crawl --gui`)

Live multi-host web crawl, deduplication, and markdown report synthesis with follow-up Q&A (took ~5–10 minutes to build):

<p align="center">
  <img src="./assets/crawler-demo.gif" alt="HHR Crawler GUI demo" width="100%" />
</p>

---

## Quick Start

Requires **Node.js >= 18** and **npm >= 9**.

```bash
git clone https://github.com/DaniPostma/HHR.git
cd HHR
npm install
npm link
hhr
```

Or run directly without linking: `node bin/hhr.js`. Configure a provider inside the TUI with `/provider` (or run headless via `hhr run "fix failing tests"`).

### Build native C++20 `hhr-studio` (optional)

Requires **CMake >= 3.16** and a **C++20** compiler (`g++` or `clang++`).

```bash
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j
./build/hhr-studio
```

### Build native GTK4 GUI addon (optional, Linux)

```bash
npm run build:gui
hhr --gui
```

---

## Usage

```bash
# Start interactive TUI in current directory
hhr

# Headless single-task run (exit 0 on verified completion, 1 otherwise)
hhr run "fix failing auth tests" --provider anthropic --mode build --json

# Diagnostics & provider setup
hhr providers
hhr doctor
hhr diag --fast

# Built-in codebase tools
hhr audit                 # security, dep graph, git diff risk
hhr bugswatter            # scan hotspots, run smoke tests, write BUGSWATTER.md
hhr index                 # build structural symbol index
hhr dead-exports          # find unreferenced JS exports
hhr todos                 # scan TODO/FIXME/HACK tags
hhr budget                # check oversized files & code budget
hhr licenses              # audit SPDX licenses
```

### Providers

Configure providers interactively inside the TUI via `/provider` (keys are stored in `~/.hhr/config.json` with `0600` permissions).

Supported out of the box:
- **Anthropic** (native Messages API, streaming `tool_use` + thinking deltas)
- **OpenAI**, **Google Gemini**, **OpenRouter**, **DeepSeek**, **Groq**, **Kilo Code**
- **Ollama** & **LM Studio** (local, offline-first)
- Any custom OpenAI- or Anthropic-compatible endpoint via `/provider add`

Automatic failover with backoff on `429` / `5xx`.

---

## What's Inside

- **60fps Multi-Session TUI** (`src/compositor.js`, `src/ui/`): Tabbed sessions, mode-colored composer, `@file` / `@dir` autocomplete & inline attachment, word-level diffs, `Ctrl+R` prompt history search, ANSI-256 fallback, and auto context compaction at 70% / 85% budget.
- **Grounding & Verification** (`src/grounding.js`, `src/evidence.js`, `src/verify.js`): Per-turn repo snapshot, Read-Before-Edit guard, closest-match `edit_file` diagnostics, broken-JSON tool-call repair (`src/jsonrepair.js`), and post-response `file:line` claim checks.
- **Atomic File Transactions** (`src/tx.js`, `src/multiapply.js`): Multi-file patches stage through a journal — all files commit together or roll back cleanly (`/undo`, `/rewind`, `/rollback`).
- **Workflow & Swarm Engine** (`src/workflow.js`, `src/taskgraph.js`, `src/swarm-scheduler.js`): Task-graph execution with disk checkpoints, `Ctrl+Z` / `Ctrl+X` pause & resume, and 12 presets (`bugfix`, `feature`, `refactor`, `review`, `security-audit`, `perf-profile`, `migration`, `test-hardening`, `hotfix`, `release-prep`, `docs-sync`, `cleanup`).
- **Code Intelligence** (`src/hybrid-search.js`, `src/lsp-mux.js`, `src/ast-repair.js`, `src/bytecode-vm.js`, `src/episodic-brain.js`): BM25 + fuzzy search, LSP multiplexer, AST repair, bytecode VM self-checks, and session memory write-back.
- **Native Studio & GUI** (`src/studio/`, `include/`, `gui/`): C++20 desktop studio core (docking, editor, LSP, profiler, VCS, preview) and native GTK4 / Python GUI.

---

## Architecture

```mermaid
flowchart TB
    CLI["bin/hhr.js"] --> Router["src/cli/router.js"]
    Router --> TUI["60fps TUI Compositor"]
    Router --> Headless["Headless Runner / Subcommands"]
    Router --> Native["C++20 hhr-studio & GTK4 GUI"]

    TUI --> Agent["Agent Loop & Reasoning"]
    Headless --> Agent
    Native -->|IPC / gui-bridge| Agent

    Agent <--> Gateway["Multi-Provider Gateway + Failover"]
    Agent <--> Grounding["Grounding & Claim Auditor"]
    Agent --> Workflow["Workflow / TaskGraph / Swarm"]

    Workflow --> TX["Atomic TX Journal & Tools"]
    TX --> Intel["AST Repair • LSP Mux • BM25 Search • Bytecode VM"]
    TX --> DevTools["DevTools (Security, Complexity, Callgraph, Probe)"]
```

---

## Slash Commands

Inside the TUI, type `/` to open the scrollable command menu (70+ commands, 34 built-in `$skills`).

<details>
<summary>Command reference</summary>

- **Workflow**: `/workflow`, `/wf`, `/plan`, `/graph`, `/waves`, `/resume`, `/presets`, `/mode [build|plan|review|architect]`
- **Models & Safety**: `/provider`, `/models`, `/model`, `/permissions`, `/grounding [strict|standard|off]`, `/think`, `/think-trace`
- **Code & Audit**: `/bugswatter`, `/quickfix`, `/find`, `/tree`, `/grep`, `/refs`, `/callgraph`, `/smells`, `/audit-sec`, `/risk`, `/schema`
- **Git & Rollback**: `/git`, `/gitlog`, `/branches`, `/diff`, `/stash`, `/undo`, `/rewind`, `/rollback`, `/evidence`, `/timeline`
- **Sessions**: `/sessions`, `/new`, `/rename`, `/close`, `/context`, `/compact`, `/export`, `/copy`, `/history`, `/bookmarks`
- **Diagnostics**: `/doctor`, `/health`, `/status`, `/cost`, `/bench`, `/microbench`, `/metrics`, `/ports`, `/deps`, `/env`, `/probe`, `/logs`, `/tests`, `/untested`, `/watch`

</details>

---

## Testing & Verification

```bash
npm run verify         # lint + tests + all subsystem self-checks + manifest
npm run lint:all       # node --check across all JS files
npm test               # JS test suite
npm run selfcheck:all  # VM, hybrid search, shortcuts, loader, attach, autosel, diagnostics
npm run smoke          # TUI smoke test (tui-smoke.sh)
```

For C++20 studio tests:

```bash
ctest --test-dir build --output-on-failure
```

---

## Docs

- [Architecture](./docs/architecture.md) — Node.js runtime, C++20 `hhr-studio`, and GTK4 addon overview
- [CLI & Commands](./docs/cli-and-commands.md) — CLI flags, `hhr run`, `hhr --crawl`, keybindings, and slash commands
- [Providers & Configuration](./docs/providers-and-config.md) — `~/.hhr/config.json`, providers, failover, and env vars
- [Workflows, Grounding & Safety](./docs/workflows-and-grounding.md) — grounding engine, atomic transactions, presets, and `/bugswatter`
- [Building Native Components](./docs/building-native.md) — CMake `hhr-studio`, GTK4 GUI addon, and verification self-checks
- [Patch Notes](./PATCHNOTES.md) — release history and v3.5.3 changes
- [Contributing](./CONTRIBUTING.md) — dev setup, test checks, and PR guidelines

---

## Layout

```text
bin/         CLI entrypoints (hhr.js, hhr-studio.js)
docs/        Documentation
src/         Agent loop, TUI, gateway, workflow, reasoning, tools, devtools
src/studio/  C++20 studio core (docking, editor, LSP, profiler, VCS)
include/     C++20 headers
gui/         Native GTK4 C++ addon & Python desktop GUI
hack/        Workbench runtime & native bridge
trade/       Market/strategy runtime & bridge
scripts/     Manifest & helper scripts
tests/       JS & C++ test suites
```

---

## License

[MIT](./LICENSE) © 2026 Dani Postma
