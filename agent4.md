# Agent 4 Core Infrastructure & Runtime Edit Ledger (`agent4.md`)

This ledger records every audit finding, code change, GitHub inspiration reference, and verification run performed by **Agent 4** in `/home/dxn1/mysite/tui`.

## Scope & Collision Protocol
- **Owned Scope (zero overlap with Agents 1, 2, and 3):**
  - **Gateway, SSE Streaming, Usage & JSON Repair:** `src/gateway/sse-parser.js`, `src/gateway/message-normalizer.js`, `src/gateway.js`, `src/jsonrepair.js`
  - **Context Compaction & Allocation:** `src/compact.js`, `src/context.js`
  - **Transactions, Multi-Apply, Grounding, Ignore & File-Read:** `src/tx.js`, `src/multiapply.js`, `src/grounding.js`, `src/ignorefile.js`, `src/tools/file-read.js`
  - **Search, LSP Mux, Terminal Width & Updater:** `src/hybrid-search.js`, `src/lsp-mux.js`, `src/ansi.js`, `src/updater.js`
  - **Isolated Verification & Ledger:** `tests/unit/runtime-tools.test.js`, `agent4.md`
- **Avoided Files (collision prevention):**
  - `src/ui/*.js`, `agent1.md` (Agent 1)
  - `src/agent*.js`, `src/workflow-guard.js`, `tests/unit/agent.test.js`, `agent2.md` (Agent 2)
  - `README.md`, `CONTRIBUTING.md`, `docs/*.md`, subsystem `README.md`s, `agent3.md` (Agent 3)
  - Recently concurrently touched files (`src/tools.js`, `src/tools/diff-helpers.js`, `src/indexer.js`, `src/mcp.js`)
  - Shared root files (`src/app.js`, `tests/run-tests.js`, `package.json`, `manifest.json`)
- **Pre-edit Checks:** Check `git status --short` before each edit batch and inspect target files directly before patching.

---

## Baseline Snapshot (`2026-12-02 05:10–05:15 +01:00`)
- **Repo Root:** `/home/dxn1/mysite/tui`
- **Branch / HEAD:** `main` @ `2500621` (`v3.5.3`)
- **Baseline Verification Observed:**
  - `npm run lint:all` — PASSED
  - `npm test` — PASSED (`All TUI tests passed.`)
  - `npm run selfcheck:all` — PASSED (diagnostics score `100`, grade `A`, `0` missing requires)
  - `node tests/unit/agent.test.js` — PASSED (`Agent unit tests passed.`)
  - `ctest --test-dir build --output-on-failure` — PASSED (`1/1` `hhr_studio_unit_tests`)
  - `./build/hhr-studio --headless-check` — PASSED (`status=ok`)

---

## GitHub Reference Patterns Surveyed
- **`openai/codex` (`codex-rs/apply-patch`, Responses API):** Multi-tier sequence resilience, CRLF line-ending preservation, BOM handling, and OpenAI Responses SSE event normalization (`response.output_text.delta`, `response.reasoning_summary_text.delta`, `response.function_call_arguments.delta`).
- **`anomalyco/opencode` & `cline/cline`:** Safe file-path bounds checks (`root + path.sep`), top-level-only streaming JSON argument field extraction (never matching inside string payloads), and CRLF-preserving search/replace edits.
- **`vercel/ai` & `josdejong/jsonrepair`:** Streaming partial-JSON repair, trailing-prose trimming after matching root `}`, truncated keyword/escape/number recovery, control-character escaping inside strings, and escaped-quote-safe key rollback.
- **Anthropic Messages API SDK / LiteLLM / vLLM SSE patterns:** Merging `message_start` input/cache metrics (`cache_creation_input_tokens`, `cache_read_input_tokens`) with `message_delta` `output_tokens` without zeroing earlier fields; avoiding `max_tokens` failures on `o1`/`o3`/`o4`/`gpt-5` (`max_completion_tokens`).
- **Terminal Unicode Display Width (`Intl.Segmenter` / DECSET 2027):** Grapheme-cluster-aware width and clipping for ZWJ emoji sequences (`👨‍👩‍👧`), skin-tone modifiers (`👍🏽`), and regional-indicator flags (`🇺🇸`) paired with an O(1) printable-ASCII fast path.

---

## Audited Issues Across Agent 4 Scope

