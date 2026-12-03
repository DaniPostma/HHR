# Workbenches & GUIs

HHR includes a 60fps terminal compositor plus seven specialized interactive workbenches spanning desktop GUIs, web crawling, app compilation, multi-agent site generation, security auditing, Solana strategy analysis, and AI integration.

---

## 1. 60fps TUI Compositor & Overlays (`src/compositor.js`, `src/ui/`)

The default `hhr` terminal experience uses a double-buffered `CellGrid` (`src/compositor.js`) wrapped in **synchronized DEC 2026 frames** (`\x1b[?2026h ... \x1b[?2026l`) to eliminate tearing in modern terminals (Kitty, WezTerm, Ghostty), with automatic ANSI-256, `NO_COLOR`, and `HHR_ASCII=1` box-drawing fallbacks (`╭╮╰╯` vs `+-|`).

### Core TUI Surfaces (`src/ui/`)
- **Session Tab Bar (`tabs.js`)**: Multi-session tabs with hover detection, `×` close hit-testing, `Ctrl+N`/`Ctrl+Shift+T` new tab, `Ctrl+W` close, `Ctrl+Tab` cycle.
- **Telemetry Sidebar (`sidebar.js`)**: Windowed workflow progress, token/cache usage (`TOKENS & CACHE`), generation speed (`t/s`), and workspace/Git state (`WORKSPACE & SYSTEM`); narrows to a 4-cell rail via `Ctrl+B`.
- **Prompt Box & Inline Popups (`prompt-box.js`, `file-picker.js`)**: Mode-colored composer (`build`, `plan`, `review`, `architect`), blinking cursor delta, live token count, DECSET 2004 bracketed paste, scrollable `/` command popup, and fuzzy `@file` / `@dir` picker (`@README.md#Usage`).
- **Rich Transcript (`transcript.js`, `wordiff.js`)**: Collapsible thinking rails (`Ctrl+T`), syntax-highlighted fenced code blocks, GFM pipe tables, GitHub callouts (`[!NOTE|TIP|IMPORTANT|WARNING|CAUTION]`), task checkboxes, paired intra-line word-diff highlighting preserving syntax foreground colors, scrollable inline diffs, and collapsible tool cards (`Ctrl+O`).
- **Interactive Overlays**:
  - `Ctrl+K` / `/jump` (`command-palette.js`) — fuzzy command + workspace file launcher with usage frequency ranking, `highlightQueryMatches`, and right-rail scrollbar
  - `Ctrl+Y` / `/devtools` (`devtools-panel.js`) — live frame latency flame bars, RSS/heap metrics, gauges, and scrollable event telemetry log
  - `Ctrl+R` (`history-overlay.js`) — incremental session prompt history search with match highlighting & scrollbar
  - `Esc×2` / `/rewind` (`rewind-picker.js`) — checkpoint file restore
  - `/git` (`git-overlay.js`) — stage/unstage/diff viewer with compact `+added -removed` stat pills & scrollbars
  - `/workflow` (`workflow-view.js`) — preset browser, active step progress, and continuation runner
  - `/models` (`model-picker.js`), `/update` (`update-modal.js`), `/shortcuts` (`shortcuts.js`)

---

## 2. Desktop GUI (`hhr --gui`)

Two backends are supported under `gui/`:

### Native GTK4 / WebKitGTK6 Desktop (`gui/native/`, default)
- Compiled on demand into `gui/native/hhr_native_gui.node` via `gui/native/build.js` and hosted by `gui/native/native-host.js`.
- C++17 modules bundle HTML/CSS/JS (`app_bundle.cpp`, `theme_styles.cpp`, `theme_tokens.cpp`, `chat_feed.cpp`, `diff_renderer.cpp`, `syntax_highlight.cpp`, `syntax_diff.cpp`, `tool_cards.cpp`, `thinking_card.cpp`, `approval_modal.cpp`, `command_palette.cpp`, `devtools_modal.cpp`, `workspace_drawer.cpp`, `skills_drawer.cpp`, `sys_prompts_panel.cpp`, `workflow_modal.cpp`, `session_search.cpp`).
- Communicates with `src/gui-bridge.js` (`createBridgeSession`) over JSON messages (`window.__hhrReceive` / `hhrBridge`), exposing live model/provider switching, thinking-level selector, theme toggle (`light`/`dark`), workspace tree picker (`zenity`), skills catalog, and custom system prompt profiles (`gui/sys_prompts/`).
- Default dimensions: `1240×840` (`980×700` with `--compact`).

