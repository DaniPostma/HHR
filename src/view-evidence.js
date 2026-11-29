const { visibleWidth, fit } = require('./ansi');
'use strict';

// A17 — 1.5.3 "Foundry" — tui/src/view-evidence.js (SPEC-161 A17, Obsidian
// tokens per SPEC-160). Render-only cockpit view over the Atlas evidence
// record (SPEC-161 A2 contract).
//
// renderEvidence(evidence, width) -> lines[]
//   - verification results table  (command | pass/fail glyph | duration)
//   - files changed               (marker | path | +/- counts from the diff)
//   - reconciliation              (addressed items as ✓, gaps as ✗ + reason)
//   - summary stats row           (files · checks · gaps · observations)
//
// Accepts a live evidence instance (toJson()/reconcile()/summary() are used
// when present), a toJson() snapshot, or any loose partial object. Every
// field is optional: missing data renders as quiet "none recorded" lines.
// Pure — no timers, no IO, no state. Every line is padded to `width` and
// long ones truncated with `…` (ANSI-aware, sidebar fit() semantics), so the
// panel drops straight into the frame renderer. Colors come from theme
// painters (Obsidian when landed), so HHR_NO_COLOR and non-TTY output
// degrade to plain text automatically. renderEvidence never throws.

function loadModule(path) {
  try {
    return require(path);
  } catch (_) {
    return null;
  }
}

const theme = loadModule('./theme');
const diffview = loadModule('./diffview');

// Prefer the Obsidian wave tokens, fall back to the current wave, then the
// legacy colors object — same resolution order as diffview.js.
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
  fg: firstPainter(paint.ink, legacyColors.fg),
  muted: firstPainter(paint.muted, legacyColors.muted, paint.ink, legacyColors.fg),
  faint: firstPainter(paint.faint, legacyColors.dim),
  dim: firstPainter(legacyColors.dim, paint.faint),
  ok: firstPainter(paint.ok, legacyColors.green),
  bad: firstPainter(paint.bad, legacyColors.red),
  warn: firstPainter(paint.warn, legacyColors.yellow),
  accent: firstPainter(paint.accent, legacyColors.accent),
  accent2: firstPainter(paint.accent2, legacyColors.purple)
};

// ---------------------------------------------------------------------------
// Width helpers — ANSI-aware, sidebar fit() semantics (same contract as
// diffview.js): pad short lines to the target, truncate long ones with `…`.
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
// Evidence extraction — tolerant over live instances, JSON snapshots and
// loose partial objects. Nothing here throws or mutates the input.
// ---------------------------------------------------------------------------

function snapshot(evidence) {
  if (evidence == null) return null;
  if (typeof evidence === 'object') {
    if (typeof evidence.toJson === 'function') {
      try {
        const json = evidence.toJson();
        if (json && typeof json === 'object') return json;
      } catch (_) {
        /* fall through to the raw object */
      }
    }
    return evidence;
  }
  return null;
}

function arrayOf(value) {
  return Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : [];
}

