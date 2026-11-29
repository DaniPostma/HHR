'use strict';

// Workflow engine for HHR 1.6.0 "Goated" (SPEC-GOATED P1, X18; base engine by
// K14 — begin/step/checkpoint/resumeLatest/get/active/list/onStep contract
// preserved verbatim, determinism and no-timers kept).
//
// createWorkflow(store) tracks long-running multi-step agent tasks:
//   begin(taskId, title, steps[])        start (or restart) a workflow;
//                                        steps: [{id, title, toolHint}]
//   step(taskId, stepId, status, note)   update one step; status:
//                                        active | done | failed ("pending"
//                                        is also accepted as a reset)
//   pause(taskId)                        freeze a workflow: state is kept
//                                        (and persisted) but it stops
//                                        advancing — step/retry/skip are
//                                        rejected with null until resume
//   resume(taskId)                       unfreeze; status recomputed from
//                                        the step list
//   retry(taskId, stepId[, note])        re-run a failed step: clears the
//                                        failure, sets the step active and
//                                        revives the workflow
//   skip(taskId, stepId[, note])         mark a pending/active/failed step
//                                        skipped; progress advances to the
//                                        next non-terminal step
//   progress(taskId)                     {total, done, failed, skipped,
//                                        active, current, pct, complete}
//                                        for UI display, or null
//   steps(taskId)                        fresh copy of the current step list
//                                        with statuses, or null
//   checkpoint(taskId)                   persist via store.saveWorkflowCheckpoint
//   resumeLatest()                       Promise<workflow | null>; restores the
//                                        most recent active-or-paused
//                                        workflow — title, step list, step
//                                        statuses and paused flag included —
//                                        from store.loadWorkflowCheckpoints()
//   get(taskId) / active() / list()      read snapshots (never live references)
//   onStep(cb)                           subscribe to begin/step/resumed/
//                                        paused/retried/skipped events;
//                                        returns an unsubscribe fn
//
// Deterministic: this engine never starts timers and performs no I/O of its
// own. Persistence rides the session store (K15): saveWorkflowCheckpoint is
// debounced+async on their side, loadWorkflowCheckpoints is sync and returns
// [{ id, updatedAt, data }]. When the store lacks these methods (older
// install, or K15 not landed yet) the engine degrades to in-memory only:
// checkpoint() returns null and resumeLatest() resolves to null instead of
// throwing.
//
// Every step transition auto-persists when the store supports it, so a crash
// between step() and an explicit checkpoint() still leaves a resumable state
// on disk. Events carry a `workflow` snapshot; step statuses count as:
// pending -> active -> done | failed | skipped, plus workflow-level
// 'paused' (kept across checkpoints via the `paused` flag).

const WORKFLOW_VERSION = 1;
const MAX_WORKFLOWS = 20; // in-memory workflows kept at once (oldest evicted)
const MAX_STEPS = 64;     // steps per workflow
const MAX_ID = 100;       // taskId / stepId length cap (session_store parity)
const MAX_TITLE = 200;
const MAX_HINT = 200;
const MAX_NOTE = 1200;

const STEP_STATUSES = new Set(['pending', 'active', 'done', 'failed', 'skipped']);
// step() keeps its original event vocabulary; 'skipped' only enters through
// skip() so existing callers can never produce it by accident.
const STEP_EVENTS = new Set(['active', 'done', 'failed', 'pending']);
const TERMINAL_STEP = new Set(['done', 'failed', 'skipped']);

function cleanString(value, limit) {
  if (typeof value !== 'string') return '';
  return value.replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '').slice(0, limit);
}

// Identifiers are trimmed on top of cleanString so whitespace-only ids can
// never collide with real task/step ids.
function cleanId(value) {
  return cleanString(value, MAX_ID).trim();
}