### Python Tkinter Fallback (`hhr --gui tk`, `gui/launcher.py`, `gui/app.py`)
- Zero-compile desktop fallback using `python3` + `tkinter` (`gui/widgets.py`, `gui/theme.py`, `gui/bridge_client.py`).
- Automatically used if `native` fails to initialize unless `--native` is explicitly requested.
- Run self-test via `hhr --gui selftest` (native) or `python3 gui/launcher.py selftest`.

---

## 3. HHR Hack Security Workbench (`hhr --hack`)

Located under `hack/` (`hack/bridge.js`, `hack/native/`):
- **Native Addon**: Compiles `hack/native/*.cpp` into `hack/native/hhr_hack_gui.node` (`1280×840`, compact `1000×720`, dark theme, window title `HHR-OFFENSE`).
- **Security Persona**: Creates a `createHackBridgeSession` wrapping `createBridgeSession` with `persona: 'offense'` and `sysPrompt: 'security-auditor.md'`.
- **Built-in Panels & Tools**:
  - **Topology Graph (`topology_graph.cpp`)**: Combines `securityScanner`, `astQueries.analyzeModuleCallGraph`, `depAudit`, and `portInspector` into a live node/alert graph.
  - **Crypto Codec (`crypto_codec.cpp`, `decodeCodec`)**: Offline `b64_encode`/`b64_decode`, `hex_encode`/`hex_decode`, `url_encode`/`url_decode`, `sha256`, and `jwt_decode`.
  - **Agent Console & Audit Views**: Interactive shell execution (`runDirectShellCommand`), `exec_plan_panel`, `workspace_audit`, `tool_sec_audit`, and AI chat.
- Test with `hhr --hack selftest`.

---

## 4. Live Web Crawler (`hhr --crawl`)

Located under `src/crawl/` (`seed-resolver.js`, `crawler.js`, `extractor.js`, `synthesizer.js`, `live-overlay.js`, `report-view.js`):
- **Seed Resolution**: Accepts either a direct `http(s)` URL/domain or a natural-language search topic (resolved concurrently via DuckDuckGo HTML + Open APIs with 4.5s timeout; respects `HHR_NO_NETWORK=1` and blocks localhost/private-network targets).
- **GUI Mode (`--gui`, auto when `DISPLAY`/`WAYLAND_DISPLAY` is set)**: Opens a WebKitGTK6 window with a target form, live crawl overlay, and compiled Markdown report viewer with follow-up Q&A.
- **Headless Mode (`--headless`, `--json`, `--dry-run`)**: Fetches up to `--max-pages` (default `6`) across `--depth` hops (default `1`), optionally restricted with `--same-origin`.
- **Archive**: Saves compiled Markdown reports to `~/.local/share/hhr-ai/crawls/<slug>/report.md` (or `$HHR_CRAWL_DIR/<slug>/report.md`).

---

## 5. Single-Shot App Compiler (`hhr --forge`)

Located under `src/forge/` (`compiler.js`, `orchestrator.js`, `design-tokens.css`):
- Compiles a single-file interactive web app or telemetry dashboard (`index.html`) from a natural-language prompt (`--theme dark|light`, `--out ./hhr-forge-out`).
- Structured into composable UI zones (`forge-topbar`, `forge-kpis`, `forge-visual`, `forge-actions`, `forge-table`) with command palette actions and deterministic fallback specs when offline or without `--model`.
- With `--gui`, launches a live WebKitGTK6 preview canvas supporting interactive prompt refinement (`refineForgeSpec`).

---

## 6. Multi-Agent Site Swarm (`hhr --swarm`)

Located under `src/swarm/` (`orchestrator.js`, `swarm-overlay.js`):
- Orchestrates `1`–`12` parallel specialist agents (default `6`) to generate and assemble a multi-section site into `./hhr-site/index.html` (or `--out <path>`).
- Default 6 zones: `zone-theme` (Theme), `zone-nav` (Nav), `zone-hero` (Hero), `zone-features` (Features), `zone-showcase` (Showcase), `zone-footer` (Footer), plus up to 6 additional bands (`Metrics`, `Benchmarks`, `FAQ`, `Pricing`, `Workflow`, `Security`).
- With `--gui`, streams live zone updates into a WebKitGTK6 Swarm canvas (`__hhrSwarm`).

---

## 7. Solana Market & Backtest Studio (`hhr --trade`)