function firstString(object, keys) {
  for (const key of keys) {
    const value = object ? object[key] : undefined;
    if (typeof value === 'string' && value) return value;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function verificationsOf(evidence, json) {
  const src = evidence || {};
  const direct =
    (Array.isArray(json.verifications) && json.verifications) ||
    (Array.isArray(json.checks) && json.checks) ||
    (Array.isArray(src.verifications) && src.verifications) ||
    [];
  return arrayOf(direct);
}

function filesOf(evidence, json) {
  const src = evidence || {};
  const direct =
    (Array.isArray(json.fileChanges) && json.fileChanges) ||
    (Array.isArray(json.files) && json.files) ||
    (Array.isArray(src.fileChanges) && src.fileChanges) ||
    [];
  return arrayOf(direct);
}

// reconcile(checkFn) without a checkFn is the pure heuristic path per the
// A2 contract, so calling it on a live instance is safe and side-effect free.
function reconciliationOf(evidence, json) {
  if (evidence && typeof evidence.reconcile === 'function') {
    try {
      const result = evidence.reconcile();
      if (result && typeof result === 'object') return result;
    } catch (_) {
      /* fall through to stored reconciliation */
    }
  }
  const stored =
    (json.reconciliation && typeof json.reconciliation === 'object' && json.reconciliation) ||
    (json.reconciled && typeof json.reconciled === 'object' && json.reconciled) ||
    null;
  return stored;
}

function summaryOf(evidence, json) {
  if (evidence && typeof evidence.summary === 'function') {
    try {
      const result = evidence.summary();
      if (result && typeof result === 'object') return result;
    } catch (_) {
      /* fall through to stored/computed summary */
    }
  }
  return (json.summary && typeof json.summary === 'object' && json.summary) || null;
}

function gapReason(entry) {
  if (entry == null) return '';
  if (typeof entry === 'string') return entry;
  if (typeof entry === 'number' && Number.isFinite(entry)) return String(entry);
  if (typeof entry === 'object') {
    const text = firstString(entry, ['reason', 'detail', 'text', 'title', 'message', 'description', 'task', 'id']);
    if (text) return text;
    try {
      const json = JSON.stringify(entry);
      if (json && json !== '{}' && json !== '[]') return json;
    } catch (_) {
      /* unserializable gap — render as a quiet placeholder */
    }
    return '';
  }
  return String(entry);
}

function changeMarker(change) {
  const hasBefore = change.before != null;
  const hasAfter = change.after != null;
  if (!hasBefore && hasAfter) return 'A';
  if (hasBefore && !hasAfter) return 'D';
  if (hasBefore && hasAfter) return 'M';
  return '\u00b7'; // kind unknown (path recorded without before/after)
}

function diffCounts(change) {
  if (typeof change.added === 'number' || typeof change.removed === 'number') {
    return { added: Math.max(0, change.added || 0), removed: Math.max(0, change.removed || 0) };
  }
  if (typeof change.diff === 'string' && change.diff && diffview && typeof diffview.diffStats === 'function') {
    try {
      const stats = diffview.diffStats(change.diff);
      if (stats && (stats.added > 0 || stats.removed > 0)) return stats;
    } catch (_) {
      /* malformed diff — counts stay unavailable */
    }
  }
  return null;
}

function formatDuration(durationMs) {
  const ms = Number(durationMs);
  if (!Number.isFinite(ms) || ms < 0) return null;
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms)}ms`;
}

function verdictOf(verification) {
  if (verification.passed === true) return 'pass';
  if (verification.passed === false) return 'fail';
  if (verification.exitCode === 0) return 'pass';
  if (typeof verification.exitCode === 'number') return 'fail';
  return 'unknown';
}

// ---------------------------------------------------------------------------
// Line builders
// ---------------------------------------------------------------------------

// Obsidian section divider: `── LABEL ──────────` dim (matches index.js).
function divider(label, w) {
  const name = String(label || '').trim().toUpperCase();
  const head = name ? `\u2500\u2500 ${name} ` : '\u2500\u2500 ';
  const fill = Math.max(0, w - visibleWidth(head));
  return fit(painters.dim(head + '\u2500'.repeat(fill)), w);
}

// Quiet "nothing here" row so empty sections stay visually anchored.
function emptyRow(text, w) {
  return fit(`  ${painters.faint('\u25cb')} ${painters.dim(text)}`, w);
}

function verificationRows(verifications, w) {
  const rows = [];
  const INDENT = 2;
  const GLYPH = 2; // glyph + separating space
  const durations = verifications.map((entry) => formatDuration(entry.durationMs));
  const durWidth = Math.min(
    9,
    Math.max(0, ...durations.map((text) => (text ? visibleWidth(text) : 0)))
  );
  const hasDuration = durWidth > 0;
  const anyClipped = verifications.some((entry) => entry.outputClipped);
  // The single separating space between command and duration column is part
  // of the budget, as is the `◌` clipped marker when any row carries one, so
  // right-aligned durations never spill past the edge.
  const commandWidth = Math.max(
    0,
    w - INDENT - GLYPH - (hasDuration ? durWidth + 1 : 0) - (anyClipped ? 2 : 0)
  );

  verifications.forEach((entry, index) => {
    const verdict = verdictOf(entry);
    const glyph = verdict === 'pass' ? painters.ok('\u2713') : verdict === 'fail' ? painters.bad('\u2717') : painters.faint('\u25cb');
    const command = firstString(entry, ['command', 'cmd', 'label']) || '\u2014';
    const body = fit(command, commandWidth);
    const duration = durations[index];
    let right = '';
    if (duration) {
      right = painters.dim(duration.padStart(durWidth));
      if (entry.outputClipped) right += painters.faint(' \u25cc');
    }
    const left = `  ${glyph} ${body}${hasDuration ? ' ' : ''}`;
    rows.push(fit(left + right, w));
  });
  return rows;
}

function fileRows(changes, w) {
  const rows = [];
  const INDENT = 2;
  const MARKER = 2; // marker glyph + separating space

  const counts = changes.map((change) => diffCounts(change));
  const countWidth = Math.min(
    16,
    Math.max(0, ...counts.map((stat) => (stat ? visibleWidth(`+${stat.added} -${stat.removed}`) : 0)))
  );
  const pathWidth = Math.max(0, w - INDENT - MARKER - (countWidth > 0 ? countWidth + 2 : 0));

  changes.forEach((change, index) => {
    const marker = changeMarker(change);
    const markerPaint =
      marker === 'A' ? painters.accent2 : marker === 'D' ? painters.bad : marker === 'M' ? painters.accent : painters.faint;
    const path = firstString(change, ['path', 'file', 'name']) || '\u2014';
    const stat = counts[index];
    let right = '';
    if (stat && countWidth > 0) {
      const added = painters.ok(`+${stat.added}`);
      const removed = painters.bad(`-${stat.removed}`);
      const text = `+${stat.added} -${stat.removed}`;
      const pad = ' '.repeat(Math.max(0, countWidth - visibleWidth(text)));
      right = `  ${pad}${added} ${removed}`;
    }
    rows.push(fit(`  ${markerPaint(marker)} ${fit(path, pathWidth)}${right}`, w));
  });
  return rows;
}

function reconciliationRows(reconciliation, w) {
  const rows = [];
  if (!reconciliation) {
    rows.push(emptyRow('reconciliation not run', w));
    return rows;
  }

  const addressed = reconciliation.addressed;
  if (addressed === true) {
    rows.push(fit(`  ${painters.ok('\u2713')} ${painters.fg('request fully addressed')}`, w));
  } else if (Array.isArray(addressed)) {
    for (const entry of addressed) {
      const text = gapReason(entry) || '\u2014';
      rows.push(fit(`  ${painters.ok('\u2713')} ${painters.fg(text)}`, w));
    }
  } else if (typeof addressed === 'number' && Number.isFinite(addressed)) {
    rows.push(
      fit(`  ${painters.ok('\u2713')} ${painters.fg(`${addressed} item${addressed === 1 ? '' : 's'} addressed`)}`, w)
    );
  } else if (addressed === false && !(Array.isArray(reconciliation.gaps) && reconciliation.gaps.length)) {
    rows.push(fit(`  ${painters.bad('\u2717')} ${painters.fg('request not fully addressed')}`, w));
  }

  const gaps = Array.isArray(reconciliation.gaps) ? reconciliation.gaps : [];
  for (const gap of gaps) {
    const reason = gapReason(gap) || 'unspecified gap';
    rows.push(fit(`  ${painters.bad('\u2717')} ${painters.muted(reason)}`, w));
  }
  return rows;
}

// Bottom summary stats row: numbers in fg, labels muted, separators faint.
// Only meaningful parts are rendered; an all-zero record renders no row.
function statsRow(summary, filesLen, checksPass, checksTotal, gaps, w) {
  const parts = [];
  const push = (num, label, numPaint) => {
    if (!num) return;
    parts.push(`${(numPaint || painters.fg)(String(num))}${painters.muted(label)}`);
  };

  push(filesLen, filesLen === 1 ? ' file changed' : ' files changed');
  if (checksTotal > 0) push(`${checksPass}/${checksTotal}`, ' checks passed');
  push(gaps, gaps === 1 ? ' gap' : ' gaps', gaps > 0 ? painters.bad : null);
  const observations = summary ? Number(summary.observations) : NaN;
  if (Number.isFinite(observations) && observations > 0) {
    push(observations, observations === 1 ? ' observation' : ' observations');
  }
  if (!parts.length) return null;
  return fit(`  ${parts.join(painters.faint(' \u00b7 '))}`, w);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

function renderEvidence(evidence, width) {
  try {
    const w = normalizeWidth(width, 80);
    const json = snapshot(evidence) || {};
    const verifications = verificationsOf(evidence, json);
    const changes = filesOf(evidence, json);
    const reconciliation = reconciliationOf(evidence, json);
    const summary = summaryOf(evidence, json);

    const verdicts = verifications.map(verdictOf);
    const checksPass = verdicts.filter((verdict) => verdict === 'pass').length;
    const checksTotal = verdicts.length;
    const gapCount = reconciliation && Array.isArray(reconciliation.gaps) ? reconciliation.gaps.length : 0;
    const reportedFiles = summary ? Number(summary.filesChanged) : NaN;
    const filesChanged = Number.isFinite(reportedFiles) ? reportedFiles : changes.length;

    const lines = [divider('evidence', w)];

    // Verification results table.
    lines.push('');
    lines.push(divider('verification', w));
    if (verifications.length) lines.push(...verificationRows(verifications, w));
    else lines.push(emptyRow('no verifications recorded', w));

    // Files changed list.
    lines.push('');
    lines.push(divider('files changed', w));
    if (changes.length) lines.push(...fileRows(changes, w));
    else lines.push(emptyRow('no file changes recorded', w));

    // Reconciliation: addressed items + gaps with reasons.
    lines.push('');
    lines.push(divider('reconciliation', w));
    lines.push(...reconciliationRows(reconciliation, w));

    // Summary stats row.
    const stats = statsRow(summary, filesChanged, checksPass, checksTotal, gapCount, w);
    if (stats) {
      lines.push('');
      lines.push(stats);
    }
    return lines;
  } catch (_) {
    return []; // absolute last resort — renderEvidence never throws
  }
}

module.exports = { renderEvidence };
