const { visibleWidth, fit } = require('./ansi');
'use strict';

// A15 support — 1.5.3 "Foundry" — vertical agent activity timeline. Zero deps,
// CommonJS, pure (no timers, no I/O, deterministic given its inputs).
//
// renderTimeline(events, width) -> lines[]
//   events: [{ ts, phase, label, detail, status? }] — phase is one of
//   plan/task/tool/verify/evidence (unknown phases render as-is), ts is an
//   epoch ms number, epoch seconds, or any string containing HH:MM(:SS).
//   Layout per entry:
//     ● 14:02:11 ᴘʟᴀɴ      survey repository structure
//     │                    detail wrapped, indented under the label column
//   - rail glyphs: ● done · ◌ active · ○ pending · ✗ failed; entries connect
//     through │ rail lines (hairline border token), the final entry's rail
//     ends (blank).
//   - Status resolution: an explicit `status` (done|active|pending|failed)
//     wins; `failed: true` maps to failed; otherwise the last event is
//     active and everything before it is done. Pending is caller-supplied
//     only (a pure renderer cannot see the future).
//   - Styling: Obsidian palette via theme painters (THEME_160, THEME_150,
//     legacy colors, identity as last resort) so HHR_NO_COLOR / non-TTY
//     degrade to plain text automatically. Warm accent marks the active
//     entry, ok/bad mark done/failed — one accent, no rainbow.
//   - Phase labels render as Unicode small capitals (mono small-caps), all
//     five phase words have complete mappings; unmapped letters fall back to
//     uppercase. Timestamps dim, details muted and word-wrapped.
//   - Every line is padded to `width` (long ones truncate with `…`, ANSI
//     aware, sidebar fit() semantics — same contract as diffview.js).
//   - Never throws: unloadable theme, malformed events, or absurd widths all
//     degrade to a plain rendering.

function loadTheme() {
  try {
    return require('./theme');
  } catch (_) {
    return null;
  }
}

const theme = loadTheme();

// Prefer the Obsidian wave tokens, fall back to the silk wave, then legacy.
const tokens =
  (theme && theme.THEME_160 && theme.THEME_160.name === 'obsidian' && theme.THEME_160) ||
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
  done: firstPainter(paint.ok, legacyColors.green),
  active: firstPainter(paint.accent, legacyColors.accent),
  pending: firstPainter(paint.faint, legacyColors.dim),
  failed: firstPainter(paint.bad, legacyColors.red),
  rail: firstPainter(paint.border, paint.faint, legacyColors.dim),
  ts: firstPainter(paint.faint, legacyColors.dim),
  phase: firstPainter(paint.muted, paint.ink, legacyColors.muted, legacyColors.fg),
  label: firstPainter(paint.ink, legacyColors.fg),
  detail: firstPainter(paint.muted, paint.ink, legacyColors.muted, legacyColors.fg)
};

// Rail glyphs — SPEC-160 allowed monochrome set; no emojis.
const GLYPHS = {
  done: '\u25CF', // ●
  active: '\u25CC', // ◌
  pending: '\u25CB', // ○
  failed: '\u2717' // ✗
};

// Unicode small capitals for the mono small-caps phase labels. Every letter
// used by the five phase words (plan/task/tool/verify/evidence) has a real
// mapping; letters without one fall back to their uppercase form.
const SMALL_CAPS = {
  a: '\u1D00', // ᴀ
  b: '\u0299', // ʙ
  c: '\u1D04', // ᴄ
  d: '\u1D05', // ᴅ
  e: '\u1D07', // ᴇ
  f: '\uA730', // ꜰ
  g: '\u0262', // ɢ
  h: '\u029C', // ʜ
  i: '\u026A', // ɪ
  j: '\u1D0A', // ᴊ
  k: '\u1D0B', // ᴋ
  l: '\u1D0C', // ʟ
  m: '\u1D0D', // ᴍ
  n: '\u0274', // ɴ
  o: '\u1D0F', // ᴏ
  p: '\u1D18', // ᴘ
  q: '\uA7AF', // ꞯ
  r: '\u0280', // ʀ
  s: '\uA731', // ꜱ
  t: '\u1D1B', // ᴛ
  u: '\u1D1C', // ᴜ
  v: '\u1D20', // ᴠ
  w: '\u1D21', // ᴡ
  x: 'x', // no small capital X exists; lowercase already matches
  y: '\u028F', // ʏ
  z: '\u1D22' // ᴢ
};

