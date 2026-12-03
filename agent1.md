# Agent 1 UI Component Edit Ledger (`agent1.md`)

This ledger documents every audit finding, code change, and verification run performed by **Agent 1** in `/home/dxn1/mysite/tui`.

## Scope & Collision Protocol
- **Owned Scope:** UI components strictly (`src/ui/*.js`) and this edit log (`agent1.md`).
- **Avoided Files (collision prevention):**
  - Core agent runtime & guards (`src/agent*.js`, `src/workflow-guard.js`) — owned by Agent 2 (`agent2.md`)
  - Repository documentation (`README.md`, `CONTRIBUTING.md`, `docs/*.md`, `agent3.md`) — owned by Agent 3 (`agent3.md`)
  - Shared runtime/entry/manifest/test registries (`src/app.js`, `tests/run-tests.js`, `package.json`, `manifest.json`)
- **Pre-edit Checks:** Run `git status --short` before each edit batch and verify direct file contents before patching.

---

## Baseline Snapshot (`2026-12-02 04:54–04:58 +01:00`)
- **Repo Root:** `/home/dxn1/mysite/tui` (prompt path `/home/mysite/tui` does not exist; `/home/dxn1/mysite/tui` is the active checkout)
- **Branch / HEAD:** `main` @ `2500621` (`v3.5.3`)
- **Baseline Checks Observed:**
  - `npm test` — PASSED (`All TUI tests passed.`)
  - `npm run lint:all` — PASSED
  - `npm run selfcheck:all` — PASSED (diagnostics score `100`, grade `A`, `0` missing requires)
  - `ctest --test-dir build --output-on-failure` — PASSED (`1/1` `hhr_studio_unit_tests`)

---

## Audited UI Component Issues (`src/ui/`)

1. **`src/ui/rich-widgets.js`**
   - `renderStatusBadgeStrip` emits `\x1b[0m` after every badge, wiping parent modal/panel surface backgrounds.
   - `renderKvGridBox` overflows narrow widths when `columns` forces `colW = 12` wider than `inner`.
   - `renderHistogram` floors span to `Math.max(1, max - min)`, collapsing sub-unit `[0, 1]` float datasets into rounded `0..1` buckets.
   - `renderHeatmapGrid`, `renderSplitPaneHeader`, and `renderDependencyTree` leak non-ASCII glyphs (`│`, `●`, `○`, `✓`, `✗`, `◉`, `·`) under `HHR_ASCII=1`.
   - `HHR_NO_COLOR=1` is ignored (only `NO_COLOR` is checked).

2. **`src/ui/loader.js`**
   - `visibleCellCount` ignores OSC sequences and terminal display widths (2-cell Unicode).
   - `padOrClipLoaderLine` iterates UTF-16 indices (`raw[i]`), risking split surrogate pairs and wide-glyph overflow, and emits `\x1b[0m` on clip.
   - `MultiLaneLoader.render` pads/slices `lane.label` by UTF-16 length (`18`) rather than cell width.
   - `renderGradientText` ends with `\x1b[0m` instead of `\x1b[39m`.

3. **`src/ui/tabs.js`**
   - Narrow single-tab mode (`10 <= total < 34`) miscomputes `titleCap` (`- 4` instead of `- 2`) and registers `plusRegion` at `total - 2 .. total` (trailing padding spaces) rather than the actual ` + ` button, while `closeRegion` overlaps the last character of `title`.
   - Standard mode (`total >= 34`) does not bound active tab slot width when both left and right overflow badges are present at `34..42` cols, clipping `+` off the right edge and placing `plusRegion` past `total`.
   - `HHR_ASCII=1` leaks `×`, `‹`, `›`; `HHR_NO_COLOR=1` is ignored.

4. **`src/ui/prompt-box.js`**
   - `renderPromptRowWithCursor` drops the last character at the right edge when `totalCols === budget` and the cursor sits at `cps.length` (needs 1 cell for end-of-line cursor).
   - `renderSlashPopup` does not clip its header to `outer - 4`, overflowing narrow widths (`24..38` cols).
   - `renderPromptBox` coerces array `options.hints` with `String(...)` (comma-joining instead of `' · '`).
   - `HHR_NO_COLOR=1` is ignored.

5. **`src/ui/sidebar.js`**
   - `HHR_ASCII=1` leaks Unicode status/bullet glyphs (`●`, `◆`, `▸`, `◈`, `✓`, `✗`, `○`, `—`).
   - Fallback version string defaults to `'3.5.2'` instead of `'3.5.3'`.
   - `HHR_NO_COLOR=1` is ignored.

