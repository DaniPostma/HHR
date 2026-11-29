'use strict';

const gateway = require('../gateway');
let settingsModule = null;
try { settingsModule = require('../settings'); } catch (_) { settingsModule = null; }

const { compileZoneFragments } = require('./compiler');

const SPEC_TIMEOUT_MS = 6500;
const REFINE_TIMEOUT_MS = 5500;

function resolveModelConfig(options = {}) {
  let saved = {};
  if (settingsModule && typeof settingsModule.readSettings === 'function') {
    try { saved = settingsModule.readSettings() || {}; } catch (_) {}
  }
  const explicitModel = String(options.model || '').trim();
  const provider = String(options.provider || saved.provider || '').trim() || null;
  let model = explicitModel || String(saved.model || gateway.DEFAULT_MODEL || '').trim() || gateway.DEFAULT_MODEL;
  if (!explicitModel && (!provider || provider === 'kilocode') && /(?:recursive\/flint|reasoner|thinking)/i.test(model)) {
    model = 'kilo-auto/free';
  }
  return { model, provider };
}

function parseJsonLoose(raw) {
  const txt = String(raw || '').trim();
  if (!txt) return null;
  const cleaned = txt.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch (_) {}
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(cleaned.slice(start, end + 1));
    } catch (_) {}
  }
  return null;
}

