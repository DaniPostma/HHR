# HHR-STUDIO v1.0.0 — Autonomous Execution Plan & Architecture Charter

> **Target Branch:** `feat/hhr-studio-v1.0.0` (in `/home/dxn1/mysite/tui`)  
> **Unified Version:** `1.0.0` (`hhr-studio v1.0.0 (built on hhr core)`)  
> **Source Consolidated From:** `/home/dxn1/Desktop/HHR-STUDIO` + `hhr` core workspace  
> **Aesthetic Doctrine:** Islands Dark over Reactive `#000000` White Dot-Matrix Canvas (Android Studio New UI / IntelliJ Islands ergonomics fused with native multi-agent swarm orchestration)

---

## 1. Mandatory Rules & Engineering Charter (Consolidated from `/rules`)

1. **`rule1.md` & `rule7.md` — Genuine Code Density, Zero Fabrication:**
   - Every C++ header/source pair must contain authentic, hand-crafted executable systems code.
   - Strictly forbidden: generator scripts (`node -e`, `python3`, `awk`), numbered clones (`fn1..fnN`), whitespace padding, or hollow boilerplate.
2. **`rule2.md` — Zero Hallucinations & Sync Discipline:**
   - Only use real POSIX/Linux/STL/GTK4/WebKitGTK6/SQLite3/Git CLI/libcurl ABIs verified on host (`dlopen` for shared libraries where `-dev` headers are absent).
   - Keep JS CLI routers clean (`node --check` + `npm run lint:all && npm test` green).
3. **`rule3.md` — Resilience & Deep Imperative Execution:**
   - Real OS fallbacks (software rendering/headless verification alongside live GTK4 Wayland/X11 surface, dynamic `dlopen` ABI loading for `libgtk-4.so.1`, `libwebkitgtk-6.0.so.4`, `libsqlite3.so.0`, `libcurl.so.4`).
   - Concise non-obvious engineering comments explaining invariants and threading/ABI boundaries.
4. **`rule4.md` & `rule8.md` — Continuous Execution & Atomic Green Commits:**
   - Build and test continuously after every subsystem (`cmake --build build && ctest --test-dir build --output-on-failure && ./build/hhr-studio --headless-check`).
   - Commit only on verified green builds (`studio(<scope>): ...`). Rollback (`git reset --hard HEAD`) if 3 targeted fixes fail on a broken build.
5. **`rule5.md` & `rule6.md` — Batched Parallelism & Full Wiring:**
   - One UI component / subsystem class per `.hpp` / `.cpp` pair.
   - Zero `// TODO`, zero dead callbacks, zero empty buttons, zero random hardcoded hex literals outside `DesignTokens.hpp`.

---

## 2. Architecture Layout (`include/hhr/studio/` + `src/studio/`)