1. **Gateway, SSE Streaming & JSON Repair (`sse-parser.js`, `message-normalizer.js`, `gateway.js`, `jsonrepair.js`):**
   - `sse-parser.js`: `Buffer`/`Uint8Array` chunks risk split multi-byte UTF-8 corruption without `StringDecoder`; `sseErrorDetail` skips the final frame (`i === frames.length - 1 && frames.length > 1`) even when it is valid JSON containing `.error`/`.message`; oversized buffer error hardcodes `'Kilo Code'`; `\r\r` SSE delimiter not matched; `extractDelta` omits OpenAI Responses `response.output_text.delta`.
   - `message-normalizer.js`: `normalizeUsage` drops `cache_creation_input_tokens` (`cacheWriteTokens`) and `reasoning_tokens` (`reasoningTokens`); `extractResponseText` / `extractMessageThinking` / `responseToolCalls` do not handle OpenAI Responses API `output[]` payloads cleanly.
   - `gateway.js`: `extractPartialJsonStringField` uses a naive regex (`"${key}"\s*:\s*"`) that matches inside nested strings (e.g. `"content"` containing `"path":"..."`) instead of scanning at top-level JSON object depth 1; Anthropic `message_delta` and OpenAI streaming `usage` merges drop/overwrite cache/reasoning fields; `sendModelRequest` error diagnostics keep only the head (`STREAM_DIAGNOSTIC_CHARS`) without a rolling tail for late SSE error frames; OpenAI reasoning models (`o1`/`o3`/`o4`/`gpt-5`) require `max_completion_tokens` instead of `max_tokens` (and HTTP 400 fallback for `max_tokens` -> `max_completion_tokens`).
   - `jsonrepair.js`: Fails when LLM appends trailing prose after closing `}`, truncates mid-keyword (`tr`/`fal`/`nu`), truncates mid-unicode escape (`\u12`) or bare `-`/`1.` number, leaves raw ASCII control chars `< 0x20` inside strings, or encounters `NaN`/`Infinity`; key-drop rollback on truncated `:` uses naive `lastIndexOf('"')` which breaks on escaped `\"`.

2. **Context Compaction & Allocation (`compact.js`, `context.js`):**
   - `compact.js`: `MUTATING_TOOL_NAMES` omits `'apply_multi'`, and `collectFacts` only captures the first `"path"` via `.match(...)` instead of all edited paths; `FAILED_RESULT_RE` omits `hook denied:`, `Multi-file patch rejected`, `Command timed out`, and non-zero `Exit code:`; `collectFacts` can treat an injected guard/replan prefix as the original user request if it lacks filtering, and omits non-error stderr lines from `apply_multi`.
   - `context.js`: `compressToolResult` reports `elided = src.length - headLen - errText.length` (forgetting to subtract `tailLen`) and can slice through UTF-16 surrogate pairs on head/tail cuts.

