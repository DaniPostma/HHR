# Tools & Agent Loop

Architecture and complete reference for HHR's tool-calling loop (`src/agent.js`), runtime guards (`src/agent-guards.js`), tool contracts (`src/tool-contracts.js`), context compaction (`src/compact.js`), prompt templates (`src/prompts/`), and all built-in model tools (`src/tools/definitions.js`).

---

## 1. Agent Loop Architecture

The agent runtime is modularized across five files under `src/`:

| File | Responsibility |
| :--- | :--- |
| `src/agent.js` | `runTurnCore` and `runTurn`: coordinates Hyper-Horizon directives, skill mounting slot (`syncActiveSkillsSlot`) & idle skill eviction, gateway streaming, in-order tool round execution, `roundGuardNotes` aggregation, compaction, and claim auditing. |
| `src/agent-guards.js` | Intent classification (`classify`: `build`, `fix`, `what`, `who`, `idea`), verification command detection (`verificationKind`, including `cmake` and explicit JS/Python test runners), `extractChangedPathsFromToolArgs`, argument/result caps, stall guard, and soft budget telemetry. |
| `src/agent-planner.js` | `createPlanner`: generates ordered plans before mutating turns when tasks are multi-step (`KNOWN_TOOLS` includes `apply_multi`; `heuristicPlan` preserves `playbook.act` and `playbook.verify` slots). |
| `src/agent-workflow.js` | `createOrchestratedTurnRunner`: normalizes plans, tracks `workflow.js` / `taskgraph.js` progress (via `WORKFLOW_TOOL_FAMILY` mapping read/write/verify tools), and handles bounded replanning (`MAX_REPLAN_ATTEMPTS = 1`). |
| `src/agent-tools.js` | `createToolRunner`: executes tool calls, runs `spawn_subagents` (filtering out `load_skill`/`unload_skill` in read-only subagents), propagates abort signals, and drives the repair escalation ladder (`MAX_LADDER_RUNGS = 5`, `MAX_LADDER_ESCALATIONS_PER_TURN = 2`). |

### Key Guard & Budget Constants (`src/agent-guards.js`)
- `PLANNER_TIMEOUT_MS`: `120000` ms (`120s`)
- `MAX_PLAN_STEPS`: `12` (`WORKFLOW_MIN_STEPS = 2`)
- `MAX_SUBAGENTS`: `3` concurrent read-only research subagents (`allowSubagents = false`, `readOnlyMode = true`)
- `MAX_PARALLEL_READ_TOOLS`: `4` (overridable via `HHR_TOOL_PARALLEL_CAP`)
- `MAX_TOOL_ARGUMENT_CHARS`: `128 KiB` (`131072`)
- `MAX_TOOL_RESULT_CHARS`: `32 KiB` (`32768`)
- `MAX_TOOL_HISTORY_CHARS`: `256 KiB` (`262144`)
- `MAX_TOOL_ROUNDS` / `MAX_TOOL_CALLS`: uncapped by default (`Number.MAX_SAFE_INTEGER`), optionally bounded via `HHR_MAX_TOOL_ROUNDS` / `HHR_MAX_TOOL_CALLS`.

---

## 2. Built-In Function Tools (`src/tools/definitions.js`)

In addition to `spawn_subagents` (defined in `src/agent.js`), HHR exposes **27 function tools** validated upfront by `src/tool-contracts.js` (`validate(name, args)`) and executed by `src/tools.js`.

### File Reading, Writing & Multi-File Transactions

