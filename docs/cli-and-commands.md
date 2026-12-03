# CLI & Commands

Complete reference for the `hhr` and `hhr-studio` CLIs, interactive TUI keybindings, and all built-in slash/colon commands.

---

## 1. CLI Entrypoint (`hhr`)

```bash
hhr [options]
hhr run "task" [options]
hhr <subcommand> [options]
```

### Main Options & Workbenches

| Flag / Alias | Description |
| :--- | :--- |
| `-v`, `--version`, `version` | Print version from `package.json` (`3.5.3`) and exit. |
| `-h`, `--help`, `help`, `h` | Print CLI usage (rich TTY box or plain text) and exit. |
| `--god`, `--tui` | Explicitly launch interactive TUI mode (`--god` / `HHR_GOD=1` bypasses interactive permission gating). |
| `--gui [mode]` | Launch Desktop GUI. Default backend is `native` (GTK4/WebKitGTK6); pass `tk` / `--tk` for Python Tkinter, `compact` / `--compact`, `selftest` / `--selftest`, `--cwd <dir>`, `--model <id>`, `--thinking <lvl>`. |
| `--hack [mode]` | Launch HHR Hack Workbench GUI (`compact` / `--compact`, `selftest` / `--selftest`, `--cwd <dir>`, `--model <id>`). |
| `--studio [opts] [dir]` | Launch native C++20 `hhr-studio` workbench (forwards flags to `hhr-studio`; pass `--rebuild-studio` to force CMake rebuild). |
| `--crawl [target]` | Run live web crawler and synthesize a markdown report (see Crawler flags below). |
| `--forge "<prompt>"` | Single-shot web app / interactive dashboard compiler (see Forge flags below). |
| `--swarm "<prompt>"` | Multi-agent web/site swarm builder with 1–12 parallel specialist agents (see Swarm flags below). |
| `--hhr-2 ["<goal>"]`, `hhr-2`, `--orchestrate` | Launch HHR-2 interactive DAG workflow & specialist multi-agent orchestrator TUI or GTK4/WebKitGTK6 dashboard (see HHR-2 flags below). |
| `--flow ["<goal>"]`, `flow` | Compose, visualize, and execute multi-stage `PipelineRunner` DAG workflows across TUI, GTK4/WebKitGTK6 SVG GUI, and Mermaid/HTML export (see Flow flags below). |
| `--trade [subcmd]` | Launch Solana trading studio GUI or CLI (`wallet`, `scan`, `backtest`, `hub`; see Trade flags below). |
| `--add-ai <target>` | Analyze a file or directory and wire AI assistant capabilities (`--add-ai-tui`, `--add-ai-gui`, `--tag`, `--dry-run`, `--json`). |
| `-u`, `--update`, `update` | Atomically update the HHR install from upstream (`danipostma.nl/tui` or GitHub) with SHA-256 verification. |
| `--check-update` | Compare local `manifest.json` against upstream without modifying files and exit (`0` on success, `1` on error). |

> **Tip:** Passing an unknown flag or nonexistent path prints an error with a closest-match suggestion (e.g., `Did you mean hhr ...?`) or reminds you to use `hhr run "..."` for headless prompts.

---

## 2. Headless Execution (`hhr run`)

```bash
hhr run "fix failing auth tests" \
  --provider anthropic \
  --model claude-sonnet-4-20250514 \
  --mode build \
  --approval auto \
  --json
```

| Flag | Description |
| :--- | :--- |
| `--json` | Stream structured JSONL events (`task`, `plan`, `tool`, `verify`, `evidence`, `done`) to stdout. |
| `--verbose` | Print detailed raw event stream lines to stderr. |
| `--cwd <dir>` | Working directory for the run. |
| `--provider <id>` | Provider id (`kilocode`, `anthropic`, `openai`, `gemini`, `openrouter`, `deepseek`, `groq`, `ollama`, `lmstudio`, `dxn1kaggle`, or custom). |
| `--model <id>` | Model id (defaults to `HHR_MODEL` or saved `~/.hhr/config.json`). Supports `provider:model` prefix. |
| `--mode <m>` | `build` (default), `plan` (read-only), `review`, or `architect`. |
| `--approval <m>` | Tool approval policy: `auto` (default), `readonly`, or `none`. |
| `--timeout-ms <n>` | Abort the run after `n` milliseconds. |
| `--headless` | Accepted for clarity (implied by `hhr run`). |
| `-h`, `--help` | Show `hhr run` usage and exit. |

