# HHR Multi-Agent Site Swarm (`src/swarm/`)

Parallel specialist agent orchestrator powering `hhr --swarm` (`1`–`12` agents, default `6`).

## Modules

- `orchestrator.js` — Phase 1 architect blueprint synthesis (`phaseArchitectBlueprint`, fallback `buildFallbackBlueprint`), parallel per-zone markup generation (`runSwarmBuild`), interactive refinement (`runSwarmRefine`), and markup sanitization (`sanitizeModelMarkup`, `isUsableMarkup`).
- `swarm-overlay.js` — Defines the 6 default zones (`zone-theme`, `zone-nav`, `zone-hero`, `zone-features`, `zone-showcase`, `zone-footer`) + extra band palette, compiles the live WebKitGTK6 swarm canvas (`buildSwarmCanvasHtml`), and exports standalone HTML (`assembleStandaloneHtml`).

See [Workbenches & GUIs](../../docs/workbenches-and-gui.md) and [CLI & Commands](../../docs/cli-and-commands.md).
