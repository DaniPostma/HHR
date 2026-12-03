'use strict';

// devtools & live telemetry inspector overlay — tracks frame times, tool latencies, memory, and event streams
// touch the ANSI compositing math carefully or it leaks background colors into the chat transcript
const os = require('node:os');
const { fit, clip, visibleWidth } = require('../ansi');
const {
  paintAnsi,
  clampFinite,
  computeNumericStats,
  renderSparkline,
  renderHeatmapGrid,
  renderLatencyFlameRow,
  renderKvGridBox,
  renderStatusBadgeStrip,
  renderProgressRingAscii,
  renderBrailleWaveform,
  isNoColor,
  isAsciiMode,
  renderModalTopBorder,
  createSurfaceRowFormatter,
  computeScrollbarThumb,
} = require('./rich-widgets');

// tab definitions for the devtools overlay (1..4 or Left/Right/Tab)
const DEVTOOLS_TABS = [
  { id: 'overview', label: '1:Overview' },
  { id: 'tools', label: '2:Tools' },
  { id: 'events', label: '3:Events' },
  { id: 'memory', label: '4:Runtime' },
];

// box drawing helper respecting HHR_ASCII=1 so ssh/dumb terminals don't render mojibake
function boxChars() {
  return isAsciiMode()
    ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|', fill: '#', empty: '-' }
    : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│', fill: '█', empty: '░' };
}

// original framed table renderer — DO NOT BREAK ITS SIGNATURE for existing DAG/table callers
function renderFramedTable(title, headers, rows, width = 76) {
  const b = boxChars();
  const w = clampFinite(width, 32, 140, 76);
  const inner = w - 4;
  const cols = Math.max(1, Array.isArray(headers) ? headers.length : 1);
  const colWidth = Math.max(6, Math.floor((inner - (cols - 1) * 2) / cols));
  const safeHeaders = Array.isArray(headers) && headers.length ? headers : ['Item'];

  const formatRow = (cells) => {
    const formatted = [];
    for (let idx = 0; idx < safeHeaders.length; idx += 1) {
      const raw = cells && cells[idx] != null ? String(cells[idx]) : '';
      formatted.push(fit(clip(raw, colWidth), colWidth));
    }
    return `${b.v} ${fit(formatted.join('  '), inner)} ${b.v}`;
  };

  const titleLabel = clip(String(title || 'TABLE'), Math.max(8, inner - 4));
  const topFill = Math.max(2, w - visibleWidth(titleLabel) - 5);
  const out = [`${b.tl}${b.h} ${titleLabel} ${b.h.repeat(topFill)}${b.tr}`];
  out.push(formatRow(safeHeaders));
  out.push(`${b.v} ${b.h.repeat(inner)} ${b.v}`);
  const list = Array.isArray(rows) ? rows : [];
  if (list.length === 0) {
    out.push(`${b.v} ${fit('(none)', inner)} ${b.v}`);
  } else {
    for (let i = 0; i < list.length; i += 1) out.push(formatRow(list[i]));
  }
  out.push(`${b.bl}${b.h.repeat(Math.max(2, w - 2))}${b.br}`);
  return out;
}

// original horizontal gauge bar — kept backwards-compatible with existing tests
function renderMetricGauge(value, max = 100, barWidth = 20) {
  const b = boxChars();
  const safeMax = Math.max(1, Number(max) || 100);
  const clamped = Math.max(0, Math.min(safeMax, Number(value) || 0));
  const w = Math.max(6, Math.floor(Number(barWidth) || 20));
  const filled = Math.round((clamped / safeMax) * w);
  return `${b.fill.repeat(filled)}${b.empty.repeat(Math.max(0, w - filled))} ${clamped}/${safeMax}`;
}