**Exit code:** `0` on evidence-addressed completion, `1` otherwise.

---

## 3. Workbench CLIs

### Live Web Crawler (`hhr --crawl` / `hhr crawl`)

```bash
# Live WebKitGTK GUI crawl + interactive Q&A report
hhr --crawl --gui "quantum computing"

# Headless crawl with JSON output
hhr --crawl "rust async runtimes" --max-pages 10 --depth 2 --json
```

| Flag | Description |
| :--- | :--- |
| `--gui` | Launch interactive GTK4/WebKitGTK6 crawler window (auto-enabled when `DISPLAY` or `WAYLAND_DISPLAY` is set unless `--headless`, `--json`, or `--dry-run` is passed). |
| `--headless`, `--no-gui` | Run crawl in terminal without opening a GTK4 window. |
| `--max-pages <n>` | Maximum pages to fetch (default: `6`). |
| `--depth <n>`, `--max-depth <n>` | Link traversal depth (default: `1`). |
| `--same-origin` | Restrict traversed links to the starting seed origin. |
| `--json` | Emit structured JSON crawl report (implies headless). |
| `--dry-run` | Resolve seed URLs without fetching pages. |
| `--selftest` | Run crawler HTML/overlay self-test. |

Archived reports are saved under `~/.local/share/hhr-ai/crawls/<slug>/report.md` (or `$HHR_CRAWL_DIR/<slug>/`).

### Single-Shot App Compiler (`hhr --forge` / `hhr forge`)

```bash
hhr --forge "Docker & systemd telemetry dashboard" --theme dark --out ./dash --gui
```

| Flag | Description |
| :--- | :--- |
| `--gui` | Launch interactive GTK4/WebKitGTK6 Forge preview and prompt refinement window. |
| `--theme <dark\|light>` | Theme polarity (`dark` default, or `light`). |
| `--out <path>` | Output HTML file or directory (default: `./hhr-forge-out/index.html`). |
| `--provider <id>`, `--model <id>` | Override provider and model. |
| `--json` | Emit structured JSON build summary. |
| `--dry-run` | Preview compiled blueprint without writing files. |
| `--selftest` | Validate Forge shell HTML and DOM zones. |

### Multi-Agent Site Swarm (`hhr --swarm` / `hhr swarm`)

```bash
hhr --swarm "Developer platform landing page for HHR" --agents 6 --out ./hhr-site --gui
```

| Flag | Description |
| :--- | :--- |
| `--gui` | Launch interactive GTK4/WebKitGTK6 Swarm live canvas. |
| `--agents <n>` | Number of parallel specialist agents (`1`–`12`, default: `6`). |
| `--out <path>` | Output HTML file or directory (default: `./hhr-site/index.html`). |
| `--provider <id>`, `--model <id>` | Override provider and model. |
| `--json` | Emit structured JSON build summary. |
| `--dry-run` | Preview blueprint without writing files. |
| `--selftest` | Validate Swarm canvas HTML and default zones. |

### HHR-2 Multi-Agent Orchestrator (`hhr --hhr-2` / `hhr hhr-2`)

```bash
hhr --hhr-2
hhr hhr-2 "implement workflow wave inspector" --blueprint full-stack-team --concurrency 4
hhr --hhr-2 --gui --blueprint bug-hunter-swarm "fix auth race conditions"
hhr --hhr-2 --dry-run --json --blueprint overnight-prd-loop
```

| Flag | Description |
| :--- | :--- |
| `--gui` | Launch native GTK4/WebKitGTK6 HHR-2 Orchestrator Studio (`--selftest` validates DOM & DAG state). |
| `--headless`, `--tui` | Force terminal TUI / non-TTY cockpit view. |
| `--blueprint <id>`, `--preset <id>` | `auto` (default), `full-stack-team`, `bug-hunter-swarm`, `security-audit-team`, `overnight-prd-loop`, or any legacy `workflows/presets.js` preset ID. |
| `--concurrency <n>`, `--workers <n>` | Parallel workers per DAG wave (`1`–`8`, default `2`). |
| `--live` | Execute real `agent.js` `runTurn` / shell verification commands per wave (default runs interactive `SIM` workflow preview). |
| `--out <path>` | Export standalone interactive HTML dashboard (default: `./hhr2-dashboard.html`). |
| `--mermaid` | Print a Mermaid `flowchart LR` DAG diagram (backed by `src/ui/orchestrator-view.js`) and exit. |
| `--dry-run`, `--json`, `--cwd <dir>`, `--provider <id>`, `--model <id>` | Compile DAG/PageRank hotspots without executing, or execute and stream JSON snapshot. |