function smallCaps(text) {
  return Array.from(String(text == null ? '' : text))
    .map((ch) => SMALL_CAPS[ch.toLowerCase()] || ch.toUpperCase())
    .join('');
}

// ---------------------------------------------------------------------------
// Width helpers — ANSI-aware, sidebar fit() semantics (same as diffview.js):
// pad short lines to the target, truncate long ones with `…`.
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

// Pad a plain (unpainted) string to `cells` visible columns; never truncates
// (callers wrap first, fit() truncates last).
function padTo(text, cells) {
  const s = String(text == null ? '' : text);
  const gap = cells - visibleWidth(s);
  return gap > 0 ? s + ' '.repeat(gap) : s;
}

// ---------------------------------------------------------------------------
// Text preparation — details are plain text by contract; strip any ANSI a
// caller sneaks in so wrapping can never cut an escape sequence in half.
// ---------------------------------------------------------------------------

const ANSI_RE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g;

function plainText(value) {
  return String(value == null ? '' : value)
    .replace(ANSI_RE, '')
    .replace(/\t/g, '    ')
    .replace(/\s+$/, '');
}

// Greedy word wrap to `width` visible cells; oversized words hard-break.
// Pure, deterministic, no lookahead beyond the current paragraph.
function wrapText(text, width) {
  const w = Math.max(1, Math.floor(Number(width) || 1));
  const out = [];
  for (const para of String(text == null ? '' : text).split(/\r?\n/)) {
    const words = para.split(/ +/).filter((word) => word !== '');
    let line = '';
    for (const word of words) {
      if (visibleWidth(word) > w) {
        if (line) {
          out.push(line);
          line = '';
        }
        let chunk = '';
        for (const ch of Array.from(word)) {
          if (visibleWidth(chunk + ch) > w) {
            out.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        line = chunk;
      } else if (!line) {
        line = word;
      } else if (visibleWidth(line) + 1 + visibleWidth(word) <= w) {
        line += ` ${word}`;
      } else {
        out.push(line);
        line = word;
      }
    }
    if (line || (words.length === 0 && out.length === 0)) out.push(line);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Timestamps — dim clock column. Accepts epoch ms, epoch seconds, or any
// string carrying HH:MM(:SS). Pure: Date getters only, never Date.now().
// ---------------------------------------------------------------------------

function pad2(n) {
  return String(n).padStart(2, '0');
}

function clockFromNumber(n, mode) {
  const ms = Math.abs(n) < 1e12 ? n * 1000 : n;
  const d = new Date(ms);
  if (isNaN(d.getTime())) return mode === 'full' ? '--:--:--' : '--:--';
  const base = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return mode === 'full' ? `${base}:${pad2(d.getSeconds())}` : base;
}

function clockFromString(s, mode) {
  const match = /(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(s);
  if (!match) return mode === 'full' ? '--:--:--' : '--:--';
  const hm = `${pad2(parseInt(match[1], 10))}:${pad2(parseInt(match[2], 10))}`;
  if (mode !== 'full') return hm;
  return `${hm}:${pad2(match[3] ? parseInt(match[3], 10) : 0)}`;
}

function formatTs(ts, mode) {
  const blank = mode === 'full' ? '--:--:--' : '--:--';
  if (ts == null || ts === '') return blank;
  if (typeof ts === 'number' && Number.isFinite(ts)) return clockFromNumber(ts, mode);
  const s = String(ts).trim();
  if (/^-?\d+(\.\d+)?$/.test(s)) return clockFromNumber(Number(s), mode);
  return clockFromString(s, mode);
}

// ---------------------------------------------------------------------------
// Status resolution — explicit field wins, then `failed: true`, then order
// (last event is the live one, everything before it is done).
// ---------------------------------------------------------------------------

const STATUSES = ['done', 'active', 'pending', 'failed'];

function resolveStatus(ev, isLast) {
  const explicit = String(ev && ev.status ? ev.status : '').toLowerCase();
  if (STATUSES.indexOf(explicit) !== -1) return explicit;
  if (ev && ev.failed === true) return 'failed';
  return isLast ? 'active' : 'done';
}

// ---------------------------------------------------------------------------
// Layout — three width tiers so the rail stays legible on narrow panels:
//   wide  (>= 44): full HH:MM:SS + phase column
//   mid   (>= 20): HH:MM + phase column
//   tiny  (< 20):  HH:MM, phase column dropped
// ---------------------------------------------------------------------------

const GLYPH_COL = 2; // glyph + separating space
const PHASE_COL = 8; // "evidence" is the longest phase
const MIN_TEXT = 4; // text column never collapses to zero

function layout(width) {
  const w = normalizeWidth(width, 80);
  const tsMode = w >= 44 ? 'full' : 'short';
  const tsWidth = tsMode === 'full' ? 8 : 5;
  const showPhase = w >= 20;
  const labelCol = GLYPH_COL + tsWidth + 1 + (showPhase ? PHASE_COL + 2 : 0);
  return {
    w,
    tsMode,
    showPhase,
    labelCol,
    textWidth: Math.max(MIN_TEXT, w - labelCol)
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

function renderTimeline(events, width) {
  try {
    const list = Array.isArray(events) ? events : [];
    if (list.length === 0) return [];

    const grid = layout(width);
    const lines = [];

    list.forEach((raw, index) => {
      const ev = raw && typeof raw === 'object' ? raw : {};
      const isLast = index === list.length - 1;
      const status = resolveStatus(ev, isLast);
      const glyphPaint = painters[status];
      const phasePaint =
        status === 'failed' ? painters.failed : status === 'active' ? painters.active : painters.phase;
      const labelPaint = status === 'failed' ? painters.failed : painters.label;
      const railChar = isLast ? null : '\u2502'; // │
      const railPrefix = railChar
        ? `${painters.rail(railChar)} `
        : ' '.repeat(GLYPH_COL);

      // Entry row: glyph · timestamp · small-caps phase · first label chunk.
      let row = `${glyphPaint(GLYPHS[status])} ${painters.ts(formatTs(ev.ts, grid.tsMode))} `;
      if (grid.showPhase) {
        row += `${phasePaint(padTo(smallCaps(String(ev.phase == null ? '' : ev.phase).trim()), PHASE_COL))}  `;
      }
      const labelChunks = plainText(ev.label) ? wrapText(plainText(ev.label), grid.textWidth) : [];
      row += labelChunks.length ? labelPaint(labelChunks[0]) : '';
      lines.push(row);

      // Continuation rows: wrapped label remainder, then wrapped detail.
      for (let k = 1; k < labelChunks.length; k += 1) {
        lines.push(`${railPrefix}${labelPaint(labelChunks[k])}`);
      }
      const detail = plainText(ev.detail);
      if (detail) {
        for (const segment of detail.split(/\r?\n/)) {
          for (const chunk of wrapText(segment, grid.textWidth)) {
            lines.push(`${railPrefix}${painters.detail(chunk)}`);
          }
        }
      } else if (railChar) {
        // No detail text: keep the rail continuous with a bare connector row.
        lines.push(painters.rail(railChar));
      }
    });

    return lines.map((line) => fit(line, grid.w));
  } catch (_) {
    // Painters or layout failed — degrade to an unstyled listing, still
    // padded; if even that is impossible render nothing rather than throw.
    try {
      const list = Array.isArray(events) ? events : [];
      const w = normalizeWidth(width, 80);
      return list
        .map((ev, i) => {
          const e = ev && typeof ev === 'object' ? ev : {};
          const glyph = GLYPHS[resolveStatus(e, i === list.length - 1)];
          const parts = [
            glyph,
            formatTs(e.ts, 'full'),
            String(e.phase == null ? '' : e.phase),
            plainText(e.label),
            plainText(e.detail)
          ].filter((part) => part !== '');
          return fit(parts.join(' '), w);
        })
        .filter((line) => line.trim() !== '');
    } catch (_) {
      return [];
    }
  }
}

module.exports = { renderTimeline };
