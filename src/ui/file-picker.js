'use strict';

// fuzzy @file mention popup renderer — detects @token at cursor and draws a 6-row floating picker
// fg-only ANSI resets keep parent terminal surface intact without darker grey bleed
const { visibleWidth, clip, padRight } = require('../ansi');

let mentions = null;
try { mentions = require('../mentions'); } catch (_) {}

function paint(open, close, text) {
  if (process.env.NO_COLOR) return String(text == null ? '' : text);
  return `${open}${String(text == null ? '' : text)}${close}`;
}

// extract active @needle token ending at cursorPos (or end of input)
function extractAtToken(value, cursorPos = null) {
  const full = String(value == null ? '' : value);
  const cps = Array.from(full);
  const cut = cursorPos != null && Number.isFinite(Number(cursorPos))
    ? Math.max(0, Math.min(cps.length, Math.floor(Number(cursorPos))))
    : cps.length;
  const before = cps.slice(0, cut).join('');
  const match = /(?:^|\s)(@([^\s@]*))$/.exec(before);
  if (!match) return null;
  const token = match[1];
  const end = before.length;
  const start = end - token.length;
  return { token, needle: match[2] || '', start, end };
}

// query up to 6 fuzzy file matches via mentions.js project cache
function filterAtFiles(needle, cwd = process.cwd(), limit = 6) {
  const cap = Math.max(1, Math.min(12, Math.floor(Number(limit) || 6)));
  if (!mentions || typeof mentions.suggestFiles !== 'function') return [];
  try {
    return mentions.suggestFiles(String(needle || ''), cwd, cap).slice(0, cap);
  } catch (_) {
    return [];
  }
}

// build rounded 6-row @file autocomplete box + click hitRegions
function renderFilePicker({ width = 56, needle = '', items = [], selection = 0 } = {}) {
  const outer = Math.max(24, Math.floor(Number(width) || 56));
  const inner = outer - 4;
  const ascii = process.env.HHR_ASCII === '1';
  const b = ascii
    ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|' }
    : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' };
  const rows = Array.isArray(items) ? items.slice(0, 6) : [];
  const sel = rows.length ? Math.max(0, Math.min(rows.length - 1, Math.floor(Number(selection) || 0))) : 0;
  const border = (s) => paint('\x1b[38;5;240m', '\x1b[39m', s);
  const queryTag = needle ? `@${needle}` : '@';
  const header = ` FILES (${queryTag}) · ${rows.length} match${rows.length === 1 ? '' : 'es'} `;
  const topDashes = Math.max(1, outer - 2 - visibleWidth(header));
  const lines = [
    border(`${b.tl}${b.h}`) + paint('\x1b[38;5;209m', '\x1b[39m', clip(header, outer - 4)) + border(`${b.h.repeat(Math.max(0, topDashes - 1))}${b.tr}`),
  ];
  const hitRegions = [];

  if (!rows.length) {
    lines.push(`${border(b.v)} ${paint('\x1b[2m', '\x1b[22m', padRight(clip('No matching files in workspace', inner), inner))} ${border(b.v)}`);
  } else {
    for (let i = 0; i < rows.length; i += 1) {
      const p = String((rows[i] && rows[i].path) || rows[i] || '');
      const prefix = i === sel ? '› ' : '  ';
      const lineBody = padRight(clip(`${prefix}${p}`, inner), inner);
      const styled = i === sel
        ? paint('\x1b[48;5;237;38;5;209m', '\x1b[39;49m', lineBody)
        : paint('\x1b[38;5;252m', '\x1b[39m', lineBody);
      hitRegions.push({ lineIndex: lines.length, itemIndex: i, label: `@${p}`, path: p });
      lines.push(`${border(b.v)} ${styled} ${border(b.v)}`);
    }
  }

  const foot = '↑↓ select · Tab/Enter insert · Esc close';
  const botText = padRight(clip(foot, inner), inner);
  lines.push(`${border(`${b.bl} `)}${paint('\x1b[2m', '\x1b[22m', botText)}${border(` ${b.br}`)}`);
  return { lines, hitRegions, selection: sel };
}

module.exports = {
  extractAtToken,
  filterAtFiles,
  renderFilePicker,
};
