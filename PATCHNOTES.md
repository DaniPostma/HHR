# Changelog

History older than 1.3.6 is not recorded in this checkout. The 1.3.6 notes below come from the existing release notes in the application.

## 3.5.3

- **GitHub Open-Source Release & MIT License**: Prepared repository for public release on GitHub (`DaniPostma/HHR`) under the MIT license with `CONTRIBUTING.md` and issue templates.
- **Documentation & CI**: Added `docs/` guides (architecture, CLI & commands, providers & config, workflows & grounding, native builds) and GitHub Actions CI workflows for Node.js (18, 20, 22) and C++20 `hhr-studio`.
- **Release Polish & CLI Reliability**: Rebuilt `--crawl` for cleaner reliability, refined CLI run/output formatting and GTK chrome, and updated release metadata/manifests to `3.5.3`.

## 2.5.1 "Steady"

- **Fewer failed tool calls**: sloppy JSON from models is repaired; cut-off arguments are rejected safely.
- **Fewer hallucinations**: phantom-edit claims and fake `file:line` citations are flagged.

## 2.5.0 "Context"

- **@-mention inlining**: `@file` / `@dir` contents are attached to the prompt automatically, saving read round-trips.

## 2.4.0 "Vanguard"

- **34 Built-in Expert Skills**: Instant `$skill-name` workflows across languages, backend, security, performance, TUI, and debugging; exportable via `/skill-export`.
- **7 New Workflow Commands**: `/find`, `/tree`, `/todo`, `/quickfix`, `/bench`, `/stash`, `/skill-export`.
- **Smooth Clamped Scrolling**: Fixed janky trackpad bursts, inverted `/patchnotes` wheel direction, and modal list wrap-around bugs.

## 2.3.1

- Fixed sidebar `WORKFLOW` leaking tasks from closed or different tabs — tasks are now strictly scoped to the active session.

## 2.3.0 "Discipline"

- **Zero Command-Spam & Anti-Laziness Workflow (`agent.js`)**: Agent chains shell commands with `&&` into one call instead of running 3 separate commands, batches `read_file`/`search_files`/`find_files`, and enforces a runtime command-spam guard.

## 2.2.2

- Interactive `/bugswatter` TUI menu: fold-out scrollable folder picker (live typo-tolerant filter, `↑/↓`/wheel/click) + optional focus prompt -> press `Enter` to sweep & fix.

## 2.2.1

- `/bugswatter <folder>`: supports folder paths or names, auto-corrects typos, refuses ambiguous near-ties, and prioritizes `HIGH`/`MEDIUM`/`LOW` bug hotspots (`assign-in-if`, `unsafe-repeat`, `unsafe-shell-interp`, `unguarded-json`, `unhandled-then`, `empty-catch`).

## 2.2.0 "Bugswatter"

- Added `/bugswatter` (and `hhr bugswatter` CLI): scans the codebase, runs smoke tests & checks, writes `BUGSWATTER.md`, and tags fixes with human-readable date stamps (`// fixed N20Y2026 because ...; now ...`).

## 2.1.4

- Removed the `Predicted` row from the sidebar `TOKEN USAGE` section.

## 2.1.3

- Real prediction numbers only: removed synthetic burst estimates; sidebar shows exact server-reported `accepted_prediction_tokens` / `speculative_tokens` or `n/a · not reported by provider`.

## 2.1.2

- Blinking inline `|` caret at the typing position in the composer (`composer.js`).
- Fixed `/` command popup crash (`padRight` scope) + instant keystroke flush in `input.js` + OpenCode-style full-row highlight & `Esc` dismiss.

## 2.1.1

- Dynamic `HOME` config path resolution in `settings.js`.

## 2.1.0 "Apex"

