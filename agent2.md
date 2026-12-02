# Agent 2 Edit Ledger (`agent2.md`)

This file logs every edit performed by **Agent 2** in `/home/dxn1/mysite/tui` alongside the two other concurrent agents.

## Scope & Collision Protocol
- **Owned Scope:** Core agent runtime and guards only:
  - `src/agent.js`
  - `src/agent-guards.js`
  - `src/agent-tools.js`
  - `src/agent-workflow.js`
  - `src/agent-planner.js`
  - `src/workflow-guard.js`
  - `tests/unit/agent.test.js` (isolated unit test suite for agent fixes)
  - `agent2.md` (this edit log)
- **Avoided Files (collision prevention):** Docs (`docs/`, `README.md`, `agent3.md`), UI/CLI/Studio (`src/app.js`, `src/ui/`, `src/cli/`, `src/studio/`, `gui/`, `hack/`, `trade/`), and shared manifests/registries (`tests/run-tests.js`, `package.json`, `manifest.json`).
- **Pre-edit Checks:** Check `git status --short` before edits and inspect target files directly before patching.

---

## Baseline Snapshot (`2026-12-02 04:56 +01:00`)
- **Repo Root:** `/home/dxn1/mysite/tui` (user prompt referred to `/home/mysite/tui`; `/home/dxn1/mysite/tui` is the active repository)
- **Branch / HEAD:** `main` @ `2500621` (`v3.5.3`)
- **Baseline Verification:**
  - `npm run lint:all && npm test` — PASSED (`All TUI tests passed.`)
  - `npm run selfcheck:all` — PASSED (`grade: A`, `score: 100`)

---

## Edit Log

### Edit #1 — `2026-12-02 04:57 +01:00`
- **File:** `agent2.md`
- **Action:** Created
- **Summary:** Initialized Agent 2 edit ledger with scope boundaries, collision-avoidance protocol, and verified baseline snapshot (`main` @ `2500621`).

