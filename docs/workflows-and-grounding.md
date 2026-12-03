# Workflows, Grounding & Safety

Deep dive into HHR's anti-hallucination engine, Hyper-Horizon Reasoning, atomic file transactions, DAG workflow orchestration, and automated Bugswatter sweeps.

---

## 1. Hyper-Horizon Reasoning (`src/reasoning/hyper-horizon.js`)

Every turn in HHR automatically selects a horizon budget (default: `hyper`) and analyzes the prompt across 7 risk domains (`security`, `concurrency`, `architecture`, `debugging`, `algorithms`, `ui_design`, `greenfield`).

| Level | Alias Inputs | Horizons | OpenAI Effort | Anthropic Thinking Budget | Max Tokens | Critique Pass |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `fast` | `low`, `quick`, `off` | `1` | `low` | `0` | `4096` | No |
| `balanced` | `medium`, `med`, `standard` | `3` | `medium` | `4096` | `8192` | No |
| `deep` | `high`, `thorough` | `4` | `high` | `16384` | `32768` | Yes |
| `hyper` | `max`, `ultra`, `extreme` | `6` | `high` | `32768` | `65536` | Yes |

Switch levels live with `/think <level>` (or `HHR_THINKING_LEVEL`), and inspect the last turn's reasoning metrics with `/think-trace` (`Ctrl+T` expands/collapses streamed `<think>` blocks inline).

### Tree-of-Thought Decision Matrix (`/decide`, `src/reasoning/tree-of-thought.js`)
Evaluates competing engineering designs using weighted multi-criteria scoring and **Pareto dominance pruning**:
- Default criteria weights: `correctness` (`0.30`), `simplicity` (`0.22`), `safety` (`0.20`), `performance` (`0.14`), `testability` (`0.14`).
- Usage in TUI: `/decide State Store :: in-memory map | SQLite WAL | JSON atomic rename`
- Also exposed directly to the model via the `decide_architecture` tool.

---

## 2. Anti-Hallucination & Grounding Engine (`src/grounding.js`, `src/evidence.js`, `src/verify.js`)

HHR enforces verification checks across every stage of a turn:

1. **Live Repo Snapshot (`buildRepoSnapshot`)**: Cached for 15s per workspace; injects detected stack (Node.js, Rust, Go, Python, Make, TypeScript), Git branch & dirty file preview, top-level directory entries, and real project commands (`npm test`, `cargo test`, `pytest`, etc.) directly into the system prompt.
2. **Read-Before-Edit Guard (`createReadTracker`)**: In `strict` grounding mode, mutating an existing file via `edit_file` / `write_file` / `apply_patch` without reading it first is blocked.
3. **Closest-Match `edit_file` Diagnostics**: When `old_text` fails to match verbatim, `src/grounding.js` searches the file and returns line numbers + closest verbatim snippets so the model self-heals on the next attempt.
4. **Tool-Call JSON Repair (`src/jsonrepair.js` & `src/ast-repair.js`)**: Repairs trailing commas, single quotes, and malformed model JSON tool arguments while safely rejecting truncated/unclosed payloads.
5. **Post-Response Claim Auditor (`src/grounding.js`, toggle via `HHR_STRICT_GROUNDING=0`)**: Flags phantom edit claims and non-existent `file:line` citations before presenting the final answer.
6. **Evidence Ledger (`src/evidence.js`)**: Tracks up to 500 file mutations and verification checks per turn/run (viewable via `/evidence` or emitted as JSONL `evidence` events in `hhr run --json`).

Toggle modes live in the TUI with `/grounding [strict|standard|off]`.

---

## 3. Atomic File Transactions (`src/tx.js`, `src/multiapply.js`)

Single-file and multi-file edits (`apply_multi`) execute inside journaled transactions stored under `~/.hhr/tx/` (or `$HHR_TX_DATA_DIR`):

### 4-Phase Commit Protocol (`src/multiapply.js`)
1. **Verify**: Checks every precondition across all target files (max 50 edits/call, max 256 KiB/file, valid UTF-8, non-binary, exact `oldText`/`oldLines` match, and approval-time SHA-256 verification). If any precondition fails, zero bytes are touched.
2. **Stage**: Snapshots every original file into `<dataDir>/backups/<txId>/` and writes staged `.next` payloads via atomic temp-file + rename.
3. **Mutate**: Unlinks deletions, then atomically renames staged contents into place and commits the journal.
4. **Rollback**: Any failure mid-flight triggers `tx.rollback()`, restoring every original file byte-exact and removing newly created files.

Use `/rewind` (`Esc×2`), `/rollback`, `/timeline`, or `/undo [confirm]` to inspect or revert file states.

---

## 4. Workflow Engine, TaskGraph & DAG Wave Scheduler

HHR combines several deterministic, timer-free coordination engines:

