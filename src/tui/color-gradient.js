'use strict';

const theme = require('../theme');

const ANSI_CONTROL = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g;

const RELEASE_NOTES = [
  'v2.5.1 ("Steady"): tolerant tool-call JSON repair (fences, trailing commas, single quotes; cut-off output is rejected, never written), plus new hallucination checks for phantom edits and fake line citations.',
  'v2.5.0 ("Context"): @file and @dir mentions are now inlined into the prompt (numbered lines, size-capped, project-bound), so the model skips read_file round-trips.',
  'v2.4.0 ("Vanguard"): 34 built-in engineering skills ($typescript, $react-nextjs, $security-audit, $crash-forensics, $tui-terminal, ...) via /skills & /skill-export.',
  '7 new workflow commands: /find, /tree, /todo, /quickfix, /bench, /stash, and /skill-export.',
  'Fixed janky wheel scrolling: smooth clamped trackpad bursts (±6 lines/tick), fixed /patchnotes wheel direction, and clamped modal lists.',
];

const PIXEL_GLYPHS = {
  h: ['#...#', '#...#', '#####', '#...#', '#...#'],
  r: ['####.', '#...#', '####.', '#.#..', '#..#.'],
  '-': ['.....', '.....', '#####', '.....', '.....'],
  a: ['.###.', '#...#', '#####', '#...#', '#...#'],
  i: ['#####', '..#..', '..#..', '..#..', '#####'],
};

const THEME_160 = theme.THEME_160 || null;

function terminalCellWidth(value) {
  let width = 0;
  for (const char of String(value).replace(ANSI_CONTROL, '')) {
    const point = char.codePointAt(0);
    if (/^[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe00-\ufe0f\ufe20-\ufe2f\u200d\u{1f3fb}-\u{1f3ff}]$/u.test(char)) continue;
    width += point >= 0x1100 && (
      point <= 0x115f || point === 0x2329 || point === 0x232a
      || (point >= 0x2e80 && point <= 0xa4cf)
      || (point >= 0xac00 && point <= 0xd7a3)
      || (point >= 0xf900 && point <= 0xfaff)
      || (point >= 0xfe10 && point <= 0xfe6f)
      || (point >= 0xff00 && point <= 0xff60)
      || (point >= 0x1f300 && point <= 0x1faff)
    ) ? 2 : 1;
  }
  return width;
}

function themeHexStop(value, fallback) {
  if (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)) return value;
  if (value && typeof value === 'object' && typeof value.base === 'string') return themeHexStop(value.base, fallback);
  return fallback;
}

function accentHex() {
  return themeHexStop(THEME_160 && THEME_160.accent, '#e2937a');
}

function accent2Hex() {
  return themeHexStop(THEME_160 && (THEME_160.accent2 || (THEME_160.paint && THEME_160.paint.accent2)), '#8b7cff');
}

function accent2(text) {
  const paint = THEME_160 && THEME_160.paint;
  if (paint && typeof paint.accent2 === 'function') return paint.accent2(text);
  return theme.colors.purple(text);
}

function truecolorEnabled() {
  if (!process.stdout || !process.stdout.isTTY) return false;
  if (process.env.HHR_NO_COLOR === '1') return false;
  const colorterm = String(process.env.COLORTERM || '').toLowerCase();
  return colorterm.includes('truecolor') || colorterm.includes('24bit');
}

function hexToRgb(value) {
  const match = /^#?([0-9a-fA-F]{6})$/.exec(String(value || '').trim());
  if (!match) return null;
  const int = parseInt(match[1], 16);
  return [(int >> 16) & 255, (int >> 8) & 255, int & 255];
}

function gradientText(text, fromHex = accentHex(), toHex = accent2Hex()) {
  const source = String(text || '');
  if (!source) return '';
  if (!truecolorEnabled()) return theme.colors.accent(source);
  const from = hexToRgb(fromHex) || [226, 147, 122];
  const to = hexToRgb(toHex) || [139, 124, 255];
  const chars = Array.from(source);
  const steps = Math.max(1, chars.length - 1);
  let out = '';
  chars.forEach((char, index) => {
    const t = index / steps;
    const r = Math.round(from[0] + (to[0] - from[0]) * t);
    const g = Math.round(from[1] + (to[1] - from[1]) * t);
    const b = Math.round(from[2] + (to[2] - from[2]) * t);
    out += `\x1b[38;2;${r};${g};${b}m${char}`;
  });
  return `${out}\x1b[39m`;
}

function gradientRule(width) {
  const total = Math.max(1, Math.floor(Number(width) || 1));
  const rule = '─'.repeat(total);
  return truecolorEnabled() ? gradientText(rule) : theme.colors.accent(rule);
}

function renderDivider(label, width) {
  const name = String(label || '').trim().toUpperCase();
  const total = Math.max(1, Math.floor(Number(width) || 1));
  const head = name ? `── ${name} ` : '── ';
  const fill = Math.max(0, total - terminalCellWidth(head));
  return theme.colors.dim(head + '─'.repeat(fill));
}

function renderWordmark() {
  const word = 'hhr-ai';
  return Array.from({ length: 5 }, (_, row) => {
    const pixels = Array.from(word, (char) => PIXEL_GLYPHS[char][row].replace(/#/g, '█').replace(/\./g, ' '));
    return gradientText(pixels.join(' '));
  });
}

module.exports = {
  ANSI_CONTROL,
  RELEASE_NOTES,
  PIXEL_GLYPHS,
  THEME_160,
  terminalCellWidth,
  themeHexStop,
  accentHex,
  accent2Hex,
  accent2,
  truecolorEnabled,
  hexToRgb,
  gradientText,
  gradientRule,
  renderDivider,
  renderWordmark,
};