function buildFallbackForgeSpec(prompt, theme = 'dark') {
  const p = String(prompt || '').trim();
  const lower = p.toLowerCase();
  const safeTheme = theme === 'light' ? 'light' : 'dark';
  const isInfra = /\b(linux|server|docker|container|cpu|telemetry|cluster|k8s|kubernetes|systemd|node|infra|host)\b/.test(lower);

  if (isInfra) {
    return {
      app: {
        title: 'NodePulse · Server & Container Telemetry',
        subtitle: 'Kernel metrics, Docker daemon health & cgroup IO',
        category: 'Infrastructure',
        accentColor: safeTheme === 'light' ? '#0284c7' : '#38bdf8',
        theme: safeTheme,
      },
      nav: [
        { id: 'overview', label: 'Cluster Overview', icon: 'overview' },
        { id: 'containers', label: 'Docker Containers', icon: 'server' },
        { id: 'metrics', label: 'Kernel Telemetry', icon: 'activity' },
        { id: 'logs', label: 'Systemd Journal', icon: 'terminal' },
      ],
      kpis: [
        { label: 'Host CPU Load', value: '38.4%', delta: '+2.1%', trend: 'up', sparkline: [29, 31, 35, 34, 39, 37, 38.4] },
        { label: 'Memory Allocated', value: '46.2 GB', delta: '-1.4%', trend: 'down', sparkline: [49, 48.5, 48, 47.2, 46.8, 46.4, 46.2] },
        { label: 'Running Containers', value: '24 / 24', delta: 'healthy', trend: 'flat', sparkline: [22, 23, 24, 24, 24, 24, 24] },
        { label: 'P99 Disk / Net IO', value: '1.84 ms', delta: '-0.3ms', trend: 'up', sparkline: [2.4, 2.3, 2.1, 2.0, 1.9, 1.88, 1.84] },
      ],
      primaryVisual: {
        type: 'line_chart',
        title: 'CPU Utilization & Container Network Throughput',
        subtitle: '60-second rolling aggregate across host cgroups',
        series: [
          { name: 'CPU %', data: [28, 34, 31, 42, 46, 39, 36, 44, 41, 38, 35, 38] },
          { name: 'Mem %', data: [68, 69, 69, 71, 72, 70, 70, 71, 72, 71, 72, 72] },
          { name: 'Net MB/s', data: [14, 18, 22, 30, 27, 25, 21, 29, 24, 19, 23, 26] },
        ],
      },
      table: {
        title: 'Active Docker Containers & Systemd Units',
        columns: ['Container', 'Image', 'Status', 'CPU', 'Memory', 'Uptime'],
        rows: [
          ['edge-traefik', 'traefik:v3.2', 'healthy', '4.2%', '148 MB', '14d 06h'],
          ['api-gateway', 'node:22-alpine', 'running', '12.8%', '612 MB', '9d 18h'],
          ['pg-primary', 'postgres:17', 'healthy', '9.4%', '3.8 GB', '21d 02h'],
          ['redis-cache', 'redis:7.4-alpine', 'running', '1.9%', '284 MB', '21d 02h'],
          ['vector-ingest', 'timberio/vector', 'warn', '18.6%', '890 MB', '3d 11h'],
          ['worker-pool-1', 'python:3.13-slim', 'running', '6.1%', '420 MB', '6d 04h'],
        ],
        filterable: true,
      },
      actions: [
        { id: 'live_poll', label: 'Live Telemetry Stream', kind: 'toggle', value: true, feedback: '1s kernel metric stream' },
        { id: 'prune_dangling', label: 'Auto-Prune Dangling Images', kind: 'toggle', value: false, feedback: 'Docker disk reclaim policy' },
        { id: 'sample_rate', label: 'Polling Interval', kind: 'select', value: '1s', options: ['1s', '5s', '15s', '60s'], feedback: 'Collector interval updated' },
        { id: 'snapshot_diag', label: 'Capture Cgroup Snapshot', kind: 'button', feedback: 'Captured cgroup v2 telemetry snapshot -> /var/log/hhr-forge' },
      ],
      commandPalette: [
        { label: 'Focus Container Table Filter', shortcut: 'F', actionType: 'focus_search' },
        { label: 'Toggle Light / Dark Surface', shortcut: 'T', actionType: 'toggle_theme' },
        { label: 'Switch to Docker Containers View', shortcut: '2', actionType: 'switch_tab', target: 'containers' },
        { label: 'Switch to Kernel Telemetry View', shortcut: '3', actionType: 'switch_tab', target: 'metrics' },
        { label: 'Reset All Table Filters', shortcut: 'R', actionType: 'reset_filters' },
      ],
    };
  }

  return {
    app: {
      title: p ? `Forge · ${p.slice(0, 44)}` : 'HHR Forge Workspace',
      subtitle: 'Material 3 deterministic live workspace',
      category: 'Application',
      accentColor: safeTheme === 'light' ? '#0284c7' : '#38bdf8',
      theme: safeTheme,
    },
    nav: [
      { id: 'overview', label: 'Overview', icon: 'overview' },
      { id: 'streams', label: 'Streams', icon: 'activity' },
      { id: 'nodes', label: 'Nodes', icon: 'server' },
      { id: 'settings', label: 'Settings', icon: 'settings' },
    ],
    kpis: [
      { label: 'Throughput', value: '14,820/s', delta: '+12.4%', trend: 'up', sparkline: [10, 11.4, 11.9, 12.8, 13.5, 14.1, 14.8] },
      { label: 'P95 Latency', value: '18.2 ms', delta: '-4.1%', trend: 'up', sparkline: [24, 22.5, 21, 20.1, 19.4, 18.8, 18.2] },
      { label: 'Success Rate', value: '99.94%', delta: '+0.03%', trend: 'flat', sparkline: [99.8, 99.85, 99.9, 99.91, 99.93, 99.94, 99.94] },
      { label: 'Active Workers', value: '16', delta: 'nominal', trend: 'flat', sparkline: [12, 14, 16, 16, 16, 16, 16] },
    ],
    primaryVisual: {
      type: 'line_chart',
      title: 'Execution Latency & Request Velocity',
      subtitle: 'Real-time rolling sample series',
      series: [
        { name: 'Throughput', data: [48, 52, 61, 59, 68, 74, 72, 81, 86, 84, 92, 95] },
        { name: 'Latency ms', data: [28, 26, 24, 25, 22, 20, 21, 19, 18, 18, 17, 18] },
      ],
    },
    table: {
      title: 'Active Components & Pipelines',
      columns: ['Service', 'Region', 'Status', 'Latency', 'Traffic'],
      rows: [
        ['ingest-edge', 'eu-west-1', 'healthy', '12 ms', '4.2k req/s'],
        ['planner-core', 'eu-west-1', 'running', '18 ms', '3.1k req/s'],
        ['cache-mesh', 'eu-central', 'healthy', '2 ms', '8.9k req/s'],
        ['audit-worker', 'us-east-1', 'warn', '41 ms', '620 req/s'],
        ['export-sink', 'eu-west-1', 'running', '9 ms', '1.4k req/s'],
      ],
      filterable: true,
    },
    actions: [
      { id: 'autoscaling', label: 'Adaptive Concurrency', kind: 'toggle', value: true, feedback: 'Adaptive scaling updated' },
      { id: 'window', label: 'Window Granularity', kind: 'select', value: '5m', options: ['1m', '5m', '15m', '1h'], feedback: 'Sample window changed' },
      { id: 'verify_now', label: 'Run Integrity Verification', kind: 'button', feedback: 'Zero-overflow layout & contract check passed' },
    ],
    commandPalette: [
      { label: 'Search Table Records', shortcut: 'F', actionType: 'focus_search' },
      { label: 'Switch Theme (Dark / Light)', shortcut: 'T', actionType: 'toggle_theme' },
      { label: 'Jump to Streams Tab', shortcut: '2', actionType: 'switch_tab', target: 'streams' },
      { label: 'Jump to Nodes Tab', shortcut: '3', actionType: 'switch_tab', target: 'nodes' },
      { label: 'Clear Search Filter', shortcut: 'R', actionType: 'reset_filters' },
    ],
  };
}

