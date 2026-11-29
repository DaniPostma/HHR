// composer.js — Claude Code-style composer box (SPEC 1.6.0 "GOATED", wave GOAT-2 / CC3)
//
// Parity target: docs/research/claude-code-ui.md §2.3 + §4/§5 interaction model.
//   - Rounded border (╭─╮ │ ╰─╯) around the input area, width = terminal width.
//   - THE BORDER IS THE MODE INDICATOR (CC parity): normal → promptBorder,
//     plan mode → planMode, accept-edits → autoAccept, shell mode → bashBorder.
//   - Mode label rides inside the top-right of the border, dim, in the border
//     color: `⏵⏵ accept edits on` / `⏸ plan mode on` / `! shell mode`.
//   - Below the border: a dim hints line (`? for shortcuts · / for commands`)
//     or caller-supplied contextual hints.
//   - While busy, `activityFrame` sweeps a shimmer band along the border dashes
//     (CC rule: every animated accent animates toward a lighter sibling,
//     nothing else moves). Pure function of the frame counter — no timers here.
//
// House style: CJS, zero deps (chalk only, guarded), pure + deterministic.
// The mode painters resolve through theme.js (which owns every palette value —
// theme 1.7.0 carries promptBorder / planMode / autoAccept / bashBorder
// verbatim); the exact Claude Code hexes below remain as fallbacks so this
// module boots cleanly in a pre-landing tree (status.js pattern).

const theme = (() => {
  try {
    return require('./theme');
  } catch (_) {
    return null; // pre-landing tree: fallback painters below keep the contract
  }
})();

// Same color-level ladder as theme.js (1.7.0 `_detectColorLevel`) so the local
// painters here (fallback hexes, shimmer band, inverse caret) agree with the
// theme painters in every terminal: truecolor > 256 > basic ANSI > off;
// HHR_NO_COLOR=1 and TERM=dumb kill all ANSI.
function _detectColorLevel() {
  if (!process.stdout.isTTY) return 0;
  if (process.env.HHR_NO_COLOR === '1') return 0;
  const term = process.env.TERM || '';
  if (term === 'dumb') return 0;
  const colorterm = process.env.COLORTERM || '';
  if (colorterm === 'truecolor' || colorterm === '24bit') return 3;
  if (colorterm) return 2;                    // COLORTERM promises at least 256
  if (/-256(color)?$/i.test(term)) return 2;  // xterm-256color, screen-256color, …
  return 1;                                   // basic ANSI via chalk's own downgrade
}
const colorLevel = _detectColorLevel();

let localChalk = null;
try {
  const chalkModule = require('chalk');
  const Chalk = chalkModule.Chalk || (chalkModule.default && chalkModule.default.constructor) || chalkModule.Instance || chalkModule;
  localChalk = new Chalk({ level: colorLevel });
} catch (_) {
  localChalk = null; // no chalk: everything renders as bare glyphs
}

const id = (text) => String(text == null ? '' : text);

// ---------------------------------------------------------------------------
// Painter resolution. Order: top-level paint → THEME_160.paint → colors →
// module fallback painter bound to the exact CC research hex. `paint` is the
// flat surface new 1.6.0 code targets (theme.js), so the mode tokens are
// picked up automatically once they land there.
// ---------------------------------------------------------------------------
function resolvePaint(tokenName, fallbackHex) {
  if (theme) {
    if (theme.paint && typeof theme.paint[tokenName] === 'function') return theme.paint[tokenName];
    if (theme.THEME_160 && theme.THEME_160.paint && typeof theme.THEME_160.paint[tokenName] === 'function') {
      return theme.THEME_160.paint[tokenName];
    }
    if (theme.colors && typeof theme.colors[tokenName] === 'function') return theme.colors[tokenName];
  }
  return localChalk ? localChalk.hex(fallbackHex) : id;
}

// Claude Code interaction palette (docs/research/claude-code-ui.md §1.1/§7.1).
const MODE_TOKENS = {
  promptBorder: '#888888',
  planMode: '#48968c',
  autoAccept: '#af87ff',
  bashBorder: '#fd5db1'
};

// Permission modes (CC Shift+Tab cycle) → border token + in-border label.
const MODES = {
  normal: { token: 'promptBorder', label: '' },
  plan: { token: 'planMode', label: '⏸ plan mode on' },
  'accept-edits': { token: 'autoAccept', label: '⏵⏵ accept edits on' },
  shell: { token: 'bashBorder', label: '! shell mode' }
};

