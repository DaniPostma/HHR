'use strict';

// Core HHR-2 multi-agent DAG workflow orchestrator engine.
// Bridges PageRank repo inspection, role blueprints, TaskGraph execution,
// Kahn wave scheduling, Overstory-style file-scope lock checks, and live/sim
// step execution into one snapshot API consumed by both TUI and GTK4 GUI.

const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);

const { createTaskGraph } = require('../taskgraph');
const { computeExecutionWaves } = require('../workflows/scheduler');
const {
  ORCHESTRATOR_ROLES,
  ORCHESTRATION_BLUEPRINTS,
  selectBlueprint,
  buildBlueprintTasks,
} = require('./roles');

let indexerModule = null;
try { indexerModule = require('../indexer'); } catch (_) { indexerModule = null; }

let repairModule = null;
try { repairModule = require('../repair'); } catch (_) { repairModule = null; }

let agentModule = null;
try { agentModule = require('../agent'); } catch (_) { agentModule = null; }

const MAX_EVENT_LOG = 120;

function inspectWorkspaceIntelligence(cwd) {
  const root = path.resolve(cwd || process.cwd());
  let hotspots = [];
  let buildSystems = [];
  let repoMapText = '';

  if (indexerModule && typeof indexerModule.rankRepoMapPageRank === 'function') {
    try {
      const map = indexerModule.rankRepoMapPageRank(root, { limit: 12, maxSymbolsPerFile: 6, budgetChars: 2400 });
      hotspots = Array.isArray(map.ranked) ? map.ranked : [];
      repoMapText = String(map.formatted || '');
    } catch (_) {}
  }
  if (indexerModule && typeof indexerModule.discoverBuildSystems === 'function') {
    try {
      buildSystems = indexerModule.discoverBuildSystems(root) || [];
    } catch (_) {}
  }

  return { root, hotspots, buildSystems, repoMapText };
}

function detectFileLockConflicts(tasks) {
  const writersByFile = new Map();
  for (const t of tasks || []) {
    if (t.readOnly) continue;
    for (const file of t.files || []) {
      const norm = String(file);
      if (!writersByFile.has(norm)) writersByFile.set(norm, []);
      writersByFile.get(norm).push(t.id);
    }
  }
  const conflicts = [];
  for (const [file, owners] of writersByFile.entries()) {
    if (owners.length > 1) conflicts.push({ file, owners });
  }
  return conflicts;
}