- **Scrollable `/` Command Menu & Modals**: Framed inline command menu scrolls through every command via `↑/↓`, mouse wheel, `PageUp`/`PageDown`, `Tab` completion, and mouse clicks (plus wheel/page scroll across `/palette`, `/models`, `/skills`, `/permissions`, `/sessions`).
- **Interactive `/provider` TUI**: Arrow-key and mouse-driven provider manager with live `/models` test (`t`), key setter (`k`), model switcher (`m`), delete (`d`), and custom provider setup wizard (`a`).
- **Web Search (`web_search` / `fetch_url`) & Answer-First**: Agent searches the live web (DuckDuckGo / Tavily / Brave / SearXNG) and answers questions directly before continuing work.
- **Sidebar Prediction Metrics**: Displays predicted tokens and `% predictions` via upstream fields or stream-measured speculative burst telemetry alongside `t/s` and cache hit `%`.

## 2.0.2

- Faster targeted search: agent batches `search_files`/`find_files` instead of running repeated shell commands to find one thing.
- Sidebar prediction display: shows `Predicted <N> tok · <X>% predictions` reliably across providers.

## 2.0.1

- Model generation speed (`t/s`) is now displayed in the sidebar under the `MODEL` section (`▸ Speed: XX.X t/s`).

## 2.0.0 "Horizon"

- **Multi-Provider & Custom Provider Engine**: native Anthropic Messages API (with streaming `tool_use` and thinking deltas), OpenAI, Google Gemini, OpenRouter, DeepSeek, Groq, Ollama, LM Studio, Kilo Code, plus arbitrary custom OpenAI/Anthropic-compatible endpoints stored in `~/.hhr/config.json` (`0600`).
- **`/provider` command suite**: `/provider`, `/provider use <id>`, `/provider add <id> <baseUrl> [apiKey] [openai|anthropic]`, `/provider key <id> <key>`, `/provider test [id]`, `/provider remove <id>`, plus per-request `provider:model` routing.
- **Anti-Hallucination Grounding Engine**: live workspace repo snapshot injected into every turn, Read-Before-Edit strict guard, self-healing closest-match `edit_file` diagnostics, and post-response claim auditing.
- **Workflow Power Commands**: `/mode [build|plan|review|architect]`, `/grounding [strict|standard|off]`, `/compact`, `/undo`, `/doctor`, plus CLI `hhr providers`, `hhr doctor`, and `hhr run --provider <id> --mode <m>`.

## 1.7.1

### Fixed

- Partial-install crash: a tree missing modules now degrades gracefully with an install hint instead of crashing the TUI.
- Installer file list completeness: the installer's file list now covers ALL modules — exporter, cost, hooks and autosel were missing from it.
- Content-aware update checker: releases carry a manifest fingerprint, so stale same-version trees (files changed without a version bump) now refresh instead of being skipped as up-to-date.
- Fresh installs record their manifest fingerprint at install time — no phantom update badge on a freshly installed tree.

### Changed

- System prompt rewritten on the Claude Code model: do-work-not-loops discipline.
- Website how-it-works section fixed.

## 1.7.0 "Claude"

