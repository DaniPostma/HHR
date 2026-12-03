# Architecture & Cross-Ecosystem Design Patterns

How `hhr-ai` implements core terminal-agent, repo-intelligence, sandboxing, and rendering patterns seen across modern open-source coding agents (`openai/codex`, `anomalyco/opencode`, `anthropics/claude-code`, `aider-ai/aider`, `cline/cline`, `google-gemini/gemini-cli`, `@earendil-works/pi-tui`, and `@modelcontextprotocol/sdk`).

---

## 1. Patch Application & Multi-File Atomicity

| Pattern | Open-Source Reference | HHR Implementation |
| :--- | :--- | :--- |
| Context-anchored patch grammar + multi-pass `seek_sequence` | `openai/codex` (`codex-rs/apply-patch/src/seek_sequence.rs`) & `cline/cline` (#4384 unique-match fix) | [`seekHunkSequence`](../src/tools/diff-helpers.js) + [`resolveHunkReplacement`](../src/tools/diff-helpers.js) wired into `applyPatch` in [`src/tools.js`](../src/tools.js) |
| Closest-match diagnostic hints on missed edits | Aider / Cline edit-mismatch recovery | [`findClosestSnippet`](../src/grounding.js) surfaces line ranges & similarity score on both `edit_file` and `apply_patch` failures |
| Multi-file all-or-nothing refactor transaction | 4-phase staging + rollback | [`src/multiapply.js`](../src/multiapply.js) + [`src/tx.js`](../src/tx.js) (`verify` -> `stage` -> `mutate` -> atomic rollback) |
| Instant post-edit syntax validation | Compiler-in-the-loop fast checks | `runFastSyntaxCheckForFile` in [`src/tools.js`](../src/tools.js) runs `node --check`, `python3 -m py_compile`, `bash -n`, and `JSON.parse` on `write_file`, `edit_file`, and `apply_patch` |

### Why HHR Requires Uniqueness on Relaxed Passes
In `seekHunkSequence`, **Pass 1 (`exact`)** keeps standard cursor-forward matching. Relaxed passes (`trimEnd`, `unicodeTrimEnd`, `trim`, `unicodeTrim`) only succeed when **exactly one** candidate exists from `cursor` onward, and `resolveHunkReplacement` preserves the file's original context lines while checking uniform indentation shifts—eliminating silent mis-edits on repetitive code blocks.

---

## 2. Repo Mapping, Ranking & Hybrid Retrieval

| Pattern | Open-Source Reference | HHR Implementation |
| :--- | :--- | :--- |
| Structural symbol extraction | Aider Tree-sitter `repomap.py` skeletons | [`src/indexer.js`](../src/indexer.js) (`RepoIndex`, language skeleton extractors for JS/TS, Python, Rust, Go, C/C++, Zig, Shell, JSON, Markdown) |
| Dependency graph Personalized PageRank | Aider NetworkX Personalized PageRank + token budgeting | `rankRepoMapPageRank` in [`src/indexer.js`](../src/indexer.js) runs zero-dep power-iteration PageRank biased by `focusFiles`/`focusSymbols` over import & `#include` edges, formatting skeletons within `budgetChars` |
| BM25F + trigram typo recovery + recency | Sourcegraph / IDE fuzzy navigation | [`src/hybrid-search.js`](../src/hybrid-search.js) combines BM25F field weights, character 3-gram Jaccard similarity, path subsequence matching, and git recency |
| Budgeted edit context slices | Variable data-flow slicing | `buildEditContextBundle` & `sliceVariableDataFlow` in [`src/indexer.js`](../src/indexer.js) |

---

## 3. Terminal Compositor, Keyboard & Synchronized Frames

| Pattern | Open-Source Reference | HHR Implementation |
| :--- | :--- | :--- |
| Synchronized frame batching (`DEC 2026`) | `@earendil-works/pi-tui`, `@elizaos/tui` (`\x1b[?2026h` / `\x1b[?2026l`) | [`src/compositor.js`](../src/compositor.js), [`src/index.js`](../src/index.js), [`src/app.js`](../src/app.js), and [`src/ui/prompt-box.js`](../src/ui/prompt-box.js) wrap ANSI frame/cursor deltas atomically |
| Double-buffered cell diff rendering | Ratatui / `pi-tui` differential renderer | `CellGrid`, `diffGrids`, and `renderDiffAnsi` in [`src/compositor.js`](../src/compositor.js) |
| Rich Markdown tables, callouts & banners | `charmbracelet/glamour`, `charmbracelet/lipgloss` | `renderRichMarkdownLines` ([`src/ui/transcript.js`](../src/ui/transcript.js)), `renderMarkdownTable`, `renderCalloutBox`, `renderToastBanner` ([`src/ui/rich-widgets.js`](../src/ui/rich-widgets.js)) |
| Paired intra-line word diffs & stat pills | `dandavison/delta` | `tokenizeDiffWords`, `computeIntraLineChangedSpans`, `paintSyntaxWithWordSpans` ([`src/ui/transcript.js`](../src/ui/transcript.js)), `renderDiffStatPill` ([`src/ui/git-overlay.js`](../src/ui/git-overlay.js)) |
| Fuzzy match highlighting & rail scrollbars | `junegunn/fzf`, `charmbracelet/bubbles` | `findFuzzyMatchIndices`, `highlightQueryMatches`, `computeScrollbarThumb` ([`src/ui/rich-widgets.js`](../src/ui/rich-widgets.js)) across overlay pickers |
| Kitty / CSI-u disambiguation + chord registry | `@eu-ge-ne/kitty-keys`, VS Code keybinding chords | [`src/shortcuts.js`](../src/shortcuts.js) (`parseKeyChord`, `KeymapRegistry`, conflict detection) + multi-keymap registry in `hhr-studio` (`include/hhr/studio/core/KeymapRegistry.hpp`) |
| Bracketed paste (`DECSET 2004`) + unbracketed burst coalescing | Modern terminal raw-mode handlers | [`src/input.js`](../src/input.js) + `enterTerminalMode`/`restoreTerminal` in [`src/app.js`](../src/app.js) |

---

## 4. Safety, Permissions, Hooks & Checkpoints

| Pattern | Open-Source Reference | HHR Implementation |
| :--- | :--- | :--- |
| Granular mode + capability approval | OpenCode `allow`/`deny`/`ask`, Codex `approval_policy` | [`src/permissions.js`](../src/permissions.js) (`auto`, `confirm-before-send`, `full-access` refined by `read`, `write`, `shell`, `network`, `destructive`) |
| Deterministic pre/post-tool shell hooks | Claude Code `PreToolUse` / `PostToolUse` hooks | [`src/hooks.js`](../src/hooks.js) (`beforeTool` denial on non-zero exit, `afterTool`, `afterVerify`, `HOOK_TIMEOUT_MS = 5000`, POSIX process-group cleanup) |
| Headless approval policy + JSONL events | `claude -p --output-format json`, Codex CI action | [`src/headless.js`](../src/headless.js) (`auto`, `readonly`, `none` + allowed-path scoping + JSONL events + evidence-gated exit codes) |
| Transaction snapshots & time-travel rewind | Gemini CLI `~/.gemini/history/` shadow restore | [`src/tx.js`](../src/tx.js) staging + `/rewind` overlay ([`src/ui/rewind-picker.js`](../src/ui/rewind-picker.js)) |
| Repo instruction precedence | Linux Foundation `AGENTS.md`, `CLAUDE.md` | [`src/prompts/sys-prompt.md`](../src/prompts/sys-prompt.md) + `src/agent.js` (`AGENTS.md` -> `CLAUDE.md` -> `.hhr/rules.md`) |

---

## 5. Protocols & Context Budgeting

- **Strict Protocol Framing Separation:** External tool servers run via newline-delimited JSON-RPC 2.0 in [`src/mcp.js`](../src/mcp.js) (matching MCP `2025-06-18` `stdio` rules—zero `Content-Length` headers, `notifications/*` dispatched to `onNotification`), while language servers run via stateful `Content-Length` byte framing in [`src/lsp-mux.js`](../src/lsp-mux.js) and [`src/studio/lsp/JsonRpcTransport.cpp`](../src/studio/lsp/JsonRpcTransport.cpp).
- **Progressive Skill Disclosure & LRU Eviction:** Like the `agentskills` standard (`SKILL.md` frontmatter indexing before body load), [`src/skills.js`](../src/skills.js) reads only a `16 KiB` header window during discovery (`listSkills`) and [`src/skills/skill-manager.js`](../src/skills/skill-manager.js) enforces `maxActive = 2` LRU slots in context alongside 70%/85% compaction thresholds ([`src/compact.js`](../src/compact.js)).
- **Role-Based DAG Swarm Orchestration (`hhr-2`):** Unifying patterns from `oh-my-opencode` (specialist roles), `overstory` (write-lock conflict detection + coordinator gating), `ralph-tui` (iterative PRD wave loops), and `multea`/`opencode-swarm` (live wave TUI & dashboard), [`src/hhr2/`](../src/hhr2/README.md) + `hhr --hhr-2` compile PageRank-grounded workspaces into parallel `taskgraph.js` waves with 1-shot targeted failure repair and dual TUI / GTK4 WebKitGTK6 interfaces.
