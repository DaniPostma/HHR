'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { exportWorkflowMarkdown } = require('../workflows/checkpoint-manager');
const { formatSpecMermaid } = require('./spec-compiler');

function safeRunId(runId) {
  const clean = String(runId || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 80);
  return clean || `hhr2_${Date.now().toString(36)}`;
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_) {}
    throw err;
  }
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (_) {
    return null;
  }
}

function resolveRunsRoot(options = {}) {
  if (options.storeDir) return path.resolve(String(options.storeDir));
  const cwd = path.resolve(options.cwd || process.cwd());
  return path.join(cwd, '.hhr', 'hhr2-runs');
}

function reconcileInterruptedState(state) {
  if (!state || typeof state !== 'object') return state;
  const clone = JSON.parse(JSON.stringify(state));
  let reconciledCount = 0;
  if (clone.graph && Array.isArray(clone.graph.tasks)) {
    for (const task of clone.graph.tasks) {
      if (task && task.status === 'running') {
        task.status = 'pending';
        task.error = null;
        reconciledCount += 1;
      }
    }
  }
  if (clone.status === 'running') {
    clone.status = clone.pausedAtNode ? 'paused' : 'interrupted';
  }
  clone.reconciledCount = reconciledCount;
  return clone;
}

function summarizeRunManifest(state) {
  const tasks = state && state.graph && Array.isArray(state.graph.tasks)
    ? state.graph.tasks
    : (Array.isArray(state && state.steps) ? state.steps : []);
  let done = 0;
  let failed = 0;
  let pending = 0;
  let running = 0;
  for (const t of tasks) {
    if (!t) continue;
    if (t.status === 'done') done += 1;
    else if (t.status === 'failed' || t.status === 'blocked') failed += 1;
    else if (t.status === 'running') running += 1;
    else pending += 1;
  }
  return {
    id: safeRunId(state && state.id),
    title: String((state && state.title) || 'HHR-2 Workflow'),
    goal: String((state && state.goal) || ''),
    preset: String((state && state.preset) || 'auto'),
    status: String((state && state.status) || 'created'),
    pausedAtNode: state && state.pausedAtNode ? String(state.pausedAtNode) : null,
    cwd: state && state.cwd ? String(state.cwd) : process.cwd(),
    done,
    failed,
    pending,
    running,
    total: tasks.length,
    metrics: state && state.metrics ? state.metrics : {},
    createdAt: Number((state && state.createdAt) || Date.now()),
    updatedAt: Number((state && state.updatedAt) || Date.now()),
  };
}

function createCheckpointStore(options = {}) {
  const runsRoot = resolveRunsRoot(options);
  const runId = safeRunId(options.runId);
  const runDir = path.join(runsRoot, runId);
  const statePath = path.join(runDir, 'state.json');
  const manifestPath = path.join(runDir, 'manifest.json');
  const eventsPath = path.join(runDir, 'events.jsonl');

  function ensureDir() {
    fs.mkdirSync(runDir, { recursive: true });
  }

  function appendEvent(event) {
    ensureDir();
    const record = {
      ts: Date.now(),
      runId,
      ...(event && typeof event === 'object' ? event : { type: 'log', message: String(event) }),
    };
    fs.appendFileSync(eventsPath, `${JSON.stringify(record)}\n`, 'utf8');
    return record;
  }

  function saveState(state) {
    const now = Date.now();
    const payload = {
      ...(state && typeof state === 'object' ? state : {}),
      id: runId,
      createdAt: Number((state && state.createdAt) || now),
      updatedAt: now,
    };
    writeJsonAtomic(statePath, payload);
    writeJsonAtomic(manifestPath, summarizeRunManifest(payload));
    return payload;
  }

  function readEvents(limit = 200) {
    if (!fs.existsSync(eventsPath)) return [];
    const raw = fs.readFileSync(eventsPath, 'utf8').split(/\r?\n/).filter(Boolean);
    const slice = limit > 0 ? raw.slice(-limit) : raw;
    const out = [];
    for (const line of slice) {
      try { out.push(JSON.parse(line)); } catch (_) {}
    }
    return out;
  }

  function loadState(reconcile = true) {
    const raw = readJsonSafe(statePath);
    if (!raw) return null;
    return reconcile ? reconcileInterruptedState(raw) : raw;
  }

  return {
    runId,
    runDir,
    runsRoot,
    statePath,
    manifestPath,
    eventsPath,
    appendEvent,
    saveState,
    readEvents,
    loadState,
  };
}