function normalizeForgeSpec(raw, prompt, forcedTheme = null) {
  const theme = forcedTheme === 'light' || forcedTheme === 'dark'
    ? forcedTheme
    : (raw && raw.app && raw.app.theme === 'light' ? 'light' : 'dark');
  const fb = buildFallbackForgeSpec(prompt, theme);
  if (!raw || typeof raw !== 'object') return fb;

  const rawApp = raw.app && typeof raw.app === 'object' ? raw.app : {};
  const app = {
    title: String(rawApp.title || fb.app.title).trim().slice(0, 64),
    subtitle: String(rawApp.subtitle || fb.app.subtitle).trim().slice(0, 110),
    category: String(rawApp.category || fb.app.category).trim().slice(0, 28),
    accentColor: /^#[0-9a-f]{3,8}$/i.test(rawApp.accentColor || '') ? rawApp.accentColor : fb.app.accentColor,
    theme,
  };

  const nav = Array.isArray(raw.nav) && raw.nav.length >= 2
    ? raw.nav.slice(0, 5).map((n, i) => ({
      id: String((n && n.id) || `tab_${i}`).trim().slice(0, 24),
      label: String((n && n.label) || `View ${i + 1}`).trim().slice(0, 26),
      icon: String((n && n.icon) || 'overview').trim().slice(0, 20),
    }))
    : fb.nav;

  const kpis = Array.isArray(raw.kpis) && raw.kpis.length >= 2
    ? raw.kpis.slice(0, 4).map((k, i) => {
      const fallbackKpi = fb.kpis[i % fb.kpis.length];
      const spark = Array.isArray(k && k.sparkline) && k.sparkline.length >= 2
        ? k.sparkline.slice(0, 12).map((x) => (Number.isFinite(Number(x)) ? Number(x) : 0))
        : fallbackKpi.sparkline;
      return {
        label: String((k && k.label) || fallbackKpi.label).trim().slice(0, 32),
        value: String((k && k.value) || fallbackKpi.value).trim().slice(0, 24),
        delta: String((k && k.delta) || fallbackKpi.delta).trim().slice(0, 18),
        trend: ['up', 'down', 'flat'].includes(k && k.trend) ? k.trend : 'up',
        sparkline: spark,
      };
    })
    : fb.kpis;

  const validTypes = new Set(['line_chart', 'bar_chart', 'topology', 'code_diff', 'kanban']);
  const rawVis = raw.primaryVisual && typeof raw.primaryVisual === 'object' ? raw.primaryVisual : {};
  const primaryVisual = {
    type: validTypes.has(rawVis.type) ? rawVis.type : fb.primaryVisual.type,
    title: String(rawVis.title || fb.primaryVisual.title).trim().slice(0, 64),
    subtitle: String(rawVis.subtitle || fb.primaryVisual.subtitle).trim().slice(0, 90),
    series: Array.isArray(rawVis.series) && rawVis.series.length
      ? rawVis.series.slice(0, 3).map((s, idx) => ({
        name: String((s && s.name) || `Series ${idx + 1}`).trim().slice(0, 28),
        data: Array.isArray(s && s.data) && s.data.length >= 2
          ? s.data.slice(0, 16).map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0))
          : fb.primaryVisual.series[0].data,
      }))
      : fb.primaryVisual.series,
  };

  const rawTbl = raw.table && typeof raw.table === 'object' ? raw.table : {};
  const cols = Array.isArray(rawTbl.columns) && rawTbl.columns.length >= 2
    ? rawTbl.columns.slice(0, 7).map((c) => String(c || '').trim().slice(0, 24) || 'Col')
    : fb.table.columns;
  const rows = Array.isArray(rawTbl.rows) && rawTbl.rows.length
    ? rawTbl.rows.slice(0, 12).map((r) => cols.map((_, cIdx) => String(Array.isArray(r) && r[cIdx] != null ? r[cIdx] : '—').slice(0, 48)))
    : fb.table.rows;

  const actions = Array.isArray(raw.actions) && raw.actions.length
    ? raw.actions.slice(0, 4).map((a, idx) => ({
      id: String((a && a.id) || `act_${idx}`).replace(/[^a-z0-9_]/gi, '_'),
      label: String((a && a.label) || `Action ${idx + 1}`).trim().slice(0, 40),
      kind: ['toggle', 'select', 'button'].includes(a && a.kind) ? a.kind : 'button',
      value: a && a.value !== undefined ? a.value : true,
      options: Array.isArray(a && a.options) ? a.options.slice(0, 5).map((o) => String(o)) : undefined,
      feedback: String((a && a.feedback) || `${(a && a.label) || 'Control'} updated`).slice(0, 90),
    }))
    : fb.actions;

  const commandPalette = Array.isArray(raw.commandPalette) && raw.commandPalette.length
    ? raw.commandPalette.slice(0, 6).map((c) => ({
      label: String((c && c.label) || 'Run Action').trim().slice(0, 48),
      shortcut: String((c && c.shortcut) || '↵').trim().slice(0, 8),
      actionType: String((c && c.actionType) || 'notify').trim().slice(0, 24),
      target: String((c && c.target) || '').trim().slice(0, 24),
    }))
    : fb.commandPalette;

  return {
    app,
    nav,
    kpis,
    primaryVisual,
    table: {
      title: String(rawTbl.title || fb.table.title).trim().slice(0, 64),
      columns: cols,
      rows,
      filterable: true,
    },
    actions,
    commandPalette,
  };
}

