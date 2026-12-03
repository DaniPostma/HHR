'use strict';

// HHR-2 Multi-Agent Workflow & Orchestration TUI/GUI/Mermaid View Renderer.
// Inspired by claude-squad, multea, agent-flow, and charmbracelet/bubbles.
const { fit, clip, stripAnsi, stripTerminalControls, visibleWidth } = require('../ansi');
const {
  isNoColor,
  isAsciiMode,
  clipPreserveSurface,
  renderModalTopBorder,
  createSurfaceRowFormatter,
  computeScrollbarThumb,
  renderSparkline,
  renderDependencyTree,
  renderMarkdownTable,
  renderStatusBadgeStrip,
  renderToastBanner,
  wrapAnsiParagraph,
} = require('./rich-widgets');
const { formatProgressBar } = require('./workflow-view');

let schedulerMod = null;
try { schedulerMod = require('../workflows/scheduler'); } catch (_) { schedulerMod = null; }

const VALID_TABS = ['waves', 'lanes', 'inspect'];

function makePainters(options = {}) {
  const noColor = options.noColor !== undefined ? Boolean(options.noColor) : isNoColor();
  const wrap = (openSeq, closeSeq = '\x1b[39m') => (txt) => {
    const raw = String(txt == null ? '' : txt);
    return noColor ? stripAnsi(raw) : `${openSeq}${raw}${closeSeq}`;
  };
  return {
    noColor,
    fg: wrap('\x1b[38;5;255m'),
    text: wrap('\x1b[38;5;252m'),
    muted: wrap('\x1b[38;5;244m'),
    dim: wrap('\x1b[38;5;241m'),
    border: wrap('\x1b[38;5;240m'),
    accent: wrap('\x1b[38;5;39m'),
    accentBold: wrap('\x1b[1;38;5;39m', '\x1b[22;39m'),
    violet: wrap('\x1b[38;5;141m'),
    ok: wrap('\x1b[38;5;79m'),
    warn: wrap('\x1b[38;5;221m'),
    bad: wrap('\x1b[38;5;203m'),
    sel: wrap('\x1b[1;38;5;117m', '\x1b[22;39m'),
  };
}

function getBoxGlyphs(ascii) {
  return ascii
    ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|', dot: '*', star: '*', arrow: '->', check: '+', cross: 'x', skip: '~', run: '>' }
    : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│', dot: '○', star: '★', arrow: '→', check: '✓', cross: '✗', skip: '↷', run: '●' };
}

function normalizeStepStatus(status) {
  const s = String(status || 'pending').toLowerCase();
  if (s === 'completed' || s === 'verified') return 'done';
  if (s === 'running') return 'active';
  if (s === 'error') return 'failed';
  if (s === 'done' || s === 'active' || s === 'failed' || s === 'skipped' || s === 'paused') return s;
  return 'pending';
}

function getStepStyle(status, p, g) {
  const st = normalizeStepStatus(status);
  if (st === 'done') return { glyph: g.check, color: p.ok, label: 'done' };
  if (st === 'active') return { glyph: g.run, color: p.accentBold, label: 'running' };
  if (st === 'failed') return { glyph: g.cross, color: p.bad, label: 'failed' };
  if (st === 'skipped') return { glyph: g.skip, color: p.muted, label: 'skipped' };
  if (st === 'paused') return { glyph: '=', color: p.warn, label: 'paused' };
  return { glyph: g.dot, color: p.dim, label: 'pending' };
}

/**
 * Compute topological wave layout, critical path, speedup, and per-kind lane telemetry for steps.
 * @param {Array<object>} rawSteps
 * @returns {object}
 */
function buildDagMetrics(rawSteps = []) {
  const steps = Array.isArray(rawSteps) ? rawSteps : [];
  let waveRes = null;
  if (schedulerMod && typeof schedulerMod.computeExecutionWaves === 'function') {
    try { waveRes = schedulerMod.computeExecutionWaves(steps); } catch (_) { waveRes = null; }
  }
  const waves = waveRes && waveRes.ok && Array.isArray(waveRes.waves) && waveRes.waves.length
    ? waveRes.waves
    : (steps.length ? [steps] : []);
  const criticalPathIds = waveRes && Array.isArray(waveRes.criticalPathIds)
    ? waveRes.criticalPathIds
    : steps.map((s) => String(s.id || ''));
  const criticalSet = new Set(criticalPathIds);
  const waveOf = new Map();
  waves.forEach((w, wIdx) => {
    for (const s of w) {
      if (s && s.id) waveOf.set(String(s.id), wIdx);
    }
  });

  const counts = { total: steps.length, done: 0, active: 0, failed: 0, skipped: 0, pending: 0 };
  const laneMap = new Map();
  const durations = [];
  let totalDurationMs = 0;

  for (let i = 0; i < steps.length; i += 1) {
    const s = steps[i] || {};
    const st = normalizeStepStatus(s.status);
    if (st === 'done') counts.done += 1;
    else if (st === 'active') counts.active += 1;
    else if (st === 'failed') counts.failed += 1;
    else if (st === 'skipped') counts.skipped += 1;
    else counts.pending += 1;

    const dur = Number(s.durationMs) || 0;
    if (dur > 0) {
      totalDurationMs += dur;
      durations.push(dur);
    } else if (st === 'done') {
      durations.push(1);
    }

    const kind = String(s.kind || 'build').toLowerCase();
    const lane = laneMap.get(kind) || { kind, total: 0, done: 0, active: 0, failed: 0, skipped: 0, durationMs: 0 };
    lane.total += 1;
    if (st === 'done') lane.done += 1;
    else if (st === 'active') lane.active += 1;
    else if (st === 'failed') lane.failed += 1;
    else if (st === 'skipped') lane.skipped += 1;
    lane.durationMs += dur;
    laneMap.set(kind, lane);
  }

  const finished = counts.done + counts.failed + counts.skipped;
  const pct = counts.total > 0 ? Math.round((finished / counts.total) * 100) : 0;
  const waveCount = waves.length;
  const theoreticalSpeedup = waveCount > 0
    ? Number((counts.total / waveCount).toFixed(2))
    : 1;

  return {
    ok: !waveRes || waveRes.ok !== false,
    errors: (waveRes && waveRes.errors) || [],
    waves,
    waveCount,
    waveOf,
    criticalPathIds,
    criticalSet,
    criticalWeight: (waveRes && waveRes.criticalWeight) || counts.total,
    counts,
    finished,
    pct,
    durations,
    totalDurationMs,
    theoreticalSpeedup,
    lanes: [...laneMap.values()],
  };
}

