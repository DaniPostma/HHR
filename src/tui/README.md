# HHR TUI Presentation Helpers (`src/tui/`)

Shared gradient painters, word-level diff colorizers, and tool presentation utilities used across `src/app.js`, `src/theme.js`, and `src/ui/`.

## Modules

- `color-gradient.js` — `gradientText`, `gradientRule`, `renderDivider`, `renderWordmark`, `terminalCellWidth`, `truecolorEnabled`, `THEME_160`.
- `diff-colorizer.js` — `colorizeDiffWithWordiff`, `claudeHunkPairLines`, `firstModuleFunction`.
- `tool-presentation.js` — `safeToolDisplay`, `toolCallTitle`, `toolCardTitle`, `describeToolCall`, `summarizeToolResult`, `writeTextFileAtomic`, `safeExportFileName`.

See [TUI Internals & Rendering](../../docs/tui-internals.md).