6. **`src/ui/transcript.js`**
   - `renderCodeBlockCard` overflows narrow `outer` widths when `tag` is long (`outer - 2 - tag.length - 3` clamped to `1`) and leaves raw `\t` tabs unexpanded.
   - `formatDiffRow` allows `clip(...)`'s `\x1b[0m` to break red/green (`48;5;52m` / `48;5;22m`) background bars when a wide glyph triggers padding after `clip`, and leaves `\t` tabs unexpanded.
   - `renderRichMarkdownLines` fails to match fences with trailing info attributes (e.g. ```` ```js title="..." ````), corrupts `**` inside inline `` `code` `` spans, clips `#{1,3}` headings instead of wrapping `#{1,6}`, and skips ordered lists.
   - `highlightCodeLine` only handles `#` comments for `py/python/sh/bash` (missing `yaml/yml/toml/rb/ruby/r/perl/conf/makefile/dockerfile`) and skips `--` comments for `sql/lua`.

7. **Floating Pickers & Git Overlay (`file-picker.js`, `model-picker.js`, `history-overlay.js`, `rewind-picker.js`, `git-overlay.js`)**
   - Shared top-border off-by-1 width bug when `title`/`header` is clipped (`topDashes` computed from unclipped width while `clip(title, boxW - 4)` trims by 1 more cell).
   - Shared `fillRow` surface background breakage when `clip(...)` emits `\x1b[0m`.
   - Filter/search/commit input rows clip the trailing cursor off on long inputs instead of tail-scrolling (`…tail` + cursor).
   - `file-picker.js` slices `items.slice(0, 6)` without windowing when `selection >= 6`.
   - `rewind-picker.js` `snapshotAction` misses multi-file `apply_patch` targets, ignores terminal height `h` when `checkpoints.length` exceeds `h - 5`, and can overflow `inner` on long `fileInfo`.
   - `git-overlay.js` branch mode (`branches.slice(0, max)`) never scrolls when `branchSel` moves past the first page, `── path ` divider uses `.padEnd(inner)` instead of `visibleWidth`, and diff rows reset `48;5;235m` before the right padding cell.

8. **Palette, DevTools, Workflow & Update Modals (`command-palette.js`, `devtools-panel.js`, `workflow-view.js`, `update-modal.js`)**
   - `command-palette.js`: `highlightMatchedLabel` iterates UTF-16 code units and can split surrogate pairs with ANSI escapes; `catLine` `\x1b[0m` breaks `bgWrap` and drops overflow category pills; long `shortcut` strings can push `labelBudget` past `inner` and break `rowBg`.
   - `devtools-panel.js`: `recordToolExecution(..., false)` double-counts `store.counters.toolErrors` (once directly, once via `recordTelemetryEvent('error', ...)`); clickable `regions` have `x2` off-by-1 (`xCursor + approxW`) and drop/misalign `4:Runtime` on narrow `boxW = 48..52`; tab strip `\x1b[0m` breaks `bgWrap`.
   - `workflow-view.js`: Action bar (`~92` cols) overflows `width = 84` (`inner = 80`), clipping `[T] Timeline` and `[Esc] Close` while registering off-screen `regions`; `HHR_ASCII=1` leaks `⏸`, `✓`, `✗`, `●`, `↷`, `○`, `›`, `◀`, `▶`.
   - `update-modal.js`: `nextVer.startsWith('3.')` omits `v` prefix for `v4+` versions; `dimBackdropRow`/`renderUpdateModalOverlay` slices `bgRows` by codepoint index instead of terminal cell column (misaligning the centered modal over wide glyphs); `HHR_ASCII=1` leaks `→`.

---

## Edit Log

### Edit #1 — `2026-12-02 04:58 +01:00`
- **File:** `agent1.md`
- **Action:** Created
- **Summary:** Documented scope boundaries, collision-avoidance protocol (coordinating cleanly with Agent 2 on `src/agent*` and Agent 3 on `docs/`), verified baseline snapshot (`main` @ `2500621`), and UI component audit across all 15 files in `src/ui/`.

### Edit #2 — `2026-12-02 04:59 +01:00`
- **Files:** `src/ui/rich-widgets.js`, `src/ui/loader.js`
- **Summary:**
  - `src/ui/rich-widgets.js`: Added shared helpers (`isNoColor`, `isAsciiMode`, `clipPreserveSurface`, `restoreSurfaceAfterReset`, `renderModalTopBorder`, `formatScrolledInputValue`, and `createSurfaceRowFormatter`). Replaced `\x1b[0m` in `renderStatusBadgeStrip` with `\x1b[39;49m` and clipped individual pill labels to `maxWidth - 2`; clamped column count in `renderKvGridBox` so `colW = 12` cannot overflow narrow boxes; handled sub-unit `[0, 1]` ranges in `renderHistogram`; replaced stack-risk `Math.max(...vals)` in `renderHeatmapGrid` with a loop and fixed `HHR_ASCII=1` glyphs across `renderHeatmapGrid`, `renderSplitPaneHeader`, and `renderDependencyTree`.
  - `src/ui/loader.js`: Switched `visibleCellCount` to `visibleWidth` from `../ansi`; updated `padOrClipLoaderLine` to iterate codepoints (`codePointAt`) without splitting surrogate pairs and emit `\x1b[39;49m` instead of `\x1b[0m`; updated `MultiLaneLoader.render` to size `lane.label` by terminal cells (`fit(clip(lane.label, 18), 18)`); changed `renderGradientText` trailing reset to `\x1b[39m`.

### Edit #3 — `2026-12-02 05:02 +01:00` (and `05:06` ASCII token-bar fix)
- **Files:** `src/ui/tabs.js`, `src/ui/prompt-box.js`, `src/ui/sidebar.js`, `src/ui/transcript.js`
- **Summary:**
  - `src/ui/tabs.js`: Fixed narrow (`10 <= total < 34`) `titleCap`, `tabRegion`, `closeRegion`, and `plusRegion` column geometry and added `hoverX` styling; capped active tab slot width in standard mode (`total >= 34`) when both overflow badges are active at `34..42` cols so `+` never clips off-screen; added `HHR_ASCII=1` (`x`, `<`, `>`) and `HHR_NO_COLOR=1` support.
  - `src/ui/prompt-box.js`: Fixed `renderPromptRowWithCursor` horizontal scroll when `totalCols >= budget` and `cursorCellPos + 1 > budget` so the last typed character stays visible beside the end-of-line cursor; clipped `renderSlashPopup` header to `outer - 4` with exact `dashes = outer - 3 - hdrCols`; joined array `options.hints` with `' · '`; honored `HHR_NO_COLOR=1`.
  - `src/ui/sidebar.js`: Added complete `HHR_ASCII=1` glyph fallbacks (`*`, `+`, `>`, `x`, `o`, `-`, `|`), including `formatTokenBarRow` separator (`|` vs `·`), defaulted fallback `hhrVersion` to `'3.5.3'`, used `clipPreserveSurface` in `frameBoxRow`, and honored `HHR_NO_COLOR=1`.
  - `src/ui/transcript.js`: Clipped `renderCodeBlockCard` language tag to `outer - 8` so narrow headers stay exact width and sanitized `\t`/controls via `sanitizeCodeText`; expanded `highlightCodeLine` `#` and `--` comments; updated `renderRichMarkdownLines` for fence info strings, inline `` `code` `` extraction before `**bold**` parsing, wrapped `#{1,6}` headings, and ordered lists; fixed `formatDiffRow` with `clipPreserveSurface` + `48;5;52m`/`48;5;22m` restore so wide glyphs never punch holes in red/green diff bars.

### Edit #4 — `2026-12-02 05:03 +01:00`
- **Files:** `src/ui/file-picker.js`, `src/ui/model-picker.js`, `src/ui/history-overlay.js`, `src/ui/rewind-picker.js`, `src/ui/git-overlay.js`
- **Summary:**
  - Applied `renderModalTopBorder`, `createSurfaceRowFormatter` (in the 4 dark-surface modals), `HHR_NO_COLOR=1`, and `HHR_ASCII=1` consistently across all 5 files.
  - `src/ui/file-picker.js`: Windowed `items` around `selection` when `items.length > 6` with true `itemIndex` hit regions.
  - `src/ui/model-picker.js` & `src/ui/history-overlay.js`: Added tail-scrolling via `formatScrolledInputValue` so filter/search cursors stay visible on long queries, plus windowed title counters.
  - `src/ui/rewind-picker.js`: Fixed `createCheckpointStore.snapshotAction` to collect all files in multi-file `apply_patch` payloads (`matchAll`), bounded visible rows to `Math.min(9, h - 5)` with selection windowing, and capped `fileInfo` width so long filenames never overflow `inner`.
  - `src/ui/git-overlay.js`: Added windowed scrolling + accurate `rowOffsets` in branch mode (`startB + i`), fixed divider rule padding using `visibleWidth`, and tail-scrolled `commitMsg` input.

### Edit #5 — `2026-12-02 05:05–05:07 +01:00`
- **Files:** `src/ui/command-palette.js`, `src/ui/devtools-panel.js`, `src/ui/workflow-view.js`, `src/ui/update-modal.js`, plus shared `createSurfaceRowFormatter` refactor in `rich-widgets.js` and the 6 dark-surface modals
- **Summary:**
  - `src/ui/command-palette.js`: Fixed `highlightMatchedLabel` to iterate codepoints and coalesce style runs (never splitting UTF-16 surrogate pairs), kept active category pill visible when wrapped on narrow terminals, capped `shortcut` width (`maxKeyW`), tail-scrolled `query`, and applied `createSurfaceRowFormatter` (fixing unclosed `48;5;235m` and missing left-border bg on active rows).
  - `src/ui/devtools-panel.js`: Fixed `recordToolExecution(..., false)` double-counting `store.counters.toolErrors` via `{ skipErrorCounter: true }`; fixed `DEVTOOLS_TABS` clickable `regions` (`x2 = x1 + pillW - 1` and multi-row wrap tracking at narrow widths like `boxW = 48`); added range counter in `renderEventsTab`; reduced `sparkW` to `innerW - 24`; applied `createSurfaceRowFormatter`.
  - `src/ui/workflow-view.js`: Wrapped the 8-button action bar across rows inside `inner` so all 8 action buttons stay visible and clickable at `width <= 84`; added `HHR_ASCII=1` glyphs and runtime `isNoColor()` wrapping; fixed `titleTag` clipping on narrow widths.
  - `src/ui/update-modal.js`: Fixed `nextVer` semver prefix check (`/^\d/.test(nextVer)` for `v4.0.0+`), added `HHR_ASCII=1` arrow (`->`) and glyphs, added cell-accurate `sliceCellsPlain` and cell-aware `injectEmbersOnRow` so wide emojis/Unicode in the transcript backdrop never shift the centered modal horizontally, and preserved card `rowBg`/`surfaceBg` across clipped lines.

---

## Final Verification Results (Post-Final Edit `2026-12-02 05:07 +01:00`)
- **`git status --short -- src/ui/`:** Only the 15 `src/ui/*.js` files modified + `agent1.md` untracked (zero collisions with Agent 2 `src/agent*.js` / `src/workflow-guard.js` / `tests/unit/agent.test.js` or Agent 3 `docs/` / `README.md` / `CONTRIBUTING.md`).
- **`npm run lint:all`:** PASSED (`node --check` across `src`, `bin`, `gui`, `hack`, `tests`, `scripts`).
- **`npm test`:** PASSED (`All TUI tests passed.`).
- **`npm run selfcheck:all`:** PASSED (`selfcheck:vm`, `selfcheck:search`, `selfcheck:shortcuts`, `selfcheck:loader` -> `{"ok":true,"linesRendered":3,"humanTotal":"8.0 KB"}`, `selfcheck:attach`, `selfcheck:autosel`, `selfcheck:diagnostics` -> `score: 100`, `grade: "A"`, `circular: []`, `missing: []`).
- **UI edge-case verification harness (`/home/dxn1/.gemini/antigravity-cli/brain/c9e03e44-d625-4505-b486-acd38c7fa9c2/scratch/verify_ui.js`):** PASSED (`ALL_UI_EDGE_VERIFICATIONS_PASSED`) covering narrow terminal widths (`8..52` cols), hit-testing coordinates (`tabs`, `file-picker`, `rewind-picker`, `git-overlay`, `devtools-panel`, `workflow-view`), `HHR_ASCII=1` + `HHR_NO_COLOR=1` purity, surrogate-pair / wide-glyph preservation (`loader`, `transcript`, `command-palette`, `update-modal`), `toolErrors` single-counting (`devtools-panel`), surface background isolation (`48;5;235m` / `48;5;234m` / `48;5;52m` / `48;5;22m`), and `v4.0.0` modal formatting.

---

### Round 2 — GitHub-Inspired UI Upgrades (`2026-12-02 05:10–05:13 +01:00`)

#### Reference Repos Surveyed
- `charmbracelet/glamour` & `charmbracelet/lipgloss`: GFM pipe-table layout/alignment budgeting, left-rail callout boxes (`[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`), and blockquotes.
- `charmbracelet/bubbles` (`viewport` / `help`) & `anomalyco/opencode`: Proportional right-rail scrollbar thumb calculation, keybinding hint strip formatting, and semantic toast banners.
- `dandavison/delta`: Paired intra-line token/word-level diff highlighting preserving underlying syntax foreground coloring and compact diff stat pills.
- `junegunn/fzf`: Contiguous-first + subsequence-fallback fuzzy match index computation and multi-picker match highlighting.

#### Edits Applied
- **Edit #6 (`src/ui/rich-widgets.js`):**
  - Added `computeScrollbarThumb`, `findFuzzyMatchIndices`, `highlightQueryMatches`, `renderMarkdownTable`, `renderCalloutBox`, `renderToastBanner`, and `renderKeyHintBar`.
  - Extended `createSurfaceRowFormatter` with an optional `rightBorderOverride` parameter so overflowing modal rows draw a proportional right-rail scrollbar thumb (`┃` / `#`) without duplicating row-framing logic.
- **Edit #7 (`src/ui/transcript.js`):**
  - Added `splitPipeTableCells` and `parsePipeTableAlignments`; upgraded `renderRichMarkdownLines` to render GFM pipe tables, GitHub callouts (`> [!NOTE|TIP|IMPORTANT|WARNING|CAUTION]`), plain blockquotes (`▎`), task checkboxes (`- [x]` / `- [ ]`), horizontal rules (`---`/`***`/`___`), and single-pass inline `[label](url)`, `~~strike~~`, and `*italic*` alongside `` `code` `` and `**bold**`.
  - Added `tokenizeDiffWords`, `computeIntraLineChangedSpans`, and `paintSyntaxWithWordSpans`; paired adjacent `-` / `+` hunks in `annotateDiffLines` and highlighted intra-line changed spans inside `highlightCodeLine` / `formatDiffRow` (`\x1b[48;5;88m` over `\x1b[48;5;52m` for deletions; `\x1b[48;5;28m` over `\x1b[48;5;22m` for additions) while preserving unchanged keyword/token foreground colors.
- **Edit #8 (`src/ui/file-picker.js`, `src/ui/model-picker.js`, `src/ui/history-overlay.js`, `src/ui/command-palette.js`, `src/ui/git-overlay.js`, `src/ui/devtools-panel.js`):**
  - Added `highlightQueryMatches` match highlighting across `file-picker.js`, `model-picker.js`, and `history-overlay.js`, and delegated `command-palette.js`'s `highlightMatchedLabel` to `highlightQueryMatches` (removing duplicated code).
  - Added `computeScrollbarThumb` right-rail scrollbars on `model-picker.js`, `history-overlay.js`, `command-palette.js`, `git-overlay.js` (file & branch lists), and `devtools-panel.js` (`Events` tab).
  - Added `renderDiffStatPill` (`+added -removed ▪▪▪▪▪`) to the file diff divider header in `git-overlay.js`.

#### Post-Round-2 Verification Results (`2026-12-02 05:13 +01:00`)
- **`git diff --check -- src/ui/`:** PASSED (0 whitespace/conflict issues across all 15 `src/ui/*.js` files).
- **`npm run lint:all`:** PASSED.
- **`npm test`:** PASSED (`All TUI tests passed.`).
- **`npm run selfcheck:all`:** PASSED (`selfcheck:loader` -> `{"ok":true,"linesRendered":3,"humanTotal":"8.0 KB"}`, `selfcheck:diagnostics` -> `score: 100`, `grade: "A"`, `circular: []`, `missing: []`).
- **Round 2 UI edge-case verification harness (`verify_ui.js`):** PASSED (`ALL_UI_EDGE_VERIFICATIONS_PASSED`) verifying GFM tables, callouts, checkboxes, horizontal rules, links/italic/strike, toast banners, key hint bars, intra-line word diffs (`\x1b[48;5;88m` / `\x1b[48;5;28m` with intact keyword fg), `fzf` query highlighting, `bubbles` scrollbars across overlays, `git-overlay` diff stat pills, and pure ASCII/`HHR_NO_COLOR=1` rendering.

---

### Round 3 — Composable Workflow CLI (`--flow` / `--hhr-2`), GUI & C++20 Studio Hardening (`2026-12-02 – 2026-12-03`)

#### Edits Applied
- **Edit #9 (`src/ui/orchestrator-view.js`):**
  - Created interactive HHR-2 / Flow multi-agent DAG cockpit renderer (`buildDagMetrics`, `renderOrchestratorTui` across `waves`/`lanes`/`inspect` tabs with clickable hit regions, right-rail scrollbars, sparklines, status badges, and `HHR_ASCII=1`/`HHR_NO_COLOR=1` support), Mermaid `flowchart LR` exporter (`exportWorkflowMermaid`), and self-contained SVG Bezier wave canvas GUI (`buildOrchestratorGuiHtml` with XSS-safe JSON/DOM handling).
- **Edit #10 (`src/cli/cmd-flow.js`, `src/cli/cmd-hhr2.js`, `src/cli/router.js`, `src/cli/help.js`):**
  - Added `hhr --flow` / `hhr flow` CLI orchestrator exposing `PipelineRunner`, `composeWorkflows`, `WorkflowGateRunner`, `PRESETS`, interactive raw-TTY + SGR-mouse TUI cockpit, `--snapshot`, `--mermaid`, `--export` (`.html`, `.mmd`, `.md`), `--live`, `--dry-run`, `--json`, and GTK4 `--gui --selftest`.
  - Harmonized `src/cli/cmd-hhr2.js` (`parseHhr2Args`, `exportHhr2Html`, `runGuiSelftest`, `runHhr2Cli`, `--mermaid`) with `src/hhr2/*`, cleaned duplicate CLI routing in `src/cli/router.js`, and documented `hhr2Usage()` + `flowUsage()` in `src/cli/help.js`.
  - Tightened `src/hhr2/gui-html.js` wave card selection to use `data-task-id` + delegated `wavesEl.onclick` rather than inline attribute-interpolated JS handlers.
- **Edit #11 (`gui/widgets.py`, `gui/app.py`, `gui/native/workflow_modal.cpp`, `gui/native/app_bundle.cpp`, `gui/native/build.js`):**
  - Upgraded Python Tk `CodeBlockCard` with line-count header badges and horizontal `tk.Scrollbar` for wide code blocks (`max_line_len > 64`), and expanded `AssistantTurnCard` markdown rendering (`#{1,6}` headings with inline styling, `[!NOTE|TIP|IMPORTANT|WARNING|CAUTION]` callouts, blockquotes, task checkboxes, bullets, horizontal rules, links, italic, and strikethrough).
  - Read `package.json` version dynamically in `gui/app.py` and synced `gui/native/app_bundle.cpp` state version to `'3.5.3'`.
  - Upgraded `gui/native/workflow_modal.cpp` to render visual workflow step/tool chips above the wave plan, increased `gui/native/build.js` compile timeout to `90000ms` with `-pipe`, and rebuilt `gui/native/hhr_native_gui.node`.
- **Edit #12 (`include/hhr/studio/ui/HtmlEscape.hpp`, `src/studio/ui/...`, `tests/studio/test_editor_lsp.cpp`, `tests/studio/test_execution_vcs.cpp`):**
  - Added shared `escape_html` / `append_escaped_html` utility and escaped interpolated DOM strings/attributes across 14 C++ Studio HTML renderers (`SearchEverywhereModal`, `ProjectTreePanel`, `TerminalPanel`, `BuildOutputPanel`, `ProblemsPanel`, `FindUsagesPanel`, `BookmarksPanel`, `GitLogPanel`, `CommitPanel`, `StructureOutlinePanel`, `CodeEditorWidget`, `SideBySideDiffWidget`, `AutocompletePopup`, `InlinePromptBar`) with regression assertions in `tests/studio/`.
- **Edit #13 (`tests/unit/flow-and-ui.test.js`, `tests/unit/hhr2-subflows.test.js`):**
  - Added standalone verification suites covering `orchestrator-view.js`, `hhr --flow` / `flow`, `gui-html.js` click delegation XSS safety, Python & native GTK4 workflow widgets, plus `src/hhr2/` `subflows.js`, `spec-compiler.js`, `orchestrator.js` suspend/`resumeWithInput`/model routing/`maxBudgetUsd`, `checkpoint-store.js`, `tui-view.js`, and `gui-view.js`.