- Claude Code-grade interface: the TUI adopts Claude Code's interaction design end to end, starting with the exact Claude palette — terracotta-orange brand accent #D97757 (shimmer partner #EB9F7F) replacing the washed-out coral, plus CC-parity success #4EBA65, error #FF6B80, warning #FFC107 and the full role tokens (permission #B1B9F9, planMode #48968C, autoAccept #AF87FF, bashBorder #FD5DB1, promptBorder #8A8A8A).
- Gerund spinner: the progress header is now a bold accent verb — 150+ gerunds ("Pondering…", "Fermenting…", "Reticulating…") — with a traveling lighter shimmer band sweeping across the word and a footer of `· esc to interrupt · 12s · ↓ 1.4k tokens` (raw streamed-token delta, not tok/s).
- Mode-colored composer: the rounded input border color IS the permission mode — idle prompt-border grey, plan-mode teal, accept-edits violet, shell-mode magenta — so the active mode is painted right where you type.
- Numbered approval options: permission cards render `1. Yes · 2. Yes, and don't ask again for <rule> · 3. Yes, and full access · 4. No, and tell HHR what to do differently`, keys 1–4 beside y/a/n; chosen rules persist to settings (`settings.rules[]`) and show in the option label; footer `esc to cancel · tab to amend` — Tab opens an inline comment delivered with the resolution.
- Word-level diff highlighting: inside changed line pairs the exact changed runs are colored (word fg #38A660/#B3596B) over the line tints #225C2B/#7A2936; rejected previews re-render with the dimmed pair #47584A/#69484D.
- ⏺/⎿ message markers: assistant turns open with ⏺ (● on non-macOS terminals) and tool output connects under calls with ⎿.
- User message wash: user turns sit on a dedicated background wash with `You` (#7AB4E8) vs HHR (#D97757) label colors.
- Statusline 300ms debounce: custom status-line scripts get JSON on stdin (context %, model, tokens), ANSI and OSC 8 allowed, updates debounced at 300 ms so scripts can't thrash the footer.
- ANSI-256 fallback ladder: non-truecolor terminals no longer drop to zero color — every theme token maps to its nearest ANSI-256 index (accent → 209, ok → 86, warn → 221, bad → 203…) before falling back to 16-color ANSI.
- In-turn context compaction: at 70% of the context budget the oldest history auto-summarizes mid-turn; 85% forces it — long sessions compact while working without losing the thread.
- task_state tool (TodoWrite pattern): the agent maintains an ordered todo list — exactly one in_progress at a time, pending → in_progress → completed — rendered as a live checklist in the transcript and surfaced as task-step events.
- Repair escalation ladder: failures escalate retry → targeted repair task → replan → user escalation instead of blind same-approach retries.
- Memory write-back: verified solutions and failure patterns learned during a session are written back to project memory automatically.
- .gitignore respect: file search and listing tools skip gitignored paths.
- UPSTREAMS local models: LM Studio / Ollama OpenAI-compatible endpoints work as first-class providers, offline-first.
- Multi-file atomic apply_patch: patches touching many files stage through the journaled transaction — all files commit together or all roll back.
- @-file mentions: `@` in the composer opens fuzzy file-path autocomplete — Tab completes the token to a real project path.
- Ctrl+R history search: incremental filter over the current session's past user prompts.
- Model failover on 429/5xx: rate-limit and server errors fail over to the next configured model/upstream with backoff; failover events surface via the event stream.

## 1.6.0 "Goated"

- Unlimited execution: tool rounds and tool calls are uncapped — no "tool call limit reached" — the model decides when the task is done; optional safety rails stay env-tunable via `HHR_MAX_TOOL_ROUNDS` / `HHR_MAX_TOOL_CALLS`.
- Smarter planning: plan-before-act by default — multi-step requests get model-generated steps with tool hints before any tool runs, with a heuristic fallback and a different approach (a fresh plan) after failures instead of repeating the same one; repo instructions (AGENTS.md, CLAUDE.md) load before starting and project knowledge carries across turns.
- Workflow engine with checkpoints and resume: long tasks become tracked workflows with per-step progress in the sidebar and status bar, disk checkpoints, and resume-after-restart (Ctrl+Z pause, Ctrl+X resume).
- Warm Obsidian UI: the whole palette flips from cold blue-dark to warm charcoal (#1a1a18) with terracotta (#d4775c) accents — real 40-column gradient progress bars with phase labels and elapsed/token readouts, tool output inline in the chat with proper +/- diff colors and duration badges, hairline boxes and premium typography, still 100% terminal-native and zero-dep.
- Streaming reliability: the hard 45s request cutoff is now an idle watchdog re-armed on every byte, with SSE keepalives and a long-generation backstop — streams are never aborted mid-flight.
- Typed tool contracts: every tool call validates its arguments and outputs against a typed contract before execution and carries a failure category on its result.
- Evidence-based completion: the agent cannot claim done without recorded file changes, passing verifications (the project's own tests, lint and typechecks) and a reconciliation against the original request.
- MCP client: connect MCP servers over stdio (JSON-RPC 2.0, zero new dependencies) and call their tools as terminal commands via `/mcp`.
- Headless mode: `hhr run "task" --headless` runs the full engine without the TUI; `--json` streams structured JSONL events (plan, task, tool, verify, evidence, done) for scripts and CI.
- Safe mode: `--sandbox` runs the session in an isolated git worktree — accept merges the result back into your working tree, discard deletes it.
- Project memory: architecture notes, failure patterns and verified solutions persist per project and go stale when their referenced files change.
- Context management: a per-request budget is allocated across instructions, code, tool results and history, compressing the oldest successful output first while keeping error messages verbatim.
- Free-tier honesty: remaining gateway capacity and a context-budget meter show in the status bar and `/health` — no unlimited-inference promises.

## 1.5.5

- 1.5.4 README + metadata (CDN-stuck, superseded).

## 1.5.4

- Full product README on npm: how HHR works, the Atlas loop, every feature from base through MAX, headless mode, MCP client, offline-first, and free-tier honesty.

## 1.5.3 "Foundry"

- The verified autonomous execution engine: every request becomes a dependency-aware task graph — plan, execute independent tasks in parallel, then verify against the project's own tests, lint and typechecks. Completion is evidence-based: the agent cannot claim done without recorded file changes, passing verification and a reconciliation against the original request.
- HHR Rescue: failures are diagnosed by category (invalid args, permission, timeout, model, infrastructure, assertion) and answered with one targeted repair task — no full restarts, no silent retries of destructive steps.
- HHR Explain: `/explain` or Ctrl+E shows why a change was made, what it affects and how it was verified, composed from the run's evidence records and diffs.
- HHR Safe Mode: `--sandbox` runs the session in an isolated git worktree — accept merges the result back into your working tree, discard deletes it.
- Transactional edits: file writes stage through a journaled transaction with byte-level backups; any failure rolls back to the originals, and idempotency keys prevent duplicate writes on resume.
- Typed tool contracts and granular permissions: every tool call is validated against a typed contract before execution and carries a failure category on its result, while read, write, shell, network and destructive capabilities are approved separately on the approval card.
- Project memory and repo instructions: architecture notes, failure patterns and verified solutions persist per project and go stale when their referenced files change; AGENTS.md, CLAUDE.md and .hhr/rules.md are loaded into the system prompt.
- Context management: a per-request budget is allocated across instructions, code, tool results and history, compressing the oldest successful output first while keeping error messages verbatim.
- Model routing with measurement: tasks route by kind and every call records latency and success per tier — routing quality is measured, not assumed.
- Headless mode: `hhr run "task" --headless` runs the full engine without the TUI, and `--json` streams structured JSONL events (plan, task, tool, verify, evidence, done) for scripts and CI.
- MCP stdio client: connect MCP servers over JSON-RPC 2.0 with zero new dependencies, timeouts and lifecycle management; their tools surface as terminal commands via `/mcp`.
- Free-tier honesty in the cockpit: remaining gateway capacity and a context-budget meter now show in the status bar and `/health`.
- Searchable history with Ctrl+R, plus session branching and rewind: fork from any checkpoint with `/fork`, return to a known-good state, and interrupted tool actions are reconciled on resume.
- Config profiles: quick, complex, review and autonomous presets switch model, permission mode and workflow autonomy from the palette — and boot plus core agent work stay offline-first (LM Studio/Ollama endpoints via UPSTREAMS).
- First 60 seconds: onboarding now detects your stack — node/python, repo state, file count, scripts found — and reports what it found before you type.
- Higher autonomous limits: tool rounds 8 to 200 and tool calls 16 to 400 (HHR_MAX_TOOL_ROUNDS / HHR_MAX_TOOL_CALLS, absolute ceiling 999), with "limit reached" firing only at the true cap.
- Benchmarks and trust pack: `scripts/benchmark.sh` and `docs/BENCHMARKS.md` score completed, verified, retries and latency on a fixed three-task suite; the installer verifies downloads against a generated sha256 manifest; `docs/SKILLS.md` documents the portable, npm-publishable skill format.

## 1.5.2 "Obsidian"

- The Obsidian design system: a full dark retheme around a near-black base with a warm coral accent for actions and a violet accent for information — hairline borders, rounded cards, small-caps labels and generous spacing. Legacy color names are unchanged, so everything flips automatically.
- Section dividers: dim `── LABEL ──` rules now organize the sidebar, transcript, panels and thinking blocks.
- Composer box: the input sits in a rounded box with an accent `❯` prompt glyph, proper selection colors and a dim `[pasted N lines]` paste indicator.
- Approval cards: permission prompts render as rounded cards with a dim "approval required" label, the action summary emphasized, and `[Y] allow · [N] deny · [E] edit` key hints.
- DXN1 diff view: file-edit tools (write/edit/apply_patch) render a unified diff with dim hunk headers and line numbers, green-tinted additions and red-tinted deletions, falling back to the old rendering if the diff module is absent.
- First-run onboarding: a three-panel welcome — what HHR does, pick a flow (just start or read-only plan), where keys live — shown once and remembered in settings.
- Contrast-audited palette: every text pair on the dark background meets WCAG 4.5:1, verified by the new `scripts/contrast-audit.mjs`.
- Motion polish: easing-shaped pulses, accent-to-violet shimmer separators and tiered spinner cadence, still on the single shared animation clock.
- Per-route titles and a refreshed header: gradient wordmark and underline rule (coral to violet), refined footer, and dark tabs with an accent underline for the active route.

## 1.5.1

- The npm package now ships a full README: Silk highlights, model tiers, session shortcuts and the hosted gateway endpoint.

## 1.5.0 "Silk"

- Progress engine: a wide gradient bar with a crisp spinner, phase label, elapsed time and live token/s replaces the old dot spinner, with determinate and indeterminate modes plus a reduced-motion fallback.
- Frame-diff rendering across the app: only changed cells are written, input and render ticks are coalesced, and a single animation scheduler drives every moving element — the TUI stays smooth under load.
- Smarter planning: multi-step requests are planned before work starts (model-planned steps with a heuristic fallback), with a planning-discipline system prompt so runs inspect, act stepwise, and verify.
- One automatic replan when a tool fails, so a broken step never derails the whole task.
- Workflow engine: long tasks (4+ steps) become tracked workflows with per-step progress in the sidebar and status bar, disk checkpoints, and resume-after-restart.
- Fully redesigned sidebar with smooth animation: session previews with relative times, usage sparkline, live workflow steps, token totals, and a collapse rail (Ctrl+B).
- Status bar rebuilt as width-exact segments: state, model, tokens, provider, workflow stage and permission mode, from 200 columns down to 1.
- Streaming reliability: the hard 45s request cutoff became an idle watchdog re-armed on every byte — long generations are never aborted mid-flight — plus SSE keepalives and a 15-minute absolute backstop.
- Input: bracketed paste commits as a single edit (multiline-safe), keystroke-to-render coalescing, and cursor stability fixes.
- Tools: bounded parallel lanes (default 4, tunable via HHR_TOOL_PARALLEL_CAP) and streamed output that keeps the head plus the newest tail behind an explicit truncation marker.
- New settings: animations (on/reduced/off), progressStyle (auto/bar/spinner) and workflowAutonomy (ask/auto).
- New shortcuts: Ctrl+G progress detail, Ctrl+B collapse sidebar, Ctrl+Z pause workflow, Ctrl+X resume workflow.
- Performance passes: skills indexing ~9x faster on the keystroke path, markdown render cache (~177x warm), non-blocking update checks with mirror probes in parallel.
- Model catalog tiers renamed: DXN1-base, DXN1-pro, DXN1-ultra and DXN1-MAX, with per-tier default output budgets.

## 1.4.3

- The launcher now checks npm on every launch: when a newer release exists it pulls the update immediately, and if self-update is not possible it tells you the exact command.

## 1.4.2

- Added a README to the npm package: what HHR is, the 1.4 workflow features, install and usage.

## 1.4.1

- Removed the GitHub repository link from the npm package metadata.

## 1.4.0

- The Workflow Update: the agent now shows its reasoning as it works. Model thinking streams live into the activity line, lands in the transcript as a collapsible block above each answer, and can be toggled with a shortcut or hidden via a new `showThinking` setting.
- New workflow engine surfaces what stage the agent is in — investigate, mutate, verify, summarize — as a live status chip, with per-round progress (`round 2/8 · tools 3/25`) while it works.
- Tool calls are first-class: every call shows a status glyph, its duration, and a one-line summary; full output stays expandable exactly as before.
- Tool descriptions were sharpened with concrete usage guidance, and tool results now carry one-line summaries for faster scanning.
- Streaming captured `reasoning_content`/`reasoning` deltas end to end, so thinking survives errors and cancellations instead of being dropped.
- Website refreshed for 1.4.0: feature overview for thinking, workflow stages, and the tool inspector, plus a demo that mirrors the real TUI.

## 1.3.9

- Added a GitHub Actions npm publisher using short-lived OIDC credentials and version-matched release tags.

## 1.3.8

- Drag across transcript text to select and copy it to the system clipboard.
- Fixed backspace removing two characters from the prompt.
- Wrapped long prompts into visible composer lines, keeping the cursor in view.
- Added a scrollable website release history at `/patchnotes`.

## 1.3.7

- Limited open sessions to five and added clear recovery actions for a full session bar, including closing all sessions and closing individual sessions.
- Simplified the session sidebar and added per-session input, output, and cache-read usage totals.
- Added prediction-token and acceptance-rate metrics when the gateway reports them; unsupported values remain unavailable.
- Added `/plan` for read-only project inspection and ordered implementation plans.
- Added `/patchnotes` with scrollable release history.
- Strengthened agent guidance to stay within the request, preserve unrelated user data, and review changed files and diffs before finishing.
- Reduced redraw and request overhead, improved parallel read-only tool calls, and strengthened project guidance and tool-output handling.

## 1.3.6

- Large project searches yield between filesystem operations so the terminal stays responsive.
- Transcript selection redraws are coalesced, and session snapshots are built on a short debounce instead of every frame.
- Quiet model waits keep the working indicator and elapsed time moving; buffered answers appear as soon as they are ready.
- Long streamed answers automatically reduce redraw frequency to keep the terminal responsive.
- HHR is an iterative coding agent that uses tools and keeps moving toward the user's goal.
- Delegate parallel read-only investigations with `/agents` or let HHR choose when to use subagents.
- The agent follows an inspect, change, and verify workflow and reports checks only after seeing their results.
- Search supports regular expressions, case matching, and surrounding context lines.
- Tool cards show the file, search pattern, or command behind each action.
- Use `/review` to ask the agent for a findings-first review of current changes.
- Sessions save locally and reopen with their messages, titles, and active tab.
- Assistant responses stream live from the Kilo Code gateway.
- All model requests use Kilo Code, with Kilo Auto Free selected by default.
- The live Kilo model catalog marks free models and filters as you type.
- Typing and streamed replies update only changed terminal rows to prevent flashing.
- Each launch opens a fresh session; saved conversations remain available in `/sessions`.
- Updates and npm installs can fetch the TUI through Node when curl is unavailable.
- HHR can read, search, and find local files; edit and shell actions show approval previews.
- Shell output streams live and active commands are stopped when HHR exits.