function withTimeout(promise, ms, onTimeout) {
  let timer = null;
  const timeoutPromise = new Promise((resolve) => {
    timer = setTimeout(() => {
      try { if (typeof onTimeout === 'function') onTimeout(); } catch (_) {}
      resolve({ __timedOut: true });
    }, ms);
  });
  return Promise.race([
    Promise.resolve(promise).finally(() => { if (timer) clearTimeout(timer); }),
    timeoutPromise,
  ]);
}

function sleep(ms, signal) {
  if (!(ms > 0)) return Promise.resolve();
  return new Promise((resolve) => {
    let t = null;
    const done = () => {
      if (t) clearTimeout(t);
      if (signal) signal.removeEventListener('abort', done);
      resolve();
    };
    t = setTimeout(done, ms);
    if (signal) signal.addEventListener('abort', done, { once: true });
  });
}

async function generateForgeSpec({ prompt, theme = 'dark', model, provider, signal, timeoutMs = SPEC_TIMEOUT_MS }) {
  const cfg = resolveModelConfig({ model, provider });
  const ctrl = new AbortController();
  const onParentAbort = () => ctrl.abort();
  if (signal) signal.addEventListener('abort', onParentAbort, { once: true });

  const specPrompt = [
    `Produce a compact Material 3 JSON UI specification for app: "${String(prompt || '').trim()}"`,
    `Theme preference: "${theme}". Output STRICT JSON ONLY (zero markdown fences, zero prose):`,
    `{`,
    `  "app": {"title":"string","subtitle":"string","category":"string","accentColor":"#38bdf8","theme":"${theme}"},`,
    `  "nav": [{"id":"overview","label":"string","icon":"overview|activity|server|layers|terminal|settings"}],`,
    `  "kpis": [{"label":"string","value":"string","delta":"string","trend":"up|down|flat","sparkline":[n,n,n,n,n,n]}],`,
    `  "primaryVisual": {"type":"line_chart|bar_chart|topology|code_diff|kanban","title":"string","subtitle":"string","series":[{"name":"string","data":[8-12 numbers]}]},`,
    `  "table": {"title":"string","columns":["c1","c2","c3","c4"],"rows":[["v1","healthy|running|warn|err","..."]],"filterable":true},`,
    `  "actions": [{"id":"a1","label":"string","kind":"toggle|select|button","value":true,"options":["1s","5s"],"feedback":"string"}],`,
    `  "commandPalette": [{"label":"string","shortcut":"K","actionType":"focus_search|toggle_theme|switch_tab|reset_filters","target":"optional_nav_id"}]`,
    `}`,
    `Keep 3-4 nav items, 4 realistic kpis, 5-6 table rows, 3 actions, 5 commandPalette items. Compact JSON (~450 tokens).`,
  ].join('\n');

  try {
    const res = await withTimeout(
      gateway.ask({
        model: cfg.model,
        provider: cfg.provider,
        thinkingLevel: 'fast',
        signal: ctrl.signal,
        prompt: specPrompt,
      }),
      timeoutMs,
      () => ctrl.abort(),
    );
    if (!res || res.__timedOut || res.error || !res.text) {
      return { spec: buildFallbackForgeSpec(prompt, theme), usedFallback: true };
    }
    const parsed = parseJsonLoose(res.text);
    return {
      spec: normalizeForgeSpec(parsed, prompt, theme),
      usedFallback: !parsed,
    };
  } catch (_) {
    return { spec: buildFallbackForgeSpec(prompt, theme), usedFallback: true };
  } finally {
    if (signal) signal.removeEventListener('abort', onParentAbort);
  }
}

