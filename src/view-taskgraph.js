const { visibleWidth, fit } = require('./ansi');
'use strict';

// Wave M (SPEC-153 "Foundry") — taskgraph dependency view. Zero deps, CommonJS.
//
// renderTaskGraph(graph, width) -> lines[]  (one padded/styled string per line)
//   - graph: taskgraph snapshot { tasks: [{ id, title, kind, status, deps }] }
//   - summary divider `── TASK GRAPH ── N tasks · ● k running …` (dim rule fill)
//   - each task renders as a rounded card (Obsidian ╭─╮ │ ╰╯ hairlines) with a
//     status glyph: ● running (accent)  ✓ done (ok)  ✗ failed (bad)  ○ pending
//     (dim) — unknown statuses degrade to ◌ (faint)
//   - kind tags render small-caps mono (letter-spaced uppercase, dim) right-
//     aligned inside the card header
//   - dependency arrows render as `└─→ depId` dim lines under the task header
//   - cards order topologically (deps above dependents; snapshot order breaks
//     ties); a detected cycle degrades quietly with a `◌ cycle` note
//   - widths below the card chrome fall back to bare glyph lines; every line
//     is ANSI-aware padded/truncated to exactly `width` cells
//
// Pure: no timers, no I/O, no mutation of the input. Never throws — unloadable
// theme, missing tokens, or malformed snapshots all degrade to dim/plain
// rendering. Colors come from theme painters (THEME_160 "obsidian" when
// present), so HHR_NO_COLOR and non-TTY output fall back to plain text
// automatically.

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
  border: firstPainter(paint.border, legacyColors.border),
  fg: firstPainter(paint.ink, legacyColors.fg),
  muted: firstPainter(paint.muted, legacyColors.muted),
  dim: firstPainter(paint.dim, legacyColors.dim, paint.faint),
  faint: firstPainter(paint.faint, legacyColors.dim),
  accent: firstPainter(paint.accent, legacyColors.accent, legacyColors.accent2),
  accent2: firstPainter(paint.accent2, legacyColors.purple, paint.accent),
  ok: firstPainter(paint.ok, legacyColors.green),
  bad: firstPainter(paint.bad, legacyColors.red)
};

// ---------------------------------------------------------------------------
// Width helpers — ANSI-aware, sidebar fit() semantics (same contract as
// diffview.js): pad short lines to the target, truncate long ones with `…`
// (escape codes copied through, not counted; a reset is appended when a
// styled string is cut mid-flight).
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
// Snapshot normalization
// ---------------------------------------------------------------------------

const STATUS = {
  run: { glyph: '\u25cf', role: 'run' },      // ● — running (accent)
  done: { glyph: '\u2713', role: 'done' },    // ✓ — done (ok)
  failed: { glyph: '\u2717', role: 'failed' },// ✗ — failed (bad)
  pending: { glyph: '\u25cb', role: 'pending' }, // ○ — pending (dim)
  unknown: { glyph: '\u25cc', role: 'unknown' }  // ◌ — unrecognized status
};

function statusKey(raw) {
  const s = String(raw == null ? '' : raw).trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (s === '') return 'unknown';
  if (s === 'running' || s === 'active' || s === 'inprogress' || s === 'started') return 'run';
  if (s === 'done' || s === 'complete' || s === 'completed' || s === 'ok' || s === 'success' || s === 'succeeded' || s === 'verified') return 'done';
  if (s === 'failed' || s === 'fail' || s === 'error' || s === 'errored' || s === 'bad') return 'failed';
  if (s === 'pending' || s === 'queued' || s === 'waiting' || s === 'todo' || s === 'ready') return 'pending';
  return 'unknown';
}

function rolePainter(role) {
  switch (role) {
    case 'run': return painters.accent;
    case 'done': return painters.ok;
    case 'failed': return painters.bad;
    case 'pending': return painters.dim;
    default: return painters.faint;
  }
}

function roleWord(role) {
  switch (role) {
    case 'run': return 'running';
    case 'done': return 'done';
    case 'failed': return 'failed';
    case 'pending': return 'pending';
    default: return 'other';
  }
}

function normalizeTasks(graph) {
  const raw = graph && Array.isArray(graph.tasks) ? graph.tasks : [];
  const tasks = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id == null ? '' : item.id).trim() || '(task)';
    let deps = item.deps;
    if (typeof deps === 'string') deps = [deps];
    const depIds = [];
    if (Array.isArray(deps)) {
      for (const dep of deps) {
        const depId = String(dep == null ? '' : dep).trim();
        if (depId !== '') depIds.push(depId);
      }
    }
    tasks.push({
      id,
      title: String(item.title == null ? '' : item.title).replace(/\s+/g, ' ').trim(),
      kind: String(item.kind == null ? '' : item.kind).trim(),
      status: statusKey(item.status),
      deps: depIds
    });
  }
  return tasks;
}

// Small-caps mono tag: letter-spaced uppercase (onboarding spreadCaps style).
// Long kinds drop the letter spacing so the tag never eats the card header.
function smallCaps(kind) {
  const upper = kind.toUpperCase();
  return upper.length <= 12 ? Array.from(upper).join(' ') : upper;
}

