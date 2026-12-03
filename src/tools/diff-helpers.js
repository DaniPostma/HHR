'use strict';

const { truncatedNote } = require('./text-clip');

const MAX_DIFF_LINES = 800;
const MAX_DIFF_CONTEXT_LINES = 3;
const DIFFVIEW_DEFAULT_WIDTH = 80;

function hasUnifiedDiffMarkers(text) {
  return String(text == null ? '' : text).split('\n').some((line) => line.startsWith('--- ') || line.startsWith('+++ ') || line.startsWith('@@'));
}

function renderDiffLines(diffviewModule, diffText, width) {
  if (!diffviewModule || typeof diffviewModule.renderDiff !== 'function') return null;
  const requestedWidth = Number(width);
  let rendered;
  try {
    rendered = diffviewModule.renderDiff(String(diffText), Number.isFinite(requestedWidth) && requestedWidth > 0 ? Math.floor(requestedWidth) : DIFFVIEW_DEFAULT_WIDTH);
  } catch (_) {
    return null;
  }
  if (!Array.isArray(rendered)) return null;
  const lines = rendered.map((line) => String(line == null ? '' : line));
  return lines.length > MAX_DIFF_LINES
    ? lines.slice(0, MAX_DIFF_LINES).concat([`${truncatedNote(`${lines.length - MAX_DIFF_LINES} more diff lines`)} …`])
    : lines;
}

function attachDiffLines(outcome, diffText) {
  if (!outcome || !outcome.ok || !diffText || !hasUnifiedDiffMarkers(diffText)) return outcome;
  const rawLines = String(diffText).replace(/\r\n/g, '\n').split('\n');
  if (rawLines.length) outcome.diffLines = rawLines;
  return outcome;
}

function buildUnifiedDiff(beforeText, afterText, label) {
  const before = String(beforeText == null ? '' : beforeText).replace(/\r\n/g, '\n').split('\n');
  const after = String(afterText == null ? '' : afterText).replace(/\r\n/g, '\n').split('\n');
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before[start] === after[start]) start += 1;
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore -= 1;
    endAfter -= 1;
  }
  if (endBefore === start && endAfter === start) return '';
  const hunkStart = Math.max(0, start - MAX_DIFF_CONTEXT_LINES);
  const removed = before.slice(start, endBefore);
  const added = after.slice(start, endAfter);
  const body = [];
  for (let index = hunkStart; index < start; index += 1) body.push(` ${before[index]}`);
  let budget = MAX_DIFF_LINES;
  let includedRemoved = 0;
  let includedAdded = 0;
  for (const line of removed) {
    if (budget <= 0) break;
    body.push(`-${line}`);
    includedRemoved += 1;
    budget -= 1;
  }
  for (const line of added) {
    if (budget <= 0) break;
    body.push(`+${line}`);
    includedAdded += 1;
    budget -= 1;
  }
  if (includedRemoved + includedAdded < removed.length + added.length) {
    body.push(`${truncatedNote(`${removed.length + added.length - includedRemoved - includedAdded} more changed lines`)} …`);
  }
  const contextAfter = [];
  const contextAfterEnd = Math.min(after.length, endAfter + MAX_DIFF_CONTEXT_LINES);
  for (let index = endAfter; index < contextAfterEnd; index += 1) contextAfter.push(` ${after[index]}`);
  return [
    `--- a/${label}`,
    `+++ b/${label}`,
    `@@ -${hunkStart + 1},${start - hunkStart + includedRemoved + contextAfter.length} +${hunkStart + 1},${start - hunkStart + includedAdded + contextAfter.length} @@`,
    ...body,
    ...contextAfter,
  ].join('\n');
}

function buildAddedFileDiff(content, label) {
  const lines = String(content == null ? '' : content).replace(/\r\n/g, '\n').split('\n');
  const shown = lines.slice(0, MAX_DIFF_LINES).map((line) => `+${line}`);
  if (lines.length > MAX_DIFF_LINES) {
    shown.push(`${truncatedNote(`${lines.length - MAX_DIFF_LINES} more changed lines`)} …`);
  }
  return [`--- /dev/null`, `+++ b/${label}`, `@@ -0,0 +1,${lines.length} @@`, ...shown].join('\n');
}

function normalizeTypographicAscii(line) {
  return String(line == null ? '' : line)
    .replace(/[\u2018\u2019\u201a\u201b]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[\u00a0\u2002-\u200a\u202f\u205f\u3000]/g, ' ');
}

/**
 * Multi-pass hunk locator inspired by Codex `seek_sequence`:
 * tries exact line match first, then unique relaxed matches (`trimEnd`,
 * `unicodeTrimEnd`, and `trim`) from `cursor` onward so repetitive blocks are
 * never mis-patched.
 */