TUI keys inside `hhr-2`: `Space`/`Enter` (run all), `s` (step next wave), `↑`/`↓`/`j`/`k` (select task), `Tab` (cycle Inspector / PageRank Repo Map / Event Log), `1`–`4` (switch blueprint), `+`/`-` (concurrency), `l` (toggle Live/Sim), `p` (pause/resume), `r` (spawn targeted repairs), `g` (open HTML/GUI), `e` (export HTML), `/` or `:` (enter goal or `/preset`/`/concurrency`/`/run`/`/step`/`/quit`), `q`/`Ctrl+C` (exit cleanly).

### Pipeline Flow Orchestrator (`hhr --flow` / `hhr flow`)

```bash
hhr --flow "refactor sidebar rendering" --preset refactor --workers 4
hhr flow --compose feature,review --gates no-conflict-markers --dry-run --json
hhr --flow --snapshot --no-color --width 92 --preset feature
hhr --flow --export flow-dag.html "audit session storage"
hhr --flow --gui "ship release pipeline"
```

| Flag | Description |
| :--- | :--- |
| `--preset <id\|auto>` | Select any workflow preset (`auto`, `bugfix`, `feature`, `refactor`, `review`, `security-audit`, `perf-profile`, etc.). |
| `--compose <a,b>` | Chain multiple workflow presets across wave boundaries (`scheduler.composeWorkflows`). |
| `--steps-file <json>` | Load a custom DAG JSON step definition (`title`, `steps[]` with `deps`, `kind`, `gates`). |
| `--workers <n>`, `--concurrency <n>` | Parallel worker slots per execution wave (`1`–`8`, default `2`). |
| `--gates <list>` | Comma-separated gate checks (`files-exist`, `json-valid`, `no-conflict-markers`). |
| `--live`, `--dry-run` | Execute each DAG step via `headless.runHeadless` (`--live`) or instant deterministic wave simulation (`--dry-run`). |
| `--tui`, `--snapshot` | Interactive 3-panel keyboard & SGR-mouse cockpit, or print fixed-geometry frame (`--width`, `--height`, `--no-color`). |
| `--gui`, `--selftest` | Launch GTK4/WebKitGTK6 SVG Flow DAG visualizer (or run DOM selftest). |
| `--export <file>`, `--mermaid`, `--json` | Export standalone `.html` SVG report / `.mmd` Mermaid / `.md` runbook, print Mermaid `flowchart LR`, or emit structured JSON. |

### Solana Trading Studio (`hhr --trade` / `hhr trade`)

```bash
hhr --trade wallet
hhr --trade scan
hhr --trade backtest bonk
hhr --trade --compact --tab hub
```

| Subcommand / Flag | Description |
| :--- | :--- |
| `wallet` | Print deposit address (`~/.hhr/trade-wallet.json`), on-chain SOL/SPL balance, RPC latency, and active mode/strategy. |
| `scan` | Scan live Solana token pairs and rank opportunity scores against the active strategy. |
| `backtest [query]` | Fetch 5m OHLCV pool candles and backtest all 4 built-in strategies. |
| `hub` / `--hub` / `--tab <name>` | Launch GUI focused on the trading hub or specified tab. |
| `--compact`, `--cwd <dir>`, `--selftest` | Window size, working directory, or GUI HTML/probe selftest. |

### Embed AI Wiring (`hhr --add-ai`)

```bash
hhr --add-ai ./my-app --dry-run --json
hhr --add-ai-gui ./dashboard.html
```

| Flag | Description |
| :--- | :--- |
| `--add-ai-tui`, `--tui` | Force TUI integration target. |
| `--add-ai-gui`, `--gui` | Force GUI integration target. |
| `--tag <auto\|tui\|gui>` | Explicit surface override (default: `auto`). |
| `--provider <id>`, `--model <id>` | Override provider/model. |
| `--timeout-ms <n>`, `--max-rounds <n>` | Execution timeout and round cap (min 4, default 16). |
| `--dry-run`, `--json`, `--verbose` | Inspect integration plan without editing, or emit JSON. |

### Native C++20 Studio (`hhr --studio` / `hhr-studio`)

```bash
hhr --studio --project /path/to/repo
hhr-studio --headless-check
```