function loadRun(runId, options = {}) {
  const store = createCheckpointStore({ ...options, runId });
  const state = store.loadState(options.reconcile !== false);
  if (!state) return null;
  const events = store.readEvents(options.eventLimit || 250);
  return { store, state, events };
}

function listRuns(options = {}) {
  const runsRoot = resolveRunsRoot(options);
  if (!fs.existsSync(runsRoot)) return [];
  const limit = Math.max(1, Math.min(200, Number(options.limit) || 25));
  let entries = [];
  try {
    entries = fs.readdirSync(runsRoot, { withFileTypes: true });
  } catch (_) {
    return [];
  }

  const manifests = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(runsRoot, entry.name);
    const manifest = readJsonSafe(path.join(dir, 'manifest.json'));
    if (manifest) {
      manifests.push(manifest);
      continue;
    }
    const state = readJsonSafe(path.join(dir, 'state.json'));
    if (state) manifests.push(summarizeRunManifest(state));
  }

  manifests.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
  return manifests.slice(0, limit);
}

function exportRunMarkdown(state) {
  if (!state || typeof state !== 'object') return '# HHR-2 Run Report\n\n(No state available.)\n';
  const tasks = (state.graph && Array.isArray(state.graph.tasks) ? state.graph.tasks : state.steps) || [];
  const stepMetaById = new Map((Array.isArray(state.steps) ? state.steps : []).map((s) => [s.id, s]));
  const baseMd = exportWorkflowMarkdown({
    id: state.id,
    title: state.title || state.goal || 'HHR-2 Workflow',
    status: state.status || 'active',
    paused: state.status === 'paused' || Boolean(state.pausedAtNode),
    updatedAt: state.updatedAt || Date.now(),
    steps: tasks.map((t) => {
      const meta = stepMetaById.get(t.id) || {};
      const status = t.status === 'blocked' ? 'skipped' : t.status;
      return {
        id: t.id,
        title: t.title,
        toolHint: meta.toolHint || t.kind || '',
        status,
        note: t.error || (state.blackboard && state.blackboard[t.id] ? state.blackboard[t.id].summary : null),
      };
    }),
  });

  const statusMap = {};
  for (const t of tasks) statusMap[t.id] = t.status || 'pending';
  const spec = {
    steps: state.steps || tasks.map((t) => ({ id: t.id, title: t.title, role: t.kind || 'agent', deps: t.deps || [] })),
    waves: state.waves || [],
  };
  const mermaid = formatSpecMermaid(spec, statusMap);
  const metrics = state.metrics || {};

  const extras = [
    '## Orchestration Metrics',
    '',
    `- **Goal:** ${state.goal || '(none)'}`,
    `- **Preset:** ${state.preset || 'auto'}`,
    `- **Rounds:** ${Number(metrics.rounds) || 0}`,
    `- **Tokens:** ${Number(metrics.tokens) || 0}`,
    `- **Repairs:** ${Number(metrics.repairedCount) || 0}`,
    `- **Duration:** ${Number(metrics.elapsedMs) || 0} ms`,
    '',
    '## DAG Graph',
    '',
    '```mermaid',
    mermaid,
    '```',
    '',
  ];

  const artifacts = state.blackboard && typeof state.blackboard === 'object' ? Object.entries(state.blackboard) : [];
  if (artifacts.length > 0) {
    extras.push('## Blackboard Outputs', '');
    for (const [nodeId, out] of artifacts) {
      const summary = out && out.summary ? String(out.summary).replace(/\s+/g, ' ').slice(0, 320) : '';
      const files = Array.isArray(out && out.changedFiles) && out.changedFiles.length
        ? ` _(files: ${out.changedFiles.join(', ')})_`
        : '';
      extras.push(`- **${nodeId}**: ${summary}${files}`);
    }
    extras.push('');
  }

  return `${baseMd.trimEnd()}\n\n${extras.join('\n')}`;
}

module.exports = {
  safeRunId,
  createCheckpointStore,
  loadRun,
  listRuns,
  reconcileInterruptedState,
  summarizeRunManifest,
  exportRunMarkdown,
};
