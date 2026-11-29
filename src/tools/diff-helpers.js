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

module.exports = {
  hasUnifiedDiffMarkers,
  renderDiffLines,
  attachDiffLines,
  buildUnifiedDiff,
  buildAddedFileDiff,
};