/**
 * Export a workflow snapshot as a clean Mermaid flowchart organized by topological waves.
 * @param {object} [snapshot]
 * @returns {string}
 */
function exportWorkflowMermaid(snapshot = {}) {
  const steps = Array.isArray(snapshot.steps) ? snapshot.steps : [];
  const metrics = buildDagMetrics(steps);
  const lines = [
    `%% HHR-2 Workflow DAG: ${String(snapshot.title || 'Pipeline').replace(/\r?\n/g, ' ')}`,
    'flowchart LR',
    '  classDef done fill:#0d2c22,stroke:#34d399,color:#d1fae5,stroke-width:1.5px',
    '  classDef active fill:#0c2740,stroke:#38bdf8,color:#e0f2fe,stroke-width:2px',
    '  classDef failed fill:#3b1219,stroke:#f87171,color:#fee2e2,stroke-width:2px',
    '  classDef skipped fill:#1e293b,stroke:#64748b,color:#94a3b8,stroke-dasharray:4 2',
    '  classDef pending fill:#161b22,stroke:#475569,color:#cbd5e1',
  ];

  const safeId = (id, idx = 0) => {
    const clean = String(id || `step_${idx + 1}`).replace(/[^A-Za-z0-9_]/g, '_');
    return /^[A-Za-z]/.test(clean) ? clean : `n_${clean}`;
  };
  const idMap = new Map();
  steps.forEach((s, idx) => idMap.set(String(s.id || `step_${idx + 1}`), safeId(s.id, idx)));

  metrics.waves.forEach((wave, wIdx) => {
    lines.push(`  subgraph W${wIdx + 1}["Wave ${wIdx + 1}"]`);
    for (const step of wave) {
      const nid = idMap.get(String(step.id)) || safeId(step.id);
      const st = normalizeStepStatus(step.status);
      const label = String(step.title || step.id).replace(/"/g, "'").slice(0, 46);
      const dur = Number(step.durationMs) > 0 ? ` (${step.durationMs}ms)` : '';
      lines.push(`    ${nid}["${label}${dur}"]:::${st}`);
    }
    lines.push('  end');
  });

  let linkIdx = 0;
  for (const step of steps) {
    const toId = idMap.get(String(step.id));
    const deps = Array.isArray(step.deps) ? step.deps : [];
    for (const dep of deps) {
      const fromId = idMap.get(String(dep));
      if (!fromId || !toId) continue;
      const isCrit = metrics.criticalSet.has(String(dep)) && metrics.criticalSet.has(String(step.id));
      lines.push(isCrit ? `  ${fromId} ==> ${toId}` : `  ${fromId} --> ${toId}`);
      if (isCrit) {
        lines.push(`  linkStyle ${linkIdx} stroke:#22d3ee,stroke-width:2.5px`);
      }
      linkIdx += 1;
    }
  }
  return `${lines.join('\n')}\n`;
}

function formatStepLines(step, idx, selected, inner, metrics, p, g) {
  const st = getStepStyle(step.status, p, g);
  const isCrit = metrics.criticalSet.has(String(step.id));
  const critMark = isCrit ? p.warn(g.star) : p.dim(' ');
  const cursor = selected ? p.accentBold(isAsciiMode() ? '>' : '›') : ' ';
  const durStr = Number(step.durationMs) > 0 ? `${step.durationMs}ms` : (step.attempts > 1 ? `try#${step.attempts}` : '');
  const metaTags = [
    step.toolHint ? `[${stripTerminalControls(step.toolHint)}]` : '',
    Array.isArray(step.gates) && step.gates.length ? `{${step.gates.length}g}` : '',
    durStr,
  ].filter(Boolean).join(' ');
  const metaWidth = metaTags ? visibleWidth(metaTags) + 2 : 0;
  const titleBudget = Math.max(8, inner - 12 - metaWidth);
  const rawTitle = stripTerminalControls(step.title || step.id || `Step ${idx + 1}`);
  const titleStr = clip(rawTitle, titleBudget);
  const left = `${cursor} ${critMark} ${st.color(st.glyph)} ${p.dim(`${String(idx + 1).padStart(2, ' ')}.`)} ${selected ? p.sel(titleStr) : p.fg(titleStr)}`;
  const gap = Math.max(1, inner - visibleWidth(left) - visibleWidth(metaTags));
  return metaTags ? `${left}${' '.repeat(gap)}${p.muted(metaTags)}` : left;
}

function buildWavesBodyLines(steps, metrics, selectedIdx, inner, maxRows, p, g, startRow) {
  const stepIdxById = new Map(steps.map((s, idx) => [String((s && s.id) || `step_${idx + 1}`), idx]));
  const flat = [];
  metrics.waves.forEach((wave, wIdx) => {
    flat.push({ kind: 'wave', waveIndex: wIdx, count: wave.length });
    for (const s of wave) {
      const idx = stepIdxById.has(String(s && s.id)) ? stepIdxById.get(String(s.id)) : 0;
      flat.push({ kind: 'step', step: steps[idx] || s, stepIdx: idx });
    }
  });
  if (flat.length === 0) {
    return {
      lines: [p.muted(clip('No steps loaded. Press [G] to auto-plan from goal.', inner))],
      stepRegions: [],
      totalItems: 1,
      scrollStart: 0,
      visibleCount: Math.max(1, maxRows),
    };
  }

  const selEntryIdx = Math.max(0, flat.findIndex((e) => e.kind === 'step' && e.stepIdx === selectedIdx));
  const budget = Math.max(3, maxRows);
  const start = Math.max(0, Math.min(selEntryIdx - Math.floor(budget / 2), Math.max(0, flat.length - budget)));
  const visible = flat.slice(start, start + budget);
  const out = [];
  const stepRegions = [];

  for (let i = 0; i < visible.length; i += 1) {
    const entry = visible[i];
    if (entry.kind === 'wave') {
      const doneInWave = metrics.waves[entry.waveIndex].filter((s) => normalizeStepStatus(s.status) === 'done').length;
      const hdr = `${p.accentBold(`Wave ${entry.waveIndex + 1}`)} ${p.muted(`(${doneInWave}/${entry.count} parallel)`)}`;
      out.push(hdr);
    } else {
      const line = formatStepLines(entry.step, entry.stepIdx, entry.stepIdx === selectedIdx, inner, metrics, p, g);
      out.push(line);
      stepRegions.push({ kind: 'step', index: entry.stepIdx, stepId: entry.step.id, offsetY: startRow + out.length - 1 });
    }
  }

  return {
    lines: out,
    stepRegions,
    totalItems: flat.length,
    scrollStart: start,
    visibleCount: budget,
  };
}

function buildLanesBodyLines(snapshot, metrics, inner, maxRows, p, g) {
  const workers = Math.max(1, Number(snapshot.concurrency) || 1);
  const laneHeaders = ['Worker Kind', 'Done/Total', 'Failed', 'Time', 'Health'];
  const laneRows = metrics.lanes.map((l) => {
    const bar = formatProgressBar(l.total > 0 ? Math.round((l.done / l.total) * 100) : 0, 8, l.failed > 0, l.done === l.total && l.total > 0, false);
    const statusLabel = l.failed > 0 ? 'ERR' : l.active > 0 ? 'RUN' : l.done === l.total ? 'OK' : 'IDLE';
    return [l.kind, `${l.done}/${l.total}`, String(l.failed), `${l.durationMs}ms`, `${bar} ${statusLabel}`];
  });

  const out = [];
  out.push(p.accentBold(`Worker Pool: ${workers} parallel slot(s) ${g.dot} Speedup ${metrics.theoreticalSpeedup}x`));
  if (laneRows.length > 0) {
    const tbl = renderMarkdownTable(laneHeaders, laneRows, {
      width: Math.max(38, inner - 1),
      alignments: ['left', 'right', 'right', 'right', 'left'],
    });
    for (const line of tbl) {
      if (out.length < maxRows - 3) out.push(line);
    }
  }

  const events = Array.isArray(snapshot.events) ? snapshot.events.slice(-Math.max(2, maxRows - out.length - 1)) : [];
  if (events.length > 0 && out.length < maxRows) {
    out.push(p.muted('Recent Execution Stream:'));
    for (const ev of events) {
      if (out.length >= maxRows) break;
      const type = String((ev && ev.type) || 'event');
      const idPart = ev && ev.stepId ? ` [${ev.stepId}]` : '';
      const errPart = ev && ev.error ? ` ${g.arrow} ${stripTerminalControls(ev.error)}` : '';
      const durPart = ev && Number(ev.durationMs) > 0 ? ` (${ev.durationMs}ms)` : '';
      const txt = `${g.dot} ${type}${idPart}${durPart}${errPart}`;
      out.push(p.text(clip(txt, inner)));
    }
  }
  return { lines: out.slice(0, maxRows), totalItems: out.length, scrollStart: 0, visibleCount: maxRows };
}

function buildInspectBodyLines(steps, selectedIdx, metrics, inner, maxRows, p, g) {
  const step = steps[selectedIdx] || steps[0] || null;
  if (!step) {
    return { lines: [p.muted('No steps loaded in workflow graph.')], totalItems: 1, scrollStart: 0, visibleCount: maxRows };
  }
  const st = getStepStyle(step.status, p, g);
  const deps = Array.isArray(step.deps) && step.deps.length ? step.deps : [];
  const waveIdx = metrics.waveOf.has(String(step.id)) ? metrics.waveOf.get(String(step.id)) + 1 : 1;
  const lines = [
    `${p.accentBold(`Step #${selectedIdx + 1}: ${stripTerminalControls(step.id)}`)}  ${st.color(`[${st.label.toUpperCase()}]`)}  ${p.muted(`Wave ${waveIdx} · ${step.kind || 'build'}`)}`,
    `${p.fg(clip(stripTerminalControls(step.title || ''), inner))}`,
    `${p.muted('Tool Hint:')} ${p.text(step.toolHint || '(auto)')}   ${p.muted('Attempts:')} ${p.text(String(step.attempts || 0))}   ${p.muted('Duration:')} ${p.text(`${Number(step.durationMs) || 0}ms`)}`,
    `${p.muted('Dependencies:')} ${p.text(deps.length ? deps.join(', ') : '(root node)')}   ${p.muted('Gates:')} ${p.text(Array.isArray(step.gates) && step.gates.length ? step.gates.join(', ') : 'none')}`,
  ];

  const treeNodes = [{
    id: String(step.id),
    label: `${step.id} (${st.label})`,
    status: normalizeStepStatus(step.status) === 'done' ? 'ok' : normalizeStepStatus(step.status) === 'active' ? 'run' : normalizeStepStatus(step.status) === 'failed' ? 'err' : 'pending',
  }];
  for (const depId of deps.slice(0, 3)) {
    const depStep = steps.find((x) => String(x.id) === String(depId));
    const dst = depStep ? normalizeStepStatus(depStep.status) : 'pending';
    treeNodes.push({
      id: `dep_${depId}`,
      parentId: String(step.id),
      label: `requires ${depId} (${dst})`,
      status: dst === 'done' ? 'ok' : dst === 'failed' ? 'err' : 'pending',
    });
  }
  const treeLines = renderDependencyTree(treeNodes, { width: Math.max(30, inner - 1) });
  for (const tl of treeLines.slice(0, 4)) lines.push(tl);

  if (step.error) {
    const wrappedErr = wrapAnsiParagraph(`Error: ${stripTerminalControls(step.error)}`, Math.max(24, inner - 2));
    wrappedErr.slice(0, 3).forEach((l) => lines.push(p.bad(l)));
  } else if (step.output != null) {
    const rawOut = typeof step.output === 'string' ? step.output : JSON.stringify(step.output);
    const wrappedOut = wrapAnsiParagraph(`Output: ${stripTerminalControls(rawOut)}`, Math.max(24, inner - 2));
    wrappedOut.slice(0, 3).forEach((l) => lines.push(p.ok(l)));
  }
  return { lines: lines.slice(0, maxRows), totalItems: lines.length, scrollStart: 0, visibleCount: maxRows };
}

/**
 * Render the interactive HHR-2 Multi-Agent Workflow & Orchestrator TUI cockpit.
 * Returns an array of framed terminal lines with `.regions`, `.width`, `.height`, `.metrics`, and `.tab`.
 * @param {object} [snapshot]
 * @param {object} [options]
 * @returns {string[]}
 */
function renderOrchestratorTui(snapshot = {}, options = {}) {
  const ascii = isAsciiMode();
  const p = makePainters(options);
  const g = getBoxGlyphs(ascii);

  const width = Math.max(48, Math.min(140, Math.floor(Number(options.width) || 96)));
  const height = Math.max(18, Math.min(46, Math.floor(Number(options.height) || 28)));
  const inner = width - 4;
  const activeTab = VALID_TABS.includes(String(options.tab || snapshot.tab || 'waves'))
    ? String(options.tab || snapshot.tab || 'waves')
    : 'waves';

  const steps = Array.isArray(snapshot.steps) ? snapshot.steps : [];
  const metrics = buildDagMetrics(steps);
  const sel = steps.length
    ? Math.max(0, Math.min(steps.length - 1, Math.floor(Number(options.selectedIndex ?? snapshot.selectedIndex) || 0)))
    : 0;

  const surfaceBg = typeof options.surfaceBg === 'string' ? options.surfaceBg : '';
  const { fillRow } = createSurfaceRowFormatter({
    inner,
    borderChar: g.v,
    borderPaint: p.border,
    surfaceBg,
    noColor: p.noColor,
    thumbPaint: p.accent,
  });

  const rows = [];
  const regions = [];
  const pushRow = (content, thumb = null) => {
    const rowIdx = rows.length;
    const normalized = p.noColor ? stripAnsi(String(content == null ? '' : content)) : content;
    rows.push(fillRow(normalized, null, thumb));
    return rowIdx;
  };

  const rawTitle = stripTerminalControls(snapshot.title || 'HHR-2 AI Workflow Orchestrator');
  const topTitle = ` HHR-2 ORCHESTRATOR ${g.dot} ${rawTitle} `;
  rows.push(renderModalTopBorder(width, { tl: g.tl, tr: g.tr, h: g.h }, topTitle, p.border, p.accentBold));

  // Status badge strip
  const statusBadges = [
    { label: snapshot.live ? 'LIVE-AI' : 'DRY-RUN', tone: snapshot.live ? 'warn' : 'accent' },
    { label: snapshot.paused ? 'PAUSED' : metrics.counts.active > 0 ? 'RUNNING' : metrics.counts.failed > 0 ? 'FAILED' : metrics.pct === 100 && metrics.counts.total > 0 ? 'COMPLETE' : 'READY', tone: metrics.counts.failed > 0 ? 'err' : metrics.pct === 100 && metrics.counts.total > 0 ? 'ok' : 'accent' },
    { label: `${metrics.waveCount} waves`, tone: 'info' },
    { label: `${snapshot.concurrency || 1} workers`, tone: 'muted' },
    { label: `${metrics.theoreticalSpeedup}x speedup`, tone: 'ok' },
  ];
  const badgeLines = renderStatusBadgeStrip(statusBadges, inner);
  for (const bl of badgeLines.slice(0, 1)) pushRow(clipPreserveSurface(bl, inner, surfaceBg));

  // Progress bar + latency sparkline
  const barW = Math.max(10, Math.min(26, Math.floor(inner * 0.28)));
  const progBar = formatProgressBar(metrics.pct, barW, metrics.counts.failed > 0, metrics.pct === 100 && metrics.counts.total > 0, Boolean(snapshot.paused));
  const spark = metrics.durations.length > 0 ? renderSparkline(metrics.durations.slice(-14), { width: Math.min(14, metrics.durations.length) }) : p.dim(g.dot.repeat(4));
  const critPathPreview = clip(metrics.criticalPathIds.join(` ${g.arrow} `), Math.max(12, inner - barW - 34));
  pushRow(`${progBar} ${p.fg(`${metrics.pct}%`)} ${p.muted(`(${metrics.finished}/${metrics.counts.total})`)}  ${p.accent(spark)}  ${p.warn(`${g.star}`)} ${p.muted(critPathPreview)}`);

  // Interactive View Tabs
  const tabsMeta = [
    { id: 'waves', label: '[1] DAG & Waves' },
    { id: 'lanes', label: '[2] Agent Lanes' },
    { id: 'inspect', label: '[3] Inspector' },
  ];
  const tabStr = tabsMeta.map((t) => (t.id === activeTab ? p.accentBold(t.label) : p.muted(t.label))).join('   ');
  const tabRow = pushRow(tabStr);
  let tabX = 2;
  for (const t of tabsMeta) {
    const tw = visibleWidth(t.label);
    regions.push({ kind: 'tab', tab: t.id, row: tabRow, x1: tabX, x2: tabX + tw - 1 });
    tabX += tw + 3;
  }
  pushRow(p.border(g.h.repeat(inner)));

  const hasToast = Boolean(snapshot.toast && String(snapshot.toast).trim());
  const chromeRows = rows.length + (hasToast ? 3 : 0) + 4;
  const bodyBudget = Math.max(4, height - chromeRows);

  let body;
  if (activeTab === 'lanes') {
    body = buildLanesBodyLines(snapshot, metrics, inner, bodyBudget, p, g);
  } else if (activeTab === 'inspect') {
    body = buildInspectBodyLines(steps, sel, metrics, inner, bodyBudget, p, g);
  } else {
    body = buildWavesBodyLines(steps, metrics, sel, inner, bodyBudget, p, g, rows.length);
  }

  const sb = computeScrollbarThumb(body.totalItems, body.visibleCount, body.scrollStart, bodyBudget);
  for (let i = 0; i < bodyBudget; i += 1) {
    const line = body.lines[i] || '';
    const thumbChar = sb.scrollable && i >= sb.thumbStart && i < sb.thumbStart + sb.thumbSize
      ? (ascii ? '#' : '┃')
      : null;
    pushRow(line, thumbChar);
  }

  if (body.stepRegions) {
    for (const sr of body.stepRegions) {
      regions.push({
        kind: 'step',
        index: sr.index,
        stepId: sr.stepId,
        row: sr.offsetY,
        x1: 2,
        x2: width - 3,
      });
    }
  }

  pushRow(p.border(g.h.repeat(inner)));

  if (hasToast) {
    const toastLines = renderToastBanner(String(snapshot.toast), {
      width: Math.max(24, inner),
      tone: snapshot.toastTone || 'info',
      dismissHint: '',
    });
    for (const tl of toastLines) {
      pushRow(clipPreserveSurface(tl, inner, surfaceBg));
    }
  }

  const actions = [
    { id: 'run', label: '[R] Run' },
    { id: 'pause', label: snapshot.paused ? '[P] Resume' : '[P] Pause' },
    { id: 'skip', label: '[S] Skip' },
    { id: 'preset', label: '[G] Preset' },
    { id: 'export', label: '[E] Export' },
    { id: 'tab', label: '[Tab] View' },
    { id: 'quit', label: '[Q] Quit' },
  ];
  // Wrap actions across lines so narrow terminals keep clickable coordinates exact
  const actionRows = [];
  let curLine = [];
  let curW = 0;
  for (const act of actions) {
    const aw = visibleWidth(act.label);
    const delta = curLine.length > 0 ? aw + 2 : aw;
    if (curLine.length > 0 && curW + delta > inner) {
      actionRows.push(curLine);
      curLine = [act];
      curW = aw;
    } else {
      curLine.push(act);
      curW += delta;
    }
  }
  if (curLine.length > 0) actionRows.push(curLine);
  for (const rParts of actionRows) {
    const rIdx = pushRow(rParts.map((a) => p.accent(a.label)).join('  '));
    let ax = 2;
    for (const a of rParts) {
      const aw = visibleWidth(a.label);
      regions.push({ kind: 'action', action: a.id, row: rIdx, x1: ax, x2: ax + aw - 1 });
      ax += aw + 2;
    }
  }

  rows.push(p.border(`${g.bl}${g.h.repeat(Math.max(2, width - 2))}${g.br}`));
  rows.regions = regions;
  rows.width = width;
  rows.height = rows.length;
  rows.metrics = metrics;
  rows.tab = activeTab;
  return rows;
}

function escScriptJson(val) {
  return JSON.stringify(val)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function escHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Build a self-contained HTML5/SVG workflow & multi-agent orchestration cockpit for WebKitGTK6 or standalone export.
 * @param {object} [initialState]
 * @returns {string}
 */
function buildOrchestratorGuiHtml(initialState = {}) {
  const boot = {
    title: String(initialState.title || 'HHR-2 Workflow & Agent Orchestrator'),
    goal: String(initialState.goal || ''),
    preset: String(initialState.preset || 'auto'),
    compose: String(initialState.compose || ''),
    concurrency: Math.max(1, Math.min(8, Number(initialState.concurrency) || 2)),
    live: Boolean(initialState.live),
    presets: Array.isArray(initialState.presets) && initialState.presets.length ? initialState.presets : ['auto', 'feature', 'bugfix', 'refactor', 'review', 'security-audit', 'perf-profile'],
    steps: Array.isArray(initialState.steps) ? initialState.steps : [],
    waves: Array.isArray(initialState.waves) ? initialState.waves : [],
    criticalPathIds: Array.isArray(initialState.criticalPathIds) ? initialState.criticalPathIds : [],
    events: Array.isArray(initialState.events) ? initialState.events : [],
    standalone: Boolean(initialState.standalone),
  };

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escHtml(boot.title)}</title>
  <style>
    :root {
      --bg: #0b0e14; --surface: #121722; --panel: #171d2b; --border: rgba(148,163,184,.18);
      --fg: #eef2f9; --muted: #8b96ab; --cyan: #22d3ee; --violet: #a78bfa;
      --ok: #34d399; --warn: #fbbf24; --bad: #f87171;
      --sans: Inter, ui-sans-serif, system-ui, -apple-system, sans-serif;
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    * { box-sizing: border-box; }
    body { margin: 0; background: radial-gradient(920px 440px at 14% -5%, rgba(34,211,238,.09), transparent 60%), radial-gradient(820px 380px at 88% 0%, rgba(167,139,250,.09), transparent 60%), var(--bg); color: var(--fg); font-family: var(--sans); }
    .shell { display: grid; grid-template-rows: auto auto 1fr auto; min-height: 100vh; gap: 12px; padding: 14px 18px; max-width: 1460px; margin: 0 auto; }
    .topbar, .controls, .card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; }
    .topbar { display: flex; align-items: center; justify-content: space-between; padding: 12px 16px; gap: 12px; flex-wrap: wrap; }
    .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 15px; }
    .pill { font: 11px/1.2 var(--mono); padding: 4px 9px; border-radius: 999px; border: 1px solid var(--border); background: var(--panel); color: var(--muted); }
    .pill.cyan { color: var(--cyan); border-color: rgba(34,211,238,.35); }
    .pill.ok { color: var(--ok); border-color: rgba(52,211,153,.35); }
    .controls { display: flex; flex-wrap: wrap; gap: 8px; padding: 10px 12px; align-items: center; }
    input, select { background: var(--panel); color: var(--fg); border: 1px solid var(--border); border-radius: 8px; padding: 7px 10px; font: 12.5px var(--sans); }
    input.goal { flex: 1 1 280px; }
    button { border: 1px solid var(--border); background: var(--panel); color: var(--fg); border-radius: 8px; padding: 7px 12px; font: 600 12px var(--sans); cursor: pointer; }
    button.primary { background: rgba(34,211,238,.16); border-color: rgba(34,211,238,.45); color: var(--cyan); }
    button.warn { background: rgba(251,191,36,.14); border-color: rgba(251,191,36,.4); color: var(--warn); }
    button:hover { filter: brightness(1.12); }
    .grid { display: grid; grid-template-columns: 1.7fr 1fr; gap: 12px; min-height: 440px; }
    @media (max-width: 920px) { .grid { grid-template-columns: 1fr; } }
    .card { padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; overflow: hidden; }
    .card h3 { margin: 0; font: 600 12px var(--mono); letter-spacing: .05em; text-transform: uppercase; color: var(--muted); display: flex; justify-content: space-between; }
    .dag-wrap { position: relative; overflow-x: auto; padding: 10px 4px; flex: 1; }
    svg.dag-lines { position: absolute; inset: 0; pointer-events: none; width: 100%; height: 100%; }
    .waves-row { position: relative; display: flex; gap: 26px; align-items: flex-start; min-height: 300px; z-index: 1; }
    .wave-col { min-width: 210px; display: flex; flex-direction: column; gap: 10px; }
    .wave-hdr { font: 600 11px var(--mono); color: var(--cyan); padding-bottom: 4px; border-bottom: 1px dashed var(--border); }
    .node { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 9px 11px; cursor: pointer; transition: transform .12s, border-color .12s; }
    .node:hover { transform: translateY(-1px); border-color: rgba(34,211,238,.5); }
    .node.selected { outline: 2px solid var(--cyan); }
    .node.crit { box-shadow: inset 3px 0 0 var(--warn); }
    .node.done { border-color: rgba(52,211,153,.5); }
    .node.active { border-color: rgba(34,211,238,.7); box-shadow: 0 0 14px rgba(34,211,238,.18); }
    .node.failed { border-color: rgba(248,113,113,.65); }
    .node-top { display: flex; justify-content: space-between; font: 600 11px var(--mono); color: var(--muted); margin-bottom: 4px; }
    .node-title { font-size: 12.5px; line-height: 1.35; color: var(--fg); }
    .side-stack { display: flex; flex-direction: column; gap: 12px; }
    pre { margin: 0; background: var(--panel); border: 1px solid var(--border); border-radius: 8px; padding: 9px 10px; font: 11.5px/1.45 var(--mono); color: #cbd5e1; white-space: pre-wrap; max-height: 190px; overflow: auto; }
    .events-list { font: 11.5px/1.45 var(--mono); max-height: 165px; overflow: auto; display: flex; flex-direction: column; gap: 4px; }
    .ev-row { padding: 4px 7px; border-radius: 6px; background: var(--panel); color: var(--muted); }
    .statusbar { display: flex; justify-content: space-between; padding: 8px 12px; font: 11.5px var(--mono); color: var(--muted); }
  </style>
</head>
<body>
  <div class="shell">
    <div class="topbar">
      <div class="brand">
        <span style="color:var(--cyan)">⟐ HHR-2</span>
        <span>AI Workflow &amp; Multi-Agent Orchestrator</span>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap" id="kpiPills"></div>
    </div>
    <div class="controls">
      <select id="presetSel" aria-label="Preset"></select>
      <input id="composeIn" style="width:170px" placeholder="Compose: feature,review" />
      <input id="goalIn" class="goal" placeholder="Describe workflow goal..." />
      <label class="pill">Workers <select id="workersSel" style="border:none;padding:0 4px;margin-left:4px"><option>1</option><option selected>2</option><option>4</option><option>6</option><option>8</option></select></label>
      <button id="planBtn">Plan DAG</button>
      <button id="dryBtn" class="primary">Dry Run</button>
      <button id="liveBtn" class="warn">Live Run</button>
      <button id="mermaidBtn">Mermaid</button>
    </div>
    <div class="grid">
      <div class="card">
        <h3><span>Topological Execution Waves</span><span id="critLabel"></span></h3>
        <div class="dag-wrap" id="dagWrap">
          <svg class="dag-lines" id="dagSvg"></svg>
          <div class="waves-row" id="wavesRow"></div>
        </div>
      </div>
      <div class="side-stack">
        <div class="card">
          <h3><span>Step &amp; Mermaid Inspector</span><span id="selStatus"></span></h3>
          <pre id="inspectorPre">Click any node in the wave DAG to inspect dependencies, gates, receipts, and output.</pre>
        </div>
        <div class="card">
          <h3><span>Orchestrator Event Trace</span><span id="evCount">0 events</span></h3>
          <div class="events-list" id="eventsList"></div>
        </div>
      </div>
    </div>
    <div class="topbar statusbar">
      <span id="footerStatus">Ready.</span>
      <span id="bridgeMode">${boot.standalone ? 'Standalone HTML Report' : 'WebKitGTK6 Bridge Ready'}</span>
    </div>
  </div>
  <script>
  (() => {
    const boot = ${escScriptJson(boot)};
    const $ = (id) => document.getElementById(id);
    const state = {
      goal: boot.goal,
      preset: boot.preset,
      compose: boot.compose,
      concurrency: boot.concurrency,
      steps: boot.steps || [],
      waves: boot.waves || [],
      criticalPathIds: boot.criticalPathIds || [],
      events: boot.events || [],
      selectedId: (boot.steps && boot.steps[0] && boot.steps[0].id) || null,
      showMermaid: false,
    };

    function postBridge(op, payload = {}) {
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.hhrBridge) {
        window.webkit.messageHandlers.hhrBridge.postMessage(JSON.stringify({ op, ...payload }));
        return true;
      }
      return false;
    }

    function esc(v) {
      return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    function renderKpis() {
      const done = state.steps.filter((s) => s.status === 'done').length;
      const total = state.steps.length;
      const wavesCount = state.waves.length || (total ? 1 : 0);
      const speed = wavesCount ? (total / wavesCount).toFixed(2) : '1.00';
      $('kpiPills').innerHTML = [
        ['Waves: ' + wavesCount, 'cyan'],
        ['Steps: ' + done + '/' + total, done === total && total > 0 ? 'ok' : ''],
        ['Workers: ' + state.concurrency, ''],
        ['Speedup: ' + speed + 'x', 'cyan'],
      ].map(([t, cls]) => '<span class="pill ' + cls + '">' + esc(t) + '</span>').join('');
      $('critLabel').textContent = state.criticalPathIds.length ? ('Critical: ' + state.criticalPathIds.join(' -> ')) : '';
    }

    function drawEdges() {
      const wrap = $('dagWrap');
      const svg = $('dagSvg');
      const wRect = wrap.getBoundingClientRect();
      svg.setAttribute('viewBox', '0 0 ' + Math.max(100, wrap.scrollWidth) + ' ' + Math.max(100, wrap.scrollHeight));
      const crit = new Set(state.criticalPathIds || []);
      let paths = '';
      for (const s of state.steps) {
        const toEl = document.querySelector('[data-step-id="' + CSS.escape(String(s.id)) + '"]');
        if (!toEl) continue;
        const tR = toEl.getBoundingClientRect();
        const x2 = tR.left - wRect.left + wrap.scrollLeft;
        const y2 = tR.top - wRect.top + tR.height / 2;
        for (const dep of (s.deps || [])) {
          const fromEl = document.querySelector('[data-step-id="' + CSS.escape(String(dep)) + '"]');
          if (!fromEl) continue;
          const fR = fromEl.getBoundingClientRect();
          const x1 = fR.right - wRect.left + wrap.scrollLeft;
          const y1 = fR.top - wRect.top + fR.height / 2;
          const dx = Math.max(24, (x2 - x1) * 0.5);
          const isCrit = crit.has(dep) && crit.has(s.id);
          paths += '<path d="M ' + x1 + ' ' + y1 + ' C ' + (x1 + dx) + ' ' + y1 + ', ' + (x2 - dx) + ' ' + y2 + ', ' + x2 + ' ' + y2 + '" fill="none" stroke="' + (isCrit ? '#22d3ee' : 'rgba(148,163,184,.35)') + '" stroke-width="' + (isCrit ? 2.2 : 1.4) + '" />';
        }
      }
      svg.innerHTML = paths;
    }

    function renderWaves() {
      const row = $('wavesRow');
      row.innerHTML = '';
      const waves = (state.waves && state.waves.length) ? state.waves : (state.steps.length ? [state.steps] : []);
      const crit = new Set(state.criticalPathIds || []);
      waves.forEach((wave, wIdx) => {
        const col = document.createElement('div');
        col.className = 'wave-col';
        const hdr = document.createElement('div');
        hdr.className = 'wave-hdr';
        hdr.textContent = 'WAVE ' + (wIdx + 1) + ' (' + wave.length + ')';
        col.appendChild(hdr);
        wave.forEach((raw) => {
          const s = state.steps.find((x) => x.id === (raw.id || raw)) || raw;
          const box = document.createElement('div');
          const st = String(s.status || 'pending');
          box.className = 'node ' + st + (crit.has(s.id) ? ' crit' : '') + (s.id === state.selectedId ? ' selected' : '');
          box.setAttribute('data-step-id', String(s.id));
          box.innerHTML = '<div class="node-top"><span>' + esc(s.id) + '</span><span>' + esc(st.toUpperCase()) + (s.durationMs ? ' · ' + s.durationMs + 'ms' : '') + '</span></div><div class="node-title">' + esc(s.title || s.id) + '</div>';
          box.onclick = () => { state.selectedId = s.id; state.showMermaid = false; renderAll(); };
          col.appendChild(box);
        });
        row.appendChild(col);
      });
      requestAnimationFrame(drawEdges);
    }

    function toMermaid() {
      const out = ['flowchart LR'];
      state.waves.forEach((w, i) => {
        out.push('  subgraph W' + (i + 1) + '["Wave ' + (i + 1) + '"]');
        w.forEach((s) => out.push('    ' + String(s.id).replace(/[^A-Za-z0-9_]/g, '_') + '["' + String(s.title || s.id).replace(/"/g, "'") + '"]'));
        out.push('  end');
      });
      state.steps.forEach((s) => (s.deps || []).forEach((d) => out.push('  ' + String(d).replace(/[^A-Za-z0-9_]/g, '_') + ' --> ' + String(s.id).replace(/[^A-Za-z0-9_]/g, '_'))));
      return out.join('\\n');
    }

    function renderInspector() {
      if (state.showMermaid) {
        $('selStatus').textContent = 'Mermaid Flowchart';
        $('inspectorPre').textContent = toMermaid();
        return;
      }
      const s = state.steps.find((x) => x.id === state.selectedId) || state.steps[0];
      if (!s) {
        $('selStatus').textContent = 'Empty';
        $('inspectorPre').textContent = 'Select a preset or click Plan DAG.';
        return;
      }
      $('selStatus').textContent = String(s.status || 'pending').toUpperCase();
      $('inspectorPre').textContent = JSON.stringify({
        id: s.id,
        title: s.title,
        kind: s.kind,
        toolHint: s.toolHint,
        deps: s.deps,
        gates: s.gates,
        durationMs: s.durationMs,
        error: s.error,
        output: s.output,
      }, null, 2);
    }

    function renderEvents() {
      const list = $('eventsList');
      $('evCount').textContent = state.events.length + ' events';
      list.innerHTML = '';
      state.events.slice(-24).forEach((ev) => {
        const div = document.createElement('div');
        div.className = 'ev-row';
        div.textContent = '[' + (ev.type || 'ev') + '] ' + (ev.stepId || '') + (ev.durationMs ? ' (' + ev.durationMs + 'ms)' : '') + (ev.error ? ' — ' + ev.error : '');
        list.appendChild(div);
      });
    }

    function renderAll() {
      renderKpis();
      renderWaves();
      renderInspector();
      renderEvents();
    }

    boot.presets.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p;
      opt.textContent = p;
      if (p === state.preset) opt.selected = true;
      $('presetSel').appendChild(opt);
    });
    $('composeIn').value = state.compose;
    $('goalIn').value = state.goal;
    $('workersSel').value = String(state.concurrency);

    const gatherPayload = (live) => ({
      preset: $('presetSel').value,
      compose: $('composeIn').value.trim(),
      goal: $('goalIn').value.trim(),
      concurrency: Number($('workersSel').value) || 2,
      live: Boolean(live),
    });

    $('planBtn').onclick = () => postBridge('hhr2_plan', gatherPayload(false));
    $('dryBtn').onclick = () => postBridge('hhr2_run', gatherPayload(false));
    $('liveBtn').onclick = () => postBridge('hhr2_run', gatherPayload(true));
    $('mermaidBtn').onclick = () => { state.showMermaid = !state.showMermaid; renderInspector(); };

    window.__hhr2Receive = (msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.steps) state.steps = msg.steps;
      if (msg.waves) state.waves = msg.waves;
      if (msg.criticalPathIds) state.criticalPathIds = msg.criticalPathIds;
      if (msg.concurrency) state.concurrency = msg.concurrency;
      if (msg.event) state.events.push(msg.event);
      if (Array.isArray(msg.events)) state.events = msg.events;
      if (msg.statusText) $('footerStatus').textContent = msg.statusText;
      renderAll();
    };

    renderAll();
    window.addEventListener('resize', drawEdges);
    postBridge('hhr2_ready', gatherPayload(boot.live));
  })();
  </script>
</body>
</html>`;
}

module.exports = {
  VALID_TABS,
  buildDagMetrics,
  exportWorkflowMermaid,
  renderOrchestratorTui,
  buildOrchestratorGuiHtml,
};