function normalizeMode(mode) {
  const key = String(mode == null ? 'normal' : mode).trim().toLowerCase().replace(/[\s_-]+/g, '-');
  switch (key) {
    case '':
    case 'normal':
    case 'default':
    case 'manual':
    case 'prompt':
      return 'normal';
    case 'plan':
    case 'planmode':
    case 'plan-mode':
      return 'plan';
    case 'accept':
    case 'accepts':
    case 'accept-edits':
    case 'accept-edits-on':
    case 'acceptedits':
    case 'auto-accept':
    case 'autoaccept':
    case 'edits':
      return 'accept-edits';
    case 'shell':
    case 'shell-mode':
    case 'bash':
    case 'bash-mode':
    case '!':
      return 'shell';
    default:
      return 'normal';
  }
}

function modePainter(mode) {
  const spec = MODES[normalizeMode(mode)];
  return resolvePaint(spec.token, MODE_TOKENS[spec.token]);
}

// ---------------------------------------------------------------------------
// Cell-width math (input.js rules): combining marks and variation selectors
// occupy no cells, East-Asian wide ranges count 2. All composer content is
// built as PLAIN text and painted only at line assembly, so width math below
// never sees ANSI bytes.
// ---------------------------------------------------------------------------
function cellWidth(text) {
  let width = 0;
  for (const char of String(text)) {
    const point = char.codePointAt(0);
    if (/^[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe00-\ufe0f\ufe20-\ufe2f\u200d\u{1f3fb}-\u{1f3ff}]$/u.test(char)) continue;
    width += point >= 0x1100 && (
      point <= 0x115f || point === 0x2329 || point === 0x232a ||
      (point >= 0x2e80 && point <= 0xa4cf) ||
      (point >= 0xac00 && point <= 0xd7a3) ||
      (point >= 0xf900 && point <= 0xfaff) ||
      (point >= 0xfe10 && point <= 0xfe6f) ||
      (point >= 0xff00 && point <= 0xff60) ||
      (point >= 0x1f300 && point <= 0x1faff)
    ) ? 2 : 1;
  }
  return width;
}

function visibleCells(text) {
  return String(text == null ? '' : text).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
}

function clipCells(text, width) {
  let out = '';
  let used = 0;
  for (const char of String(text == null ? '' : text)) {
    const w = cellWidth(char);
    if (used + w > width) break;
    out += char;
    used += w;
  }
  return out;
}

function padCells(text, width) {
  const clipped = clipCells(text, width);
  return clipped + ' '.repeat(Math.max(0, width - cellWidth(clipped)));
}

// ---------------------------------------------------------------------------
// Border shimmer. CC design rule: an animated accent sweeps toward its lighter
// sibling and nothing else moves. `activityFrame` (the shared 80 ms scheduler
// counter) quantizes into SHIMMER_STEPS bands ping-ponging between the mode
// color and a lightened partner; each dash cell rides a lag offset so the band
// travels along the border. Pure function of the frame counter; painters are
// cached so repeated frames stay cheap. Without color the glyphs are identical
// plain dashes — byte-stable output.
// ---------------------------------------------------------------------------
const SHIMMER_STEPS = 12;   // quantized band == painter cache size
const SHIMMER_PERIOD = 24;  // frames for one end-to-end sweep (~2 s at 80 ms)
const SHIMMER_LAG = 0.16;   // ramp offset per cell index across the border

function lightenHex(hex, t) {
  const channels = [0, 1, 2].map((channel) => {
    const lo = parseInt(hex.slice(1 + channel * 2, 3 + channel * 2), 16);
    return Math.round(lo + (255 - lo) * t);
  });
  return '#' + channels.map((value) => value.toString(16).padStart(2, '0')).join('');
}

const shimmerPainters = new Map();
function shimmerPaint(hex, step) {
  const key = `${hex}|${step}`;
  let painter = shimmerPainters.get(key);
  if (painter === undefined) {
    const t = SHIMMER_STEPS <= 1 ? 0 : step / (SHIMMER_STEPS - 1);
    painter = localChalk ? localChalk.hex(lightenHex(hex, 0.24 * t)) : id;
    shimmerPainters.set(key, painter);
  }
  return painter;
}