// original DAG wave plan card — kept intact so workflow/planner callers never break
function renderWavePlanCard(wavePlan, title = 'DAG Execution Waves', width = 76) {
  const waves = wavePlan && Array.isArray(wavePlan.waves) ? wavePlan.waves : [];
  const crit = new Set((wavePlan && wavePlan.criticalPathIds) || []);
  const rows = [];
  for (let idx = 0; idx < waves.length; idx += 1) {
    const wave = Array.isArray(waves[idx]) ? waves[idx] : [];
    const names = wave.map((s) => `${crit.has(s.id) ? '*' : ''}${s.id}`).join(', ');
    rows.push([`Wave ${idx + 1}`, `${wave.length} parallel`, names]);
  }
  return renderFramedTable(title, ['Stage', 'Concurrency', 'Steps (* critical path)'], rows, width);
}

// allocates a bounded ring-buffer telemetry store so long sessions never leak unbounded RAM
function createTelemetryStore(options = {}) {
  const maxEvents = clampFinite(options && options.maxEvents, 32, 2000, 300);
  const maxSamples = clampFinite(options && options.maxSamples, 16, 512, 120);
  return {
    startedAt: Date.now(),
    maxEvents,
    maxSamples,
    frameTimesMs: [],
    tokenRates: [],
    heapSamplesMb: [],
    events: [],
    toolStats: Object.create(null),
    counters: {
      renders: 0,
      toolCalls: 0,
      toolErrors: 0,
      keystrokes: 0,
      overlaysOpened: 0,
      warnings: 0,
    },
    lastRenderAt: 0,
    activeTab: 'overview',
    eventFilter: '',
    scrollOffset: 0,
  };
}

// pushes a value onto a bounded ring array without allocating a brand new array every tick
function pushBoundedSample(arr, val, cap) {
  if (!Array.isArray(arr)) return;
  const n = Number(val);
  arr.push(Number.isFinite(n) ? n : 0);
  if (arr.length > cap) {
    arr.splice(0, arr.length - cap);
  }
}

// records a structured runtime event into the devtools ring buffer
function recordTelemetryEvent(store, kind, message, meta = {}) {
  if (!store || !Array.isArray(store.events)) return null;
  const entry = {
    id: `${Date.now().toString(36)}-${Math.floor(Math.random() * 0xffff).toString(16)}`,
    ts: Date.now(),
    kind: String(kind || 'info').toLowerCase(),
    message: String(message || '').replace(/\s+/g, ' ').trim(),
    durationMs: meta && Number.isFinite(Number(meta.durationMs)) ? Number(meta.durationMs) : null,
    detail: meta && meta.detail ? String(meta.detail) : '',
  };
  store.events.push(entry);
  if (store.events.length > (store.maxEvents || 300)) {
    store.events.splice(0, store.events.length - (store.maxEvents || 300));
  }
  if (!meta || !meta.skipErrorCounter) {
    if (entry.kind === 'error' || entry.kind === 'err') store.counters.toolErrors += 1;
  }
  if (entry.kind === 'warn' || entry.kind === 'warning') store.counters.warnings += 1;
  return entry;
}

// records frame render duration and samples heap usage every few frames
function recordRenderFrameTiming(store, durationMs) {
  if (!store) return;
  const ms = Math.max(0.05, Number(durationMs) || 0.5);
  store.counters.renders += 1;
  store.lastRenderAt = Date.now();
  pushBoundedSample(store.frameTimesMs, Math.round(ms * 100) / 100, store.maxSamples || 120);
  // sample heap every 4th render so process.memoryUsage() overhead stays negligible
  if (store.counters.renders % 4 === 0) {
    try {
      const mem = process.memoryUsage();
      const heapMb = Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10;
      pushBoundedSample(store.heapSamplesMb, heapMb, store.maxSamples || 120);
    } catch (_) {
      // ignore if restricted runtime blocks memoryUsage
    }
  }
}