function applyDeterministicRefineFallback(currentSpec, instruction) {
  const next = JSON.parse(JSON.stringify(currentSpec));
  const low = String(instruction || '').toLowerCase();
  if (/\blight\b/.test(low)) next.app.theme = 'light';
  else if (/\bdark\b/.test(low)) next.app.theme = 'dark';
  if (/\b(bar|histogram)\b/.test(low)) next.primaryVisual.type = 'bar_chart';
  else if (/\b(topology|graph|map)\b/.test(low)) next.primaryVisual.type = 'topology';
  else if (/\bkanban|board\b/.test(low)) next.primaryVisual.type = 'kanban';
  else if (/\bdiff|code\b/.test(low)) next.primaryVisual.type = 'code_diff';
  else if (/\bline|area\b/.test(low)) next.primaryVisual.type = 'line_chart';
  return next;
}

async function refineForgeSpec({ prompt, instruction, currentSpec, model, provider, signal, timeoutMs = REFINE_TIMEOUT_MS }) {
  const cfg = resolveModelConfig({ model, provider });
  const ctrl = new AbortController();
  const onParentAbort = () => ctrl.abort();
  if (signal) signal.addEventListener('abort', onParentAbort, { once: true });

  const refinePrompt = [
    `Apply this delta change to the existing JSON UI spec and return ONLY the updated complete JSON object (no markdown fences):`,
    `Original app: "${prompt}"`,
    `Requested refinement: "${instruction}"`,
    `Current JSON:`,
    JSON.stringify(currentSpec),
  ].join('\n');

  try {
    const res = await withTimeout(
      gateway.ask({
        model: cfg.model,
        provider: cfg.provider,
        thinkingLevel: 'fast',
        signal: ctrl.signal,
        prompt: refinePrompt,
      }),
      timeoutMs,
      () => ctrl.abort(),
    );
    if (!res || res.__timedOut || res.error || !res.text) {
      return { spec: applyDeterministicRefineFallback(currentSpec, instruction), usedFallback: true };
    }
    const parsed = parseJsonLoose(res.text);
    if (!parsed) {
      return { spec: applyDeterministicRefineFallback(currentSpec, instruction), usedFallback: true };
    }
    const explicitTheme = (parsed.app && (parsed.app.theme === 'light' || parsed.app.theme === 'dark'))
      ? parsed.app.theme
      : null;
    return {
      spec: normalizeForgeSpec(parsed, prompt, explicitTheme),
      usedFallback: false,
    };
  } catch (_) {
    return { spec: applyDeterministicRefineFallback(currentSpec, instruction), usedFallback: true };
  } finally {
    if (signal) signal.removeEventListener('abort', onParentAbort);
  }
}

