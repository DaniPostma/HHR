const { visibleWidth, fit } = require('./ansi');
'use strict';

// view-rollback.js — hhr 1.5.3 "Foundry" — rollback history + compare renders.
//
// Wave M rollback-view agent. Pure render functions for the cockpit rollback
// panel (SPEC-153: "rollback history" in the index.js cockpit, A15):
//
//   renderRollback(journalEntries, width) -> lines[]
//     One padded line per tx journal entry: status glyph, txId, timestamp,
//     files count, status label. Tolerates any entry shape (txId|tx|id,
//     timestamp|ts|time|at|date, files as array or count, status|state) so it
//     keeps working while tx.js (A5) settles its journal contract.
//
//   renderCompare(beforeLines, afterLines, width) -> lines[]
//     Before/after view of a rollback candidate. Wide terminals get a
//     side-by-side two-column layout; narrow ones get a stacked before/after
//     diff. tui/src/diffview.js (T13) is consumed via a guarded optional
//     require for the stacked path — its Obsidian ok/bad/dim colors, bg tints
//     and line-number gutter are reused verbatim; an absent or unloadable
//     diffview falls back to a local stacked renderer painted from the same
//     theme tokens.
//
// Obsidian palette (SPEC-160) resolved from theme with the same preference
// chain diffview uses (THEME_160 "obsidian" -> THEME_150 -> legacy painters),
// so HHR_NO_COLOR and non-TTY output degrade to plain padded text.
// Pure: no timers, no I/O, never throws, zero deps, no emojis (monochrome
// glyphs ✓ ✗ ● ○ ◌ │ ─ only, per the 1.5.x glyph allowlist).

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

// Same resolution chain as diffview.js: Obsidian wave tokens, then the current
// wave snapshot, so colors stay coherent whether or not T1 has landed.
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
  warn: firstPainter(paint.warn, legacyColors.yellow),
  info: firstPainter(paint.accent2, legacyColors.purple),
  dim: firstPainter(paint.dim, legacyColors.dim, paint.faint),
  muted: firstPainter(paint.muted, paint.ink, legacyColors.muted, legacyColors.fg),
  faint: firstPainter(paint.faint, legacyColors.dim)
};

// Hex sources for the additive bg tints; Obsidian values as ultimate fallback.
const status_ = (tokens && tokens.status) || {};
const ink = (tokens && tokens.ink) || {};
const HEX = {
  ok: status_.ok || '#5bd6a2',
  bad: status_.bad || '#ff6b6b',
  bg: ink.base || '#0d0e14'
};