// Stable topological order (deps before dependents; snapshot order breaks
// ties). Unknown dep ids and cycles cannot block ordering — leftovers keep
// snapshot order and report `cycle`.
function topoOrder(tasks) {
  const indexOf = new Map();
  tasks.forEach((task, i) => indexOf.set(task.id, i));
  const depsOf = tasks.map((task) =>
    task.deps.map((dep) => indexOf.get(dep)).filter((i) => i !== undefined)
  );
  const remaining = tasks.map((_, i) => i);
  const blocked = depsOf.map((deps) => new Set(deps));
  const order = [];
  let progress = true;
  while (progress && remaining.length > 0) {
    progress = false;
    for (let k = 0; k < remaining.length;) {
      const i = remaining[k];
      if (blocked[i].size === 0) {
        order.push(i);
        remaining.splice(k, 1);
        for (const set of blocked) set.delete(i);
        progress = true;
      } else {
        k += 1;
      }
    }
  }
  for (const i of remaining) order.push(i);
  return { order, cycle: remaining.length > 0 };
}

// ---------------------------------------------------------------------------
// Line builders
// ---------------------------------------------------------------------------

function summaryLine(tasks, cycle, w) {
  const counts = new Map();
  for (const task of tasks) counts.set(task.status, (counts.get(task.status) || 0) + 1);
  const order = ['run', 'done', 'failed', 'pending', 'unknown'];

  let text = painters.dim('\u2500\u2500 TASK GRAPH ');
  let cells = visibleWidth('\u2500\u2500 TASK GRAPH ');
  const add = (part) => {
    text += part;
    cells += visibleWidth(part);
  };
  add(painters.dim('\u2500\u2500 '));
  add(`${painters.muted(String(tasks.length))} ${painters.dim(tasks.length === 1 ? 'task' : 'tasks')}`);
  for (const role of order) {
    const n = counts.get(role) || 0;
    if (n === 0) continue;
    const glyph = STATUS[role].glyph;
    add(
      ` ${painters.dim('\u00b7')} ${rolePainter(role)(glyph)} ` +
      `${painters.muted(String(n))} ${painters.dim(roleWord(role))}`
    );
  }
  if (cycle) add(` ${painters.dim('\u00b7')} ${painters.faint('\u25cc cycle')}`);

  if (cells >= w) return fit(text, w);
  // Fill the rest of the row with the hairline rule (Obsidian divider style).
  return text + painters.dim('\u2500'.repeat(w - cells));
}

// One rounded card: header with glyph + id + title + kind tag, then one dim
// `└─→ depId` line per dependency, then the closing hairline.
function cardLines(task, w) {
  const lines = [];
  const meta = STATUS[task.status];
  const glyph = rolePainter(task.status)(meta.glyph);
  const idPainted = painters.muted(task.id);
  const titlePainter = task.status === 'failed' ? painters.bad : task.status === 'pending' ? painters.muted : painters.fg;
  const titlePainted = task.title === '' ? '' : `  ${titlePainter(task.title)}`;
  const tag = task.kind === '' ? '' : smallCaps(task.kind);
  const tagPainted = tag === '' ? '' : ` ${painters.dim(tag)}`;

  const coreLen = Math.max(1, w - 6); // `╭─ ` + ` ─╮` chrome
  const head = fit(`${glyph} ${idPainted}${titlePainted}`, Math.max(1, coreLen - (tag === '' ? 0 : visibleWidth(tagPainted))));
  lines.push(
    fit(`${painters.border('\u256d\u2500')} ${head}${tagPainted}${painters.border(' \u2500\u256e')}`, w)
  );

  for (const dep of task.deps) {
    lines.push(fit(`${painters.border('\u2502')}${fit(`  ${painters.dim(`\u2514\u2500\u2192 ${dep}`)}`, Math.max(1, w - 2))}${painters.border('\u2502')}`, w));
  }

  const ruleLen = Math.max(0, w - 2);
  lines.push(painters.border(`\u2570${'\u2500'.repeat(ruleLen)}\u256f`));
  return lines;
}

// Bare lines for panels narrower than the card chrome (≈ sidebar rail).
function bareLines(task, w) {
  const meta = STATUS[task.status];
  const lines = [
    fit(`${rolePainter(task.status)(meta.glyph)} ${painters.muted(task.id)}${task.title === '' ? '' : `  ${painters.fg(task.title)}`}`, w)
  ];
  for (const dep of task.deps) {
    lines.push(fit(`  ${painters.dim(`\u2514\u2500\u2192 ${dep}`)}`, w));
  }
  return lines;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

function renderTaskGraph(graph, width) {
  try {
    const w = normalizeWidth(width, 80);
    const tasks = normalizeTasks(graph);
    if (tasks.length === 0) return [];

    if (w < 16) {
      const lines = [];
      for (const task of tasks) lines.push(...bareLines(task, w));
      return lines;
    }

    const { order, cycle } = topoOrder(tasks);
    const lines = [summaryLine(tasks, cycle, w)];
    for (let k = 0; k < order.length; k++) {
      lines.push(' '.repeat(w)); // generous spacing between cards (Obsidian)
      lines.push(...cardLines(tasks[order[k]], w));
    }
    return lines;
  } catch (_) {
    return []; // absolute last resort — renderTaskGraph never throws
  }
}

module.exports = { renderTaskGraph };
