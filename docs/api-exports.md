# Programmatic Node.js API & Exports (`package.json`)

`hhr-ai` exposes CommonJS subpath exports in `package.json` (`"exports"`) so external scripts, tests, and tooling can import subsystems directly without going through the interactive TUI.

---

## 1. Entrypoints & Core Orchestration

```js
const hhr = require('hhr-ai');                  // ./src/index.js (start, paintFirstFrame, restoreCursor, getFirstFrameMs)
const agent = require('hhr-ai/agent');          // runTurn, runTurnCore, runOrchestratedTurn, runToolCall
const headless = require('hhr-ai/headless');    // headless turn runner + JSONL event emitter
const planner = require('hhr-ai/agent-planner');// createPlanner
const tools = require('hhr-ai/tools');          // TOOL_DEFINITIONS, executeTool, summaryFor
const contracts = require('hhr-ai/tool-contracts'); // TOOLS_SCHEMA, contracts(name), validate(name, args)
```

---

## 2. Subpath Export Directory (`package.json#exports`)

### Providers, Gateway & Routing
| Subpath | Module | Primary Exports |
| :--- | :--- | :--- |
| `hhr-ai/providers` | `src/providers.js` | `BUILTIN_PROVIDERS`, `listProviders`, `getProvider`, `resolveProviderApiKey`, `endpointForProvider`, `maskKey` |
| `hhr-ai/gateway` | `src/gateway.js` | `ask`, `configuredModels`, `listUpstreams`, `modelMetadata`, `providerDisplayName`, `testProviderConnection` |
| `hhr-ai/router` | `src/router.js` | `createRouter` (`route`, `record`, `report`) |
| `hhr-ai/autosel` | `src/autosel.js` | `TIERS`, `suggestTier`, `explainTier`, `scoreQuestion`, `runAutoselSelfCheck` |
| `hhr-ai/settings` | `src/settings.js` | `DEFAULTS`, `VALID_MODES`, `VALID_GROUNDING`, `VALID_THINKING_LEVELS`, `readSettings`, `writeSettings` |
| `hhr-ai/dxn1kaggle` | `src/dxn1kaggle.js` | `getEndpoint`, `getBaseUrl`, `getToken`, `readState`, `writeState`, `findKaggleBin` |
| `hhr-ai/cost` | `src/cost.js` | `sessionCost`, `renderCostReport` |

### Grounding, Transactions, Workflows & Safety
| Subpath | Module | Primary Exports |
| :--- | :--- | :--- |
| `hhr-ai/grounding` | `src/grounding.js` | `buildRepoSnapshot`, `createReadTracker` |
| `hhr-ai/evidence` | `src/evidence.js` | `createEvidence` (`addFileChange`, `addVerification`, ...) |
| `hhr-ai/verify` | `src/verify.js` | `createVerifier` (`detect`, `run`, `runAll`, `anyFailed`) |
| `hhr-ai/tx` | `src/tx.js` | `createTx` (`begin`, `stage`, `verifyStaged`, `commit`, `rollback`) |
| `hhr-ai/multiapply` | `src/multiapply.js` | `planMulti`, `applyMulti`, `deleteFiles`, `MultiApplyError` |
| `hhr-ai/workflow` | `src/workflow.js` | `createWorkflow` (`begin`, `step`, `pause`, `resume`, `retry`, `skip`, `progress`, `checkpoint`, `resumeLatest`) |
| `hhr-ai/taskgraph` | `src/taskgraph.js` | `createTaskGraph` (`addTask`, `addDep`, `ready`, `mark`, `addRepairTask`, `run`, `onTask`, `summary`) |
| `hhr-ai/task-state` | `src/task-state.js` | `TASK_STATE_TOOL`, `createTaskState` |
| `hhr-ai/swarm-scheduler` | `src/swarm-scheduler.js` | `normalizeTaskGraph`, `computeExecutionWaves`, `simulateSwarmExecution`, `validateSwarmPlanIntegrity` |
| `hhr-ai/orchestrator` | `src/orchestrator.js` | `planToGraph`, `createOrchestrator` |
| `hhr-ai/worktree` | `src/worktree.js` | Git worktree isolation helpers |
| `hhr-ai/permissions` | `src/permissions.js` | `PERMISSION_MODES`, `CAPABILITIES`, `resolveCapability`, `toggleCapability`, `renderPermissions` |
| `hhr-ai/approval` | `src/approval.js` | Approval prompt card formatter |
| `hhr-ai/hooks` | `src/hooks.js` | `normalizeHooks`, `loadHooks`, hook execution helpers |
| `hhr-ai/mcp` | `src/mcp.js` | `createMcpClient`, `mcpHelpText` |
| `hhr-ai/compact` | `src/compact.js` | `createCompactor` (`check`, `clearingPass`, `summarize`, `safeTail`) |
| `hhr-ai/context` | `src/context.js` | `compressToolResult`, `extractErrorLines`, `createContext` |
| `hhr-ai/repair`, `hhr-ai/jsonrepair` | `src/repair.js`, `src/jsonrepair.js` | Escalation repair & malformed tool JSON repair |
| `hhr-ai/bugswatter` | `src/bugswatter.js` | `resolveTargetDir`, `parseStackTrace`, `formatBugStamp`, workspace bug scanner |

