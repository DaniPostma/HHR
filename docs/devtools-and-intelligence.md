# DevTools & Code Intelligence

Reference for HHR's 22 static/runtime DevTools analyzers (`src/devtools/`), Hybrid BM25F/fuzzy search, structural repo indexer, LSP multiplexer, AST repair, 32-opcode Bytecode VM, Episodic Brain, and Web Search stack.

---

## 1. DevTools Suite (`src/devtools/`)

DevTools modules run both inside the TUI (slash commands), via CLI subcommands (`hhr audit`, `hhr todos`, `hhr budget`, `hhr licenses`, `hhr dead-exports`), and directly as agent tools (`src/tools/definitions.js`).

### Cataloged Analyzers (`src/devtools/index.js`)

| ID | Module | TUI / Tool Entry | Capabilities |
| :--- | :--- | :--- | :--- |
| `ports` | `port-inspector.js` | `/ports`, `check_ports` | Inspect listening TCP sockets (`/proc/net/tcp` or `ss`), optional established sockets, and probe host:port availability. |
| `deps` | `dep-audit.js` | `/deps`, `inspect_deps` | Audit `package.json`, `requirements.txt`, `Cargo.toml`, `go.mod` and walk JS/TS imports for missing targets, undeclared packages, and dependency cycles. |
| `security` | `security-scanner.js` | `/audit-sec`, `security_scan`, `hhr audit` | Scan for hardcoded private keys, provider secrets, high-entropy strings, and dangerous sinks (`eval`, shell injection) with secret masking and 0–100 risk scoring. |
| `diff-risk` | `diff-risk.js` | `/risk`, `assess_diff_risk`, `hhr audit` | Score blast radius and risky code patterns across uncommitted/staged diffs or relative to a `base` git ref. |
| `complexity` | `complexity-radar.js` | `/metrics`, `/complexity`, `analyze_complexity` | Measure LoC, comment density, cyclomatic branches, nesting depth, and longest functions across `.js/.ts/.py/.go/.rs`. |
| `smells` | `code-smells.js` | `/smells`, `scan_code_smells` | Flag empty `catch` blocks, oversized files (`> 900` lines), overly long functions, deep nesting, and parameter bloat. |
| `ast` | `ast-queries.js` | `/callgraph`, `analyze_call_graph` | Extract function call edges, rank architectural hubs by fan-in/fan-out, and spot unreferenced non-exported helpers. |
| `xref` | `symbol-xref.js` | `/refs`, `symbol_refs` | Cross-file identifier reference search (definitions, exports, call sites) with `file:line` snippets. |
| `todos` | `todo-tracker.js` | `/todos`, `hhr todos [TAG]` | Scan `TODO`, `FIXME`, `HACK`, `XXX`, `BUG`, `NOTE` tags across JS/TS/C++/Python/Shell files. |
| `budget` | `bundle-budget.js` | `/budget`, `hhr budget` | Summarize file counts, byte/line totals by extension & top-level directory, and flag files above `warnLines` (default 900). |
| `licenses` | `license-audit.js` | `/licenses`, `hhr licenses` | Audit `package.json` and installed `node_modules` SPDX license compliance. |
| `dead-exports` | `dead-exports.js` | `/dead-exports`, `hhr dead-exports` | Detect `module.exports` symbols in `src/` with zero external references across the repo. |

### Additional Runtime & Operations DevTools

| Module | TUI / Tool Entry | Capabilities |
| :--- | :--- | :--- |
| `env-doctor.js` | `/env`, `inspect_env` | Check presence of `node`, `npm`, `git`, `python`, `rg`, `docker`; inspect `.env*` keys (strictly masked); list `process.env.*` references. |
| `http-probe.js` | `/probe`, `http_probe` | Read-only HTTP(S) `GET`/`HEAD` probe returning status, TTFB & total ms, response headers, redirects, HTML `<title>`, and body preview. |
| `git-insights.js` | `/churn`, `/gitlog`, `git_insights` | Analyze commit velocity, file churn hotspots, contributors, and worktree status (`max_commits`, `since_days`). |
| `log-analyzer.js` | `/logs`, `analyze_logs` | Parse JSONL, plain text, or stack-trace logs; cluster unique error signatures; count severity levels and hot stack frames. |
| `test-mapper.js` | `/tests`, `/untested`, `map_tests` | Map source modules to test files via imports to report coverage % and untested modules. |
| `test-watcher.js` | `/watch` | Run a verification/test command (default `npm test`), parse pass/fail counts, and track timing/status deltas vs the prior run. |
| `schema-sniffer.js` | `/schema`, `inspect_json_schema` | Infer recursive structural schemas (types, nullability, nested properties) from JSON, JSONL, CSV, or TSV files. |
| `perf-bench.js` | `/microbench` | Execute a command 5 times and compute min, mean, p50, p95, and p99 latency statistics. |
| `release-checklist.js` | `/release`, `release_check` | Validate `package.json` version parity, `manifest.json` presence/version, clean git tree, `tests/run-tests.js`, and synthesize git-log changelog markdown. |

---

## 2. Hybrid Search & Structural Indexer