function createHhr2Session(options = {}) {
  const cwd = path.resolve(options.cwd || process.cwd());
  const intel = inspectWorkspaceIntelligence(cwd);
  const listeners = new Set();

  const state = {
    cwd,
    goal: String(options.goal || 'Orchestrate workspace analysis, implementation, review, and verification').trim(),
    blueprintId: String(options.blueprint || 'auto'),
    blueprintLabel: '',
    blueprintSource: '',
    blueprintSummary: '',
    concurrency: Math.max(1, Math.min(8, Number(options.concurrency) || 2)),
    live: Boolean(options.live),
    provider: String(options.provider || ''),
    model: String(options.model || ''),
    status: 'idle',
    paused: false,
    currentWave: 0,
    hotspots: intel.hotspots,
    buildSystems: intel.buildSystems,
    repoMapText: intel.repoMapText,
    waves: [],
    criticalPathIds: [],
    lockConflicts: [],
    roleById: new Map(),
    waveById: new Map(),
    timingById: new Map(),
    repairedIds: new Set(),
    events: [],
    graph: null,
    abortController: null,
    startedAt: null,
    finishedAt: null,
  };

  function emitSnapshot() {
    const snap = getSnapshot();
    for (const fn of listeners) {
      try { fn(snap); } catch (_) {}
    }
  }

  function pushEvent(kind, message, taskId = '') {
    state.events.push({
      ts: Date.now(),
      kind,
      taskId,
      message: String(message || ''),
    });
    if (state.events.length > MAX_EVENT_LOG) {
      state.events.splice(0, state.events.length - MAX_EVENT_LOG);
    }
  }

  function loadGoal({ goal, blueprint } = {}) {
    if (goal !== undefined) state.goal = String(goal || '').trim() || state.goal;
    if (blueprint !== undefined) state.blueprintId = String(blueprint || 'auto').trim();

    const pick = selectBlueprint(state.blueprintId, state.goal);
    state.blueprintId = pick.blueprint.id;
    state.blueprintLabel = pick.blueprint.label;
    state.blueprintSource = pick.source;
    state.blueprintSummary = pick.blueprint.summary;

    const hotspotFiles = state.hotspots.map((h) => h.file);
    const stepSpecs = buildBlueprintTasks({
      blueprint: pick.blueprint,
      goal: state.goal,
      hotspotFiles,
      buildSystems: state.buildSystems,
    });

    const waveRes = computeExecutionWaves(stepSpecs);
    const graph = createTaskGraph({ request: state.goal });
    state.roleById.clear();
    state.waveById.clear();
    state.timingById.clear();
    state.repairedIds.clear();

    for (const step of stepSpecs) {
      state.roleById.set(step.id, {
        role: step.role,
        roleBadge: step.roleBadge,
        roleLabel: step.roleLabel,
        readOnly: step.readOnly,
      });
      graph.addTask({
        id: step.id,
        title: step.title,
        kind: step.kind,
        files: step.files,
        deps: step.deps,
        verify: step.verify ? { command: step.verify } : null,
        instructions: step.instructions,
      });
    }

    state.waves = (waveRes.waves || []).map((waveSteps, idx) => {
      const ids = waveSteps.map((s) => s.id);
      for (const id of ids) state.waveById.set(id, idx + 1);
      return { waveIndex: idx + 1, taskIds: ids };
    });
    state.criticalPathIds = Array.isArray(waveRes.criticalPathIds) ? waveRes.criticalPathIds.slice() : [];
    state.lockConflicts = detectFileLockConflicts(stepSpecs);
    state.graph = graph;
    state.status = 'idle';
    state.paused = false;
    state.currentWave = 0;
    state.startedAt = null;
    state.finishedAt = null;
    state.events = [];

    pushEvent(
      'plan',
      `Compiled "${state.blueprintLabel}" (${stepSpecs.length} tasks across ${state.waves.length} DAG waves, critical=${state.criticalPathIds.join(' -> ')})`
    );
    emitSnapshot();
    return getSnapshot();
  }

  function countUnrepairedFailures() {
    if (!state.graph) return 0;
    let count = 0;
    for (const t of state.graph.all()) {
      if (t.status === 'failed' && !t.repairedBy && !state.repairedIds.has(t.id)) {
        count += 1;
      }
    }
    return count;
  }

  function refreshProgressStatus() {
    const summary = state.graph.summary();
    const unrepairedFailed = countUnrepairedFailures();
    if (state.paused && summary.running === 0 && summary.pending > 0) {
      state.status = 'paused';
    } else if (summary.running > 0) {
      state.status = 'running';
    } else if (summary.pending === 0 && summary.total > 0 && unrepairedFailed === 0) {
      state.status = 'done';
      state.finishedAt = state.finishedAt || Date.now();
    } else if (summary.pending === 0 && unrepairedFailed > 0) {
      state.status = 'failed';
      state.finishedAt = state.finishedAt || Date.now();
    } else {
      state.status = state.paused ? 'paused' : 'idle';
    }
  }

  async function executeSingleTask(task) {
    const meta = state.roleById.get(task.id) || {
      role: task.kind === 'repair' ? 'builder' : 'coordinator',
      roleBadge: task.kind === 'repair' ? 'FIX' : 'TASK',
      roleLabel: task.kind === 'repair' ? 'Repair Worker' : 'Orchestrator Task',
      readOnly: task.kind === 'research' || task.kind === 'review',
    };
    const started = Date.now();
    state.timingById.set(task.id, { startedAt: started, durationMs: null });
    state.graph.mark(task.id, { status: 'running' });
    pushEvent('start', `[${meta.roleBadge}] Started ${task.id}: ${task.title}`, task.id);
    emitSnapshot();

    try {
      let evidence;
      if (state.live && agentModule && typeof agentModule.runTurn === 'function') {
        const res = await agentModule.runTurn({
          question: task.instructions || task.title,
          cwd: state.cwd,
          provider: state.provider || undefined,
          model: state.model || undefined,
          signal: state.abortController ? state.abortController.signal : undefined,
        });
        if (res && res.error) throw new Error(res.error);
        if (res && res.canceled) {
          const abortErr = new Error('Canceled by operator');
          abortErr.name = 'AbortError';
          throw abortErr;
        }
        evidence = String((res && res.answer) || 'completed').slice(0, 600);
      } else if (state.live && task.verify && task.verify.command && task.kind === 'verify') {
        const { stdout, stderr } = await execFileAsync('sh', ['-c', task.verify.command], { cwd: state.cwd, timeout: 120000 });
        evidence = String(`${stdout || ''}\n${stderr || ''}`).trim().slice(0, 600) || 'verify passed';
      } else {
        await new Promise((resolve) => setTimeout(resolve, 35));
        evidence = `[sim:${meta.role}] Verified plan slice (${(task.files || []).length} owned files)`;
      }

      const durationMs = Date.now() - started;
      state.timingById.set(task.id, { startedAt: started, durationMs });
      state.graph.mark(task.id, { status: 'done', evidence });
      if (task.kind === 'repair' && task.repairOf) state.repairedIds.add(task.repairOf);
      pushEvent('done', `[${meta.roleBadge}] Completed ${task.id} (${durationMs}ms)`, task.id);
    } catch (err) {
      const durationMs = Date.now() - started;
      state.timingById.set(task.id, { startedAt: started, durationMs });
      const msg = String((err && err.message) || err);
      const category = (err && err.name === 'AbortError') ? 'interrupted' : (task.kind === 'verify' ? 'assertion' : 'runtime');
      state.graph.mark(task.id, { status: 'failed', error: msg, errorCategory: category });
      pushEvent('failed', `[${meta.roleBadge}] Failed ${task.id}: ${msg.slice(0, 140)}`, task.id);
    }
    refreshProgressStatus();
    emitSnapshot();
  }

  function isDepSatisfied(dep) {
    if (!dep) return true;
    return dep.status === 'done'
      || (dep.status === 'failed' && (Boolean(dep.repairedBy) || state.repairedIds.has(dep.id)));
  }

  function unblockSatisfied() {
    let changed = true;
    while (changed) {
      changed = false;
      for (const t of state.graph.all()) {
        if (t.status !== 'blocked') continue;
        if ((t.deps || []).every((depId) => isDepSatisfied(state.graph.get(depId)))) {
          try {
            state.graph.mark(t.id, { status: 'pending' });
            changed = true;
          } catch (_) {}
        }
      }
    }
  }

  function findExecutableTasks() {
    unblockSatisfied();
    const ready = [];
    for (const t of state.graph.all()) {
      if (t.status !== 'pending') continue;
      if (t.kind === 'repair' && t.repairOf) {
        const orig = state.graph.get(t.repairOf);
        if (orig && orig.status === 'failed' && !state.repairedIds.has(orig.id)) ready.push(t);
        continue;
      }
      const depsOk = (t.deps || []).every((depId) => isDepSatisfied(state.graph.get(depId)));
      if (depsOk) ready.push(t);
    }
    return ready;
  }

  function attachRepairTasksForFailures() {
    let added = 0;
    for (const failed of state.graph.repairables()) {
      if (failed.kind === 'repair') continue;
      try {
        const rep = state.graph.addRepairTask(failed.id);
        state.roleById.set(rep.id, {
          role: 'builder',
          roleBadge: 'REPAIR',
          roleLabel: 'Targeted Repair',
          readOnly: false,
        });
        state.waveById.set(rep.id, state.currentWave || 1);
        if (repairModule && typeof repairModule.planRepair === 'function') {
          try {
            const guidance = repairModule.planRepair({
              category: failed.errorCategory || 'assertion',
              error: failed.error || '',
              task: failed,
            });
            if (guidance && guidance.summary) {
              pushEvent('repair', `Spawned repair ${rep.id} for ${failed.id}: ${guidance.summary}`, rep.id);
            }
          } catch (_) {}
        } else {
          pushEvent('repair', `Spawned targeted repair ${rep.id} for ${failed.id}`, rep.id);
        }
        added += 1;
      } catch (_) {}
    }
    return added;
  }

  function markTaskFailed(taskId, message = 'Simulated failure for repair verification') {
    const t = state.graph.get(taskId);
    if (!t) return null;
    state.graph.mark(taskId, { status: 'failed', error: String(message), errorCategory: 'assertion' });
    pushEvent('failed', `Marked ${taskId} failed: ${message}`, taskId);
    attachRepairTasksForFailures();
    refreshProgressStatus();
    emitSnapshot();
    return getSnapshot();
  }

  async function stepNextWave() {
    if (state.paused) return { stepped: 0, snapshot: getSnapshot() };
    attachRepairTasksForFailures();
    const ready = findExecutableTasks();
    if (!ready.length) {
      refreshProgressStatus();
      emitSnapshot();
      return { stepped: 0, snapshot: getSnapshot() };
    }

    if (!state.startedAt) state.startedAt = Date.now();
    state.status = 'running';
    const batch = ready.slice(0, state.concurrency);
    const batchWaves = batch.map((t) => state.waveById.get(t.id) || state.currentWave + 1);
    state.currentWave = Math.max(state.currentWave, ...batchWaves);
    emitSnapshot();

    await Promise.all(batch.map((t) => executeSingleTask(t)));
    attachRepairTasksForFailures();
    unblockSatisfied();
    refreshProgressStatus();
    emitSnapshot();
    return { stepped: batch.length, snapshot: getSnapshot() };
  }

  async function runAll() {
    if (state.status === 'running') return getSnapshot();
    state.paused = false;
    state.abortController = new AbortController();
    state.startedAt = state.startedAt || Date.now();

    for (let guard = 0; guard < 128; guard += 1) {
      if (state.paused || (state.abortController && state.abortController.signal.aborted)) break;
      const { stepped } = await stepNextWave();
      if (stepped === 0) break;
    }
    unblockSatisfied();
    refreshProgressStatus();
    emitSnapshot();
    return getSnapshot();
  }

  function retryFailed() {
    const count = attachRepairTasksForFailures();
    unblockSatisfied();
    if (count > 0) state.paused = false;
    refreshProgressStatus();
    emitSnapshot();
    return count;
  }

  function setConcurrency(nextValue) {
    state.concurrency = Math.max(1, Math.min(8, Math.floor(Number(nextValue) || 2)));
    pushEvent('config', `Concurrency set to ${state.concurrency} parallel workers`);
    emitSnapshot();
    return state.concurrency;
  }

  function togglePause() {
    state.paused = !state.paused;
    if (state.paused && state.abortController) {
      try { state.abortController.abort(); } catch (_) {}
    }
    pushEvent('control', state.paused ? 'Paused orchestrator wave scheduler' : 'Resumed orchestrator wave scheduler');
    refreshProgressStatus();
    emitSnapshot();
    return state.paused;
  }

  function setLive(nextLive) {
    state.live = Boolean(nextLive);
    pushEvent('mode', state.live ? 'Switched to LIVE agent/command execution' : 'Switched to SIM preview orchestration');
    emitSnapshot();
    return state.live;
  }

  function getSnapshot() {
    const rawTasks = state.graph ? state.graph.all() : [];
    const tasks = rawTasks.map((t) => {
      const roleMeta = state.roleById.get(t.id) || {
        role: t.kind,
        roleBadge: String(t.kind || 'TASK').toUpperCase(),
        roleLabel: t.kind,
        readOnly: t.kind !== 'build',
      };
      const timing = state.timingById.get(t.id) || { startedAt: null, durationMs: null };
      return {
        ...t,
        role: roleMeta.role,
        roleBadge: roleMeta.roleBadge,
        roleLabel: roleMeta.roleLabel,
        readOnly: roleMeta.readOnly,
        wave: state.waveById.get(t.id) || 1,
        critical: state.criticalPathIds.includes(t.id),
        durationMs: timing.durationMs,
      };
    });
    const rawSummary = state.graph ? state.graph.summary() : { total: 0, done: 0, failed: 0, running: 0, pending: 0 };
    const summary = {
      ...rawSummary,
      repaired: state.repairedIds.size,
      unrepairedFailed: countUnrepairedFailures(),
    };
    return {
      version: 'hhr-2',
      cwd: state.cwd,
      goal: state.goal,
      blueprintId: state.blueprintId,
      blueprintLabel: state.blueprintLabel,
      blueprintSource: state.blueprintSource,
      blueprintSummary: state.blueprintSummary,
      availableBlueprints: ORCHESTRATION_BLUEPRINTS.map((b) => ({ id: b.id, label: b.label, summary: b.summary })),
      roles: Object.values(ORCHESTRATOR_ROLES),
      concurrency: state.concurrency,
      live: state.live,
      provider: state.provider,
      model: state.model,
      status: state.status,
      paused: state.paused,
      currentWave: state.currentWave,
      totalWaves: state.waves.length,
      waves: state.waves,
      criticalPathIds: state.criticalPathIds,
      lockConflicts: state.lockConflicts,
      summary,
      tasks,
      hotspots: state.hotspots,
      buildSystems: state.buildSystems,
      repoMapText: state.repoMapText,
      events: state.events.slice(-40),
      elapsedMs: state.startedAt ? (state.finishedAt || Date.now()) - state.startedAt : 0,
    };
  }

  loadGoal({ goal: state.goal, blueprint: state.blueprintId });

  return {
    getSnapshot,
    loadGoal,
    stepNextWave,
    runAll,
    retryFailed,
    markTaskFailed,
    setConcurrency,
    togglePause,
    setLive,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

module.exports = {
  createHhr2Session,
  inspectWorkspaceIntelligence,
  detectFileLockConflicts,
};