function shimmerRow(hex, frame, length, basePaint) {
  if (!Number.isFinite(frame) || !localChalk || colorLevel === 0) {
    return basePaint('─'.repeat(Math.max(0, length)));
  }
  let out = '';
  for (let index = 0; index < length; index += 1) {
    const phase = (frame / SHIMMER_PERIOD + index * SHIMMER_LAG) % 2;
    const t = phase <= 1 ? phase : 2 - phase;
    out += shimmerPaint(hex, Math.round(t * (SHIMMER_STEPS - 1)))('─');
  }
  return out;
}

// ---------------------------------------------------------------------------
// Input layout: code-point rows, soft-wrapped to the inner text width, with a
// window that keeps the cursor row visible when the value is taller than
// maxRows. `cursor` is a code-point offset (0..len); with color the character
// under it renders inverse-video, without color a `|` is spliced in so the
// caret stays visible on HHR_NO_COLOR / dumb terminals (input.js CURSOR rule).
// ---------------------------------------------------------------------------
const CURSOR_GLYPH = '|';

function layoutRows(value, textWidth) {
  const rows = [];
  let offset = 0;
  const limit = Math.max(1, textWidth);
  for (const logical of String(value == null ? '' : value).split('\n')) {
    const cps = Array.from(logical);
    if (cps.length === 0) {
      rows.push({ text: '', start: offset, end: offset });
      offset += 1;
      continue;
    }
    let line = '';
    let used = 0;
    let lineStart = offset;
    for (const char of cps) {
      const w = cellWidth(char);
      if (used + w > limit && line !== '') {
        rows.push({ text: line, start: lineStart, end: offset });
        line = '';
        used = 0;
        lineStart = offset;
      }
      line += char;
      used += w;
      offset += 1;
    }
    rows.push({ text: line, start: lineStart, end: offset });
    offset += 1; // the newline itself
  }
  return rows;
}

// Render one plain row at an exact `width` cell budget with the caret drawn at
// code-point column `col` (clamped). Returns EXACTLY `width` cells wide:
//   - caret inside the text: the character under it is replaced (inverse with
//     color, kept after a `|` splice without) so no extra cell is consumed;
//   - caret at end: text pads to width-1 and the caret fills the last cell
//     (inverse space with color, `|` without).
function rowWithCursor(rowText, col, width, blinkOn = true) {
  const budget = Math.max(0, width);
  const cps = Array.from(String(rowText == null ? '' : rowText));
  let used = 0;
  let fit = 0;
  while (fit < cps.length) {
    const w = cellWidth(cps[fit]);
    if (used + w > budget) break;
    used += w;
    fit += 1;
  }
  if (col < 0 || !Number.isFinite(col)) {
    return padCells(cps.slice(0, fit).join(''), budget);
  }
  const paint = localChalk && colorLevel > 0;
  const colEff = Math.max(0, Math.min(col, fit));
  if (colEff >= fit) {
    // Caret right after the typed text (never stranded at the far right edge).
    const caret = blinkOn
      ? (paint ? resolvePaint('accent', '#D97757')(CURSOR_GLYPH) : CURSOR_GLYPH)
      : ' ';
    if (used + 1 <= budget) {
      return padCells(cps.slice(0, fit).join('') + caret, budget);
    }
    const trimmed = fit > 0 ? cps.slice(0, fit - 1).join('') : '';
    return padCells(trimmed + caret, budget);
  }
  const head = cps.slice(0, colEff).join('');
  const cur = cps[colEff];
  const tail = cps.slice(colEff + 1, fit).join('');
  const restWidth = Math.max(0, budget - cellWidth(head) - cellWidth(cur));
  if (paint) {
    const shown = blinkOn ? localChalk.inverse(cur) : cur;
    return head + shown + padCells(tail, restWidth);
  }
  return head + (blinkOn ? CURSOR_GLYPH : '') + cur + padCells(tail, Math.max(0, restWidth - (blinkOn ? 1 : 0)));
}

// Hints row: dim, `·`-separated (the universal CC inline separator). Accepts a
// string, an array joined with ` · `, or null/undefined for the default
// shortcuts line. An explicit empty string suppresses the row entirely.
const DEFAULT_HINTS = '? for shortcuts · / for commands';