### Hybrid Search (`src/hybrid-search.js`)
Zero-dependency multi-signal code search engine (`WorkspaceHybridSearcher`, `searchBM25`):
- **Tokenization**: `tokenize` and `tokenizeIdentifierParts` split `camelCase`, `PascalCase`, `snake_case`, and numeric transitions into subtokens while keeping full symbols boostable.
- **Scoring**: Combines BM25F term weighting, identifier subtoken boosts, 3-gram fuzzy similarity, and token proximity (`tokenizeWithPositions`) for snippet extraction.
- **Self-Check**: `npm run selfcheck:search` (`runHybridSearchSelfCheck`).

### Structural Repo Indexer (`src/indexer.js`, `hhr index`)
Multi-language skeleton extractor, dependency graph ranker, and symbol index (`extractSkeleton`, `indexDirectory`, `RepoIndex`, `rankRepoMapPageRank`):
- Supports `.js`/`.cjs`/`.mjs`/`.jsx`, `.ts`/`.tsx`, `.py`, `.rs`, `.go`, `.c`/`.h`, `.cpp`/`.hpp`/`.cc`/`.hh`, `.zig`, `.sh`/`.bash`/`.zsh`, `.json`, and `.md`.
- Computes SHA-256 content stamps, builds symbol tables (`lookupSymbol`), ranks files via Personalized PageRank (`rankRepoMapPageRank`, biased by `focusFiles`/`focusSymbols` within `budgetChars`), and extracts compact structural skeletons so the agent avoids dumping entire multi-thousand-line files.

---

## 3. LSP Multiplexer (`src/lsp-mux.js`)

`LspMultiplexer` manages language server child processes over JSON-RPC 2.0 (`Content-Length` framed via `JsonRpcStreamFramer`):
- **9 Default Language Profiles**: `javascript` & `typescript` (`typescript-language-server --stdio`), `python` (`pyright-langserver --stdio`), `rust` (`rust-analyzer`), `go` (`gopls serve`), `c` & `cpp` (`clangd`), `bash` (`bash-language-server start`), `json` (`vscode-json-language-server --stdio`).
- **Offline Analysis Fallback**: Even when external LSP binaries are absent, `openDocument()` + `hover()` run local bracket/string diagnostics (`mismatched-bracket`, `unclosed-bracket`) and extract local symbol signatures directly.
- **Self-Check**: `npm run selfcheck:lsp`.

---

## 4. AST Repair & Hallucination Guillotine (`src/ast-repair.js`, `src/jsonrepair.js`)

- **Char-by-Char Lexer (`scanBracketsAndStrings`)**: Tracks single/double/template strings (including nested `${...}` interpolation depths), line/block comments, and regex literals (`canStartRegexBefore`) to catch mismatched or unclosed brackets before files or edits land.
- **Import & Workspace Sanity (`verifyWorkspaceAstSanity`, `hhr verify-ast`)**: Validates syntax and relative imports across workspace `.js` files (checking against `CORE_NODE_MODS` and local paths).
- **JSON Repair (`repairMalformedJson`, `src/jsonrepair.js`)**: Heals trailing commas, unquoted keys, and minor formatting errors in model tool-call JSON while rejecting truncated payloads.

---

## 5. Bytecode Workflow VM (`src/bytecode-vm.js`)

A 32-opcode deterministic stack VM (`OP.HALT=0` through `OP.YIELD=31`) with static verification and stepping/time-travel execution:
- **Static Verifier (`verifyBytecode`)**: Runs BFS reachability and stack-depth checks across branches (`JUMP`, `JUMP_IF_ERR`, `JUMP_IF_FALSE`, `JUMP_IF_TRUE`), verifies `TRY_BEGIN`/`TRY_END` balance, validates jump targets, and flags dead blocks before execution.
- **Workflow Compiler & DSL**: `compileAndVerifyWorkflow` turns multi-step workflow plans into verified CFG blocks and bytecode listings; `compilePipelineDsl` parses compact pipeline specs like `step scan search_files | step fix edit_file ?rollback`.
- **Self-Check**: `npm run selfcheck:vm`.

---

## 6. Episodic Brain (`src/episodic-brain.js`, `hhr brain`)

Cross-session persistent memory stored atomically in `~/.hhr/brain.json` (arrays capped at 500 episodes, 500 negative constraints, 300 post-mortems):
- `recordEpisode({ symptom, fix, project })` & `recallEpisodes(query)` — stores verified fixes with deterministic SHA-1 IDs and recalls matching episodes via keyword scoring.
- `blacklistFailure({ pattern, reason })` & `checkAgainstBlacklist(code)` — remembers known broken imports/patterns across projects so the agent avoids repeating past mistakes.

---

## 7. Web Search & Fetch Stack (`src/websearch.js`, `src/web/`)

Coordinator across four modules (`entities.js`, `paid-providers.js`, `ddg-html.js`, `open-apis.js`):
- **Backend Priority**:
  1. `SEARXNG_URL` (`searchSearxng`)
  2. `TAVILY_API_KEY` (`searchTavily`)
  3. `BRAVE_API_KEY` (`searchBrave`)
  4. DuckDuckGo HTML (`searchDuckDuckGo`), automatically falling back to `open-apis.js` (**DuckDuckGo Instant Answer API**, **Wikipedia**, **StackExchange**, **Hacker News Algolia**) if blocked or empty.
- **Safety**: `HHR_NO_NETWORK=1` disables all outbound web requests; `fetchUrl` enforces `http(s)` only, 10s timeout, 12,000-char clip, `isBlockedLocalHost` (blocks localhost/private-network SSRF), and `isAntiBotChallenge` detection.
