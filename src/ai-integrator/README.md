# HHR AI Repo Integrator (`src/ai-integrator/`)

Analyzes an arbitrary codebase or single file and prepares tailored AI assistant wiring (`hhr --add-ai`, `--add-ai-tui`, `--add-ai-gui`).

## Module

- `inspector.js` — `findProjectRoot`, `detectFrameworks`, `resolveSurfaceTag` (`auto` | `tui` | `gui`), `inspectTargetForAi`, `buildAddAiPrompt`.

See [Workbenches & GUIs](../../docs/workbenches-and-gui.md) and [CLI & Commands](../../docs/cli-and-commands.md).