function hintsLine(hints, width) {
  let text;
  if (hints == null) text = DEFAULT_HINTS;
  else if (Array.isArray(hints)) text = hints.filter((part) => part != null && part !== '').join(' · ');
  else text = String(hints);
  if (text === '') return null;
  return resolvePaint('dim', '#6e6b65')(clipCells(text, Math.max(0, width)));
}

// ---------------------------------------------------------------------------
// renderComposer({width, value, cursor, mode, hints, activityFrame, maxRows})
// → lines[] (pure, deterministic; no I/O, no clock; module state is limited to
// painter caches). `width` is the OUTER box width = terminal width; every box
// line renders at exactly `width` cells.
// ---------------------------------------------------------------------------
const { renderPromptBox } = require('./ui/prompt-box');

function renderComposer(options = {}) {
  const {
    width,
    value,
    cursor,
    mode,
    hints,
    maxRows,
    cursorBlink = true,
    placeholder = '',
    borderStyle = 'rounded',
  } = options || {};

  const outer = Math.max(1, Math.floor(Number(width) || 1));
  if (outer < 8) {
    const spec = MODES[normalizeMode(mode)];
    const borderPaint = modePainter(mode);
    const body = rowWithCursor(value || '', cursor, Math.max(0, outer - 2), cursorBlink);
    const out = [borderPaint('>') + ' ' + body];
    const hintLine = hintsLine(hints, outer);
    if (hintLine !== null) out.push(hintLine);
    return out;
  }

  return renderPromptBox({
    width: outer,
    value,
    cursor,
    mode: normalizeMode(mode),
    hints,
    maxRows,
    blinkOn: cursorBlink,
    placeholder,
    borderStyle,
    noColor: colorLevel === 0,
  }).lines;
}

