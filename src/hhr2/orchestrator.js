'use strict';

const path = require('node:path');
const { createTaskGraph } = require('../taskgraph');
const { runTurn } = require('../agent');
const { compileWorkflowSpec } = require('./spec-compiler');
const { createCheckpointStore, loadRun } = require('./checkpoint-store');
const { shouldSkipNode } = require('./subflows');

function resolveModelForNode(meta, options = {}) {
  const tier = String((meta && meta.modelTier) || 'strong');
  if (tier === 'weak' && options.weakModel) return String(options.weakModel);
  return options.model || undefined;
}

function estimateCostUsd(tokens, explicitCost) {
  if (Number.isFinite(Number(explicitCost)) && Number(explicitCost) >= 0) {
    return Number(explicitCost);
  }
  const t = Math.max(0, Number(tokens) || 0);
  // Conservative blended fallback estimate ($1.50 / 1M tokens) when provider omits USD cost
  return Number(((t / 1000000) * 1.5).toFixed(6));
}

function clampConcurrency(value) {
  const n = Math.floor(Number(value) || 2);
  return Math.max(1, Math.min(6, n));
}

function buildGraphFromSpec(spec) {
  const graph = createTaskGraph({ request: String((spec && spec.goal) || (spec && spec.title) || '') });
  const steps = Array.isArray(spec && spec.steps) ? spec.steps : [];
  for (const step of steps) {
    graph.addTask({
      id: step.id,
      title: step.title,
      kind: step.kind || 'build',
      files: step.files || [],
      deps: step.deps || [],
      verify: step.verify || null,
      instructions: step.instructions || step.title,
    });
  }
  return graph;
}