- **Stateful Workflow Tracker (`src/workflow.js`)**: Tracks multi-step plans (`pending → active → done | failed | skipped`, plus `paused` across restarts). Auto-persists checkpoints via `src/session_store.js` on every transition (`Ctrl+Z` pauses, `Ctrl+X` or `/resume` resumes).
- **12 Built-in Workflow Presets (`src/workflows/presets.js`, `/presets`)**:
  - `bugfix` (`fix`, `debug`, `repair`) — Investigate → Reproduce → Fix → Verify
  - `feature` (`feat`, `build`, `implement`, `add`) — Explore → Design → Implement → Test → Verify
  - `refactor` (`split`, `modularize`) — Map usages → Inspect → Extract → Verify
  - `review` (`audit`, `check`, `inspect`) — Inspect diff → Audit logic → Run checks → Report
  - `security-audit` (`sec`, `security`, `vuln`, `hardening`) — Scan secrets/env → Inspect boundaries → Verify → Harden
  - `perf-profile` (`perf`, `speed`, `optimize`, `lag`) — Measure hotspots → Trace allocs/I/O → Optimize → Benchmark
  - `migration` (`migrate`, `upgrade`, `port`) — Inventory deps → Map breaking diffs → Port → Verify
  - `test-hardening` (`test`, `tests`, `coverage`, `smoke`) — Map gaps → Write edge tests → Run matrix → Confirm clean
  - `hotfix` (`urgent`, `patch`, `emergency`) — Locate crash → Minimal patch → Smoke test
  - `release-prep` (`release`, `ship`, `publish`) — Lint/Audit → Version/Manifest → Smoke → Summary
  - `docs-sync` (`docs`, `readme`, `guide`) — Inspect code APIs → Update docs → Verify links/examples
  - `cleanup` (`prune`, `deadcode`, `tidy`) — Find orphans → Verify zero refs → Prune → Verify tests
  - Passing goal prose to `/workflow <goal>` scores keywords automatically to select the best preset (`suggestPresetForGoal`).
- **TaskGraph (`src/taskgraph.js`) & Swarm Scheduler (`src/swarm-scheduler.js`)**: Dependency-aware DAG execution where independent tasks run concurrently (`concurrency=2` default), cycle checks reject invalid graphs, and failures spawn **one targeted `repair` task** instead of restarting the whole workflow. Also supports Git worktree isolation (`src/worktree.js`) and per-file locking in `swarm-scheduler.js`.
- **Wave Scheduler & Pipeline Runner (`src/workflows/scheduler.js`, `pipeline-runner.js`, `hooks-runner.js`)**: Computes topological parallel execution waves via Kahn's algorithm (`/waves`), tracks critical path weights, runs verification gates (`files-exist`, `no-conflict-markers`, `json-valid`, plus custom predicates), and mints deterministic SHA-256 step receipts (`createStepReceipt`).
- **Macros (`/macro`, `src/workflows/macro-recorder.js`)**: Save reusable `;;`-separated slash command pipelines with `{{param}}` substitution, stored in `macros.json` (e.g. `/macro save audit /deps {{dir}} ;; /metrics {{dir}}` → `/macro run audit dir=src/workflows`).
- **Repair Escalation Ladder (`src/agent-tools.js`, `src/repair.js`)**: Failures escalate `retry → targeted repair → replan → user escalation` (bounded by `MAX_REPLAN_ATTEMPTS = 1`, `MAX_LADDER_RUNGS = 5`, `MAX_LADDER_ESCALATIONS_PER_TURN = 2`) instead of looping blindly.

---

## 5. `200 req/h` Workflow Guard (`src/workflow-guard.js`)

To prevent runaway request burn and tool spam on rate-limited endpoints:
- Tracks rolling 60-minute request timestamps (`DEFAULT_HOURLY_REQ_CAP = 200`, overridable via `HHR_HOURLY_REQ_CAP`) and 10-minute burn velocity.
- Memoizes read-only tools (`read_file`, `list_files`, `find_files`, `search_files`, `symbol_refs`, `inspect_deps`) for `90s` (`CACHE_TTL_MS`) using recursive `stableSerialize` in `canonicalCacheKey`, and invalidates cached reads whenever mutating tools (`write_file`, `edit_file`, `apply_patch`, `apply_multi`, `run_command`, `delete_file`, `replace_file_content`) execute.
- Preserves distinct `start_line`/`end_line` paged file slices in `dedupeStaleReadsInMessages` while stripping superseded full-file reads after mutations.
- Coalesces consecutive shell commands in tool-call order (`startIndex`, `stopAtNonShell`, POSIX `shellQuote` for `cd` paths) with `&&`, flags shell anti-patterns (`cat`, `head`, `tail`, `ls`, `find`, `grep`, `rg`, `sed`, `awk`), scopes `runDiffSanityCheck` to turn-owned paths, and repairs orphaned tool messages via `sanitizeToolCallPairs`.

---

## 6. Bugswatter (`/bugswatter`, `hhr bugswatter`)

Automated codebase sweep (`src/bugswatter.js`):
1. Resolves target folder interactively (fuzzy folder filter) or via CLI/argument with Levenshtein typo auto-correction and ambiguity refusal.
2. Scans source files (`.js`, `.mjs`, `.cjs`, `.ts`, `.tsx`, `.jsx`, `.py`, `.go`, `.rs`, `.sh`) for `HIGH` / `MEDIUM` / `LOW` hotspots (`assign-in-if`, `unsafe-repeat`, `unsafe-shell-interp`, `unguarded-json`, `unhandled-then`, `empty-catch`).
3. Parses stack traces, runs smoke tests/syntax checks, generates `BUGSWATTER.md`, and optionally applies targeted fixes tagged with compact date stamps (e.g., `N20Y2026`).