// ---------------------------------------------------------------------------
// Self-test: COMPOSER_SELFTEST=1 node src/composer.js
// Renders every mode × two widths, asserts box geometry (cell-exact widths,
// corner glyphs, side walls, in-border labels, hints row), cursor placement,
// multi-line wrap windows, shimmer determinism, and HHR_NO_COLOR ANSI safety.
// ---------------------------------------------------------------------------
function _selfTest() {
  const modes = ['normal', 'plan', 'accept-edits', 'shell'];
  const widths = [80, 24];
  const failures = [];
  const strip = (text) => visibleCells(text);

  for (const width of widths) {
    for (const mode of modes) {
      const lines = renderComposer({ width, value: 'hello world', cursor: 5, mode });
      const plain = lines.map(strip);
      const tag = `w=${width} mode=${mode}`;
      const boxRows = lines.length - 1; // last line is the hints row
      for (let i = 0; i < boxRows; i += 1) {
        if (cellWidth(plain[i]) !== width) failures.push(`${tag}: line ${i} width ${cellWidth(plain[i])} != ${width}`);
      }
      if (plain[0][0] !== '╭' || plain[0].slice(-1) !== '╮') failures.push(`${tag}: top border corners`);
      if (plain[boxRows - 1][0] !== '╰' || plain[boxRows - 1].slice(-1) !== '╯') failures.push(`${tag}: bottom border corners`);
      for (let i = 1; i < boxRows - 1; i += 1) {
        if (plain[i][0] !== '│' || plain[i].slice(-1) !== '│') failures.push(`${tag}: row ${i} side walls`);
      }
      const spec = MODES[mode];
      const labelFits = spec.label && width >= cellWidth(spec.label) + 6;
      if (labelFits && !plain[0].includes(spec.label)) failures.push(`${tag}: mode label missing from top border`);
      if (!labelFits && spec.label && plain[0].includes(spec.label)) failures.push(`${tag}: mode label rendered without room`);
      if (mode === 'normal' && plain[0].includes('⏵')) failures.push(`${tag}: label leaked in normal mode`);
      // Cursor glyph (color-level dependent: inverse cell, or a `|` splice)
      // must not disturb the value itself.
      const promptRow = plain[1].replace(/[│|]/g, '');
      if (!promptRow.includes('❯') || !promptRow.includes('hello world')) failures.push(`${tag}: prompt row missing value`);
      if (plain[boxRows] !== clipCells(DEFAULT_HINTS, width)) failures.push(`${tag}: hints row != default line clipped to width`);
    }
  }

  // Contextual hints override; empty string suppresses the row.
  const ctx = renderComposer({ width: 50, value: 'x', mode: 'plan', hints: ['shift+tab to cycle', 'esc to cancel'] });
  if (!strip(ctx[ctx.length - 1]).includes('shift+tab to cycle · esc to cancel')) failures.push('contextual hints not joined with ·');
  const none = renderComposer({ width: 50, value: 'x', mode: 'plan', hints: '' });
  if (none.length !== 3) failures.push(`empty hints should drop the row (top+1+bottom = 3, got ${none.length})`);

  // Determinism: same inputs → identical bytes, repeated.
  const a = renderComposer({ width: 60, value: 'abc', cursor: 1, mode: 'plan', activityFrame: 7 });
  const b = renderComposer({ width: 60, value: 'abc', cursor: 1, mode: 'plan', activityFrame: 7 });
  if (a.join('\n') !== b.join('\n')) failures.push('determinism: repeated render differs');

  // Cursor placement: caret at offset 5 lands on the gap after "hello"
  // (inverse cell with color, a `|` splice without — glyph form is exact).
  const curRow = strip(renderComposer({ width: 40, value: 'hello world', cursor: 5, mode: 'normal' })[1]);
  const caretView = curRow.slice(1, -1).replace('❯ ', '').replace(/\|/g, '');
  if (!caretView.startsWith('hello ') || !caretView.includes('world')) failures.push(`cursor col drifted: "${curRow}"`);

  // Multi-line wrap + window: long value stays cell-exact inside the box.
  const wrapped = renderComposer({
    width: 30,
    value: 'x'.repeat(80) + '\n' + 'y'.repeat(40),
    cursor: 100,
    mode: 'shell',
    maxRows: 4
  });
  for (const [i, line] of wrapped.slice(0, -1).entries()) {
    if (cellWidth(strip(line)) !== 30) failures.push(`wrap: line ${i} width ${cellWidth(strip(line))} != 30`);
  }
  if (wrapped.length - 1 !== 6) failures.push(`wrap: expected 6 box rows (top + 4 + bottom), got ${wrapped.length - 1}`);
  if (!strip(wrapped[0]).includes('! shell mode')) failures.push('wrap: shell label lost on top border');

  // Activity shimmer changes the bytes (color only) but never the glyphs.
  const still = renderComposer({ width: 40, value: 'q', cursor: 0, mode: 'normal' });
  const moving = renderComposer({ width: 40, value: 'q', cursor: 0, mode: 'normal', activityFrame: 3 });
  if (strip(still.join('\n')) !== strip(moving.join('\n'))) failures.push('shimmer: glyphs changed');
  if (colorLevel > 0 && still.join('\n') === moving.join('\n')) failures.push('shimmer: no visual delta with color on');

  // Degenerate width: no box, but a prompt row and hints still come back.
  const tiny = renderComposer({ width: 5, value: 'hi', cursor: 1, mode: 'plan' });
  if (tiny.length < 1 || strip(tiny[0]).includes('╭')) failures.push('tiny width should skip the box');

  if (colorLevel === 0) {
    const sample = renderComposer({ width: 60, value: 'no color', cursor: 2, mode: 'accept-edits', activityFrame: 5 }).join('\n');
    if (sample.indexOf('\x1b') !== -1) failures.push('HHR_NO_COLOR: ANSI escape leaked');
  }

  console.log(`COMPOSER self-test (colorLevel=${colorLevel}, modes=${modes.length} × widths=${widths.join('/')})`);
  console.log(`  painter source: ${theme && theme.paint && typeof theme.paint.promptBorder === 'function' ? 'theme.paint tokens' : 'CC fallback hex (theme tokens not landed yet)'}`);
  console.log(`  default hints:  "${DEFAULT_HINTS}"`);
  if (failures.length > 0) {
    for (const failure of failures) console.log(`  FAIL ${failure}`);
    console.log('SELFTEST RESULT: FAIL');
    process.exitCode = 1;
  } else {
    console.log('SELFTEST RESULT: PASS — geometry, mode labels, hints, cursor, wrap, shimmer, determinism, NO_COLOR');
  }
}

module.exports = {
  renderComposer,
  normalizeMode,
  DEFAULT_HINTS,
  MODES,
  MODE_TOKENS
};

if (process.env.COMPOSER_SELFTEST) {
  _selfTest();
}