function seekHunkSequence(sourceLines, beforeLines, cursor = 0) {
  const source = Array.isArray(sourceLines) ? sourceLines : [];
  const before = Array.isArray(beforeLines) ? beforeLines : [];
  const start = Math.max(0, Number(cursor) || 0);
  if (!before.length || before.length > source.length - start) {
    return { index: -1, mode: null };
  }
  const limit = source.length - before.length;
  for (let at = start; at <= limit; at += 1) {
    if (before.every((value, offset) => source[at + offset] === value)) {
      return { index: at, mode: 'exact' };
    }
  }
  const passes = [
    ['trimEnd', (a, b) => a.trimEnd() === b.trimEnd()],
    ['unicodeTrimEnd', (a, b) => normalizeTypographicAscii(a).trimEnd() === normalizeTypographicAscii(b).trimEnd()],
    ['trim', (a, b) => a.trim() === b.trim()],
    ['unicodeTrim', (a, b) => normalizeTypographicAscii(a).trim() === normalizeTypographicAscii(b).trim()],
  ];
  for (const [mode, eq] of passes) {
    let hit = -1;
    let count = 0;
    for (let at = start; at <= limit; at += 1) {
      if (before.every((value, offset) => eq(source[at + offset], value))) {
        hit = at;
        count += 1;
        if (count > 1) break;
      }
    }
    if (count === 1) return { index: hit, mode };
  }
  return { index: -1, mode: null };
}

function leadingWhitespace(line) {
  const m = /^[ \t]*/.exec(String(line || ''));
  return m ? m[0] : '';
}

function detectIndentShift(sourceSlice, beforeLines) {
  let addPrefix = null;
  let dropPrefix = null;
  for (let i = 0; i < beforeLines.length; i += 1) {
    if (!beforeLines[i].trim() && !sourceSlice[i].trim()) continue;
    const srcLead = leadingWhitespace(sourceSlice[i]);
    const patLead = leadingWhitespace(beforeLines[i]);
    if (srcLead.startsWith(patLead)) {
      if (dropPrefix !== null) return null;
      const extra = srcLead.slice(patLead.length);
      if (addPrefix === null) addPrefix = extra;
      else if (addPrefix !== extra) return null;
    } else if (patLead.startsWith(srcLead)) {
      if (addPrefix !== null) return null;
      const dropped = patLead.slice(srcLead.length);
      if (dropPrefix === null) dropPrefix = dropped;
      else if (dropPrefix !== dropped) return null;
    } else {
      return null;
    }
  }
  return { addPrefix: addPrefix || '', dropPrefix: dropPrefix || '' };
}

/**
 * Resolves replacement lines for a matched hunk while preserving existing
 * source context lines and uniformly adapting added-line indentation on `trim`
 * matches. Returns `null` if leading whitespace shifted inconsistently.
 */
function resolveHunkReplacement(sourceLines, hunkOps, matchIndex, mode) {
  const ops = Array.isArray(hunkOps) ? hunkOps : [];
  if (mode === 'exact') {
    return ops.filter((op) => op.marker !== '-').map((op) => op.text);
  }
  const beforeLines = ops.filter((op) => op.marker !== '+').map((op) => op.text);
  const sourceSlice = sourceLines.slice(matchIndex, matchIndex + beforeLines.length);
  const needsReindent = mode === 'trim' || mode === 'unicodeTrim';
  const shift = needsReindent ? detectIndentShift(sourceSlice, beforeLines) : { addPrefix: '', dropPrefix: '' };
  if (!shift) return null;

  const out = [];
  let srcOffset = 0;
  for (const op of ops) {
    if (op.marker === ' ') {
      out.push(sourceSlice[srcOffset]);
      srcOffset += 1;
    } else if (op.marker === '-') {
      srcOffset += 1;
    } else if (op.marker === '+') {
      const line = op.text;
      if (!line.trim()) {
        out.push(line);
      } else if (shift.addPrefix) {
        out.push(`${shift.addPrefix}${line}`);
      } else if (shift.dropPrefix && line.startsWith(shift.dropPrefix)) {
        out.push(line.slice(shift.dropPrefix.length));
      } else {
        out.push(line);
      }
    }
  }
  return out;
}

module.exports = {
  hasUnifiedDiffMarkers,
  renderDiffLines,
  attachDiffLines,
  buildUnifiedDiff,
  buildAddedFileDiff,
  normalizeTypographicAscii,
  seekHunkSequence,
  resolveHunkReplacement,
};