| Tool | Required Args | Description & Approval |
| :--- | :--- | :--- |
| `read_file` | `path` | Read UTF-8 text file with 1-based line numbers; optional `start_line`, `end_line`. Read-only (no approval prompt). |
| `write_file` | `path`, `content` | Create or completely overwrite a file (256 KiB max). Approval-gated; runs inside TX journal + fast syntax check (`node --check`, `py_compile`, `bash -n`, `JSON.parse`). |
| `edit_file` | `path`, `old_text`, `new_text` | Exact literal replacement (`replace_all` optional). Enforces Read-Before-Edit in strict grounding; returns closest-match snippets on miss; runs fast syntax check. Approval-gated. |
| `apply_patch` | `patch` | Apply a bounded single-file `*** Begin Patch ... *** End Patch` patch (128 KiB max). Uses multi-pass `seekHunkSequence` (exact, unique `trimEnd`/`unicodeTrimEnd`/`trim`/`unicodeTrim` + `resolveHunkReplacement`), closest-match diagnostics on miss, and fast syntax checks. Approval-gated. |
| `apply_multi` | `edits` | Atomic multi-file transaction (`src/multiapply.js`, up to 50 edits): supports `oldText`/`oldLines`, `newText`/`newLines`, `create`, `delete`, `replaceAll`. Verifies all preconditions + hashes before touching disk. Approval-gated. |

### Workspace Navigation, Search & Web

| Tool | Required Args | Description |
| :--- | :--- | :--- |
| `list_files` | — | List one directory level (up to 500 entries, `d/f/l` prefixes). `.gitignore`-aware (`src/ignorefile.js`); skips symlinks. |
| `search_files` | `query` | Literal or JS `regex` search (`case_sensitive`, `context_lines` 0–5, `max_results` 1–200 default 100). Returns `file:line` matches. |
| `find_files` | `pattern` | Glob path finder (`*`, `**`, `?`; max 500 paths). Skips generated dirs and symlinks. |
| `web_search` | `query` | Search the web (`max_results` 1–10, default 6) via SearXNG / Tavily / Brave / DuckDuckGo / Open APIs (`src/websearch.js`). |
| `fetch_url` | `url` | Fetch public `http(s)` text/HTML/JSON/XML (10s timeout, 12k char clip; blocks localhost/private IPs and detects anti-bot gates). |

### Shell & Planning State

| Tool | Required Args | Description |
| :--- | :--- | :--- |
| `run_command` | `command` | Execute shell command (`cwd` optional, 2-minute stop timeout, head+tail output truncation). Approval-gated. |
| `task_state` | `op`, `tasks` | Model-owned checklist (`src/task-state.js`, `op: 'set' \| 'update'`, statuses `pending \| active \| done \| blocked`, max 200 tasks). Includes loop circuit-breaker for duplicate consecutive calls. |
| `spawn_subagents` | `tasks` | Spawn 1–3 parallel read-only research subagents (`{ name, task }`, max 3000 chars each). |

### Code Analysis, DevTools & Reasoning Tools

| Tool | Required Args | Backed By |
| :--- | :--- | :--- |
| `check_ports` | — | `src/devtools/port-inspector.js` — inspect listening TCP sockets (`port`, `filter`, `include_established`, `host`). |
| `inspect_deps` | — | `src/devtools/dep-audit.js` — audit dependency manifests & JS/TS relative/circular import graph (`check_graph`). |
| `symbol_refs` | `symbol` | `src/devtools/symbol-xref.js` — find definitions, exports & references (`path`, `max_matches` 1–400). |
| `analyze_complexity` | — | `src/devtools/complexity-radar.js` — LoC, comment density, cyclomatic branches & nesting hotspots (`top_n`). |
| `inspect_env` | — | `src/devtools/env-doctor.js` — toolchain check (`node`/`npm`/`git`/`python`/`rg`/`docker`), masked `.env*`, `process.env` refs. |
| `http_probe` | `url` | `src/devtools/http-probe.js` — read-only `GET`/`HEAD` HTTP(S) probe (`timeout_ms` 300–20000). |
| `git_insights` | — | `src/devtools/git-insights.js` — git log churn, contributors & status (`max_commits`, `since_days`). |
| `analyze_logs` | `file` | `src/devtools/log-analyzer.js` — cluster errors & frequent stack frames in logs (`max_clusters` 3–50). |
| `map_tests` | — | `src/devtools/test-mapper.js` — map source files to test imports and compute coverage %. |
| `assess_diff_risk` | — | `src/devtools/diff-risk.js` — blast radius & 0–100 risk score on git diff (`base` ref optional). |
| `inspect_json_schema` | `file` | `src/devtools/schema-sniffer.js` — infer schema types/nullability from JSON/JSONL/CSV/TSV (`max_depth` 1–8). |
| `scan_code_smells` | — | `src/devtools/code-smells.js` — detect empty catches, long functions, deep nesting, param bloat, oversized files. |
| `analyze_call_graph` | — | `src/devtools/ast-queries.js` — function call edges, fan-in/fan-out hubs, unreferenced helpers. |
| `security_scan` | — | `src/devtools/security-scanner.js` — static security & masked secret-entropy audit (`max_findings`). |
| `release_check` | — | `src/devtools/release-checklist.js` — verify `package.json`, `manifest.json`, git clean state, tests & changelog. |
| `decide_architecture` | `topic`, `branches` | `src/reasoning/tree-of-thought.js` — weighted multi-criteria scoring & Pareto pruning. |
| `load_skill` | `name` | `src/skills/skill-manager.js` — mount an expert skill into active context (`reason` optional). |
| `unload_skill` | `name` | `src/skills/skill-manager.js` — evict a loaded skill and reclaim prompt tokens (`summary` optional). |

