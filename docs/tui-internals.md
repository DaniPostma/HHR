# TUI Internals & Rendering Engine

Developer reference for HHR's terminal rendering pipeline, `CellGrid` compositor, ANSI/Unicode width utilities, theme system, `@file` attachment engine, and overlay architecture.

---

## 1. Boot & Terminal Lifecycle (`src/index.js`, `src/app.js`)

1. **`src/index.js` (Lean Entry, 71 lines)**:
   - Captures `startNs` via `process.hrtime.bigint()`.
   - Calls `paintFirstFrame()` immediately (emitting `\x1b[?25l\x1b[?2026h╭─ HHR v<ver> ─╮  starting...\n\x1b[?2026l` on TTYs; honors `NO_COLOR` and `HHR_ASCII=1`; logs `first-frame=<ms>` when `HHR_DEBUG=1`).
   - Registers `exit`, `SIGINT` (130), `SIGTERM` (143), `uncaughtException`, and `unhandledRejection` handlers calling `restoreCursor()` (`\x1b[0m\x1b[?2004l\x1b[?1006l\x1b[?1003l\x1b[?1002l\x1b[?1000l\x1b[?25h\x1b[?1049l`) and logging crashes to `~/.hhr/last-crash.log`.
   - Delegates to `src/app.js` (`app.start(...)`).
2. **`src/app.js` (Interactive Shell)**:
   - Enables raw mode and **DECSET 2004** bracketed paste (`\x1b[?2004h`), plus SGR mouse reporting.
   - Connects `src/input.js` (raw keypress/CSI-u/bracketed-paste burst coalescer) with `src/composer.js` (multi-line composer, inline `@` & `/` popups), `src/chat.js` (transcript buffer + tool regions), `src/tabs.js` (multi-session tabs), and `src/ui/` views.

---

## 2. Double-Buffered Compositor & ANSI Utilities

### `src/compositor.js`
- **`CellGrid(width, height)`**: Stores per-cell characters, foreground/background colors, and bitmask attributes (`1=bold, 2=dim, 4=italic, 8=underline, 16=inverse`).
- **`diffGrids(prev, next)` & `renderDiffAnsi(prev, next)`**: Computes minimal changed cell coordinates and emits synchronized DEC 2026 frames (`\x1b[?2026h ... \x1b[?2026l`).
- **`BOX_STYLES`**: `rounded`, `square`, `heavy`, `double`, and `ascii` (auto-selected when `HHR_ASCII=1`).
- **`buildDiagnosticCompositorSnapshot(w, h, opts)`**: Exposed via `hhr compositor-check`.

### `src/ansi.js` (Single Source of Truth for Terminal Width)
- `stripAnsi(value)` — strips CSI (`\x1b[...`) and OSC (`\x1b]...`) sequences.
- `stripTerminalControls(value)` — strips ANSI plus C0 control bytes.
- `visibleWidth(value)` / `visibleLength(value)` — computes true terminal cell column width (handling zero-width combining marks and 2-cell CJK/emoji codepoints).
- `clip(value, width)` — truncates by terminal cell width with `…` and ANSI reset when styled.
- `fit(value, width)` / `padRight(value, width)` — width-safe padding and clipping.

---

## 3. Theme, Gradients & Diff Presentation

| Module | Key Exports | Role |
| :--- | :--- | :--- |
| `src/theme.js` | `colors`, `bold`, `dim`, `CLAUDE`, `ANSI_256`, `THEME_160`, `THEME_150` | 3-tier color detection: truecolor (`COLORTERM=truecolor\|24bit`) → curated `ANSI_256` fallback ladder (`accent: 209`, `ok: 86`, `warn: 221`, `bad: 203`, `accent2: 105`, `permission: 147`) → basic ANSI (`HHR_NO_COLOR=1` disables). |
| `src/tui/color-gradient.js` | `gradientText`, `gradientRule`, `renderDivider`, `renderWordmark`, `terminalCellWidth` | Truecolor gradient painters and wordmark rendering. |
| `src/wordiff.js` & `src/tui/diff-colorizer.js` | `colorizeDiffWithWordiff`, `claudeHunkPairLines` | Word-level inline highlighting for paired `-`/`+` diff lines. |
| `src/diffview.js` | `renderDiff` | Unified diff viewer consumed by `src/tools.js` and `src/app.js`. |
| `src/tui/tool-presentation.js` | `safeToolDisplay`, `toolCallTitle`, `toolCardTitle`, `describeToolCall`, `summarizeToolResult`, `writeTextFileAtomic`, `safeExportFileName` | Uniform tool-card headers, result summaries, and atomic file export helpers. |
| `src/markdown.js` | Markdown line formatter | Terminal markdown rendering paired with `src/ui/transcript.js`. |
| `src/anim.js`, `src/spinner.js`, `src/mascot.js`, `src/status.js`, `src/progress.js` | Frame scheduler, spinners, mascot, status bar, progress | Shared animation tick coalescing (`anim.onFrame`), 300ms status debounce, and progress displays. |