### Code Intelligence, Search & Memory
| Subpath | Module | Primary Exports |
| :--- | :--- | :--- |
| `hhr-ai/hybrid-search` | `src/hybrid-search.js` | `tokenize`, `searchBM25`, `WorkspaceHybridSearcher`, `runHybridSearchSelfCheck` |
| `hhr-ai/indexer` | `src/indexer.js` | `extractSkeleton`, `indexDirectory`, `RepoIndex`, `detectLanguage`, `rankRepoMapPageRank` |
| `hhr-ai/lsp-mux` | `src/lsp-mux.js` | `LspMultiplexer`, `JsonRpcStreamFramer`, `DEFAULT_LSP_PROFILES` |
| `hhr-ai/ast-repair` | `src/ast-repair.js` | `scanBracketsAndStrings`, `repairMalformedJson`, `verifyWorkspaceAstSanity` |
| `hhr-ai/bytecode-vm` | `src/bytecode-vm.js` | `OP`, `WorkflowVM`, `verifyBytecode`, `compileAndVerifyWorkflow`, `compilePipelineDsl`, `runVmSelfCheck` |
| `hhr-ai/diagnostics-engine` | `src/diagnostics-engine.js` | `runQuickHealthCheck`, `runFullDiagnostics`, `formatDiagnosticsReport` |
| `hhr-ai/episodic-brain` | `src/episodic-brain.js` | `EpisodicBrain`, `formatBrainStatusLine` |
| `hhr-ai/memory` | `src/memory.js` | `loadRepoInstructions`, project memory persistence |
| `hhr-ai/session_store` | `src/session_store.js` | `createSessionStore` |
| `hhr-ai/ignorefile` | `src/ignorefile.js` | `parseGitignore` |
| `hhr-ai/websearch` | `src/websearch.js` | `webSearch`, `fetchUrl`, `parseDuckDuckGo`, `htmlToText`, `searchOpenApis` |
| `hhr-ai/skills`, `hhr-ai/builtin-skills` | `src/skills.js`, `src/builtin-skills.js` | `listSkills`, `getSkill`, `exportBuiltinSkill`, `BUILTIN_SKILLS`, `listBuiltinSkills`, `getBuiltinSkill` |

### TUI, Rendering, Attachments & Overlays
| Subpath | Module | Primary Exports |
| :--- | :--- | :--- |
| `hhr-ai/ansi` | `src/ansi.js` | `stripAnsi`, `stripTerminalControls`, `visibleWidth`, `visibleLength`, `fit`, `clip`, `padRight` |
| `hhr-ai/compositor` | `src/compositor.js` | `CellGrid`, `diffGrids`, `renderDiffAnsi`, `buildDiagnosticCompositorSnapshot` |
| `hhr-ai/theme` | `src/theme.js` | `colors`, `bold`, `dim`, `CLAUDE`, `ANSI_256` |
| `hhr-ai/shortcuts` | `src/shortcuts.js` | `SHORTCUTS`, `EXTENDED_SHORTCUTS`, `KeymapRegistry`, `parseKeyChord`, `runShortcutsSelfCheck` |
| `hhr-ai/attach`, `hhr-ai/mentions` | `src/attach.js`, `src/mentions.js` | `expandMentions`, `redactSecrets`, `parseMentionSpec`, `runAttachSelfCheck`, `extractMentions`, `suggestFiles` |
| `hhr-ai/exporter` | `src/exporter.js` | `exportSession` (`md` / `json`) |
| `hhr-ai/view-*` | `src/view-{evidence,rollback,taskgraph,timeline}.js` | `renderEvidence`, `renderRollback`, `renderCompare`, `renderTaskGraph`, `renderTimeline` |
| `hhr-ai/ui/*` | `src/ui/{file-picker,git-overlay,history-overlay,loader,model-picker,prompt-box,rewind-picker,sidebar,tabs,transcript,update-modal,workflow-view}.js` | Modular TUI renderers and hit-test region builders |
| `hhr-ai/update`, `hhr-ai/updater` | `src/update.js`, `src/updater.js` | `runCliUpdate`, `diffManifest`, `isManagedInstallPath` |

> **Note:** Additional modular subsystems under `src/devtools/`, `src/workflows/`, `src/reasoning/`, `src/commands/`, `src/crawl/`, `src/forge/`, `src/swarm/`, `src/ai-integrator/`, `src/gui-bridge.js`, and `src/workflow-guard.js` can be required directly by path inside the repository checkout.