// records tool execution timing + error rate per tool name for the Tools flame tab
function recordToolExecution(store, toolName, durationMs, ok = true) {
  if (!store) return;
  const name = String(toolName || 'unknown');
  const ms = Math.max(0, Number(durationMs) || 0);
  store.counters.toolCalls += 1;
  if (!ok) store.counters.toolErrors += 1;
  if (!store.toolStats[name]) {
    store.toolStats[name] = {
      name,
      calls: 0,
      errors: 0,
      totalMs: 0,
      maxMs: 0,
      lastMs: 0,
      samples: [],
    };
  }
  const st = store.toolStats[name];
  st.calls += 1;
  if (!ok) st.errors += 1;
  st.totalMs += ms;
  st.lastMs = ms;
  if (ms > st.maxMs) st.maxMs = ms;
  pushBoundedSample(st.samples, ms, 40);
  recordTelemetryEvent(store, ok ? 'tool' : 'error', `${name} ${ok ? 'completed' : 'failed'} in ${Math.round(ms)}ms`, { durationMs: ms, skipErrorCounter: true });
}

// computes sorted tool latency breakdown for flame bars
function computeToolBreakdown(store) {
  if (!store || !store.toolStats) return { totalMs: 0, rows: [] };
  const keys = Object.keys(store.toolStats);
  let totalMs = 0;
  const rows = [];
  for (let i = 0; i < keys.length; i += 1) {
    const st = store.toolStats[keys[i]];
    if (!st) continue;
    totalMs += st.totalMs;
    const avgMs = st.calls > 0 ? st.totalMs / st.calls : 0;
    rows.push({
      name: st.name,
      calls: st.calls,
      errors: st.errors,
      totalMs: st.totalMs,
      avgMs,
      maxMs: st.maxMs,
      lastMs: st.lastMs,
      samples: st.samples,
    });
  }
  rows.sort((a, b) => b.totalMs - a.totalMs);
  return { totalMs: Math.max(1, totalMs), rows };
}

// gathers safe process & OS telemetry without throwing in sandboxed environments
function inspectProcessMemory() {
  let mem = { rss: 0, heapTotal: 0, heapUsed: 0, external: 0, arrayBuffers: 0 };
  try {
    mem = process.memoryUsage();
  } catch (_) {
    // fallback zeros if process.memoryUsage is unavailable
  }
  const toMb = (bytes) => `${(Number(bytes || 0) / (1024 * 1024)).toFixed(1)} MB`;
  let load = [0, 0, 0];
  try {
    load = os.loadavg();
  } catch (_) {
    // ignore on platforms without loadavg
  }
  return {
    rssMb: toMb(mem.rss),
    heapUsedMb: toMb(mem.heapUsed),
    heapTotalMb: toMb(mem.heapTotal),
    externalMb: toMb(mem.external),
    heapRatio: mem.heapTotal > 0 ? mem.heapUsed / mem.heapTotal : 0,
    uptimeSec: Math.floor(process.uptime()),
    nodeVersion: process.version,
    platform: `${process.platform}/${process.arch}`,
    loadAvg: load.map((n) => Number(n).toFixed(2)).join(' '),
    cpus: (() => { try { return os.cpus().length; } catch (_) { return 0; } })(),
  };
}

// filters telemetry events newest-first by substring query across kind + message
function filterDevtoolsEvents(store, query = '') {
  const list = store && Array.isArray(store.events) ? store.events : [];
  const q = String(query || '').trim().toLowerCase();
  const out = [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const ev = list[i];
    if (!ev) continue;
    if (!q || ev.kind.includes(q) || ev.message.toLowerCase().includes(q) || ev.detail.toLowerCase().includes(q)) {
      out.push(ev);
    }
  }
  return out;
}

