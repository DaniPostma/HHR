const { visibleWidth, fit } = require('./ansi');
'use strict';

// T13 — 1.5.2 "Obsidian" — unified diff renderer. Zero deps, CommonJS.
//
// renderDiff(diffText, width, opts) -> lines[]  (one padded/styled string per line)
//   - hunk headers `@@ ... @@`  -> dim, `── ` rule prefix
//   - `+` lines                 -> ok-green bg tint + ok fg
//   - `-` lines                 -> bad-red bg tint + bad fg
//   - context lines             -> muted fg
//   - `---`/`+++` file headers  -> dim, `── old/new` labels
//   - other meta (index, modes, renames, binary) -> dim rule-prefixed / faint
//   - opts.lineNumbers          -> dim right-aligned 3-col gutter
//   - long lines truncate to width with `…` (ANSI-aware, sidebar fit() semantics)
// diffStats(diffText) -> { added, removed }
//
// Never throws: unloadable theme, missing tokens, or malformed diff text all
// degrade to dim/plain rendering. Colors come from theme painters (THEME_160
// "obsidian" when T1 has landed, THEME_150 otherwise, legacy colors last), so
// HHR_NO_COLOR and non-TTY output fall back to plain text automatically.

function loadTheme() {
  try {
    return require('./theme');
  } catch (_) {
    return null;
  }
}

const theme = loadTheme();

function named(tokens, name) {
  return tokens && tokens.name === name ? tokens : null;
}

// Prefer the Obsidian wave tokens, fall back to the current wave, then legacy.
const tokens =
  named(theme && theme.THEME_160, 'obsidian') ||
  named(theme && theme.THEME_150, 'obsidian') ||
  (theme && theme.THEME_150) ||
  null;

const legacyColors = (theme && theme.colors) || {};
const paint = (tokens && tokens.paint) || {};

function firstPainter(...candidates) {
  for (const candidate of candidates) {
    if (typeof candidate === 'function') return candidate;
  }
  return (text) => String(text == null ? '' : text);
}

const painters = {
  ok: firstPainter(paint.ok, legacyColors.green),
  bad: firstPainter(paint.bad, legacyColors.red),
  dim: firstPainter(paint.dim, legacyColors.dim, paint.faint),
  muted: firstPainter(paint.muted, paint.ink, legacyColors.muted, legacyColors.fg),
  faint: firstPainter(paint.faint, legacyColors.dim),
  num: firstPainter(paint.faint, legacyColors.dim)
};

// Hex sources for the additive bg tints; Obsidian values as ultimate fallback
// so the renderer keeps its look even against a partially-landed theme.
const status = (tokens && tokens.status) || {};
const ink = (tokens && tokens.ink) || {};
const HEX = {
  ok: status.ok || '#5bd6a2',
  bad: status.bad || '#ff6b6b',
  bg: ink.base || '#0d0e14'
};

let colorProbe = null;
function colorsOn() {
  if (colorProbe === null) {
    try {
      // Theme painters emit plain strings when colored output is off
      // (HHR_NO_COLOR=1, non-TTY); probe once instead of duplicating the env
      // rules, so raw ANSI is only ever added on top of live painters.
      colorProbe = /\x1b/.test(painters.ok('\u0000'));
    } catch (_) {
      colorProbe = false;
    }
  }
  return colorProbe;
}

function hexToRgb(hex) {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(hex == null ? '' : hex));
  if (!match) return [13, 14, 20];
  const value = parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

// Blend a status color toward the background for the quiet full-line tint.
function tintBg(role) {
  if (!colorsOn()) return '';
  const fg = hexToRgb(HEX[role]);
  const bg = hexToRgb(HEX.bg);
  const ratio = 0.14;
  const mix = fg.map((channel, i) => Math.round(channel * ratio + bg[i] * (1 - ratio)));
  return `\x1b[48;2;${mix[0]};${mix[1]};${mix[2]}m`;
}

// ---------------------------------------------------------------------------
// Width helpers — ANSI-aware, sidebar fit() semantics: pad short lines to the
// target, truncate long ones with `…` (escape codes copied through, not
// counted; a reset is appended when a styled string is cut mid-flight).
// ---------------------------------------------------------------------------

