'use strict';

const ANSI_RE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g;
const CONTROL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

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

function visibleWidth(value) {
  let width = 0;
  const s = String(value == null ? '' : value);
  for (let i = 0; i < s.length;) {
    if (s[i] === '\x1b') {
      const escape = s.slice(i).match(/^\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/);
      if (escape) {
        i += escape[0].length;
        continue;
      }
    }
    const cp = s.codePointAt(i);
    width += charWidth(cp);
    i += cp > 0xffff ? 2 : 1;
  }
  return width;
}

function visibleLength(value) {
  return visibleWidth(value);
}

function clip(value, width) {
  const s = String(value == null ? '' : value);
  const target = Math.max(0, Math.floor(Number(width) || 0));
  if (visibleWidth(s) <= target) return s;
  if (!target) return '';

  const budget = Math.max(0, target - 1);
  const styled = s.indexOf('\x1b') !== -1;
  let output = '';
  let used = 0;
  let i = 0;
  while (i < s.length && used < budget) {
    if (s[i] === '\x1b') {
      const escape = s.slice(i).match(/^\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/);
      if (escape) {
        output += escape[0];
        i += escape[0].length;
        continue;
      }
    }
    const cp = s.codePointAt(i);
    const w = charWidth(cp);
    if (used + w > budget) break;
    const step = cp > 0xffff ? 2 : 1;
    output += s.slice(i, i + step);
    used += w;
    i += step;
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