### Edit #2 — `2026-12-02 04:58 +01:00`
- **File:** `src/workflow-guard.js`
- **Action:** Modified (`canonicalCacheKey`, `buildChainedShellCommand`, `coalesceShellCallsInRound`, `dedupeStaleReadsInMessages`, `runDiffSanityCheck`, `sanitizeToolCallPairs`)
- **Summary:**
  - Added recursive `stableSerialize` in `canonicalCacheKey` so nested objects/arrays produce identical cache keys regardless of property order.
  - Added POSIX `shellQuote` for `cd` paths in `buildChainedShellCommand` and prevented `cd foo || ...` from corrupting `activeDir`.
  - Updated `coalesceShellCallsInRound` to support `startIndex`, `stopAtNonShell`, and `maxRemaining` (so `agent.js` can coalesce in true tool-call order without running shell batches ahead of earlier file reads/edits), normalized `command`/`cwd`, and preserved `args: follower.args` on coalesced follower results so UI/verification metadata stays accurate and `agent.js` can distinguish coalesced followers from duplicate calls.
  - Fixed `dedupeStaleReadsInMessages` to respect `start_line`/`end_line` ranges (no longer wiping earlier chunks when paging through large files) and to invalidate read messages after `apply_patch`/`apply_multi` mutations too.
  - Scoped `runDiffSanityCheck(cwd, changedPaths)` to turn-owned paths + untracked files (preventing false positives from concurrent agents' dirty files and Markdown `=======` Setext headings).
  - Hardened `sanitizeToolCallPairs` to drop orphaned `role: 'tool'` messages without a matching preceding `assistant.tool_calls` entry.

### Edit #3 — `2026-12-02 04:59 +01:00`
- **File:** `src/agent-guards.js`
- **Action:** Modified (`verificationKind`, added and exported `extractChangedPathsFromToolArgs`)
- **Summary:**
  - Extended `verificationKind` to recognize `cmake --build ...` (added `cmake` to `wrappers`) and explicit test/spec runner script calls via `node`/`deno`/`bun`/`tsx`/`python`/`python3` (such as `node tests/run-tests.js`, `*.test.js`, `*.spec.js`, `tests/test_*.py`) without accepting arbitrary `node -e` scripts.
  - Added shared `extractChangedPathsFromToolArgs(toolName, args)` helper to unify file path extraction across `write_file`, `edit_file`, `apply_patch`, and `apply_multi`.

### Edit #4 — `2026-12-02 04:59 +01:00`
- **File:** `src/agent-tools.js`
- **Action:** Modified (`runSubagents`, `runToolCall`, `runRepairLadderForFailure`)
- **Summary:**
  - Filtered `load_skill` / `unload_skill` out of `subagentTools` in `runSubagents` because subagents run with `skillRuntime: null`.
  - Forwarded `onStep: step` to `localTools.executeTool`, aborted `authorize` callbacks cleanly when `execution.signal` is aborted, and propagated `canceled: true` when `execution.signal` aborts mid-tool or mid-approval.
  - Updated `runRepairLadderForFailure` to inspect the return value of `attemptRepairRound` and abort the ladder immediately with `{ canceled: true }` if a repair round or backoff sleep was canceled.

### Edit #5 — `2026-12-02 04:59 +01:00`
- **File:** `src/agent-workflow.js`
- **Action:** Modified (`WORKFLOW_TOOL_FAMILY`, `createOrchestratedTurnRunner`)
- **Summary:**
  - Added read-only analysis/search/dev tools to `WORKFLOW_TOOL_FAMILY` `'read'` so using specialized read-only tools advances planned read steps.
  - Forwarded `thinkingLevel`, `customSystemPrompt`, and `customSystemPromptName` through `runOrchestratedTurn` to `executePlanStepTask`, and emitted `turn-summary` when a graph run completes.

### Edit #6 — `2026-12-02 04:59 +01:00`
- **File:** `src/agent-planner.js`
- **Action:** Modified (`KNOWN_TOOLS`, `PLANNER_SYSTEM_PROMPT`)
- **Summary:**
  - Registered `apply_multi` in `KNOWN_TOOLS` and the planner prompt's `toolHint` options.

### Edit #7 — `2026-12-02 05:02 +01:00`
- **File:** `src/agent.js`
- **Action:** Modified (`runTurnCore`, `applyGroundingAudit`, `runTurn`)
- **Summary:**
  - Passed `thinkingLevel`, `customSystemPrompt`, `customSystemPromptName`, and `persona` into `runOrchestratedTurn` so graph-orchestrated plans honor user thinking/persona/system-prompt settings.
  - Hardened compaction rebuild in `runTurnCore`: stripped duplicate root system prompt, skill slot messages, and prior continuity summaries from `compactor.safeTail(...)`, restored active skills via `syncActiveSkillsSlot(messages)`, and applied `compactor.clearingPass(rebuilt, 2)` if the rebuilt payload still exceeds the summarize threshold.
  - Fixed `toolChoice` / `onChunk` when `tools` is empty (`tools.length === 0`) so OpenAI-compatible gateways never receive `tool_choice: 'required'` with zero tools.
  - Replaced pre-round eager shell coalescing and pre-round cache/grounding evaluation with in-order round execution:
    - Preserves exact tool execution order across reads, mutations, and coalesced shell batches;
    - Immediately invalidates `sessionGuard.readCache` after mutating calls so subsequent reads in the same round cannot receive stale cached bytes;
    - Stores `result: grounded.reason` (not only `content`) on `checkPathGrounding` blocks so the LLM, `toolSummary`, `lessonFromToolResult`, and `stallGuard` receive the real path suggestion instead of an empty string `""`;
    - Prevents the parallel read batch from re-executing entries already populated in `preparedReadResults`;
    - Counts coalesced shell execution once in `toolCallsUsed` and excludes `result.coalescedInto` followers from `consecutiveIdenticalCalls` / `stallGuard.observe` / duplicate replan & lesson generation (fixing false-positive loop-breaker halts on every coalesced shell batch);
    - Aggregates per-round guard notes (`roundGuardNotes`) so `Pre-edit ground`, `enoentHint`, and workflow/efficiency nudges do not silently overwrite one another.
  - Scoped `workflowGuard.runDiffSanityCheck(process.cwd(), [...changedPaths])` to files mutated in the current turn and ensured `completeAgentWorkflow` closes out failed/stalled/limit/final-fallback exits.
  - Fixed `runTurn` to track `changed` paths strictly on successful mutating `tool-result` events (`tool.ok !== false`) rather than `tool` `start` events (so denied/failed edits no longer trigger verification/repair gates or false memory entries), unified path extraction via `extractChangedPathsFromToolArgs`, propagated `canceled` states from `attemptRepairRound` and `runRepairLadderForFailure`, surfaced `latestRepairAnswer` after successful repair rounds, and applied `applyGroundingAudit` across both mutating and non-mutating completed turns.

### Edit #8 — `2026-12-02 05:03 +01:00`
- **Files:** `src/workflow-guard.js`, `src/agent.js`, `tests/unit/agent.test.js`
- **Action:** Modified (`src/workflow-guard.js`, `src/agent.js`), Created (`tests/unit/agent.test.js`)
- **Summary:**
  - Added optional `excludeCallId` parameter to `dedupeStaleReadsInMessages` (and passed `parts.id` from `src/agent.js`) so a read_file call never marks itself as superseded even if its result is already present in `messages`.
  - Created standalone + exportable unit test suite `tests/unit/agent.test.js` covering: `canonicalCacheKey` nested ordering, line-range-preserving `dedupeStaleReadsInMessages`, orphan-dropping `sanitizeToolCallPairs`, scoped `runDiffSanityCheck` (including untracked files and Markdown `=======` headings), `verificationKind` (`cmake --build`, `node tests/run-tests.js`), `extractChangedPathsFromToolArgs`, canceled repair ladder propagation, read-only devtool workflow advancement, coalesced shell calls not triggering the loop breaker, non-empty grounding error replies, intra-round mutation invalidating `readCache`, `toolChoice: 'auto'` on empty tools, non-duplicating compaction rebuild, and `runTurn` ignoring denied edits.

### Edit #9 — `2026-12-02 05:04 +01:00`
- **File:** `agent2.md`
- **Action:** Updated with post-edit verification results
- **Verification Results (after final `.js` edits):**
  - `node tests/unit/agent.test.js` — **PASSED** (`Agent unit tests passed.`)
  - `npm run lint:all` — **PASSED** (all `.js` files across `src`, `bin`, `gui`, `hack`, `tests`, `scripts` passed `node --check`)
  - `npm test` — **PASSED** (`All TUI tests passed.`)
  - `npm run selfcheck:all` — **PASSED** (`circular: []`, `missing: []`, `score: 100`, `grade: A`)

### Edit #10 — `2026-12-02 05:06 +01:00`
- **Files:** `src/workflow-guard.js`, `src/agent.js`, `src/agent-planner.js`, `tests/unit/agent.test.js`
- **Action:** Modified
- **Summary:**
  - Removed pre-emptive `recordVerifiedPath` on `write_file` and stopped short-circuiting `checkPathGrounding` on `verifiedPaths` before `fs.existsSync`, deleting missing entries so denied `write_file` calls or subsequently deleted files are never treated as present on disk; registered verified paths in `src/agent.js` only after mutating tools succeed.
  - Added `jsonrepair.parseLoose` fallback inside `trackSkillUsageRound` (`src/workflow-guard.js`) and emitted `{ phase: 'skill', action: 'unload', reason: 'idle-eviction' }` step events in `src/agent.js` when idle skills are auto-evicted.
  - Fixed `runTurnCore` (`src/agent.js`) to forward `onUsage` and handle `rev.canceled` during `deepCritique`, and to return `verified: true` on verified normal completion (so `runOrchestratedTurn` propagates `anyVerified`).
  - Fixed `heuristicPlan` sentence loop cap (`MAX_STEPS - 2`) in `src/agent-planner.js` so `playbook.act` and `playbook.verify` are never dropped on multi-bullet prompts.
  - Added tests 8G–8J in `tests/unit/agent.test.js` covering all four fixes.

### Edit #11 — `2026-12-02 05:06 +01:00`
- **File:** `tests/unit/agent.test.js`
- **Action:** Modified (Test 8H)
- **Summary:** Created `tests/demo.test.js` inside the isolated temp workdir and ran `node tests/demo.test.js` in Test 8H (instead of `npm test` in a temp dir without `package.json`), verifying both `verificationKind` script recognition and `runTurnCore` `verified: true` propagation.

### Edit #12 — `2026-12-02 05:07 +01:00`
- **File:** `tests/unit/agent.test.js`
- **Action:** Modified (Test 8H)
- **Summary:** Passed `thinkingLevel: 'hyper'` explicitly in Test 8H so `deepCritique` test coverage does not depend on host `~/.hhr/settings.json` (`thinkingLevel: 'fast'`).

### Edit #13 — `2026-12-02 05:07 +01:00`
- **File:** `tests/unit/agent.test.js`
- **Action:** Modified (Test 8J)
- **Summary:** Updated Test 8J to use the real built-in skill name `security-audit` and run 3 subsequent idle rounds (`ttlRounds = 3`) so idle skill auto-eviction triggers and emits `{ phase: 'skill', action: 'unload', reason: 'idle-eviction' }`.

### Edit #14 — `2026-12-02 05:08 +01:00`
- **File:** `agent2.md`
- **Action:** Updated with Round 2 final verification results
- **Verification Results (after final edits):**
  - `node tests/unit/agent.test.js` — **PASSED** (`Agent unit tests passed.`)
  - `npm run lint:all` — **PASSED** (all `.js` files across `src`, `bin`, `gui`, `hack`, `tests`, `scripts` passed `node --check`)
  - `npm test` — **PASSED** (`All TUI tests passed.`)
  - `npm run selfcheck:all` — **PASSED** (`circular: []`, `missing: []`, `score: 100`, `grade: A`)
  - `git diff --check -- src/agent*.js src/workflow-guard.js tests/unit/agent.test.js` — **PASSED**

### Edit #15 — `2026-12-02 05:11 +01:00`
- **Files:** `src/workflow-guard.js`, `src/agent-guards.js`, `src/agent.js`, `tests/unit/agent.test.js`
- **Action:** Modified
- **Inspiration / Patterns Referenced:** Open-source GitHub terminal coding agent harnesses (`anomalyco/opencode`, `google-gemini/gemini-cli`, `openai/codex`, `cline/cline`) — prompt KV-cache prefix stability, compaction loop prevention, external-edit read-cache freshness, semantic edit-fail doom-loop detection, and narration-only turn recovery.
- **Summary:**
  - **`src/workflow-guard.js`:** Added `mtimeMs`/`size` freshness checks to `storeCachedReadResult` / `lookupCachedReadResult` for `read_file` so concurrent agent/external edits immediately bust stale cache entries; updated `upsertGuardNoteInMessages` to update in-place only at the conversation tail and otherwise append deduplicated trailing guard notes to preserve prompt KV-cache prefixes; added explicit `start_line`/`end_line` paging hint in `compactToolResultForHistory` when `read_file` outputs are clipped.
  - **`src/agent-guards.js`:** Extended `createStallGuard` with semantic loop detection (`semantic-loop` nudge at 3 occurrences, `repeated-failure-after-edits` stop at 5) for repeated identical `run_command` errors across intermediate edits, resetting on command success.
  - **`src/agent.js`:** Added compaction anti-loop & anti-bloat guard in `runTurnCore` (verifying `rebuilt` shrinks below `from`, stripping stale `_hhrGuardNote` messages on rebuild, falling back to `clearingPass` without bloating `messages`); added one-shot narration-only turn recovery (`narrationNudged`) when `needsLocalAction` models narrate planned edits instead of invoking a tool after initial reads.
  - **`tests/unit/agent.test.js`:** Updated Test 8E for multi-round shrinkable compaction and added Tests 8K–8N covering collision-safe read caching, KV-friendly guard notes + `read_file` paging hints, semantic loop detection, and narration-only turn recovery.

### Edit #16 — `2026-12-02 05:11 +01:00`
- **File:** `tests/unit/agent.test.js`
- **Action:** Modified (Test 8M)
- **Summary:** Parameterized intermediate `edit_file` calls in Test 8M with distinct `old_text`/`new_text` edits (`v1..v4`) so the test exercises non-identical edit-test churn rather than triggering exact `A->B->A->B` oscillation first.

### Edit #17 — `2026-12-02 05:12 +01:00`
- **File:** `agent2.md`
- **Action:** Updated with Round 3 verification results
- **Verification Results (after final edits):**
  - `node tests/unit/agent.test.js` — **PASSED** (`Agent unit tests passed.`)
  - `npm run lint:all` — **PASSED** (all `.js` files across `src`, `bin`, `gui`, `hack`, `tests`, `scripts` passed `node --check`)
  - `npm test` — **PASSED** (`All TUI tests passed.`)
  - `npm run selfcheck:all` — **PASSED** (`circular: []`, `missing: []`, `score: 100`, `grade: A`)
  - `git diff --check -- src/agent*.js src/workflow-guard.js tests/unit/agent.test.js` — **PASSED**

### Edit #18 — `2026-12-02 05:15 +01:00`
- **Files:** `src/agent-guards.js`, `src/agent-tools.js`, `src/agent-workflow.js`, `src/agent.js`, `tests/unit/agent.test.js`
- **Action:** Modified
- **Inspiration / Patterns Referenced:** `anomalyco/opencode`, `google-gemini/gemini-cli`, and `cline/cline` tool invocation guards — parameter alias promotion, empty/no-op input blocking before approval, graceful unknown-tool suggestions, subagent counter isolation, and non-empty tool-result guarantees.
- **Summary:**
  - **`src/agent-guards.js`:** Added `TOOL_NAME_ALIASES`, `normalizeToolName`, and `normalizeToolInvocation` to remap common tool/parameter aliases cleanly to canonical schemas, reject empty `{}` / blank required inputs / no-op `edit_file` (`old_text === new_text`) before approval prompts, and return Levenshtein-based `Did you mean` suggestions for unregistered tool calls.
  - **`src/agent-tools.js`:** Wired `normalizeToolInvocation` into `runToolCall` prior to `authorize` and `localTools.executeTool`; captured `stall` failure reasons inside `runSubagents`.
  - **`src/agent-workflow.js`:** Fixed `createOrchestratedTurnRunner` so `verified` is `false` whenever any graph task remains failed (not in `outcome.repaired`) or blocked.
  - **`src/agent.js`:** Normalized incoming tool names via `normalizeToolName`, passed `availableToolNames` in `toolRunOptions`, normalized args inside `resolvePreparedNonShell` + `storeCachedReadResult`, prevented `subagentMode` / `readOnlyMode` turns from incrementing parent `sessionGuard.consecutiveExploreRounds`, and ensured `role: 'tool'` messages never receive blank whitespace-only content.
  - **`tests/unit/agent.test.js`:** Added Tests 8O–8R covering tool/parameter alias normalization, no-op/empty/unknown tool rejection, end-to-end alias execution in `runTurnCore`, subagent `consecutiveExploreRounds` isolation, and graph unrepaired-failure `verified: false` gating.
