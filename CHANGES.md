# Changes

## Changed
- **Section 1**: Wired `/graph`, `/evidence`, `/timeline`, and `/rollback` (with `renderCompare` when before/after exists) into `executeCommand`, overlay rendering, and `Esc` key handling. Moved cockpit commands into `src/palette.js` `COMMANDS` and removed `/explain`, `/fork`, `/mcp`, `COCKPIT_MODULES`, `cockpitModule()`, `COCKPIT_VIEWS`, and `cockpitMcpBusy`. Fed `cockpitEventLog`, `cockpitGraph`, and `cockpitEvidence` from `onStep`.
- **Section 2**: Consolidated `stripAnsi`, `stripTerminalControls`, `visibleWidth`, `visibleLength`, `fit`, `clip`, and `padRight` into `src/ansi.js` and replaced local copies across `view-*`, `diffview.js`, `tabs.js`, `sidebar.js`, `status.js`, `markdown.js`, `approval.js`, and `app.js`.
- **Section 3**: Removed `require.cache` hot-reload retries and `claudeModule()` indirection.
- **Section 4**: Replaced hardcoded `VERSION = '2.5.1'` with `require('../package.json').version`.
- **Section 5**: Split `src/index.js` into a lean boot/first-frame/signal-handler entry (`src/index.js`, < 250 lines) delegating to `src/app.js`.
- **Section 6**: Added `scripts/manifest.js`, updated `package.json` `lint`, `test`, and `manifest` scripts.
- **Section 7**: Added immediate first-frame paint with `HHR_DEBUG=1` timing, `src/ui/loader.js` (determinate bar, indeterminate sweep, braille spinner, `NO_COLOR`/`HHR_ASCII=1` support), and `tools/gen-frames.js`.
- **Section 8**: Added `tests/run-tests.js` covering CLI version, view renderers, loader components, frame-diff, and boot-order.
- **Section 9**: Redesigned tool-call workflow execution to resolve and run tasks accurately in a single command without multi-attempt discovery failures.

## Deferred / Notes
- `hhr-ai` package name in `package.json` was kept as-is per instructions (noting npm package is no longer published).
- Checked `/home/dxn1/mysite/hhr.html` for `npm` references: none found.
