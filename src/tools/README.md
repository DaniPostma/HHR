# HHR Tool Helpers & Definitions (`src/tools/`)

Modular building blocks backing `src/tools.js` and `src/tool-contracts.js`.

## Files

- `definitions.js` — `TOOL_DEFINITIONS` array defining the 27 built-in function-tool JSON schemas handed to LLM gateways.
- `validation.js` — `FAILURE_SIGNATURES`, `classifyFailure`, `builtinValidate`, `validateToolArgs`.
- `file-read.js` — `readFileWith`, `readTextSlice`, `largeFileView`, `countLinesBounded`, `clipViewLine`.
- `path-utils.js` — `resolvePath`, `statFingerprint`, `directoryIdentity`, `fileFingerprint`, `readTextFile` (rejects binary/non-UTF-8 files).
- `diff-helpers.js` — `buildUnifiedDiff`, `buildAddedFileDiff`, `renderDiffLines`, `attachDiffLines`, `hasUnifiedDiffMarkers`, `normalizeTypographicAscii`, `seekHunkSequence`, `resolveHunkReplacement`.
- `tx-helpers.js` — `txDataDir`, `createTxController`, `stageForRollback`, `commitTxController`, `rollbackTxController`.
- `text-clip.js` — `clipResult`, `clipHeadTail`, `previewDiffValue`, `truncatedNote`, `redactSecrets`.
- `summary.js` — `summaryFor`, `previewOf`, `firstMeaningfulLine`.

See [Tools & Agent Loop](../../docs/tools-and-agent-loop.md).