Located under `trade/` (`wallet.js`, `base58.js`, `rpc.js`, `market-feed.js`, `strategy-engine.js`, `executor.js`, `bridge.js`, `qr-svg.js`, `trade/native/`):
- **Native Addon (`HHR-TRADER v1.4`)**: `trade/native/hhr_trade_gui.node` (`1400×880`, compact `1120×740`) with live candlestick/OHLCV chart script, QR deposit SVG, paper portfolio ledger, and live/paper execution controls.
- **Wallet & Signing (`trade/wallet.js`)**: Generates and stores an Ed25519 Solana keypair in `~/.hhr/trade-wallet.json` (`0600`) using Node's native `crypto` module (`signSolanaTransaction` for Legacy and v0 `VersionedTransaction` payloads). Config lives in `~/.hhr/trade-config.json`; paper portfolio state (`15.0 SOL` starting default) lives in `~/.hhr/trade-paper-state.json`.
- **4 Quantitative Strategies (`trade/strategy-engine.js`)**:
  - `fomo_velocity_breakout` — Velocity Breakout (SL `-18%`, BE `+28%`, TP1 `+42%`, TP2 `+140%`, moonbag trail `-22%`)
  - `pump_graduation_sniper` — Pump.fun Graduation Sniper (SL `-20%`, BE `+30%`, TP1 `+55%`, TP2 `+185%`, trail `-24%`)
  - `dip_reclaim_scalper` — EMA9 Pullback & Reclaim Scalper (SL `-13%`, BE `+18%`, TP1 `+34%`, TP2 `+88%`, trail `-16%`)
  - `whale_flow_climax` — Whale Flow & Vol-Acceleration Runner (SL `-22%`, BE `+32%`, TP1 `+65%`, TP2 `+240%`, trail `-25%`)
- **CLI Subcommands**: `hhr --trade wallet`, `hhr --trade scan`, `hhr --trade backtest [query]`, `hhr --trade hub`.

---

## 8. AI Repo Integrator (`hhr --add-ai`)

Located under `src/ai-integrator/inspector.js` and `src/cli/cmd-add-ai.js`:
- Detects project root (`package.json`, `pyproject.toml`, `requirements.txt`, `Cargo.toml`, `go.mod`, `.git`), language, and frameworks (`react`, `nextjs`, `vue`, `svelte`, `express`, `fastify`, `fastapi`, `flask`, `tkinter`, `gtk`, `electron`, CLI libraries).
- Chooses `--tui` or `--gui` target surface (explicit via `--add-ai-tui` / `--add-ai-gui` / `--tag`, or auto-detected) and generates a tailored integration prompt (`--dry-run` previews without editing).

---

## 9. HHR-2 Multi-Agent Workflow Orchestrator (`hhr --hhr-2` / `hhr hhr-2`)

Located under `src/hhr2/` (`roles.js`, `engine.js`, `tui.js`, `gui-html.js`) and `src/cli/cmd-hhr2.js`:
- **Specialist Team Blueprints (`roles.js`)**: Coordinates `coordinator`, `researcher`, `builder`, `reviewer`, `verifier`, and `documenter` roles across 4 built-in multi-agent team blueprints (`full-stack-team`, `bug-hunter-swarm`, `security-audit-team`, `overnight-prd-loop`) or any of the 12 `workflows/presets.js` presets.
- **Grounded DAG Engine (`engine.js`)**: Indexes the workspace via `rankRepoMapPageRank` and `discoverBuildSystems` (`src/indexer.js`), compiles parallel execution waves & critical path via `computeExecutionWaves` (`src/workflows/scheduler.js`) + `createTaskGraph` (`src/taskgraph.js`), flags overlapping write locks (`detectFileLockConflicts`), spawns 1-shot targeted repairs (`addRepairTask`) with automatic dependent unblocking, and runs either `SIM` preview waves or `--live` `runTurn` execution.
- **Synchronized TUI & GTK4/WebKitGTK6 Dashboard (`tui.js`, `gui-html.js`, `src/ui/orchestrator-view.js`)**: Provides a 3-pane DEC 2026 terminal cockpit (`HHR_NO_COLOR=1` / `HHR_ASCII=1` safe), Mermaid `flowchart LR` DAG export (`--mermaid`), and an interactive dark SVG/HTML canvas bridged live to `gui/native/native-host.js` under `--gui` (plus standalone `--out` export).
- **Composable Pipeline CLI (`hhr --flow` / `src/cli/cmd-flow.js` + `src/ui/orchestrator-view.js`)**: Exposes `PipelineRunner`, `WorkflowGateRunner`, `composeWorkflows`, SVG Bezier wave visualizer, Mermaid/Markdown export, and interactive TUI cockpit directly from CLI.
- **Desktop GUI Enhancements (`gui/widgets.py`, `gui/app.py`, `gui/native/workflow_modal.cpp`)**: Python Tkinter cards support `#{1,6}` headings, GitHub `[!NOTE|TIP|IMPORTANT|WARNING|CAUTION]` callouts, blockquotes, checkboxes, links/italic/strike, dynamic `package.json` versioning, and horizontal code block scrollbars; native GTK4 `workflow_modal.cpp` renders per-step chips above the planned waves output.