Supports `-v`/`--version`, `-h`/`--help`, `--project <dir>`/`--cwd <dir>`, `--onboarding`/`--reset-onboarding`, `--headless-check`/`--selftest`, `--safe-mode`, and `--rebuild-studio` (handled by launcher).

---

## 4. Workspace, Diagnostics & Setup Subcommands

| Command | Description |
| :--- | :--- |
| `hhr audit [--cwd <dir>] [--json]` | Run combined static security scan, JS/TS module dependency graph audit, and git diff risk score. |
| `hhr bugswatter [dir] [focus]` | Scan target folder for hotspots, run smoke tests, and write `BUGSWATTER.md`. |
| `hhr providers` | List all 10 built-in providers and custom providers with protocols, key status, and base URLs. |
| `hhr doctor` | Print environment, Node/OS, active provider/model, grounding, and workspace diagnostics. |
| `hhr diag [--fast] [--json]` | Run full module `require`, subsystem self-check, and toolchain diagnostics (`--fast` skips external toolchains). |
| `hhr index [--json]` | Build structural symbol index (`src/indexer.js`) and report file/symbol/line counts. |
| `hhr skills [--json]` | List all 34 built-in and local workspace/home skills (`SKILL.md`). |
| `hhr sessions [--json]` | List saved conversation sessions from `src/session_store.js`. |
| `hhr search <query> [--max <n>] [--json]` | Run web search via SearXNG / Tavily / Brave / DuckDuckGo / Open APIs. |
| `hhr todos [TAG] [--json]` | Scan `TODO` / `FIXME` / `HACK` / `XXX` / `BUG` / `NOTE` comments. |
| `hhr budget [--json]` | Analyze directory/extension line counts and oversized file budgets. |
| `hhr licenses [--json]` | Audit package and `node_modules` SPDX licenses. |
| `hhr dead-exports [dir] [--json]` | Find externally unreferenced `module.exports` symbols (default dir: `src`). |
| `hhr compositor-check` | Render a diagnostic 80×20 snapshot of the TUI `CellGrid` compositor. |
| `hhr verify-ast [--json]` | Run `src/ast-repair.js` bracket/string/syntax verification across workspace JS files. |
| `hhr dag-check [--json]` | Run synthetic 20-task DAG wave & speedup check via `src/swarm-scheduler.js`. |
| `hhr brain [--json]` | Load `~/.hhr/brain.json` and print `EpisodicBrain` statistics. |
| `hhr setup-shell [options]` | Configure `~/.zshrc` / `~/.bashrc` / fish `noglob` wrappers (`--install-dir`, `--sys-prompt-path`, `--specs`, `--skip-shell`, `--no-ai`, `--dry-run`, `--json`, `--timeout-ms`). |

---

## 5. TUI Keybindings & Mouse Controls

### Global & Home View Keybindings

| Key | Action | Source |
| :--- | :--- | :--- |
| `/` | Open inline scrollable slash command popup (`↑/↓`, wheel, `PageUp`/`PageDown`, `Tab` complete) | `src/app.js`, `src/ui/prompt-box.js` |
| `@` | Fuzzy `@file` / `@dir` mention autocomplete (supports `@file#section` and line ranges) | `src/app.js`, `src/mentions.js`, `src/attach.js` |
| `$` | Trigger `$skill-name` expert skill injection | `src/skills.js` |
| `Ctrl+K` | Open fuzzy Command Palette & Action Launcher (`/jump`) | `src/ui/command-palette.js` |
| `Ctrl+P` | Open framed Palette overlay (commands & quick models) | `src/app.js`, `src/palette.js` |
| `Ctrl+Y` | Open live DevTools & Telemetry overlay (`/devtools`) | `src/ui/devtools-panel.js` |
| `Ctrl+R` | Open incremental prompt history search overlay | `src/ui/history-overlay.js` |
| `Ctrl+T` | Toggle expanded/collapsed thinking blocks in transcript | `src/shortcuts.js`, `src/app.js` |
| `Ctrl+O` | Expand/collapse tool execution cards in transcript | `src/shortcuts.js`, `src/app.js` |
| `Ctrl+B` | Collapse/expand telemetry sidebar (narrows to 4-cell rail) | `src/shortcuts.js`, `src/app.js` |
| `Ctrl+G` | Toggle workflow progress detail while a run is active | `src/shortcuts.js`, `src/app.js` |
| `Ctrl+Z` / `Ctrl+X` | Pause / resume active workflow | `src/shortcuts.js`, `src/app.js` |
| `Ctrl+N` / `Ctrl+Shift+T` | Create a new session tab | `src/shortcuts.js`, `src/app.js` |
| `Ctrl+W` | Close active session tab | `src/shortcuts.js`, `src/app.js` |
| `Ctrl+Tab` | Cycle active session tab (supports CSI-u `\x1b[1;5I`) | `src/shortcuts.js`, `src/app.js` |
| `Ctrl+Shift+C` / `Ctrl+V` | Copy mouse-selected transcript lines / paste into composer | `src/app.js` |
| `Ctrl+U` | Clear prompt line | `src/shortcuts.js` |
| `Ctrl+C` | Cancel/deny active approval or exit HHR (code 130) | `src/app.js` |
| `PageUp` / `PageDown` | Scroll transcript / patchnotes up or down | `src/shortcuts.js`, `src/app.js` |
| `Esc` | Abort active generation or close active modal/popup | `src/app.js` |
| `Esc×2` | Open Rewind checkpoint picker (`/rewind`) | `src/ui/rewind-picker.js` |

