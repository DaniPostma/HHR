'use strict';

const ANSI_RE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[PX^_][\s\S]*?\x1b\\|[()#*+][A-Za-z0-9]|[=><cDMEHMNZ78])/g;
const ANSI_HEAD_RE = /^\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[PX^_][\s\S]*?\x1b\\|[()#*+][A-Za-z0-9]|[=><cDMEHMNZ78])/;
const CONTROL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;
const ASCII_PRINTABLE_RE = /^[\x20-\x7e]*$/;
const GRAPHEME_SEGMENTER = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;

function stripAnsi(value) {
  return String(value == null ? '' : value).replace(ANSI_RE, '');
}

function stripTerminalControls(value) {
  return stripAnsi(value).replace(CONTROL_RE, '');
}

function charWidth(cp) {
  if (cp === 0 || cp < 32 || (cp >= 0x7f && cp < 0xa0)) return 0;
  if (
    (cp >= 0x300 && cp <= 0x36f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0x1f3fb && cp <= 0x1f3ff) ||
    cp === 0x200d
  ) return 0;
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    cp === 0x2329 ||
    cp === 0x232a ||
    (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0x1f300 && cp <= 0x1faff) ||
    cp >= 0x20000
  ) ? 2 : 1;
}

function graphemeWidth(segment) {
  if (!segment) return 0;
  if (segment.length === 1) return charWidth(segment.codePointAt(0));
  const cps = [];
  for (let i = 0; i < segment.length;) {
    const cp = segment.codePointAt(i);
    cps.push(cp);
    i += cp > 0xffff ? 2 : 1;
  }
  if (cps.length === 1) return charWidth(cps[0]);
  // Regional indicator pairs (flags), ZWJ emoji sequences, keycaps, VS16/skin-tone emoji clusters -> 2 cells.
  if (
    cps.length === 2
    && cps[0] >= 0x1f1e6 && cps[0] <= 0x1f1ff
    && cps[1] >= 0x1f1e6 && cps[1] <= 0x1f1ff
  ) return 2;
  if (cps.includes(0x200d) || cps.includes(0x20e3) || cps.includes(0xfe0f)) return 2;
  if (cps.some((cp) => cp >= 0x1f3fb && cp <= 0x1f3ff)) return 2;
  let maxW = 0;
  for (let i = 0; i < cps.length; i += 1) {
    const w = charWidth(cps[i]);
    if (w > maxW) maxW = w;
  }
  return maxW;
}

function plainWidth(plain) {
  if (!plain) return 0;
  if (ASCII_PRINTABLE_RE.test(plain)) return plain.length;
  let width = 0;
  if (GRAPHEME_SEGMENTER) {
    for (const { segment } of GRAPHEME_SEGMENTER.segment(plain)) {
      width += graphemeWidth(segment);
    }
    return width;
  }
  for (let i = 0; i < plain.length;) {
    const cp = plain.codePointAt(i);
    width += charWidth(cp);
    i += cp > 0xffff ? 2 : 1;
  }
  return width;
}

function visibleWidth(value) {
  const s = String(value == null ? '' : value);
  if (ASCII_PRINTABLE_RE.test(s)) return s.length;
  if (s.indexOf('\x1b') === -1) return plainWidth(s);
  let width = 0;
  let plainStart = 0;
  for (let i = 0; i < s.length;) {
    if (s[i] === '\x1b') {
      if (i > plainStart) width += plainWidth(s.slice(plainStart, i));
      const escape = s.slice(i).match(ANSI_HEAD_RE);
      if (escape) {
        i += escape[0].length;
        plainStart = i;
        continue;
      }
      plainStart = i;
    }
    const cp = s.codePointAt(i);
    i += cp > 0xffff ? 2 : 1;
  }
  if (plainStart < s.length) width += plainWidth(s.slice(plainStart));
  return width;
}

function visibleLength(value) {
  return visibleWidth(value);
}

function clip(value, width) {
  const s = String(value == null ? '' : value);
  const target = Math.max(0, Math.floor(Number(width) || 0));
  if (ASCII_PRINTABLE_RE.test(s)) {
    if (s.length <= target) return s;
    if (!target) return '';
    return s.slice(0, target - 1) + '…';
  }
  if (visibleWidth(s) <= target) return s;
  if (!target) return '';

  const budget = Math.max(0, target - 1);
  const styled = s.indexOf('\x1b') !== -1;
  let output = '';
  let used = 0;
  let i = 0;
  while (i < s.length && used < budget) {
    if (s[i] === '\x1b') {
      const escape = s.slice(i).match(ANSI_HEAD_RE);
      if (escape) {
        output += escape[0];
        i += escape[0].length;
        continue;
      }
      // Bare/unrecognized ESC byte: skip safely without stalling the loop.
      i += 1;
      continue;
    }
    const nextEsc = s.indexOf('\x1b', i);
    const plainChunk = nextEsc === -1 ? s.slice(i) : s.slice(i, nextEsc);
    if (GRAPHEME_SEGMENTER) {
      let stopped = false;
      for (const { segment } of GRAPHEME_SEGMENTER.segment(plainChunk)) {
        const w = graphemeWidth(segment);
        if (used + w > budget) { stopped = true; break; }
        output += segment;
        used += w;
        i += segment.length;
      }
      if (stopped) break;
    } else {
      const cp = s.codePointAt(i);
      const w = charWidth(cp);
      if (used + w > budget) break;
      const step = cp > 0xffff ? 2 : 1;
      output += s.slice(i, i + step);
      used += w;
      i += step;
    }
  }
  return output + '…' + (styled ? '\x1b[0m' : '');
}

function fit(value, width) {
  const s = String(value == null ? '' : value);
  const target = Math.max(0, Math.floor(Number(width) || 0));
  const total = visibleWidth(s);
  if (total <= target) return s + ' '.repeat(target - total);
  return clip(s, target);
}

function padRight(value, width) {
  const s = String(value == null ? '' : value);
  const target = Math.max(0, Math.floor(Number(width) || 0));
  const total = visibleWidth(s);
  return total >= target ? s : s + ' '.repeat(target - total);
}

module.exports = {
  stripAnsi,
  stripTerminalControls,
  visibleWidth,
  visibleLength,
  fit,
  clip,
  padRight,
};