3. **Transactions, Multi-Apply, Grounding, Ignore & File-Read (`tx.js`, `multiapply.js`, `grounding.js`, `ignorefile.js`, `tools/file-read.js`):**
   - `tx.js`: `stage` catches `fs.readFileSync(abs)` errors (including `EISDIR`/`EACCES`) and misclassifies existing directories/unreadable files as `created: true`, causing `rollback()` to attempt `fs.unlinkSync`; `writeAtomic` drops original file permissions on restore/commit; `idempotencyKey` cleanup uses unrounded `ids.length / 4`.
   - `multiapply.js`: `resolvePath` lacks duplicate-workspace-prefix normalization from `tools/path-utils.js`; `planOne` fails on CRLF files when `oldText`/`oldLines` uses LF; `rollback()` leaves newly created parent directories or fails to preserve mode consistently.
   - `grounding.js`: `auditResponseClaims` uses `!candidate.startsWith(root)` (vulnerable to sibling prefix bypass `/repo` matching `/repo-other`); `TEST_PASS_CLAIM_RE` false-triggers on negative claims (`"No tests passed"`); `findClosestSnippet` fails when line 1 of `oldText` is missing/corrupted even when lines 2+ match cleanly.
   - `ignorefile.js`: `parseRule` converts ALL `\` to `/` (turning escaped space `foo\ bar` or `\*` into an anchored directory path `foo/ bar`!); `rootStamp` only hashes root `.gitignore` / root dir, missing edits to nested `.gitignore` files up to depth 3.
   - `tools/file-read.js`: `readTextSlice` uses raw `TextDecoder('utf8')` starting/ending mid-byte on large files, potentially emitting replacement chars cleanly at boundary, and `largeFileView` / `readFileWith` doesn't handle UTF-8 BOM `\uFEFF` on line 1 or explicit invalid `start_line > totalLines` diagnostics cleanly.

4. **Search, LSP Mux, ANSI & Updater (`hybrid-search.js`, `lsp-mux.js`, `ansi.js`, `updater.js`):**
   - `hybrid-search.js`: `WorkspaceHybridSearcher.refresh` compares file count `scanned >= this.maxFileBytes` (262144) instead of `this.maxFiles`! `removeDocument` leaves dead terms in `this.vocab` and `this.trigrams`; `HybridCorpusIndex.search` awards multi-term proximity boost from repeated occurrences of a single term; `WorkspaceHybridSearcher.search` synonym fallback drops `ext:`/`path:`/`lang:`/`-exclude` filters; `refresh` mtime cache ignores file `size` changes within the same ms.
   - `lsp-mux.js`: `JsonRpcStreamFramer.push` checks `\r\n\r\n` before `\n\n` instead of whichever delimiter appears *earliest* in the buffer (swallowing mixed-EOL frames together!), and header noise trimming uses case-sensitive `'Content-Length:'`; `analyzeBufferOffline` ignores JS `${...}` template literal interpolations and `/regex/` literals (producing false-positive unclosed-bracket / unterminated-string diagnostics on valid JS files).
   - `ansi.js`: `visibleWidth` and `clip` count ZWJ emoji sequences (`👨‍👩‍👧`), skin-tone modifiers (`👍🏽`), and flag pairs (`🇺🇸`) as 4–6 columns instead of 2 and split grapheme clusters on clip; missing O(1) printable-ASCII fast path; `ANSI_RE` misses 2-byte ESC and DCS sequences.
   - `updater.js`: `isManagedInstallPath` allows `..` traversal (`src/../../etc/passwd`); `scanManagedHashes` omits `hack/` even though `MANAGED_PREFIXES` and `pruneStaleFiles` include `hack/`; `fetchJsonRemote` / `fetchBufferRemote` break URLs that already contain `?` query strings.

---

## Edit Log

### Edit #1 — `2026-12-02 05:16 +01:00`
- **File:** `agent4.md`
- **Action:** Created
- **Summary:** Documented zero-collision scope boundaries, baseline test/build snapshot, GitHub reference patterns surveyed, and comprehensive audit findings across all 15 owned modules.

### Edit #2 — `2026-12-02 05:18–05:23 +01:00` (completed & verified across final handoff)
- **Files:** `src/gateway/sse-parser.js`, `src/gateway/message-normalizer.js`, `src/gateway/headers.js`, `src/gateway.js`, `src/jsonrepair.js`
- **Summary:** Added `StringDecoder` UTF-8 chunk buffering, OpenAI Responses delta support, final-frame `sseErrorDetail`, top-level `extractPartialJsonStringField`, `cacheWriteTokens`/`reasoningTokens` usage normalization, `o3`/`o4` `max_completion_tokens` handling, and hardened `jsonrepair` (`parseLoose`) against trailing prose, truncated escapes/numbers/keywords, control chars, and escaped-quote keys.

### Edit #3 — `2026-12-02 05:18–05:23 +01:00`
- **Files:** `src/compact.js`, `src/context.js`, `src/tx.js`, `src/multiapply.js`, `src/grounding.js`, `src/ignorefile.js`, `src/tools/file-read.js`
- **Summary:** Tracked `apply_multi` mutations & failed tool exits in `compact.js`; fixed surrogate-safe bounds in `context.js`; rejected non-file stages & preserved modes on `tx.js` rollback; added CRLF & duplicate-prefix handling in `multiapply.js`; hardened sibling-prefix boundary & negative test claims in `grounding.js`; fixed escaped spaces/globs & nested `.gitignore` invalidation in `ignorefile.js`; added UTF-8 slice trimming & EOF hints in `tools/file-read.js`.

### Edit #4 — `2026-12-02 05:18–05:23 +01:00`
- **Files:** `src/hybrid-search.js`, `src/lsp-mux.js`, `src/ansi.js`, `src/compositor.js`, `src/updater.js`, `tests/unit/runtime-tools.test.js`
- **Summary:** Fixed `maxFiles` cutoff & index removal cleanup in `hybrid-search.js`; handled mixed `\n\n`/`\r\n\r\n` JSON-RPC framing & JS regex/template literals in `lsp-mux.js`; added ZWJ/modifier/flag grapheme width & safe clipping across `ansi.js` and `compositor.js`; blocked `..` traversal & included `hack/` in `updater.js` hash scans; verified via standalone `tests/unit/runtime-tools.test.js`.