async function runForgeAssembly({
  prompt,
  theme = 'dark',
  model,
  provider,
  signal,
  specTimeoutMs = SPEC_TIMEOUT_MS,
  stageStepMs = 950,
  onEvent,
} = {}) {
  const t0 = Date.now();
  const emit = (ev) => {
    if (typeof onEvent === 'function') onEvent(ev);
  };

  // Stage 1: Spatial blueprint active while 1 fast AI call runs
  emit({
    type: 'stage',
    stage: 1,
    label: 'Stage 1/4 · Generating JSON UI Blueprint…',
    zoneSel: '#forge-blueprint-banner',
    reticleLabel: 'Spec · Architectural Grid',
  });

  const { spec, usedFallback } = await generateForgeSpec({
    prompt,
    theme,
    model,
    provider,
    signal,
    timeoutMs: specTimeoutMs,
  });

  if (signal && signal.aborted) {
    return { ok: false, canceled: true, elapsedMs: Date.now() - t0 };
  }

  emit({ type: 'spec', spec, usedFallback });

  // Stage 2: Deterministic component-by-component hydration
  const compiled = compileZoneFragments(spec);
  const steps = [
    { zoneId: 'forge-topbar', html: compiled.topbar, reticleLabel: 'Compiler · Topbar', label: 'Stage 2/4 · Compiling Topbar & Navigation…' },
    { zoneId: 'forge-kpis', html: compiled.kpis, reticleLabel: 'Compiler · KPI Strip', label: 'Stage 2/4 · Hydrating KPI Sparklines…' },
    { zoneId: 'forge-visual', html: compiled.visual, reticleLabel: 'Compiler · SVG Telemetry', label: 'Stage 2/4 · Rendering SVG Visualization…' },
    { zoneId: 'forge-table', html: compiled.table, reticleLabel: 'Compiler · Data Grid', label: 'Stage 2/4 · Mounting Sortable Data Grid…' },
    { zoneId: 'forge-actions', html: compiled.actions, reticleLabel: 'Compiler · Controls', label: 'Stage 2/4 · Wiring Controls & Runtime…' },
    { zoneId: 'forge-palette-mount', html: compiled.palette, reticleLabel: 'Compiler · Cmd+K', label: 'Stage 2/4 · Registering ⌘K Palette…', runtimeCode: compiled.runtimeScript },
  ];

  for (let i = 0; i < steps.length; i += 1) {
    if (signal && signal.aborted) return { ok: false, canceled: true, elapsedMs: Date.now() - t0 };
    const step = steps[i];
    emit({ type: 'stage', stage: 2, label: step.label });
    emit({
      type: 'mount_zone',
      zoneId: step.zoneId,
      html: step.html,
      reticleLabel: step.reticleLabel,
      runtimeCode: step.runtimeCode || '',
    });
    if (stageStepMs > 0 && i < steps.length - 1) {
      await sleep(stageStepMs, signal);
    }
  }

  // Stage 3: Deterministic DOM & Contrast Audit
  emit({
    type: 'stage',
    stage: 3,
    label: 'Stage 3/4 · DOM & Contrast Audit…',
  });
  emit({ type: 'audit' });
  if (stageStepMs > 0) await sleep(Math.min(1100, stageStepMs + 150), signal);

  // Stage 4: Interactive unlock
  const elapsedMs = Date.now() - t0;
  emit({ type: 'complete', spec, elapsedMs, usedFallback });

  return {
    ok: true,
    spec,
    usedFallback,
    elapsedMs,
  };
}

module.exports = {
  buildFallbackForgeSpec,
  normalizeForgeSpec,
  generateForgeSpec,
  refineForgeSpec,
  runForgeAssembly,
};