### Approval & Mouse Controls
- **Tool Approval Card**: `1`/`y` (Allow once), `2`/`a` (Always allow), `3`/`n`/`Esc` (Deny), `↑/↓` + `Enter`, or left-click action buttons.
- **Mouse Support**: Click session tabs (`switch`, `new`, `close ×`), click transcript tool regions to toggle collapse, drag-select transcript text to auto-copy, click sidebar `Git` row to open `/git`, click sidebar `Workflow` rows to open `/workflow`, click footer model label to open `/models`, and scroll overlays with mouse wheel.

---

## 6. Interactive Slash & Colon Commands

### Session & Navigation
- `/sessions` — Browse and switch/delete open sessions
- `/new` — Create a new session tab
- `/rename [title]` — Rename the active session (opens prompt if omitted)
- `/close` — Close the active session tab
- `/context` — Show active model, provider, permission mode, cwd, session id, and recent messages
- `/history [filter]` — Search or list messages in the current session
- `/export [md|json|filename]` — Export active session transcript (plus evidence & workflow) to Markdown or JSON
- `/copy` — Copy the last assistant response to system clipboard (`pbcopy` / `clip` / `xclip`)
- `/jump` — Open the `Ctrl+K` fuzzy command & file palette
- `/shortcuts [query|audit]` — Open interactive keyboard shortcut reference or run keymap conflict audit
- `/bookmarks [list|add <name> [path]|del <name>|clear]` (alias `/bm`) — Manage persistent workspace path bookmarks
- `:clear` (aliases `:cls`, `/clear`) — Clear active session messages
- `:q` (aliases `/quit`, `/exit`) — Exit HHR cleanly

### Agent, Reasoning & Skills
- `/mode [build|plan|review|architect]` — Switch agent execution mode
- `/think [fast|balanced|deep|hyper]` — Inspect or set Hyper-Horizon reasoning depth
- `/think-trace` — Inspect the last turn's Hyper-Horizon cognitive trace
- `/decide <topic> :: <opt1> | <opt2> | ...` — Evaluate competing options with Tree-of-Thought Pareto matrix
- `/plan <task>` — Run a read-only planning turn
- `/review` — Review current git diff and surrounding code for concrete bugs/regressions (read-only)
- `/agents <task>` — Delegate up to 3 parallel read-only subagent investigations and integrate results
- `/init` — Inspect repository and create/update `AGENTS.md`
- `/compact` — Compact conversation history to reclaim context budget
- `/skills` — Browse built-in and local skills (`$skill-name` to invoke in prompt)
- `/skill-export [name|all]` — Export built-in skills into `.agents/skills/<name>/SKILL.md`

### Workflows, Verification & Rollback
- `/workflow [preset|goal|pause|resume|presets|export]` (alias `/wf`) — Open workflow overlay, launch a playbook (`auto`-matched if goal prose is given), pause/resume, or export Markdown
- `/presets [goal]` — List all 12 workflow presets or score best preset for a goal
- `/waves [preset] [goal]` — Preview parallel topological DAG execution waves and critical path
- `/resume` — List incomplete/paused workflow checkpoints
- `/macro [list|save <name> <c1> ;; <c2>|run <name> k=v|del <name>]` — Save and execute parameterized slash-command macros
- `/graph` — Open live task graph overlay
- `/evidence` — Open last-run verification evidence overlay
- `/timeline` — Open agent activity timeline overlay
- `/rollback` — Inspect TX journal rollback history & before/after comparisons
- `/rewind` — Open interactive file checkpoint rewind picker
- `/undo [confirm]` — Inspect working-tree changes or run `git checkout -- .` when confirmed