---

## 3. In-Turn Context Compaction (`src/compact.js` & `src/context.js`)

Because tool rounds are uncapped by default, `src/compact.js` monitors serialized message array byte size against `COMPACT_BUDGET_BYTES` (default `256 KiB`, configurable via `HHR_COMPACT_BUDGET_BYTES` in KiB):

1. **Clearing Pass (`HHR_COMPACT_CLEAR_AT`, default `0.70` / 70%)**: Pure, model-free pass that elides older tool result bodies while preserving the newest `6` tool results (`KEEP_NEWEST_TOOL_RESULTS`), keeping verbatim extracted error lines (`MAX_ERROR_LINES_PER_RESULT = 8`, `MAX_ERROR_BLOCK_CHARS = 1200`), and never touching system messages or the first user message.
2. **Summarization Pass (`HHR_COMPACT_SUMMARIZE_AT`, default `0.85` / 85%)**: Makes a single no-tools gateway call to synthesize a recall-first summary and preserves a `safeTail` that never splits an assistant `tool_calls` message from its matching `tool` responses (cooldown: `COMPACTION_SUMMARY_COOLDOWN_ROUNDS = 3`).

---

## 4. System Prompts & Repo Instructions

### Base Prompt Template (`src/prompts/sys-prompt.md`)
`loadMainSystemPromptTemplate()` and `fillMainSystemPromptTemplate()` in `src/agent.js` inject runtime values into `src/prompts/sys-prompt.md`:
- `{{IDENTITY}}` — Default HHR identity or `offense` persona identity (`--hack`).
- `<!-- HHR_USER_SPECS_START --> ... <!-- HHR_USER_SPECS_END -->` — Host device/OS/CPU/RAM/GPU/shell/home path specs patched by `hhr setup-shell`.
- `{{MODE_BLOCKS}}` — Mode-specific rules for `plan`, `review`, and `architect`.
- `{{HORIZON}}` — Dynamic directive from `src/reasoning/hyper-horizon.js`.
- `{{REPO_SNAPSHOT}}` — Live repo snapshot from `src/grounding.js`.
- `{{INJECTED_CONTEXT}}` — Repository instructions + subagent hint + dynamic skill catalog + active custom profile from `gui/sys_prompts/`.

### Repository Instruction Discovery (`src/memory.js`)
`loadRepoInstructions(root)` checks in precedence order (first existing file wins, clipped to 8 KiB):
1. `AGENTS.md`
2. `CLAUDE.md`
3. `.hhr/rules.md`

It also appends optional inline fields (`instructions`, `style`, `constraints`, up to 2 KiB each) from `package.json`'s `"hhr"` object if present.