function charWidth(cp) {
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

function normalizeWidth(width, fallback) {
  if (width == null) return fallback;
  const n = Number(width);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.floor(n);
}

// ---------------------------------------------------------------------------
// Diff scanner — count-driven hunk parsing, so content lines that happen to
// start with `---` or `+++` inside a hunk are still rendered as +/- content.
// ---------------------------------------------------------------------------

const META_RE =
  /^(?:diff --git |index |old mode |new mode |deleted file mode |new file mode |copy from |copy to |rename from |rename to |similarity index |dissimilarity index |Binary files |GIT binary patch)/;
const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

function* scanDiff(diffText) {
  const text = diffText == null ? '' : String(diffText);
  if (text === '') return;
  const lines = text.split(/\r\n?|\n/);
  if (lines.length && lines[lines.length - 1] === '' && /(\r\n|\r|\n)$/.test(text)) lines.pop();

  let inHunk = false;
  let oldLeft = 0;
  let newLeft = 0;

  for (const raw of lines) {
    if (inHunk && raw.startsWith('\\')) {
      yield { type: 'nonewline', raw };
      continue;
    }
    if (inHunk && (oldLeft > 0 || newLeft > 0)) {
      if (raw.startsWith('+')) {
        if (newLeft > 0) newLeft -= 1;
        yield { type: 'add', raw };
        continue;
      }
      if (raw.startsWith('-')) {
        if (oldLeft > 0) oldLeft -= 1;
        yield { type: 'del', raw };
        continue;
      }
      if (raw.startsWith(' ') || raw === '') {
        if (oldLeft > 0) oldLeft -= 1;
        if (newLeft > 0) newLeft -= 1;
        yield { type: 'ctx', raw };
        continue;
      }
      // Hunk ended early (malformed); fall through to normal classification.
      inHunk = false;
      oldLeft = 0;
      newLeft = 0;
    }
    if (inHunk) {
      inHunk = false;
      oldLeft = 0;
      newLeft = 0;
    }

    const hunk = HUNK_RE.exec(raw);
    if (hunk) {
      oldLeft = hunk[2] === undefined ? 1 : Math.max(0, parseInt(hunk[2], 10) || 0);
      newLeft = hunk[4] === undefined ? 1 : Math.max(0, parseInt(hunk[4], 10) || 0);
      inHunk = true;
      yield {
        type: 'hunk',
        raw,
        oldStart: parseInt(hunk[1], 10) || 0,
        newStart: parseInt(hunk[3], 10) || 0,
        fn: hunk[5] || ''
      };
      continue;
    }
    if (raw.startsWith('--- ') && raw.length > 4) {
      yield { type: 'fileOld', raw };
      continue;
    }
    if (raw.startsWith('+++ ') && raw.length > 4) {
      yield { type: 'fileNew', raw };
      continue;
    }
    if (META_RE.test(raw)) {
      yield { type: 'meta', raw };
      continue;
    }
    yield { type: 'other', raw };
  }
}

// ---------------------------------------------------------------------------
// Line builders
// ---------------------------------------------------------------------------

const RULE = '\u2500\u2500 '; // `── ` — Obsidian section-divider rule

function expandTabs(s) {
  return String(s == null ? '' : s).replace(/\t/g, '    ');
}

function contentLine(marker, body, painter, role, number, w, gutter) {
  const parts = [];
  if (gutter) parts.push(`${painters.num(String(number == null ? '' : number).padStart(3))} `);
  const contentWidth = Math.max(0, w - gutter - 1);
  const painted = painter(marker + fit(expandTabs(body), contentWidth));
  if (role) {
    const tint = tintBg(role);
    parts.push(tint ? `${tint}${painted}\x1b[49m` : painted);
  } else {
    parts.push(painted);
  }
  return fit(parts.join(''), w);
}

function labelLine(text, painter, w, gutter) {
  const pad = gutter ? ' '.repeat(gutter) : '';
  return fit(painter(`${pad}${text}`), w);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

function renderDiff(diffText, width, opts) {
  try {
    const w = normalizeWidth(width, 80);
    const lineNumbers = Boolean(opts && opts.lineNumbers);
    const gutter = lineNumbers ? 4 : 0; // 3-col number + separating space
    const lines = [];
    let oldNo = 0;
    let newNo = 0;

    for (const part of scanDiff(diffText)) {
      switch (part.type) {
        case 'hunk':
          oldNo = part.oldStart;
          newNo = part.newStart;
          lines.push(labelLine(`${RULE}${part.raw}`, painters.dim, w, gutter));
          break;
        case 'add':
          lines.push(contentLine('+', part.raw.slice(1), painters.ok, 'ok', newNo, w, gutter));
          newNo += 1;
          break;
        case 'del':
          lines.push(contentLine('-', part.raw.slice(1), painters.bad, 'bad', oldNo, w, gutter));
          oldNo += 1;
          break;
        case 'ctx':
          lines.push(contentLine(' ', part.raw.slice(1), painters.muted, null, newNo, w, gutter));
          oldNo += 1;
          newNo += 1;
          break;
        case 'nonewline':
          lines.push(labelLine(part.raw, painters.faint, w, gutter));
          break;
        case 'fileOld':
          lines.push(labelLine(`${RULE}old ${part.raw.slice(4)}`, painters.dim, w, gutter));
          break;
        case 'fileNew':
          lines.push(labelLine(`${RULE}new ${part.raw.slice(4)}`, painters.dim, w, gutter));
          break;
        case 'meta':
          lines.push(labelLine(`${RULE}${part.raw}`, painters.dim, w, gutter));
          break;
        default:
          // Malformed / non-diff text: quiet dim, never an error.
          lines.push(labelLine(expandTabs(part.raw), painters.dim, w, gutter));
          break;
      }
    }
    return lines;
  } catch (_) {
    return []; // absolute last resort — renderDiff never throws
  }
}

function diffStats(diffText) {
  let added = 0;
  let removed = 0;
  try {
    for (const part of scanDiff(diffText)) {
      if (part.type === 'add') added += 1;
      else if (part.type === 'del') removed += 1;
    }
  } catch (_) {
    /* never throw */
  }
  return { added, removed };
}

module.exports = { renderDiff, diffStats };