### Models, Providers & Safety
- `/models` / `/model [id]` — Open model picker or switch model (supports `provider:model` syntax and `local:<id>`)
- `/provider [use|add|key|test|remove]` — Open interactive provider manager or run subcommands directly
- `/permissions [auto|confirm|full]` — Open permission overlay or switch mode
- `/grounding [strict|standard|off]` — Inspect or set anti-hallucination guard level
- `/bench` — Probe active provider latency and report session generation speed (`t/s`)
- `/cost` — Display session token usage and cache hit telemetry

### Codebase Analysis, DevTools & Git
- `/devtools` — Open live telemetry, latency flame bars, memory, and event inspector (`Ctrl+Y`)
- `/bugswatter [dir] [report|focus]` — Open interactive folder picker or sweep target directory for bugs
- `/quickfix [dir]` — Run JS pre-checks (`node --check`, syntax/lint) and trigger a 1-round fix turn
- `/find <query>` — Instant file name + content search across the repo
- `/grep <pattern|/regex/> [subdir]` — Pure-Node bounded workspace grep
- `/tree [subdir]` — Show workspace directory tree with sizes
- `/pack <query>` — Rank and pack the most relevant files for a query under token budget
- `/refs <symbol> [subdir]` — Find definitions, exports, and references for an identifier
- `/callgraph [path]` — Extract function call graph, fan-in/fan-out hubs, and unreferenced helpers
- `/metrics [path]` (alias `/complexity`) — Measure LoC, comment density, cyclomatic branches, and nesting hotspots
- `/smells [path]` — Scan for empty catches, long functions, deep nesting, parameter bloat, and oversized files
- `/audit-sec [path]` — Static security and secret-entropy scan (masked secrets)
- `/todos [TAG]` — Scan `TODO`/`FIXME`/`HACK`/`XXX`/`BUG`/`NOTE` annotations
- `/budget [warnLines]` — Workspace code size and line-count budget report
- `/licenses` — Audit `package.json` and `node_modules` SPDX licenses
- `/dead-exports [dir]` — Detect unreferenced `module.exports` entries
- `/tests [path]` (alias `/untested`) — Map source files against tests to find coverage gaps
- `/watch [cmd]` — Run project check/test command (default `npm test`) and report pass/fail timing delta
- `/schema <file>` — Infer structural schema from JSON, JSONL, or CSV/TSV files
- `/logs <file>` — Parse logs/stack traces, cluster repeated errors, and count log levels
- `/ports [port] [filter]` — Inspect listening TCP sockets and probe ports
- `/probe <http(s)://url> [GET|HEAD]` — Read-only HTTP(S) probe (status, TTFB, headers, redirects, HTML title)
- `/env [path]` — Masked `.env*` inspection, `process.env` references, and binary toolchain check
- `/deps [path]` — Audit dependency manifests and check JS/TS import graph for cycles/missing imports
- `/git` — Open interactive Git stage/diff modal
- `/status` — Show active session, model, cwd, and `git status --short --branch`
- `/diff` — Show word-level colorized `git diff HEAD`
- `/branches` — List local and remote Git branches sorted by committer date
- `/stash [subcmd]` — Save, list, or pop Git working-tree stashes
- `/churn [maxCommits]` (alias `/gitlog`) — Inspect Git commit velocity, contributor breakdown, and file churn
- `/risk [baseRef]` — Score current Git diff blast radius and risky patterns (`0–100`)
- `/stats` — Framed telemetry card (LoC, complexity sparkline, test coverage, Git state, Horizon, RSS/heap)
- `/microbench [cmd]` — Benchmark command latency (5 iterations, p50/p95/p99)
- `/release [version]` — Run pre-release readiness checks and generate commit changelog

### System & Updates
- `/doctor` — Full environment, provider, key masking, repo snapshot, and subsystem self-checks
- `/health` — Combined quick diagnostics, module import graph, and toolchain sweep
- `/update` — Check for updates and install atomically
- `/patchnotes` / `/highlights` — Browse `PATCHNOTES.md` in an interactive scrollable modal
- `/version` — Print active `hhr-ai` version
- `/help` — Print available commands summary
