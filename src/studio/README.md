# `hhr-studio` C++20 Core (`src/studio/`)

Native C++20 desktop IDE core (`v1.0.0`, `"Obsidian Islands"`), paired with public headers under `include/hhr/studio/` and unit tests under `tests/studio/`.

## Layout (17 Subsystems)

- `core/` — `Application`, `CommandRegistry`, `ConfigStore`, `EventBus`, `KeymapRegistry` (IntelliJ & VS Code presets), `VimModalEngine`, `ProjectManager`, `RecentProjectsStore`
- `theme/` — `DesignTokens` (`#000000` dot-matrix + Islands Dark palette), `DotMatrixRenderer`, `DotPatternState`, `FontManager`, `IconAtlas`
- `platform/` — `DynLibLoader`, `Gtk4Abi` (runtime `dlopen` for GTK4/WebKitGTK6/GLib/GObject), `HostWindow`
- `docking/` — `DockManager`, `DockNode`, `DockTabGroup`, `FloatingWindowHost`, `LayoutSerializer`, `ToolWindowStrip`
- `editor/` — `PieceTable`, `CursorSet`, `FoldingEngine`, `SyntaxHighlighter`, `CompletionEngine`
- `lsp/` — `JsonRpcTransport`, `LspClient`, `SymbolIndex`
- `execution/` — `BuildManager`, `CMakeParser`, `GdbMiDriver`, `PtySession`, `Vt100Parser`
- `vcs/` — `GitRepository`
- `agent/` — `CommanderAgent`, `ContextPacker`, `LlmHttpClient`
- `intentions/`, `profiler/`, `crash/`, `assets/`, `preview/`, `tools/` (HTTP scratchpad, Regex tester, SQLite browser)
- `ui/` — `onboarding/`, `toolbar/`, `statusbar/`, `editor_ui/`, `panels/`, `dialogs/` (shared HTML escaping via [`include/hhr/studio/ui/HtmlEscape.hpp`](../../include/hhr/studio/ui/HtmlEscape.hpp))

## Build, Test & Run

```bash
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j
ctest --test-dir build --output-on-failure
./build/hhr-studio --headless-check
```

Or launch via the CLI wrapper: `hhr --studio` (pass `--rebuild-studio` to force rebuild).

See [`docs/hhr-studio.md`](../../docs/hhr-studio.md) and [`STUDIO_EXECUTION_PLAN.md`](../../STUDIO_EXECUTION_PLAN.md).