// formats HH:MM:SS timestamp for compact event log rows
function formatClockTime(ts) {
  const d = new Date(Number(ts) || Date.now());
  const pad2 = (n) => String(n).padStart(2, '0');
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

// renders Overview tab: KPI grid + frame time sparkline + subsystem activity heatmap
function renderOverviewTab(store, innerW, runtimeInfo = {}) {
  const frameStats = computeNumericStats(store.frameTimesMs);
  const mem = inspectProcessMemory();
  const estFps = frameStats.avg > 0 ? Math.min(240, Math.round(1000 / frameStats.avg)) : 60;
  // pull live workflow-guard 200 req/h stats when available
  const guard = global.__hhrSessionGuard || null;
  let rateVal = '0/200 req/h';
  let savedVal = '0 coalesced · 0 cached';
  if (guard) {
    try {
      const wg = require('../workflow-guard');
      const st = wg.getRateBudgetStatus(guard);
      rateVal = `${st.used}/${st.cap} req/h (${st.burnPerMin}/m)`;
      savedVal = `${st.coalescedSaved} chained · ${st.cacheHits} cached · ~${st.tokensSavedEst || 0} tok`;
    } catch (_) {}
  }
  const skillRt = global.__hhrSkillRuntime || null;
  let skillsVal = '0/2 active';
  if (skillRt && typeof skillRt.getStats === 'function') {
    try {
      const sk = skillRt.getStats();
      const names = sk.activeNames && sk.activeNames.length ? sk.activeNames.join(',') : 'none';
      skillsVal = `${sk.activeCount}/2 (${names}) · +${sk.loads}/-${sk.unloads} (~${sk.tokensReclaimed} tok)`;
    } catch (_) {}
  }
  const pairs = [
    { key: 'Renders', value: String(store.counters.renders), tone: 'ok' },
    { key: 'Frame p95', value: `${frameStats.p95.toFixed(1)}ms (~${estFps}fps)`, tone: frameStats.p95 > 32 ? 'warn' : 'ok' },
    { key: 'Req Budget', value: rateVal, tone: 'accent' },
    { key: 'Calls Saved', value: savedVal, tone: 'ok' },
    { key: 'Skills', value: skillsVal, tone: 'accent' },
    { key: 'Tool Calls', value: `${store.counters.toolCalls} (${store.counters.toolErrors} err)`, tone: store.counters.toolErrors > 0 ? 'err' : 'ok' },
    { key: 'Heap Used', value: `${mem.heapUsedMb} / ${mem.heapTotalMb}`, tone: mem.heapRatio > 0.85 ? 'warn' : 'ok' },
    { key: 'Model', value: String(runtimeInfo.model || 'default'), tone: 'accent' },
    { key: 'Session', value: String(runtimeInfo.sessionTitle || 'main'), tone: 'normal' },
  ];
  const lines = [];
  lines.push(...renderKvGridBox('Runtime Telemetry', pairs, { width: innerW, columns: innerW >= 68 ? 2 : 1 }));
  const sparkW = Math.max(8, innerW - 24);
  const frameSpark = renderSparkline(store.frameTimesMs, { width: sparkW, colorize: true }) || paintAnsi('\x1b[2m', '\x1b[22m', '(warming up)');
  const heapSpark = renderSparkline(store.heapSamplesMb, { width: sparkW, colorize: true }) || paintAnsi('\x1b[2m', '\x1b[22m', '(sampling)');
  lines.push(`  ${paintAnsi('\x1b[38;5;75m', '\x1b[39m', 'Frame ms ')} ${frameSpark} ${paintAnsi('\x1b[2m', '\x1b[22m', `p50:${frameStats.p50.toFixed(1)}`)}`);
  lines.push(`  ${paintAnsi('\x1b[38;5;141m', '\x1b[39m', 'Heap MB  ')} ${heapSpark} ${paintAnsi('\x1b[2m', '\x1b[22m', mem.heapUsedMb)}`);
  // build 2-lane heatmap comparing frame spikes vs heap pressure
  const heatRows = [
    { label: 'Render ms', values: store.frameTimesMs.slice(-24) },
    { label: 'Heap MB', values: store.heapSamplesMb.slice(-24) },
  ];
  lines.push(...renderHeatmapGrid('Thermal Activity (recent samples)', heatRows, { width: innerW, labelWidth: 12 }));
  return lines;
}

// renders Tools tab: latency flame rows + per-tool error/call summary
function renderToolsTab(store, innerW) {
  const breakdown = computeToolBreakdown(store);
  const lines = [];
  lines.push(paintAnsi('\x1b[1;38;5;255m', '\x1b[22;39m', `Tool Latency Flame Breakdown (${breakdown.rows.length} tools, ${store.counters.toolCalls} calls)`));
  if (breakdown.rows.length === 0) {
    lines.push(paintAnsi('\x1b[2m', '\x1b[22m', '  No tool calls recorded in this session yet.'));
    lines.push(paintAnsi('\x1b[2m', '\x1b[22m', '  Run any prompt or slash command to populate live tool timings.'));
    return lines;
  }
  const limit = Math.min(8, breakdown.rows.length);
  for (let i = 0; i < limit; i += 1) {
    const r = breakdown.rows[i];
    const lbl = `${r.name}(${r.calls})`;
    lines.push('  ' + renderLatencyFlameRow(lbl, r.totalMs, breakdown.totalMs, { width: innerW - 2, labelWidth: 18 }));
  }
  const tableRows = [];
  for (let i = 0; i < Math.min(5, breakdown.rows.length); i += 1) {
    const r = breakdown.rows[i];
    tableRows.push([r.name, String(r.calls), `${Math.round(r.avgMs)}ms`, `${Math.round(r.maxMs)}ms`, String(r.errors)]);
  }
  lines.push(...renderFramedTable('Top Tools', ['Tool', 'Calls', 'Avg', 'Max', 'Err'], tableRows, innerW));
  return lines;
}

// renders Events tab: scrollable, filterable live event stream
function renderEventsTab(store, innerW, maxRows, filterQuery) {
  const filtered = filterDevtoolsEvents(store, filterQuery);
  const lines = [];
  const cap = Math.max(4, maxRows - 2);
  const offset = clampFinite(store.scrollOffset, 0, Math.max(0, filtered.length - cap), 0);
  const slice = filtered.slice(offset, offset + cap);
  const ascii = isAsciiMode();
  const sep = ascii ? '|' : '·';
  const rangeTag = filtered.length > cap ? `${offset + 1}-${offset + slice.length}/${filtered.length}` : `${filtered.length}`;
  const headerTxt = filterQuery
    ? `Event Stream (${rangeTag} matching "${filterQuery}")`
    : `Event Stream (${rangeTag} events ${sep} newest first)`;
  lines.push(paintAnsi('\x1b[1;38;5;255m', '\x1b[22;39m', clip(headerTxt, innerW)));
  if (filtered.length === 0) {
    lines.push(paintAnsi('\x1b[2m', '\x1b[22m', '  (no matching events recorded)'));
    return lines;
  }
  for (let i = 0; i < slice.length; i += 1) {
    const ev = slice[i];
    const ts = paintAnsi('\x1b[38;5;242m', '\x1b[39m', formatClockTime(ev.ts));
    const tone = ev.kind === 'error' || ev.kind === 'err'
      ? '\x1b[38;5;196m'
      : ev.kind === 'warn'
        ? '\x1b[38;5;214m'
        : ev.kind === 'tool'
          ? '\x1b[38;5;114m'
          : '\x1b[38;5;75m';
    const kindBadge = paintAnsi(tone, '\x1b[39m', fit(ev.kind.toUpperCase(), 6));
    const msgBudget = Math.max(12, innerW - 18);
    const msg = clip(ev.message, msgBudget);
    lines.push(`  ${ts} ${kindBadge} ${msg}`);
  }
  return lines;
}

// renders Runtime tab: node process, heap gauge, braille waveform, and module diagnostics
function renderMemoryTab(store, innerW, runtimeInfo = {}) {
  const mem = inspectProcessMemory();
  const lines = [];
  const heapRing = renderProgressRingAscii(mem.heapRatio, `Heap saturation (${mem.heapUsedMb} / ${mem.heapTotalMb})`);
  lines.push(`  ${heapRing}`);
  lines.push(`  ${paintAnsi('\x1b[38;5;245m', '\x1b[39m', 'Gauge:')} ${renderMetricGauge(Math.round(mem.heapRatio * 100), 100, Math.min(34, innerW - 20))}`);
  const waveW = Math.max(16, innerW - 24);
  const wave = renderBrailleWaveform(store.frameTimesMs, store.heapSamplesMb, waveW);
  lines.push(`  ${paintAnsi('\x1b[38;5;141m', '\x1b[39m', 'Dual Wave:')} ${wave}`);
  const kvPairs = [
    { key: 'Node', value: mem.nodeVersion, tone: 'ok' },
    { key: 'Platform', value: mem.platform, tone: 'normal' },
    { key: 'RSS', value: mem.rssMb, tone: 'normal' },
    { key: 'External', value: mem.externalMb, tone: 'normal' },
    { key: 'Load Avg', value: mem.loadAvg, tone: 'normal' },
    { key: 'Uptime', value: `${mem.uptimeSec}s (${mem.cpus} cpu)`, tone: 'ok' },
    { key: 'Provider', value: String(runtimeInfo.provider || 'unknown'), tone: 'accent' },
    { key: 'Keystrokes', value: String(store.counters.keystrokes), tone: 'normal' },
  ];
  lines.push(...renderKvGridBox('Process & Environment', kvPairs, { width: innerW, columns: innerW >= 68 ? 2 : 1 }));
  return lines;
}

// exports a plain JSON-safe snapshot object for debugging or clipboard copy
function exportDevtoolsSnapshot(store, runtimeInfo = {}) {
  return {
    capturedAt: new Date().toISOString(),
    uptimeMs: Date.now() - (store && store.startedAt ? store.startedAt : Date.now()),
    counters: store ? { ...store.counters } : {},
    frameStats: computeNumericStats(store ? store.frameTimesMs : []),
    memory: inspectProcessMemory(),
    tools: computeToolBreakdown(store).rows,
    recentEvents: filterDevtoolsEvents(store, '').slice(0, 30),
    runtime: runtimeInfo,
  };
}

// renders the full centered DevTools floating overlay with tab strip, mouse regions, and active panel
function renderDevtoolsOverlay(termW, termH, state = {}) {
  const w = clampFinite(termW, 48, 240, 88);
  const h = clampFinite(termH, 18, 120, 28);
  const boxW = Math.min(96, Math.max(48, w - 6));
  const inner = boxW - 4;
  const b = boxChars();
  const ascii = isAsciiMode();
  const noColor = isNoColor();
  const store = state.store || createTelemetryStore();
  const activeTab = DEVTOOLS_TABS.some((t) => t.id === state.tab) ? state.tab : (store.activeTab || 'overview');
  const query = String(state.query || '');
  const runtimeInfo = state.runtime || {};

  const border = (s) => paintAnsi('\x1b[38;5;78m', '\x1b[39m', s);
  const { wrapBg: bgWrap, fillRow } = createSurfaceRowFormatter({
    inner,
    borderChar: b.v,
    borderPaint: border,
    surfaceBg: '\x1b[48;5;234m',
    noColor,
  });

  const sep = ascii ? '|' : '·';
  const title = ` HHR DevTools ${sep} ${activeTab.toUpperCase()} `;
  const tabBadges = DEVTOOLS_TABS.map((t) => ({
    label: t.label,
    tone: t.id === activeTab ? 'ok' : 'muted',
  }));
  const tabStripRows = renderStatusBadgeStrip(tabBadges, inner);
  const rule = paintAnsi('\x1b[38;5;239m', '\x1b[39m', b.h.repeat(inner));

  const lines = [
    bgWrap(renderModalTopBorder(boxW, b, title, border, (t) => paintAnsi('\x1b[1;38;5;255m', '\x1b[22;39m', t))),
  ];
  const tabStartRowOffset = lines.length;
  for (let r = 0; r < tabStripRows.length; r += 1) {
    lines.push(fillRow(tabStripRows[r]));
  }
  lines.push(fillRow(rule));

  const bodyBudget = Math.max(6, h - 9 - tabStripRows.length);
  let bodyLines = [];
  let eventThumb = { scrollable: false, thumbStart: 0, thumbSize: 0 };
  if (activeTab === 'overview') {
    bodyLines = renderOverviewTab(store, inner, runtimeInfo);
  } else if (activeTab === 'tools') {
    bodyLines = renderToolsTab(store, inner);
  } else if (activeTab === 'events') {
    bodyLines = renderEventsTab(store, inner, bodyBudget, query);
    const filteredEvents = filterDevtoolsEvents(store, query);
    const evCap = Math.max(4, bodyBudget - 2);
    const evOffset = clampFinite(store.scrollOffset, 0, Math.max(0, filteredEvents.length - evCap), 0);
    const evShown = Math.max(0, bodyLines.length - 1);
    eventThumb = computeScrollbarThumb(filteredEvents.length, evCap, evOffset, Math.max(1, Math.min(evShown, bodyBudget - 1)));
  } else {
    bodyLines = renderMemoryTab(store, inner, runtimeInfo);
  }

  // clip body lines so the overlay never overflows short terminal heights
  const clippedBody = bodyLines.slice(0, bodyBudget);
  const thumbChar = ascii ? '#' : '┃';
  for (let i = 0; i < clippedBody.length; i += 1) {
    const evRow = i - 1;
    const inThumb = activeTab === 'events' && eventThumb.scrollable && evRow >= eventThumb.thumbStart && evRow < eventThumb.thumbStart + eventThumb.thumbSize;
    lines.push(fillRow(clippedBody[i], null, inThumb ? thumbChar : null));
  }
  while (lines.length < Math.min(h - 4, 14)) {
    lines.push(fillRow(''));
  }

  lines.push(fillRow(rule));
  const arrows = ascii ? '^/v' : '↑/↓';
  const footer = activeTab === 'events'
    ? `1-4/Tab switch ${sep} Type to filter events ${sep} ${arrows} scroll ${sep} Esc close`
    : `1-4/Tab switch ${sep} r refresh ${sep} c clear events ${sep} Esc close`;
  lines.push(fillRow(paintAnsi('\x1b[2m', '\x1b[22m', footer)));
  lines.push(bgWrap(border(`${b.bl}${b.h.repeat(Math.max(1, boxW - 2))}${b.br}`)));

  const startY = Math.max(1, Math.min(Math.max(1, h - lines.length - 1), Math.floor((h - lines.length) / 2)));
  const startX = Math.max(0, Math.floor((w - boxW) / 2));

  // compute exact clickable tab hit regions matching renderStatusBadgeStrip wrap & pill widths
  const regions = [];
  const stripMaxW = clampFinite(inner, 24, 140, 76);
  let rowIdx = 0;
  let curLineCols = 0;
  for (let i = 0; i < DEVTOOLS_TABS.length; i += 1) {
    const t = DEVTOOLS_TABS[i];
    const pillW = Math.min(stripMaxW, t.label.length + 2);
    const nextCols = curLineCols > 0 ? curLineCols + 1 + pillW : pillW;
    if (nextCols > stripMaxW && curLineCols > 0) {
      rowIdx += 1;
      curLineCols = 0;
    }
    const x1 = startX + 3 + (curLineCols > 0 ? curLineCols + 1 : 0);
    const x2 = x1 + pillW - 1;
    regions.push({
      tab: t.id,
      y: startY + tabStartRowOffset + rowIdx + 1,
      x1,
      x2,
    });
    curLineCols = curLineCols > 0 ? curLineCols + 1 + pillW : pillW;
  }

  return {
    startX,
    startY,
    width: boxW,
    lines,
    regions,
    activeTab,
    tabs: DEVTOOLS_TABS,
  };
}

module.exports = {
  DEVTOOLS_TABS,
  renderFramedTable,
  renderMetricGauge,
  renderWavePlanCard,
  createTelemetryStore,
  recordTelemetryEvent,
  recordRenderFrameTiming,
  recordToolExecution,
  computeToolBreakdown,
  inspectProcessMemory,
  filterDevtoolsEvents,
  exportDevtoolsSnapshot,
  renderDevtoolsOverlay,
};
