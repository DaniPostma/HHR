# HHR-2 Multi-Agent Orchestrator (`src/hhr2/`)

Interactive AI workflow orchestrator combining specialist role blueprints, PageRank repository grounding, Kahn DAG execution waves, file-ownership conflict detection, targeted 1-shot failure repair, a synchronized DEC 2026 TUI cockpit, and a GTK4/WebKitGTK6 (plus standalone HTML) dashboard.

## Modules

- `roles.js` — `ORCHESTRATOR_ROLES` (`coordinator`, `researcher`, `builder`, `reviewer`, `verifier`, `documenter`), `ORCHESTRATION_BLUEPRINTS` (`full-stack-team`, `bug-hunter-swarm`, `security-audit-team`, `overnight-prd-loop`), legacy preset bridging (`src/workflows/presets.js`), and build/test gate inference.
- `engine.js` — `createHhr2Session` DAG orchestrator combining `rankRepoMapPageRank` (`src/indexer.js`), `createTaskGraph` (`src/taskgraph.js`), `computeExecutionWaves` (`src/workflows/scheduler.js`), write-lock conflict checking, pause/resume/step/run control, and `SIM` / `--live` execution.
- `tui.js` — `renderHhr2Frame` & `startHhr2Tui` responsive multi-pane terminal cockpit (`NO_COLOR` / `HHR_NO_COLOR=1` / `HHR_ASCII=1` safe, DEC 2026 synchronized rendering).
- `gui-html.js` — `buildHhr2GuiHtml` Obsidian-dark interactive SVG/HTML dashboard bridged to GTK4/WebKitGTK6 (`hhr --hhr-2 --gui`) or exported via `--out`.

## Usage

```bash
hhr --hhr-2                             # Interactive TUI orchestrator in current workspace
hhr hhr-2 "fix auth race conditions"    # Auto-matched Bug-Hunter Swarm DAG
hhr --hhr-2 --gui --blueprint full-stack-team "build workflow view"
hhr --hhr-2 --dry-run --json            # Output compiled DAG waves & PageRank hotspots
hhr --hhr-2 --selftest                  # Deterministic DOM + DAG self-check
```