let colorProbe = null;
function colorsOn() {
  if (colorProbe === null) {
    try {
      // Theme painters emit plain strings when colored output is off
      // (HHR_NO_COLOR=1, non-TTY); probe once instead of duplicating env rules.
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

// Blend a status color toward the background for the quiet full-cell tint
// (same 14% mix as diffview.js so both renderers read as one system).
function tintBg(role) {
  if (!colorsOn()) return '';
  const fg = hexToRgb(HEX[role]);
  const bg = hexToRgb(HEX.bg);
  const ratio = 0.14;
  const mix = fg.map((channel, i) => Math.round(channel * ratio + bg[i] * (1 - ratio)));
  return `\x1b[48;2;${mix[0]};${mix[1]};${mix[2]}m`;
}

// ---------------------------------------------------------------------------
// Width helpers — ANSI-aware, sidebar fit() semantics (shared with diffview):
// pad short lines to the target, truncate long ones with `…`, escapes copied
// through without counting toward width.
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

function expandTabs(s) {
  return String(s == null ? '' : s).replace(/\t/g, '    ');
}

function maxOf(items, measure) {
  let m = 0;
  for (const item of items) {
    const v = measure(item);
    if (v > m) m = v;
  }
  return m;
}

// ---------------------------------------------------------------------------
// Shared chrome — Obsidian section divider: `── LABEL ` + faint hairline rule
// padded out to the full width.
// ---------------------------------------------------------------------------

const RULE = '\u2500\u2500 '; // `── `

function sectionRule(label, w) {
  const head = `${RULE}${label} `;
  const rest = Math.max(0, w - visibleWidth(head));
  const bar = rest > 0 ? painters.faint('\u2500'.repeat(rest)) : '';
  return fit(painters.dim(head) + bar, w);
}

// ---------------------------------------------------------------------------
// renderRollback(journalEntries, width) -> lines[]
// ---------------------------------------------------------------------------

const OK_STATES = new Set(['ok', 'committed', 'applied', 'applies', 'complete', 'completed', 'success', 'succeeded', 'accepted', 'verified']);
const ROLLBACK_STATES = new Set(['rolled-back', 'rolledback', 'rolled back', 'rollback', 'reverted', 'undone']);
const PENDING_STATES = new Set(['pending', 'staged', 'running', 'active', 'open', 'in-progress', 'inprogress']);
const BAD_STATES = new Set(['failed', 'failure', 'error', 'aborted', 'rejected', 'conflict']);

function normState(v) {
  return String(v == null ? '' : v).trim().toLowerCase().replace(/[_\s]+/g, '-');
}

function classify(entry) {
  const raw = entry.status != null ? entry.status : entry.state;
  const s = normState(raw);
  if (OK_STATES.has(s)) return { glyph: '\u2713', paint: painters.ok };    // ✓
  if (ROLLBACK_STATES.has(s)) return { glyph: '\u25cc', paint: painters.warn }; // ◌
  if (PENDING_STATES.has(s)) return { glyph: '\u25cf', paint: painters.info };  // ●
  if (BAD_STATES.has(s)) return { glyph: '\u2717', paint: painters.bad };   // ✗
  return { glyph: '\u25cb', paint: painters.faint };                        // ○
}

function statusLabel(entry) {
  const raw = entry.status != null ? entry.status : entry.state;
  const s = raw == null ? '' : String(raw).trim();
  return s === '' ? '\u2014' : s; // —
}

function txIdOf(entry) {
  const v = entry.txId != null ? entry.txId : entry.tx != null ? entry.tx : entry.id;
  if (v == null) return '\u2014';
  const s = String(v).trim();
  return s === '' ? '\u2014' : s;
}

function filesOf(entry) {
  const f = entry.files != null ? entry.files : entry.fileCount != null ? entry.fileCount : entry.count;
  if (Array.isArray(f)) return f.length;
  const n = Number(f);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

// Pure timestamp formatting: only ever formats a caller-provided value, never
// reads the clock. Epoch seconds (< 1e11) are promoted to milliseconds.
function formatTimestamp(v) {
  let ms = null;
  if (v instanceof Date) ms = v.getTime();
  else if (typeof v === 'number' && Number.isFinite(v)) ms = v;
  else if (typeof v === 'string') {
    if (/^\d+(?:\.\d+)?$/.test(v)) ms = Number(v);
    else return v; // caller-formatted string: pass through untouched
  }
  if (ms == null || !Number.isFinite(ms)) return '\u2014';
  if (ms > 0 && ms < 1e11) ms *= 1000;
  const d = new Date(ms);
  if (isNaN(d.getTime())) return '\u2014';
  return d.toISOString().slice(0, 16).replace('T', ' '); // YYYY-MM-DD HH:mm
}

function firstDefined(...values) {
  for (const v of values) {
    if (v != null) return v;
  }
  return null;
}

function renderRollback(journalEntries, width) {
  try {
    const w = normalizeWidth(width, 80);
    const entries = Array.isArray(journalEntries)
      ? journalEntries.filter((e) => e && typeof e === 'object')
      : [];
    const lines = [sectionRule('rollback history', w)];

    if (!entries.length) {
      lines.push(fit(painters.muted('\u25cb no transactions recorded'), w));
      return lines;
    }

    const rows = entries.map((entry) => {
      const cls = classify(entry);
      return {
        cls,
        id: txIdOf(entry),
        ts: formatTimestamp(firstDefined(entry.timestamp, entry.ts, entry.time, entry.at, entry.date)),
        n: filesOf(entry),
        label: statusLabel(entry)
      };
    });

    const filesCol = Math.max(5, maxOf(rows, (r) => `${r.n} ${r.n === 1 ? 'file' : 'files'}`.length));
    const statusCol = Math.min(20, Math.max(6, maxOf(rows, (r) => visibleWidth(r.label))));
    // 16 fits `YYYY-MM-DD HH:mm`; stretch to 19 so full caller-formatted
    // strings are not ellipsized before the txId column gives way.
    const tsCol = Math.min(19, Math.max(16, maxOf(rows, (r) => visibleWidth(r.ts))));
    const fixed = 2 + 2 + tsCol + 2 + filesCol + 2 + statusCol + 2; // glyph+tx gap + ts + gaps
    const txCol = Math.max(6, Math.min(34, w - fixed));

    for (const r of rows) {
      const filesText = `${r.n} ${r.n === 1 ? 'file' : 'files'}`.padStart(filesCol);
      const row =
        r.cls.paint(r.cls.glyph) + ' ' +
        r.cls.paint(fit(r.id, txCol)) + '  ' +
        painters.dim(fit(r.ts, tsCol)) + '  ' +
        painters.muted(filesText) + '  ' +
        r.cls.paint(fit(r.label, statusCol));
      lines.push(fit(row, w));
    }

    lines.push(
      fit(painters.dim(`${entries.length} transaction${entries.length === 1 ? '' : 's'}`), w)
    );
    return lines;
  } catch (_) {
    return []; // renderRollback never throws
  }
}

// ---------------------------------------------------------------------------
// Alignment — LCS line diff (pure, capped) shared by both compare layouts.
// ---------------------------------------------------------------------------

const LCS_CELL_CAP = 2000000; // ~8MB Uint32Array; beyond this, full-replace

function toLines(value) {
  if (value == null) return [];
  if (Array.isArray(value)) return value.map((l) => String(l == null ? '' : l));
  if (typeof value === 'string') return value.split(/\r\n?|\n/);
  return [String(value)];
}

function alignOps(before, after) {
  const n = before.length;
  const m = after.length;
  if (n === 0) return after.map((line) => ({ kind: 'add', line }));
  if (m === 0) return before.map((line) => ({ kind: 'del', line }));
  if (n * m > LCS_CELL_CAP) {
    const ops = before.map((line) => ({ kind: 'del', line }));
    for (const line of after) ops.push({ kind: 'add', line });
    return ops;
  }

  const wdt = m + 1;
  const table = new Uint32Array((n + 1) * wdt);
  for (let i = n - 1; i >= 0; i--) {
    const bi = before[i];
    for (let j = m - 1; j >= 0; j--) {
      table[i * wdt + j] = bi === after[j]
        ? table[(i + 1) * wdt + j + 1] + 1
        : Math.max(table[(i + 1) * wdt + j], table[i * wdt + j + 1]);
    }
  }

  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (before[i] === after[j]) {
      ops.push({ kind: 'same', line: before[i] });
      i += 1;
      j += 1;
    } else if (table[(i + 1) * wdt + j] >= table[i * wdt + j + 1]) {
      ops.push({ kind: 'del', line: before[i] });
      i += 1;
    } else {
      ops.push({ kind: 'add', line: after[j] });
      j += 1;
    }
  }
  while (i < n) ops.push({ kind: 'del', line: before[i++] });
  while (j < m) ops.push({ kind: 'add', line: after[j++] });
  return ops;
}

// Pair consecutive del/add runs row-wise so side-by-side shows matched
// before/after rows, with blank cells where one side has no line.
function pairRows(ops) {
  const rows = [];
  let dBuf = [];
  let aBuf = [];
  const flush = () => {
    const k = Math.max(dBuf.length, aBuf.length);
    for (let x = 0; x < k; x++) {
      rows.push([
        x < dBuf.length ? dBuf[x] : null,
        x < aBuf.length ? aBuf[x] : null
      ]);
    }
    dBuf = [];
    aBuf = [];
  };
  for (const op of ops) {
    if (op.kind === 'same') {
      flush();
      rows.push([op.line, op.line]);
    } else if (op.kind === 'del') {
      dBuf.push(op.line);
    } else {
      aBuf.push(op.line);
    }
  }
  flush();
  return rows;
}

// ---------------------------------------------------------------------------
// Compare rendering
// ---------------------------------------------------------------------------

function compareCell(marker, text, painter, role, cw) {
  if (text === null) return ' '.repeat(Math.max(0, cw));
  const body = marker + ' ' + expandTabs(text);
  const painted = painter(fit(body, cw));
  if (role) {
    const tint = tintBg(role);
    if (tint) return fit(`${tint}${painted}\x1b[49m`, cw);
  }
  return fit(painted, cw);
}

function unifiedDiffText(ops, beforeLen, afterLen) {
  const parts = ['--- before', '+++ after', `@@ -1,${beforeLen} +1,${afterLen} @@`];
  for (const op of ops) {
    parts.push(op.kind === 'del' ? `-${op.line}` : op.kind === 'add' ? `+${op.line}` : ` ${op.line}`);
  }
  return parts.join('\n');
}

function loadDiffview() {
  try {
    return require('./diffview'); // guarded optional use (T13)
  } catch (_) {
    return null;
  }
}

function stackedLocal(ops, w) {
  const out = [];
  out.push(fit(painters.dim(`${RULE}before`), w));
  for (const op of ops) {
    if (op.kind === 'add') continue;
    out.push(compareCell(op.kind === 'del' ? '-' : ' ', op.line,
      op.kind === 'del' ? painters.bad : painters.muted, op.kind === 'del' ? 'bad' : null, w));
  }
  out.push(fit(painters.dim(`${RULE}after`), w));
  for (const op of ops) {
    if (op.kind === 'del') continue;
    out.push(compareCell(op.kind === 'add' ? '+' : ' ', op.line,
      op.kind === 'add' ? painters.ok : painters.muted, op.kind === 'add' ? 'ok' : null, w));
  }
  return out;
}

function renderCompare(beforeLines, afterLines, width) {
  try {
    const w = normalizeWidth(width, 80);
    const before = toLines(beforeLines);
    const after = toLines(afterLines);
    const lines = [sectionRule('compare', w)];

    const identical = before.length === after.length && before.every((l, i) => l === after[i]);
    if (identical) {
      lines.push(fit(painters.muted('\u25cb no differences'), w));
      return lines;
    }

    const ops = alignOps(before, after);

    // Side-by-side when the terminal is wide enough for two readable columns.
    if (w >= 60) {
      const leftW = Math.floor((w - 1) / 2);
      const rightW = w - leftW - 1;
      const sep = painters.faint('\u2502'); // │
      lines.push(fit(
        painters.dim(fit('- before', leftW)) + sep + painters.dim(fit('+ after', rightW)),
        w
      ));
      for (const [b, a] of pairRows(ops)) {
        const same = b !== null && a !== null && b === a;
        const left = b === null
          ? ' '.repeat(leftW)
          : compareCell(same ? ' ' : '-', b, same ? painters.muted : painters.bad, same ? null : 'bad', leftW);
        const right = a === null
          ? ' '.repeat(rightW)
          : compareCell(same ? ' ' : '+', a, same ? painters.muted : painters.ok, same ? null : 'ok', rightW);
        lines.push(fit(left + sep + right, w));
      }
      return lines;
    }

    // Stacked: delegate to diffview (guarded) for its colored unified diff
    // with the `── old before / ── new after` labels and line numbers.
    const diffview = loadDiffview();
    if (diffview && typeof diffview.renderDiff === 'function') {
      const out = diffview.renderDiff(unifiedDiffText(ops, before.length, after.length), w, {
        lineNumbers: true
      });
      if (Array.isArray(out) && out.length) {
        for (const line of out) lines.push(String(line));
        return lines;
      }
    }
    return lines.concat(stackedLocal(ops, w));
  } catch (_) {
    return []; // renderCompare never throws
  }
}

module.exports = { renderRollback, renderCompare };
