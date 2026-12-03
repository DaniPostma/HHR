'use strict';

// fuzzy @file mention popup renderer — detects @token at cursor and draws a 6-row floating picker
// fg-only ANSI resets keep parent terminal surface intact without darker grey bleed
const { visibleWidth, clip, padRight } = require('../ansi');
const { isNoColor, isAsciiMode, renderModalTopBorder, highlightQueryMatches } = require('./rich-widgets');

let mentions = null;
try { mentions = require('../mentions'); } catch (_) {}

function paint(open, close, text) {
  if (isNoColor()) return String(text == null ? '' : text);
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
  const ascii = isAsciiMode();
  const b = ascii
    ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|' }
    : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' };
  const allRows = Array.isArray(items) ? items : [];
  const maxVisible = 6;
  const sel = allRows.length ? Math.max(0, Math.min(allRows.length - 1, Math.floor(Number(selection) || 0))) : 0;
  const start = allRows.length > maxVisible
    ? Math.min(Math.max(0, sel - Math.floor(maxVisible / 2)), allRows.length - maxVisible)
    : 0;
  const rows = allRows.slice(start, start + maxVisible);
  const border = (s) => paint('\x1b[38;5;240m', '\x1b[39m', s);
  const queryTag = needle ? `@${needle}` : '@';
  const sep = ascii ? '|' : '·';
  const countLabel = allRows.length > maxVisible
    ? `${start + 1}-${start + rows.length}/${allRows.length}`
    : `${allRows.length} match${allRows.length === 1 ? '' : 'es'}`;
  const header = ` FILES (${queryTag}) ${sep} ${countLabel} `;
  const lines = [
    renderModalTopBorder(outer, b, header, border, (t) => paint('\x1b[38;5;209m', '\x1b[39m', t)),
  ];
  const hitRegions = [];

  if (!rows.length) {
    lines.push(`${border(b.v)} ${paint('\x1b[2m', '\x1b[22m', padRight(clip('No matching files in workspace', inner), inner))} ${border(b.v)}`);
  } else {
    const chev = ascii ? '> ' : '› ';
    const pathBudget = Math.max(4, inner - 2);
    for (let i = 0; i < rows.length; i += 1) {
      const idx = start + i;
      const p = String((rows[i] && rows[i].path) || rows[i] || '');
      const isSel = idx === sel;
      const prefix = isSel ? chev : '  ';
      const clippedPath = clip(p, pathBudget);
      const pad = ' '.repeat(Math.max(0, inner - 2 - visibleWidth(clippedPath)));
      const pathStyled = highlightQueryMatches(clippedPath, needle, pathBudget, {
        baseOpen: isSel ? '\x1b[38;5;209m' : '\x1b[38;5;252m',
        baseClose: '\x1b[39m',
        matchOpen: isSel ? '\x1b[1;38;5;221m' : '\x1b[1;38;5;214m',
        matchClose: '\x1b[22;39m',
      });
      const styled = isSel
        ? paint('\x1b[48;5;237m', '\x1b[39;49m', `${paint('\x1b[38;5;209m', '\x1b[39m', prefix)}${pathStyled}${pad}`)
        : `${prefix}${pathStyled}${pad}`;
      hitRegions.push({ lineIndex: lines.length, itemIndex: idx, label: `@${p}`, path: p });
      lines.push(`${border(b.v)} ${styled} ${border(b.v)}`);
    }
  }

  const arrows = ascii ? '^/v' : '↑↓';
  const foot = `${arrows} select ${sep} Tab/Enter insert ${sep} Esc close`;
  const botText = padRight(clip(foot, inner), inner);
  lines.push(`${border(`${b.bl} `)}${paint('\x1b[2m', '\x1b[22m', botText)}${border(` ${b.br}`)}`);
  return { lines, hitRegions, selection: sel };
}

module.exports = {
  extractAtToken,
  filterAtFiles,
  renderFilePicker,
};