function summarizeText(text, maxLen = 420) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 3)}...`;
}

function buildNodePrompt({ goal, node, meta, blackboard, parentError }) {
  const lines = [
    `[HHR-2 Multi-Agent Node: ${node.id} | role=${(meta && meta.role) || node.kind} | kind=${node.kind}]`,
    `Task Title: ${node.title}`,
    `Overall Goal: ${goal}`,
    '',
    `Instructions: ${node.instructions || node.title}`,
  ];

  if (node.kind === 'repair' && parentError) {
    lines.push('', `Repair Target (${node.repairOf}): failed earlier with -> ${parentError}`);
  }

  if (Array.isArray(node.files) && node.files.length > 0) {
    lines.push(`Target / Allowed Files: ${node.files.join(', ')}`);
  }
  if (node.verify && node.verify.command) {
    lines.push(`Expected Verification Command: ${node.verify.command}`);
  }

  const depContexts = [];
  for (const depId of node.deps || []) {
    const item = blackboard && blackboard[depId];
    if (!item) continue;
    const filesNote = Array.isArray(item.changedFiles) && item.changedFiles.length
      ? ` [changed: ${item.changedFiles.join(', ')}]`
      : '';
    depContexts.push(`- ${depId}: ${summarizeText(item.summary || item.answer || 'completed', 260)}${filesNote}`);
  }
  if (depContexts.length > 0) {
    lines.push('', 'Upstream Dependency Outputs (Blackboard):', ...depContexts);
  }

  lines.push(
    '',
    'Rules: stay strictly scoped to this node objective, inspect files before editing, verify concrete changes, and end with a concise factual summary.'
  );
  return lines.join('\n');
}

function resolveRepairedStatus(graph, dep) {
  if (!dep || dep.status !== 'failed') return false;
  const repairId = dep.repairedBy || dep.repairTaskId;
  if (!repairId) return false;
  const repairTask = graph.get(repairId);
  return Boolean(repairTask && repairTask.status === 'done');
}

function isDepSatisfied(graph, depId, task) {
  const dep = graph.get(depId);
  if (!dep) return true;
  if (dep.status === 'done') return true;
  if (task.kind === 'repair' && task.repairOf === dep.id && dep.status === 'failed') return true;
  return resolveRepairedStatus(graph, dep);
}

function pickRunnableTasks(graph) {
  const out = [];
  for (const task of graph.all()) {
    if (task.status !== 'pending') continue;
    if ((task.deps || []).every((depId) => isDepSatisfied(graph, depId, task))) {
      out.push(task);
    }
  }
  return out;
}

function unblockRepairedDependents(graph, repairedOriginalId) {
  if (!repairedOriginalId) return [];
  const orig = graph.get(repairedOriginalId);
  if (!resolveRepairedStatus(graph, orig)) return [];

  const unblocked = [];
  let changed = true;
  while (changed) {
    changed = false;
    for (const task of graph.all()) {
      if (task.status !== 'blocked') continue;
      const canRun = (task.deps || []).every((depId) => {
        const dep = graph.get(depId);
        if (!dep) return true;
        if (dep.status === 'done' || dep.status === 'pending' || dep.status === 'running') return true;
        return resolveRepairedStatus(graph, dep);
      });
      if (canRun) {
        graph.mark(task.id, { status: 'pending' });
        unblocked.push(task.id);
        changed = true;
      }
    }
  }
  return unblocked;
}

async function runDefaultNodeTurn({ node, meta, prompt, options, emit, signal }) {
  const changedSet = new Set();
  const checks = [];
  let rounds = 0;
  let tokens = 0;

  const onStep = (step) => {
    if (!step || typeof step !== 'object') return;
    if (step.phase === 'tool-result' && step.tool) {
      const tool = step.tool;
      if (tool.ok && tool.args) {
        if (tool.name === 'apply_multi' && Array.isArray(tool.args.edits)) {
          for (const e of tool.args.edits) {
            if (e && e.path) changedSet.add(String(e.path));
          }
        } else if (tool.args.path || tool.args.file) {
          if (tool.name === 'write_file' || tool.name === 'edit_file' || tool.name === 'apply_patch') {
            changedSet.add(String(tool.args.path || tool.args.file));
          }
        }
      }
      if (tool.name === 'run_command' && tool.verification) {
        checks.push({ command: String((tool.args && tool.args.command) || ''), ...tool.verification });
      }
      emit({
        type: 'node:tool',
        nodeId: node.id,
        toolName: String(tool.name || ''),
        ok: Boolean(tool.ok),
      });
    } else if (step.phase === 'round-usage' && step.usage) {
      rounds += 1;
      tokens += Number(step.usage.totalTokens || step.usage.outputTokens || 0);
      emit({ type: 'node:usage', nodeId: node.id, usage: step.usage });
    } else if (step.phase === 'thinking-delta' || step.phase === 'assistant-delta') {
      emit({ type: 'node:delta', nodeId: node.id, text: String(step.text || '').slice(0, 120) });
    }
  };

  const selectedModel = resolveModelForNode(meta, options);
  const result = await runTurn(prompt, [], onStep, {
    cwd: options.cwd,
    model: selectedModel,
    provider: options.provider || undefined,
    thinkingLevel: options.thinkingLevel || 'normal',
    mode: (meta && meta.mode) || 'build',
    approval: (meta && meta.approval) || 'auto',
    persona: (meta && meta.role) || '',
    signal,
    stream: true,
    maxToolRounds: options.maxNodeRounds || 18,
  });

  if (result && result.usage) {
    tokens = Math.max(tokens, Number(result.usage.totalTokens || 0));
  }
  if (result && Array.isArray(result.changedFiles)) {
    for (const f of result.changedFiles) changedSet.add(String(f));
  }

  return {
    ok: !(result && (result.error || result.canceled)),
    canceled: Boolean(result && result.canceled),
    error: result && result.error ? String(result.error) : null,
    summary: summarizeText((result && result.answer) || (result && result.error) || 'Done', 400),
    answer: String((result && result.answer) || ''),
    verified: Boolean(result && result.verified),
    changedFiles: [...changedSet],
    checks,
    rounds: Math.max(rounds, Number((result && result.rounds) || 1)),
    tokens,
  };
}

function createHhr2Orchestrator(options = {}) {
  const cwd = path.resolve(options.cwd || process.cwd());
  const spec = options.spec;
  if (!spec || !spec.ok) {
    throw new Error(`createHhr2Orchestrator: valid compiled spec required (${spec && spec.errors ? spec.errors.join('; ') : 'missing'})`);
  }

  const runId = options.runId || spec.id || `hhr2_${Date.now().toString(36)}`;
  const concurrency = clampConcurrency(options.concurrency);
  const store = options.store || createCheckpointStore({
    cwd,
    storeDir: options.storeDir,
    runId,
  });

  const graph = buildGraphFromSpec(spec);
  if (options.graphState && Array.isArray(options.graphState.tasks)) {
    graph.load(options.graphState);
  }

  const metaById = new Map();
  for (const step of spec.steps || []) metaById.set(step.id, step);

  const state = {
    id: runId,
    title: spec.title,
    goal: spec.goal,
    preset: spec.preset,
    cwd,
    concurrency,
    status: String(options.status || 'created'),
    pausedAtNode: options.pausedAtNode || null,
    suspendedPayload: options.suspendedPayload !== undefined ? options.suspendedPayload : null,
    budgetExceeded: false,
    createdAt: Number(options.createdAt || Date.now()),
    updatedAt: Number(options.updatedAt || Date.now()),
    steps: spec.steps || [],
    waves: spec.waves || [],
    criticalPathIds: spec.criticalPathIds || [],
    blackboard: { ...(options.blackboard || {}) },
    metrics: {
      rounds: 0,
      tokens: 0,
      costUsd: 0,
      toolCalls: 0,
      repairedCount: 0,
      elapsedMs: 0,
      changedFiles: [],
      ...(options.metrics || {}),
    },
  };

  const approvedGates = new Set(Array.isArray(options.approvedGates) ? options.approvedGates : []);
  const resumeDataByNode = { ...(options.resumeDataByNode || {}) };
  if (options.resumeData !== undefined && options.resumeTargetNode) {
    resumeDataByNode[options.resumeTargetNode] = options.resumeData;
  }
  const eventHistory = Array.isArray(options.initialEvents) ? options.initialEvents.slice(-250) : [];
  let pauseRequested = false;
  let cancelRequested = false;
  let activeAbort = null;
  let activePromise = null;

  const listeners = new Set();

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function emit(ev) {
    const record = store.appendEvent(ev);
    eventHistory.push(record);
    if (eventHistory.length > 300) eventHistory.shift();
    const snap = getSnapshot();
    if (typeof options.onEvent === 'function') {
      try { options.onEvent(record, snap); } catch (_) {}
    }
    for (const fn of listeners) {
      try { fn(record, snap); } catch (_) {}
    }
    return record;
  }

  function syncSnapshot() {
    state.updatedAt = Date.now();
    state.graph = graph.toJSON();
    state.approvedGates = [...approvedGates];
    return store.saveState(state);
  }

  function getSnapshot() {
    const tasks = graph.all();
    return {
      ...state,
      graph: { version: 1, request: state.goal, tasks },
      approvedGates: [...approvedGates],
      events: eventHistory.slice(-80),
      summary: graph.summary(),
    };
  }

  function pause(reason = 'Paused by operator') {
    pauseRequested = true;
    emit({ type: 'run:pause_requested', reason });
  }

  function approveGate(nodeId, resumeInput) {
    const id = String(nodeId || state.pausedAtNode || '').trim();
    if (!id) return false;
    approvedGates.add(id);
    if (resumeInput !== undefined) resumeDataByNode[id] = resumeInput;
    if (state.pausedAtNode === id) {
      state.pausedAtNode = null;
      state.suspendedPayload = null;
    }
    emit({ type: 'gate:approved', nodeId: id });
    syncSnapshot();
    return true;
  }

  function resumeWithInput(nodeId, data) {
    return approveGate(nodeId, data);
  }

  function cancel() {
    cancelRequested = true;
    state.status = 'canceled';
    if (activeAbort) {
      try { activeAbort.abort(); } catch (_) {}
    }
    emit({ type: 'run:canceled' });
    syncSnapshot();
  }

  function retryFailed() {
    const added = [];
    for (const f of graph.failed()) {
      if (f.kind === 'repair' || f.repairAttempted) continue;
      const rep = graph.addRepairTask(f.id);
      added.push(rep.id);
      emit({ type: 'node:repair', originalId: f.id, repairId: rep.id });
    }
    if (added.length) syncSnapshot();
    return added;
  }

  async function runNode(task) {
    const meta = metaById.get(task.id) || (task.repairOf ? metaById.get(task.repairOf) : null) || {};
    const parentErr = task.repairOf && graph.get(task.repairOf) ? graph.get(task.repairOf).error : '';
    const prompt = buildNodePrompt({
      goal: state.goal,
      node: task,
      meta,
      blackboard: state.blackboard,
      parentError: parentErr,
    });

    const skipReason = shouldSkipNode(meta, state.blackboard);
    if (skipReason) {
      const skippedArtifact = { summary: skipReason, answer: '', skipped: true, changedFiles: [], durationMs: 0 };
      state.blackboard[task.id] = skippedArtifact;
      graph.mark(task.id, { status: 'done', evidence: skippedArtifact });
      emit({ type: 'node:skipped', nodeId: task.id, reason: skipReason });
      syncSnapshot();
      return { ok: true, skipped: true };
    }

    graph.mark(task.id, { status: 'running' });
    emit({
      type: 'node:start',
      nodeId: task.id,
      title: task.title,
      role: meta.role || task.kind,
      model: resolveModelForNode(meta, options) || 'default',
      wave: meta.wave != null ? meta.wave : 0,
    });
    syncSnapshot();

    const startedAt = Date.now();
    try {
      let out;
      if (typeof options.nodeExecutor === 'function') {
        const nodeResumeData = Object.prototype.hasOwnProperty.call(resumeDataByNode, task.id)
          ? resumeDataByNode[task.id]
          : undefined;
        out = await options.nodeExecutor({
          node: task,
          meta,
          model: resolveModelForNode(meta, options),
          prompt,
          spec,
          blackboard: { ...state.blackboard },
          resumeData: nodeResumeData,
          suspend: (payload) => ({ __hhr2Suspend: true, payload }),
          cwd,
          signal: activeAbort.signal,
          emit: (subEv) => emit({ nodeId: task.id, ...subEv }),
        });
      } else if (options.dryRun) {
        out = {
          ok: true,
          summary: `dry-run: simulated ${task.kind} (${meta.role || task.kind})`,
          changedFiles: Array.isArray(task.files) ? task.files : [],
          rounds: 1,
          tokens: 0,
        };
      } else {
        out = await runDefaultNodeTurn({
          node: task,
          meta,
          prompt,
          options: { ...options, cwd },
          emit,
          signal: activeAbort.signal,
        });
      }

      if (cancelRequested || (out && out.canceled)) {
        graph.mark(task.id, { status: 'pending', error: null });
        return { canceled: true };
      }

      if (out && (out.__hhr2Suspend || out.suspend !== undefined)) {
        const payload = out.__hhr2Suspend ? out.payload : out.suspend;
        graph.mark(task.id, { status: 'pending', error: null });
        state.status = 'paused';
        state.pausedAtNode = task.id;
        state.suspendedPayload = payload !== undefined ? payload : null;
        pauseRequested = true;
        emit({ type: 'node:suspended', nodeId: task.id, payload: state.suspendedPayload });
        syncSnapshot();
        return { suspended: true, payload: state.suspendedPayload };
      }

      if (!out || out.ok === false) {
        const msg = (out && out.error) || 'Node returned failure';
        throw new Error(msg);
      }

      const durationMs = Math.max(1, Date.now() - startedAt);
      const changedFiles = Array.isArray(out.changedFiles) ? out.changedFiles : [];
      const artifact = {
        summary: String(out.summary || out.answer || 'done'),
        answer: String(out.answer || out.summary || ''),
        changedFiles,
        verified: Boolean(out.verified),
        checks: Array.isArray(out.checks) ? out.checks : [],
        durationMs,
      };
      state.blackboard[task.id] = artifact;
      const nodeTokens = Number(out.tokens) || 0;
      state.metrics.rounds += Number(out.rounds) || 1;
      state.metrics.tokens += nodeTokens;
      state.metrics.costUsd = Number((state.metrics.costUsd + estimateCostUsd(nodeTokens, out.costUsd)).toFixed(6));
      const mergedFiles = new Set([...(state.metrics.changedFiles || []), ...changedFiles]);
      state.metrics.changedFiles = [...mergedFiles];

      graph.mark(task.id, { status: 'done', evidence: artifact });
      emit({
        type: 'node:done',
        nodeId: task.id,
        durationMs,
        summary: summarizeText(artifact.summary, 180),
        changedFiles,
      });

      if (task.kind === 'repair' && task.repairOf) {
        const orig = graph.get(task.repairOf);
        if (orig) {
          state.blackboard[orig.id] = {
            ...artifact,
            repairedBy: task.id,
          };
          state.metrics.repairedCount += 1;
          const unblocked = unblockRepairedDependents(graph, orig.id);
          emit({ type: 'node:repaired', originalId: orig.id, repairId: task.id, unblocked });
        }
      }
      syncSnapshot();
      return { ok: true };
    } catch (err) {
      const msg = (err && err.message) || String(err);
      graph.mark(task.id, {
        status: 'failed',
        error: msg,
        errorCategory: (err && err.category) || 'node_error',
      });
      emit({ type: 'node:failed', nodeId: task.id, error: msg });

      const fresh = graph.get(task.id);
      if (fresh && fresh.kind !== 'repair' && !fresh.repairAttempted && options.autoRepair !== false) {
        try {
          const rep = graph.addRepairTask(fresh.id);
          emit({ type: 'node:repair', originalId: fresh.id, repairId: rep.id });
        } catch (_) {}
      }
      syncSnapshot();
      return { ok: false, error: msg };
    }
  }

  async function run() {
    if (activePromise) return activePromise;
    pauseRequested = false;
    if (state.pausedAtNode) {
      approvedGates.add(state.pausedAtNode);
      state.pausedAtNode = null;
      state.suspendedPayload = null;
    }

    const maxBudgetUsd = Number(options.maxBudgetUsd) || 0;
    activeAbort = new AbortController();
    const runStart = Date.now();
    state.status = 'running';
    state.budgetExceeded = false;
    emit({ type: state.metrics.rounds > 0 ? 'run:resume' : 'run:start', title: state.title, goal: state.goal, concurrency });
    syncSnapshot();

    activePromise = (async () => {
      try {
        for (;;) {
          if (cancelRequested) {
            state.status = 'canceled';
            break;
          }
          if (pauseRequested) {
            state.status = 'paused';
            emit({ type: 'run:paused' });
            break;
          }
          if (maxBudgetUsd > 0 && state.metrics.costUsd >= maxBudgetUsd) {
            state.status = 'paused';
            state.budgetExceeded = true;
            emit({ type: 'budget:exceeded', costUsd: state.metrics.costUsd, maxBudgetUsd });
            break;
          }

          const runnable = pickRunnableTasks(graph);
          if (runnable.length === 0) break;

          // Breakpoint / human gate check before dispatching node
          const gated = runnable.find((t) => {
            const meta = metaById.get(t.id);
            return meta && meta.checkpointBefore && !approvedGates.has(t.id);
          });
          if (gated) {
            state.status = 'paused';
            state.pausedAtNode = gated.id;
            emit({ type: 'gate:pause', nodeId: gated.id, title: gated.title });
            break;
          }

          const batch = runnable.slice(0, concurrency);
          emit({ type: 'wave:dispatch', nodeIds: batch.map((t) => t.id), concurrency });
          await Promise.all(batch.map((t) => runNode(t)));
        }
      } finally {
        state.metrics.elapsedMs += Math.max(0, Date.now() - runStart);
        if (state.status !== 'paused' && state.status !== 'canceled') {
          const sum = graph.summary();
          const anyUnrepairedFail = graph.failed().some((f) => !resolveRepairedStatus(graph, f));
          state.status = anyUnrepairedFail || sum.pending > 0 ? 'failed' : 'completed';
          emit({ type: 'run:complete', status: state.status, summary: sum, metrics: state.metrics });
        }
        syncSnapshot();
        activePromise = null;
      }

      const finalSnapshot = getSnapshot();
      return {
        ok: finalSnapshot.status === 'completed',
        paused: finalSnapshot.status === 'paused',
        pausedAtNode: finalSnapshot.pausedAtNode,
        suspendedPayload: finalSnapshot.suspendedPayload || null,
        budgetExceeded: Boolean(finalSnapshot.budgetExceeded),
        canceled: finalSnapshot.status === 'canceled',
        status: finalSnapshot.status,
        runId: finalSnapshot.id,
        state: finalSnapshot,
      };
    })();

    return activePromise;
  }

  return {
    runId,
    spec,
    graph,
    store,
    run,
    pause,
    approveGate,
    resumeWithInput,
    cancel,
    retryFailed,
    subscribe,
    getSnapshot,
    syncSnapshot,
  };
}

async function resumeHhr2Run(runId, options = {}) {
  const loaded = loadRun(runId, { cwd: options.cwd, storeDir: options.storeDir });
  if (!loaded || !loaded.state) {
    throw new Error(`HHR-2 run "${runId}" not found.`);
  }
  const saved = loaded.state;
  const spec = await compileWorkflowSpec({
    goal: saved.goal,
    title: saved.title,
    preset: saved.preset,
    steps: saved.steps,
    cwd: saved.cwd || options.cwd,
  });
  const nextApproved = Array.isArray(saved.approvedGates) ? [...saved.approvedGates] : [];
  if (saved.pausedAtNode && options.approvePaused !== false && !nextApproved.includes(saved.pausedAtNode)) {
    nextApproved.push(saved.pausedAtNode);
  }
  return createHhr2Orchestrator({
    ...options,
    runId: saved.id,
    cwd: options.cwd || saved.cwd,
    spec,
    store: loaded.store,
    graphState: saved.graph,
    blackboard: saved.blackboard,
    metrics: saved.metrics,
    approvedGates: nextApproved,
    resumeTargetNode: saved.pausedAtNode || null,
    pausedAtNode: options.approvePaused === false ? saved.pausedAtNode : null,
    suspendedPayload: options.approvePaused === false ? saved.suspendedPayload : null,
    status: saved.status,
    createdAt: saved.createdAt,
    initialEvents: loaded.events,
  });
}

module.exports = {
  clampConcurrency,
  buildNodePrompt,
  isDepSatisfied,
  pickRunnableTasks,
  unblockRepairedDependents,
  createHhr2Orchestrator,
  resumeHhr2Run,
};