---

## 4. `@file` Mentions & Secret-Redacting Attachments (`src/mentions.js`, `src/attach.js`)

### Discovery & Mention Parsing (`src/mentions.js`)
- `extractMentions(text)` extracts `@token` references while trimming trailing sentence punctuation (e.g., `@README.md.` → `README.md`).
- `scanProjectFiles(cwd)` caches up to `4,000` non-hidden workspace files (max depth `8`, `2s` TTL), skipping `node_modules`, `.git`, `.hhr`, `dist`, `build`, `target`, `.venv`, etc. and symlinks.

### Attachment Resolution & Redaction (`src/attach.js`)
Supports four `@` target forms (`parseMentionSpec`, max `8` files/turn, `48 KiB`/file, `160 KiB` total, `80` dir entries):
- `@path/to/file` — full UTF-8 file (rejects magic-byte binaries: PNG, JPEG, GIF, PDF, ZIP, GZIP, ELF, WASM, SQLite, or high null/control density).
- `@path/to/file:10-45` or `@path/to/file:42` — line slice (single line expands to `40` lines).
- `@path/to/file#HeadingOrSymbol` — structured Markdown heading slice (e.g., `@README.md#Usage`) or JSON top-level key slice.
- `@git:<op>` — virtual git context tokens.
- **Secret Redaction (`redactSecrets`)**: Automatically scrubs PEM private keys, AWS `AKIA...` keys, GitHub tokens (`ghp_...`/`gho_...`), OpenAI `sk-...`, Anthropic `sk-ant-...`, JWTs, Bearer tokens, and `.env` `KEY=VALUE` secrets before injecting snippets into model prompts.
- **Self-Check**: `npm run selfcheck:attach` (`runAttachSelfCheck`).

---

## 5. Cockpit View Renderers & `src/ui/` Modules

- **Cockpit Views (`src/view-*.js`)**:
  - `src/view-taskgraph.js` (`renderTaskGraph`) — `/graph` task dependency DAG view (`○` pending, `●` active, `✓` done, `✗` blocked)
  - `src/view-evidence.js` (`renderEvidence`) — `/evidence` recorded mutations & verification checks view
  - `src/view-timeline.js` (`renderTimeline`) — `/timeline` chronological step trace view
  - `src/view-rollback.js` (`renderRollback`, `renderCompare`) — `/rollback` TX journal history & before/after diff view
- **Modular TUI Components (`src/ui/`)**:
  - `transcript.js` renders syntax-highlighted code blocks, GFM pipe tables, GitHub callouts (`> [!NOTE|TIP|IMPORTANT|WARNING|CAUTION]`), blockquotes, checkboxes (`- [x]`/`- [ ]`), horizontal rules, `[label](url)` links, `~~strike~~`, `*italic*`, and paired intra-line word-diff highlighting (`computeIntraLineChangedSpans`, `paintSyntaxWithWordSpans`).
  - `rich-widgets.js` supplies shared surface framing (`createSurfaceRowFormatter`), `HHR_ASCII=1`/`HHR_NO_COLOR=1` helpers, sparklines/badges/heatmaps/trees, `renderMarkdownTable`, `renderCalloutBox`, `renderToastBanner`, `renderKeyHintBar`, `highlightQueryMatches`, and `computeScrollbarThumb`.
  - Overlays & bars: `command-palette.js`, `devtools-panel.js`, `file-picker.js`, `git-overlay.js` (diff stat pills + scrollbars), `history-overlay.js`, `loader.js`, `model-picker.js`, `prompt-box.js`, `rewind-picker.js`, `sidebar.js`, `tabs.js`, `update-modal.js`, `workflow-view.js`.
- **Keymap Registry (`src/shortcuts.js`)**:
  `KeymapRegistry` normalizes raw ASCII control bytes (`0x01..0x1A`), Kitty/CSI-u escape sequences (`\x1b[1;5I` for `Ctrl+Tab`), multi-stroke chords (`"Ctrl+K Ctrl+S"`), context scoping, conflict detection, and macro event capture. Self-check: `npm run selfcheck:shortcuts`.
