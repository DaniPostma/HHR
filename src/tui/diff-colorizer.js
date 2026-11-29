'use strict';

let wordiffMod = null;
try { wordiffMod = require('../wordiff'); } catch (_) { wordiffMod = null; }

function firstModuleFunction(mod, names) {
  if (!mod) return null;
  if (typeof mod === 'function') return mod;
  for (const name of names) {
    if (mod && typeof mod[name] === 'function') return mod[name];
  }
  if (mod && typeof mod.default === 'function') return mod.default;
  return null;
}

function claudeHunkPairLines(minusLine, plusLine) {
  const pair = firstModuleFunction(wordiffMod, ['renderHunkPair', 'hunkPair', 'renderPair', 'wordDiffPair']);
  if (!pair) return null;
  try {
    const out = pair(String(minusLine == null ? '' : minusLine), String(plusLine == null ? '' : plusLine));
    if (typeof out === 'string' && out) return [out];
    if (Array.isArray(out) && out.length && out.every((line) => typeof line === 'string')) return out;
    if (out && typeof out === 'object') {
      const minus = typeof out.minus === 'string' ? out.minus : typeof out.removed === 'string' ? out.removed : null;
      const plus = typeof out.plus === 'string' ? out.plus : typeof out.added === 'string' ? out.added : null;
      if (minus != null || plus != null) return [minus, plus].filter((line) => line != null);
    }
  } catch (_) {}
  return null;
}

function colorizeDiffWithWordiff(text) {
  const lines = String(text == null ? '' : text).split(/\r?\n/);
  const isMinus = (line) => line.startsWith('-') && !line.startsWith('---');
  const isPlus = (line) => line.startsWith('+') && !line.startsWith('+++');
  const pairFn = firstModuleFunction(wordiffMod, ['renderHunkPair', 'hunkPair', 'renderPair', 'wordDiffPair']);
  const wordiffUsable = Boolean(wordiffMod && pairFn);
  let index = 0;
  while (index < lines.length) {
    if (!isMinus(lines[index])) { index += 1; continue; }
    let minusEnd = index;
    while (minusEnd < lines.length && isMinus(lines[minusEnd])) minusEnd += 1;
    let plusEnd = minusEnd;
    while (plusEnd < lines.length && isPlus(lines[plusEnd])) plusEnd += 1;
    const minusCount = minusEnd - index;
    const plusCount = plusEnd - minusEnd;
    if (plusCount > 0) {
      if (!wordiffUsable) return text;
      const pairCount = Math.min(minusCount, plusCount);
      for (let offset = 0; offset < pairCount; offset += 1) {
        const pairLines = claudeHunkPairLines(lines[index + offset], lines[minusEnd + offset]);
        if (!pairLines) continue;
        if (pairLines[0] != null) lines[index + offset] = pairLines[0];
        if (pairLines[1] != null) lines[minusEnd + offset] = pairLines[1];
      }
    }
    index = Math.max(index + 1, plusEnd);
  }
  return lines.join('\n');
}

module.exports = {
  firstModuleFunction,
  claudeHunkPairLines,
  colorizeDiffWithWordiff,
};
