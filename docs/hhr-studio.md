# `hhr-studio` C++20 Reference

Technical architecture reference for **HHR-STUDIO (`v1.0.0`, codename `"Obsidian Islands"`)** — the native C++20 desktop IDE core in `include/hhr/studio/`, `src/studio/`, and `tests/studio/`.

---

## 1. Build Targets & CLI Entrypoints

Defined in root `CMakeLists.txt` (requires CMake `>= 3.16`, C++20, `Threads::Threads`, `dl`, `util`):

| Target | Type | Sources |
| :--- | :--- | :--- |
| `hhr_studio_core` | Static Library | All `src/studio/**/*.cpp` except `src/studio/main.cpp` |
| `hhr-studio` | Executable | `src/studio/main.cpp` linked against `hhr_studio_core` |
| `hhr_studio_tests` | Test Executable | `tests/studio/*.cpp` registered as CTest `hhr_studio_unit_tests` |

Launch via `./build/hhr-studio` or `hhr --studio` (`bin/hhr-studio.js` / `src/cli/launch-studio.js`):

| Flag | Behavior |
| :--- | :--- |
| `-v`, `--version` | Print `hhr-studio v1.0.0 (built on hhr core)` (`Version.hpp`) and exit `0`. |
| `-h`, `--help` | Print CLI help and exit `0`. |
| `--project <dir>`, `--cwd <dir>`, `<dir>` | Open workspace directory directly (canonicalized via `std::filesystem::weakly_canonical`). |
| `--onboarding`, `--reset-onboarding` | Force the 4-stage onboarding wizard regardless of saved settings. |
| `--headless-check`, `--selftest` | Initialize subsystems, render a `640×360` RGBA dot-matrix buffer (`921,600` bytes), execute `build.project`, verify shell HTML, and exit `0` if valid (`1` otherwise). |
| `--safe-mode` | Boot with default layout and zero external plugins. |
| `--rebuild-studio` | Launcher-only flag forcing CMake configure & rebuild before execution. |

---

## 2. Visual System: Obsidian Dot-Matrix & Islands Dark (`theme/`)

All color and spatial metrics live in `include/hhr/studio/theme/DesignTokens.hpp` (`RgbaColor` tokens):
- **Canvas & Island Surfaces**: `canvas_obsidian` (`#000000`), `editor_surface` (`#07080A`), `island_base` (`#0B0D10`), `island_elevated` (`#0E1116`), `popup_surface` (`#12151B`), `hover_surface` (`#171B22`), `selection_fill` (`#1E293B`).
- **Hairline Borders & Accents**: `border_subtle` (`#1C2128`), `border_focus` (`#2D3542`), `border_active_accent` / `accent_blue` (`#3B82F6`), `accent_green` (`#10B981`), `accent_amber` (`#F59E0B`), `accent_red` (`#EF4444`), `accent_cyan` (`#38BDF8`).
- **Reactive White Dot-Matrix**: `dot_spacing_px = 22`, `dot_radius_px = 0.65`, `dot_base_alpha = 0.08`, cursor peak alpha `0.42` (`140px` Gaussian radius), and wavefront alpha `0.34`. `DotMatrixRenderer` both renders RGBA software buffers and emits a WebKit HTML5 `<canvas>` script (`hhr-dot-matrix-canvas`).
- **Typography & Spatial Rhythm**: 4px grid (`unit_px = 4`, `island_gap_px = 8`, `island_radius_px = 10`, `control_radius_px = 6`), `Inter` 13px UI font, `JetBrains Mono` 13px editor font, `40px` top toolbar, `26px` status bar, `38px` side tool strips.

---

## 3. Subsystem Architecture (17 Directories)