function normalizeSteps(steps) {
  if (!Array.isArray(steps)) return [];
  const seen = new Set();
  const result = [];
  for (const raw of steps.slice(0, MAX_STEPS)) {
    if (!raw || typeof raw !== 'object') continue;
    const id = cleanId(raw.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push({
      id,
      title: cleanString(raw.title, MAX_TITLE) || id,
      toolHint: cleanString(raw.toolHint, MAX_HINT),
      status: 'pending',
      note: null,
    });
  }
  return result;
}

// Recompute workflow-level status from step statuses. A workflow is only
// terminal once every step is done, failed or skipped; any failed step marks
// it failed, otherwise done. Paused workflows stay paused — only resume()
// clears that flag, so a recompute can never silently wake a frozen task.
// Workflows with no steps keep their status (pausing/resuming them still
// round-trips through 'paused' -> 'active').
function recomputeStatus(workflow) {
  if (workflow.steps.length === 0) {
    if (workflow.paused) return 'paused';
    return workflow.status === 'paused' ? 'active' : workflow.status;
  }
  if (!workflow.steps.every((step) => TERMINAL_STEP.has(step.status))) return 'active';
  return workflow.steps.some((step) => step.status === 'failed') ? 'failed' : 'done';
}

// Accept a checkpoint entry in any of the shapes a store may hand us:
// the flat workflow payload itself, {workflow}, {data} (K15's load returns
// [{ id, updatedAt, data }] where `id` is the upsert key, NOT the workflow's),
// or nested combinations of those. A wrapper carrying a nested payload is
// always unwrapped; only a payload with an `id` and no nesting is the
// workflow itself. Returns null for anything else.
function unwrapCheckpoint(entry) {
  let current = entry;
  for (let depth = 0; current && typeof current === 'object' && depth < 4; depth++) {
    if (typeof current.kind === 'string' && current.kind !== 'workflow') return null;
    const nested = current.workflow && typeof current.workflow === 'object' && !Array.isArray(current.workflow)
      ? current.workflow
      : current.data && typeof current.data === 'object' && !Array.isArray(current.data)
        ? current.data
        : null;
    if (!nested) return current.id ? current : null;
    current = nested;
  }
  return null;
}

// Defensive validation for workflows coming off disk (or from a future
// store format): keep known fields, drop everything else, never throw.
function normalizeWorkflow(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = cleanId(raw.id);
  if (!id) return null;
  // Reject bare wrappers ({ id, updatedAt }) that carry no workflow field at
  // all, so store envelope leftovers never resurrect as empty workflows.
  const looksLikeWorkflow = Array.isArray(raw.steps)
    || typeof raw.title === 'string'
    || STEP_STATUSES.has(raw.status)
    || Number.isFinite(raw.startedAt)
    || Number.isFinite(raw.updatedAt);
  if (!looksLikeWorkflow) return null;
  const steps = normalizeSteps(raw.steps);
  for (let i = 0; i < steps.length; i++) {
    const stored = Array.isArray(raw.steps) ? raw.steps[i] : null;
    if (!stored || typeof stored !== 'object') continue;
    if (STEP_STATUSES.has(stored.status)) steps[i].status = stored.status;
    const note = cleanString(stored.note, MAX_NOTE);
    if (note) steps[i].note = note;
  }
  const startedAt = Number.isFinite(raw.startedAt) ? Math.max(0, Number(raw.startedAt)) : 0;
  const updatedAt = Number.isFinite(raw.updatedAt) ? Math.max(0, Number(raw.updatedAt)) : startedAt;
  const workflow = {
    id,
    title: cleanString(raw.title, MAX_TITLE) || 'Workflow',
    status: 'active',
    startedAt,
    updatedAt,
    steps,
  };
  // Recompute from step statuses; only when a payload lost its steps do we
  // trust the stored terminal status (never resurrect 'done' as 'active').
  const hasSteps = steps.length > 0;
  workflow.status = hasSteps
    ? recomputeStatus(workflow)
    : (raw.status === 'done' || raw.status === 'failed' ? raw.status : 'active');
  // A paused checkpoint comes back paused: full state kept, still frozen
  // until resume(). A terminal workflow can never be paused, so the flag is
  // only honored on an otherwise-active restore.
  workflow.paused = raw.paused === true && workflow.status === 'active';
  if (workflow.paused) workflow.status = 'paused';
  return workflow;
}

function createWorkflow(store) {
  const workflows = new Map(); // id -> workflow, insertion ordered
  const listeners = new Set();

  const canSave = () => Boolean(store) && typeof store.saveWorkflowCheckpoint === 'function';
  const canLoad = () => Boolean(store) && typeof store.loadWorkflowCheckpoints === 'function';

  // Fresh plain copy: callers can never mutate engine state through a read.
  function snapshot(workflow) {
    return {
      id: workflow.id,
      title: workflow.title,
      status: workflow.status,
      startedAt: workflow.startedAt,
      updatedAt: workflow.updatedAt,
      steps: workflow.steps.map((step) => ({
        id: step.id,
        title: step.title,
        toolHint: step.toolHint,
        status: step.status,
        note: step.note,
      })),
      progress: progressOf(workflow),
    };
  }

  // Derived per-run counters so status bar / sidebar (K4/K5) need not
  // recompute them. Failed and skipped steps count as finished progress;
  // `skipped` is also reported on its own so the UI can glyph them apart.
  function progressOf(workflow) {
    const total = workflow.steps.length;
    let done = 0;
    let failed = 0;
    let skipped = 0;
    let active = 0;
    let current = null;
    for (const step of workflow.steps) {
      if (step.status === 'done') done++;
      else if (step.status === 'failed') failed++;
      else if (step.status === 'skipped') skipped++;
      else if (step.status === 'active') {
        active++;
        if (!current) current = step.id;
      }
    }
    if (!current) {
      for (const step of workflow.steps) {
        if (step.status === 'pending') {
          current = step.id;
          break;
        }
      }
    }
    const finished = done + failed + skipped;
    return {
      total,
      done,
      failed,
      skipped,
      active,
      current,
      pct: total ? Math.round((finished / total) * 100) : 0,
      complete: total > 0 && finished === total,
    };
  }

  // Best-effort persistence; a broken store must never stop the engine.
  // saveWorkflowCheckpoint() (K15) returns a Promise<boolean> that resolves
  // after the debounced write; we do not await it, just make sure a rejection
  // can never surface as an unhandled one.
  function persist(workflow) {
    if (!canSave()) return null;
    const payload = serializeCheckpoint(workflow);
    try {
      const result = store.saveWorkflowCheckpoint(payload);
      if (result && typeof result.then === 'function') result.then(noop, noop);
    } catch (_) {
      return null;
    }
    return payload;
  }

  function noop() {}

  // Flat, JSON-only payload. `id` sits at the top level because the session
  // store (K15) derives its upsert key from data.id / data.taskId.
  function serializeCheckpoint(workflow) {
    return {
      kind: 'workflow',
      version: WORKFLOW_VERSION,
      id: workflow.id,
      title: workflow.title,
      status: workflow.status,
      paused: workflow.paused === true,
      startedAt: workflow.startedAt,
      updatedAt: workflow.updatedAt,
      steps: workflow.steps.map((step) => ({
        id: step.id,
        title: step.title,
        toolHint: step.toolHint,
        status: step.status,
        note: step.note,
      })),
    };
  }

  function emit(event) {
    if (listeners.size === 0) return;
    const payload = Object.freeze({ ...event });
    for (const listener of Array.from(listeners)) {
      try {
        listener(payload);
      } catch (_) {
        // A broken subscriber must not break the engine.
      }
    }
  }

  function evict() {
    while (workflows.size > MAX_WORKFLOWS) {
      let oldest = null;
      for (const workflow of workflows.values()) {
        if (!oldest || workflow.updatedAt < oldest.updatedAt) oldest = workflow;
      }
      if (!oldest) break;
      workflows.delete(oldest.id);
    }
  }

  function begin(taskId, title, steps) {
    const id = cleanId(taskId);
    if (!id) return null;
    const now = Date.now();
    const workflow = {
      id,
      title: cleanString(title, MAX_TITLE) || 'Workflow',
      status: 'active',
      startedAt: now,
      updatedAt: now,
      steps: normalizeSteps(steps),
    };
    workflows.set(id, workflow); // a re-begin restarts the task
    evict();
    persist(workflow);
    emit({
      type: 'begin',
      taskId: id,
      stepId: null,
      stepTitle: null,
      status: 'begin',
      note: workflow.title,
      at: now,
      workflow: snapshot(workflow),
    });
    return snapshot(workflow);
  }

  function step(taskId, stepId, status, note) {
    const id = cleanId(taskId);
    const sid = cleanId(stepId);
    const next = typeof status === 'string' ? status : '';
    if (!id || !sid || !STEP_EVENTS.has(next)) return null;
    const workflow = workflows.get(id);
    // Paused workflows keep their state but refuse to advance.
    if (!workflow || workflow.paused) return null;
    const target = workflow.steps.find((step) => step.id === sid);
    if (!target) return null;
    const cleanNote = typeof note === 'string' && note ? cleanString(note, MAX_NOTE) : null;
    if (target.status === next && target.note === cleanNote) return snapshot(workflow);
    const now = Date.now();
    target.status = next;
    target.note = cleanNote;
    workflow.status = recomputeStatus(workflow);
    workflow.updatedAt = now;
    persist(workflow);
    emit({
      type: 'step',
      taskId: id,
      stepId: sid,
      stepTitle: target.title,
      status: next,
      note: cleanNote,
      at: now,
      workflow: snapshot(workflow),
    });
    return snapshot(workflow);
  }

  function checkpoint(taskId) {
    const id = cleanId(taskId);
    if (!id) return null;
    const workflow = workflows.get(id);
    if (!workflow) return null;
    return persist(workflow); // payload, or null without store support
  }

  // — 1.6.0 operator controls (X18, additive) ————————————————

  // Freeze a workflow. State (steps, notes, counters) is untouched and still
  // auto-persists; only advancement stops. Idempotent for an already-paused
  // task; pausing a terminal workflow is rejected with null.
  function pause(taskId) {
    const id = cleanId(taskId);
    if (!id) return null;
    const workflow = workflows.get(id);
    if (!workflow) return null;
    if (workflow.paused) return snapshot(workflow);
    if (workflow.status !== 'active') return null;
    const now = Date.now();
    workflow.paused = true;
    workflow.status = 'paused';
    workflow.updatedAt = now;
    persist(workflow);
    emit({
      type: 'paused',
      taskId: id,
      stepId: null,
      stepTitle: null,
      status: 'paused',
      note: null,
      at: now,
      workflow: snapshot(workflow),
    });
    return snapshot(workflow);
  }

  // Unfreeze a paused workflow and recompute its status from the step list
  // (a failed step stays failed — use retry() for that). Idempotent for a
  // task that is not paused.
  function resume(taskId) {
    const id = cleanId(taskId);
    if (!id) return null;
    const workflow = workflows.get(id);
    if (!workflow) return null;
    if (!workflow.paused) return snapshot(workflow);
    const now = Date.now();
    workflow.paused = false;
    workflow.status = recomputeStatus(workflow);
    workflow.updatedAt = now;
    persist(workflow);
    emit({
      type: 'resumed',
      taskId: id,
      stepId: null,
      stepTitle: null,
      status: 'resumed',
      note: null,
      at: now,
      workflow: snapshot(workflow),
    });
    return snapshot(workflow);
  }

  // Re-run a failed step: clears the failure (note replaced when one is
  // given, otherwise wiped for the fresh attempt), sets the step active and
  // flips a failed workflow back to active.
  function retry(taskId, stepId, note) {
    const id = cleanId(taskId);
    const sid = cleanId(stepId);
    if (!id || !sid) return null;
    const workflow = workflows.get(id);
    if (!workflow || workflow.paused) return null;
    const target = workflow.steps.find((step) => step.id === sid);
    if (!target || target.status !== 'failed') return null;
    const now = Date.now();
    target.status = 'active';
    target.note = typeof note === 'string' && note ? cleanString(note, MAX_NOTE) : null;
    workflow.status = recomputeStatus(workflow);
    workflow.updatedAt = now;
    persist(workflow);
    emit({
      type: 'retried',
      taskId: id,
      stepId: sid,
      stepTitle: target.title,
      status: 'active',
      note: target.note,
      at: now,
      workflow: snapshot(workflow),
    });
    return snapshot(workflow);
  }

  // Mark a pending, active or failed step as skipped and let progress move
  // on to the next non-terminal step (progressOf's `current` picks it up).
  // Done/skipped steps cannot be skipped again.
  function skip(taskId, stepId, note) {
    const id = cleanId(taskId);
    const sid = cleanId(stepId);
    if (!id || !sid) return null;
    const workflow = workflows.get(id);
    if (!workflow || workflow.paused) return null;
    const target = workflow.steps.find((step) => step.id === sid);
    if (!target || target.status === 'done' || target.status === 'skipped') return null;
    const now = Date.now();
    target.status = 'skipped';
    target.note = typeof note === 'string' && note ? cleanString(note, MAX_NOTE) : target.note;
    workflow.status = recomputeStatus(workflow);
    workflow.updatedAt = now;
    persist(workflow);
    emit({
      type: 'skipped',
      taskId: id,
      stepId: sid,
      stepTitle: target.title,
      status: 'skipped',
      note: target.note,
      at: now,
      workflow: snapshot(workflow),
    });
    return snapshot(workflow);
  }

  // UI-facing counters ({total, done, failed, skipped, active, current, pct,
  // complete}) for one task, or null when unknown.
  function progress(taskId) {
    const id = cleanId(taskId);
    if (!id) return null;
    const workflow = workflows.get(id);
    return workflow ? progressOf(workflow) : null;
  }

  // Fresh copy of the current step list with statuses, or null when unknown.
  function steps(taskId) {
    const id = cleanId(taskId);
    if (!id) return null;
    const workflow = workflows.get(id);
    if (!workflow) return null;
    return workflow.steps.map((step) => ({
      id: step.id,
      title: step.title,
      toolHint: step.toolHint,
      status: step.status,
      note: step.note,
    }));
  }

  // Async on purpose: loadWorkflowCheckpoints() may hit the filesystem.
  // Callers can simply `await workflow.resumeLatest()`. Supports stores whose
  // load is sync or thenable, returning an array, {checkpoints: []} or a map.
  async function resumeLatest() {
    if (!canLoad()) return null;
    let raw;
    try {
      raw = store.loadWorkflowCheckpoints();
    } catch (_) {
      return null;
    }
    if (raw && typeof raw.then === 'function') {
      try {
        raw = await raw;
      } catch (_) {
        return null;
      }
    }
    const entries = Array.isArray(raw)
      ? raw
      : raw && Array.isArray(raw.checkpoints)
        ? raw.checkpoints
        : raw && typeof raw === 'object'
          ? Object.values(raw)
          : [];
    // One entry per workflow id — last write wins, mirroring the session
    // store's upsert (K15 keeps only the newest write per id). A store that
    // hands us a full history therefore collapses to its newest state.
    const byId = new Map();
    for (const entry of entries) {
      const workflow = normalizeWorkflow(unwrapCheckpoint(entry));
      if (workflow) byId.set(workflow.id, workflow);
    }
    let latest = null;
    for (const workflow of byId.values()) {
      // Active workflows resume advancing; paused ones come back paused with
      // their full step list so the operator can resume/retry/skip them.
      if (workflow.status !== 'active' && workflow.status !== 'paused') continue;
      const existing = workflows.get(workflow.id);
      // Memory wins when it is at least as fresh as the checkpoint.
      if (existing && existing.updatedAt >= workflow.updatedAt) continue;
      workflows.set(workflow.id, workflow);
      evict();
      emit({
        type: 'resumed',
        taskId: workflow.id,
        stepId: null,
        stepTitle: null,
        status: 'resumed',
        note: workflow.title,
        at: workflow.updatedAt,
        workflow: snapshot(workflow),
      });
      // >= so a later-listed workflow wins an updatedAt tie (same write ms):
      // last write wins, matching the store's upsert order.
      if (!latest || workflow.updatedAt >= latest.updatedAt) latest = workflow;
    }
    // Nothing newer on disk: fall back to the most recent unfinished
    // workflow already tracked in memory (active or paused) so resumeLatest()
    // always answers "what should I continue?" — title and step list
    // included in the snapshot.
    return latest ? snapshot(latest) : latestResumable();
  }

  function get(taskId) {
    const id = cleanId(taskId);
    if (!id) return null;
    const workflow = workflows.get(id);
    return workflow ? snapshot(workflow) : null;
  }

  function active() {
    let best = null;
    for (const workflow of workflows.values()) {
      if (workflow.status !== 'active') continue;
      if (!best || workflow.updatedAt > best.updatedAt) best = workflow;
    }
    return best ? snapshot(best) : null;
  }

  // Most recent unfinished workflow (active or paused). Used by resumeLatest()
  // as the in-memory fallback; unlike active() it also offers paused tasks —
  // they are not done and their state is exactly what should be continued.
  function latestResumable() {
    let best = null;
    for (const workflow of workflows.values()) {
      if (workflow.status !== 'active' && workflow.status !== 'paused') continue;
      if (!best || workflow.updatedAt > best.updatedAt) best = workflow;
    }
    return best ? snapshot(best) : null;
  }

  function list() {
    return Array.from(workflows.values()).map(snapshot);
  }

  function onStep(cb) {
    if (typeof cb !== 'function') return () => {};
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  }

  return {
    // K14 contract, preserved verbatim:
    begin, step, checkpoint, resumeLatest, get, active, list, onStep,
    // 1.6.0 additions (X18):
    pause, resume, retry, skip, progress, steps,
  };
}

module.exports = { createWorkflow };
