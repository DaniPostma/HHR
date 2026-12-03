# HHR App Compiler — Forge (`src/forge/`)

Single-shot web app and interactive dashboard compiler powering `hhr --forge`.

## Modules

- `orchestrator.js` — Resolves provider/model config, prompts the gateway for structured app specs (`generateForgeSpec`, `refineForgeSpec`), and provides deterministic offline/fallback specs (`buildFallbackForgeSpec`).
- `compiler.js` — Compiles structured zone fragments (`forge-topbar`, `forge-kpis`, `forge-visual`, `forge-actions`, `forge-table`, command palette) and embeds interactive client runtime scripts into standalone HTML (`assembleStandaloneForgeHtml`, `buildForgeShellHtml`).
- `design-tokens.css` — Dark/light theme tokens injected into compiled Forge output.

See [Workbenches & GUIs](../../docs/workbenches-and-gui.md) and [CLI & Commands](../../docs/cli-and-commands.md).