| Directory | Headers (`include/hhr/studio/`) & Sources (`src/studio/`) | Responsibilities |
| :--- | :--- | :--- |
| `core/` | `Application`, `CommandRegistry`, `ConfigStore`, `EventBus`, `KeymapRegistry`, `IntelliJKeymapPreset`, `VsCodeKeymapPreset`, `ProjectManager`, `RecentProjectsStore`, `ShortcutChord`, `Version`, `VimModalEngine` | Lifecycle, typed pub/sub event bus, command registry, config persistence, recent projects, chord parser (`Shift+Shift`, multi-stroke chords), and Vim state machine. |
| `theme/` | `DesignTokens`, `DotMatrixRenderer`, `DotPatternState`, `FontManager`, `IconAtlas` | Obsidian Islands tokens, physics-stepped dot-matrix canvas/RGBA renderer, font configuration, and procedural icon atlas. |
| `platform/` | `DynLibLoader`, `Gtk4Abi`, `HostWindow` | Zero-dev-header runtime `dlopen` loader binding GTK4 (`libgtk-4.so.1` / `libgtk-3.so.0`), WebKitGTK (`libwebkitgtk-6.0.so.4` / `libwebkit2gtk-4.1.so.0`), GLib, and GObject; headless & windowed host abstraction. |
| `docking/` | `DockManager`, `DockNode`, `DockTabGroup`, `FloatingWindowHost`, `LayoutSerializer`, `ToolWindowStrip` | Binary split dock tree, left/right vertical tool strips (`38px`), panel toggles, floating windows, and layout serialization. |
| `editor/` | `PieceTable`, `CursorSet`, `FoldingEngine`, `SyntaxHighlighter`, `CompletionEngine` | O(log n) piece-table text buffer, multi-cursor selection management, code folding, multi-language syntax lexing, and completion engine. |
| `lsp/` | `JsonRpcTransport`, `LspClient`, `SymbolIndex` | JSON-RPC 2.0 `Content-Length` framing, LSP client lifecycle, and directory-wide `SymbolIndex`. |
| `execution/` | `BuildManager`, `CMakeParser`, `GdbMiDriver`, `PtySession`, `Vt100Parser` | CMake target discovery, build orchestration, POSIX PTY terminal session, VT100 escape parser, and GDB Machine Interface (`MI`) debugger driver. |
| `vcs/` | `GitRepository` | Git status, branch/ahead/behind parsing, diff inspection, commit/log model. |
| `agent/` | `CommanderAgent`, `ContextPacker`, `LlmHttpClient` | Embedded AI Commander sidebar, workspace context packer, and HTTP/SSE client. |
| `intentions/` | `IntentionActionRegistry` | Context-aware quick fixes and refactoring intention actions (`Alt+Enter` / `Ctrl+.`). |
| `profiler/` | `SystemMetricsSampler` | Real-time host CPU/memory telemetry sampler feeding `ProfilerPanel`. |
| `crash/` | `CrashReportParser` | Crash stack-trace parsing and symbol resolution support. |
| `assets/` | `ProceduralAssetStudio` | Procedural icon/asset generation and export. |
| `preview/` | `LiveCanvasPreview` | Embedded live UI/HTML preview canvas. |
| `tools/` | `HttpScratchpadParser`, `RegexTesterEngine`, `SqliteBrowserEngine` | Built-in `.http` scratchpad parser, regex tester, and SQLite browser engine. |
| `ui/onboarding/` | `SplashOverlayWidget`, `ToolchainScanWizardPage`, `KeymapLayoutWizardPage`, `WelcomeHubWindow`, `NewProjectDialog`, `CloneRepoDialog` | 4-stage onboarding hub, project creator (scaffolds `README.md`/CMake), repo cloner, and toolchain scanner. |
| `ui/toolbar/`, `ui/statusbar/`, `ui/editor_ui/`, `ui/panels/`, `ui/dialogs/` | `MainTopToolbar`, `MainStatusBar`, `CodeEditorWidget`, `EditorTabBar`, `EditorGutterWidget`, `EditorMinimapWidget`, `AutocompletePopup`, `InlineGhostTextRenderer`, `InlinePromptBar`, `SideBySideDiffWidget`, 14 tool panels (`ProjectTreePanel`, `StructureOutlinePanel`, `BookmarksPanel`, `CommitPanel`, `GitLogPanel`, `BuildOutputPanel`, `ProblemsPanel`, `TerminalPanel`, `FindUsagesPanel`, `CommanderPanel`, `ProfilerPanel`, `DebugCallStackPanel`, `DebugVariablesPanel`, `DatabaseAndCrashPanel`), `SearchEverywhereModal`, `SettingsDialog` | Full Islands Dark IDE chrome, side-by-side diff, inline AI prompt bar, ghost text, debugger/profiler/database panels, and Search Everywhere modal. |

---

## 4. Keymaps & Vim Modal Engine

- **IntelliJ Preset (default, `keymap.preset = "intellij"`)**: `Shift+Shift` Search Everywhere, `Ctrl+Shift+A` Find Action, `Ctrl+Alt+S` Settings, `Ctrl+Shift+F` Find in Files, `Ctrl+I` Inline Agent, `Alt+Enter` Intentions, `Ctrl+F9` Build, `Shift+F10` Run, `Shift+F9` Debug, `F8`/`F7`/`F9` Step Over/Into/Resume, `Alt+1..4` tool panels, `Alt+0` AI Commander, `Alt+F12` Terminal.
- **VS Code Preset (`keymap.preset = "vscode"`)**: `Ctrl+P` Search Everywhere, `Ctrl+Shift+P` Command Palette, `Ctrl+,` Settings, `Ctrl+Shift+K` Delete Line, `Ctrl+.` Intentions, `F12` Go to Definition, `F2` Rename, `Ctrl+Shift+B` Build, `Ctrl+F5` Run, `F5` Debug/Resume, `F10`/`F11` Step Over/Into, `Ctrl+Shift+E/G/M/A` panels, `Ctrl+\`` Terminal.
- **Vim Modal Engine (`editor.vim_mode`)**: Supports `Normal`, `Insert`, `Visual`, `VisualLine`, and `CommandLine` modes with repeat counts, operators (`dd`, `yy`, `p`, `u`, Ex commands, `/`), and live status-bar mode indicator.

---

## 5. CTest Suites (`tests/studio/`)

Run `ctest --test-dir build --output-on-failure` to execute `hhr_studio_tests` (`tests/studio/test_main.cpp`):
1. `version_contract` — verifies `hhr::studio::version_info()` (`1.0.0` banner)
2. `core_and_theme_subsystem` (`test_core_theme.cpp`)
3. `docking_onboarding_chrome` (`test_docking_onboarding.cpp`)
4. `editor_lsp_engine_ui` (`test_editor_lsp.cpp`)
5. `execution_pty_vcs_panels` (`test_execution_vcs.cpp`)
6. `agent_profiler_sqlite_tools_dialogs` (`test_agent_tools_ui.cpp`)