```text
include/hhr/studio/ & src/studio/
├── core/        # Version.hpp, EventBus, CommandRegistry, ConfigStore, ProjectManager, Application, KeymapRegistry, VimModalEngine
├── theme/       # DesignTokens, DotPatternState, DotMatrixRenderer, IconAtlas, FontManager
├── platform/    # DynLibLoader, Gtk4Abi (dlopen GTK4/Cairo/Pango/WebKit6/SQLite3), HostWindow
├── docking/     # DockNode, DockTabGroup, DockManager, ToolWindowStrip, FloatingWindowHost, LayoutSerializer
├── editor/      # PieceTable, UndoTree, CursorSet, FoldingEngine, SyntaxHighlighter (+ C++/Asm/Py/JSON/CMake/TS/Rust lexers), DiagnosticsOverlay, CompletionEngine
├── lsp/         # JsonRpcTransport, LspClient, LspManager, SymbolIndex, HoverProvider, DiagnosticsStore
├── execution/   # CMakeParser, BuildManager, RunConfigManager, Vt100Parser, PtySession, BreakpointManager, GdbMiDriver
├── vcs/         # DiffEngine, GitRepository, GitLogModel
├── agent/       # LlmHttpClient, ContextPacker, WorkerPool, CommanderAgent, AgentOrchestrator, InlineDiffApplier, AutonomousLoopRunner
├── intentions/  # IntentionActionRegistry, MissingIncludeFix, RefactorExtractFunction, AiExplainSymbolAction, AiGenerateTestsAction
├── profiler/    # SystemMetricsSampler (/proc), InferenceTelemetry
├── crash/       # CrashReportParser, Addr2LineResolver, AsanTraceAnalyzer, CrashAiFixDispatcher
├── assets/      # ProceduralIconFallback, SvgRasterizer, AssetExporter, CppHeaderBytePacker, ImageGenService
├── preview/     # LiveCanvasPreview, PreviewInputSimulator, VisualNodeInspector, StateMutationTracker, ShaderPreviewHost
├── tools/       # SqliteBrowserEngine, SqlQueryRunner, HttpScratchpadParser, HttpExecutor, HexDumpFormatter, RegexTesterEngine
└── ui/
    ├── onboarding/  # SplashOverlayWidget, ToolchainScanWizardPage, KeymapLayoutWizardPage, WelcomeHubWindow, NewProjectDialog, CloneRepoDialog
    ├── toolbar/     # MainTopToolbar, ProjectSwitcherWidget, GitBranchWidget, BreadcrumbBar, RunConfigSelectorWidget
    ├── statusbar/   # MainStatusBar + live status segments
    ├── editor_ui/   # EditorTabBar, EditorSplitContainer, CodeEditorWidget, EditorGutterWidget, EditorMinimapWidget, AutocompletePopup, HoverTooltipWidget, InlinePromptBar, SideBySideDiffWidget, InlineGhostTextRenderer, IntentionLightbulbPopup, EditorPreviewSplitView, HttpResponseSplitPane, GutterColorSwatchPopup
    ├── panels/      # ProjectTreePanel, StructureOutlinePanel, BookmarksPanel, CommitPanel, GitLogPanel, BuildOutputPanel, RunConsolePanel, DebugVariablesPanel, DebugCallStackPanel, MemoryHexPanel, ProblemsPanel, TerminalPanel, FindUsagesPanel, EventLogPanel, CommanderPanel, SwarmMonitorPanel, ProfilerPanel, LogStreamPanel, DatabaseInspectorPanel, TargetManagerPanel, BuildMatrixPanel, CrashInsightsPanel, DependencyTreePanel
    └── dialogs/     # SearchEverywhereModal, SettingsDialog, KeymapEditorPage, AgentModelsSettingsPage, AboutStudioDialog, AssetStudioDialog, NewProjectAiPromptPage, RefactorRenameDialog, RefactorExtractDialog, KeyboardShortcutsOverlay
```

---

## 3. Verification Phases

- **Phase 0:** CMake build root, `Version.hpp` (`1.0.0`), `hhr studio` + `hhr-studio` CLI integration, `--version` / `--headless-check` green.
- **Phase 1:** Core foundation (`EventBus`, `CommandRegistry`, `ConfigStore`, `KeymapRegistry`, `VimModalEngine`), `DesignTokens`, `DotMatrixRenderer` (obsidian `#000000` + cursor Gaussian glow + wavefront + raindrop shimmer), `IconAtlas`, GTK4 `dlopen` host + tests.
- **Phase 2:** Docking layout tree, 4-stage onboarding wizard + live OS toolchain probe, Android Studio New UI toolbar + status bar + project templates (`git init`) + tests.
- **Phase 3:** `PieceTable` + undo tree + multi-cursor + multi-language lexers + LSP JSON-RPC 2.0 client + editor/gutter/minimap/diff/ghost-text widgets + tests.
- **Phase 4:** CMake build runner, POSIX `openpty`/`forkpty` VT100 terminal, GDB MI debugger, Git VCS diff/commit/log + 14 core tool panels + tests.
- **Phase 5:** Multi-agent Swarm (`CommanderAgent`, SSE HTTP streaming, diff hunks), Intentions, Crash Symbolicator (`addr2line`/ASan), `/proc` Profiler, Asset Studio, Live Canvas Preview, SQLite3 (`dlopen`) & HTTP scratchpad, remaining panels & modal dialogs + tests.
- **Phase 6:** Desktop launcher + `~/.local/bin/hhr-studio` wiring, visual/token compliance audit (zero hardcoded UI colors outside `DesignTokens.hpp`), full CTest + headless-check + `npm test` verification before completion.
