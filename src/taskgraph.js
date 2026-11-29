'use strict';

// Task graph for HHR 1.5.3 "Foundry" (SPEC-161 A1, carried by SPEC-153).
//
// createTaskGraph({ request }) — dependency-aware execution DAG. This is the
// "HHR Swarm" core (owner's brief, SPEC-153): independent tasks execute
// concurrently (bounded), dependent tasks wait for their prerequisites, and
// a failure produces ONE targeted repair task instead of restarting the job.
//
// Per-task machine-readable contract (inputs, allowedFiles, deps, verify,
// completion evidence slot):
//   {
//     id, title,
//     kind: 'research' | 'build' | 'review' | 'verify' | 'repair',
//     files: [],                     // allowed files for this task
//     deps: [],                      // prerequisite task ids
//     verify: { command } | null,    // DECLARATIVE only — never executed here
//     instructions,                  // inputs handed to the executor
//     status: 'pending'|'running'|'done'|'failed'|'blocked',
//     evidence: null | JSON value,   // completion evidence slot
//     error, errorCategory,          // failure detail (A10 typed categories)
//     attempts,                      // done/failed marks seen
//     repairOf, repairAttempt,       // lineage when this is a repair task
//     repairAttempted, repairTaskId, // one auto repair per failed task
//     repairedBy,                    // set on the original when repair succeeds
//   }
//
// API (exactly the SPEC-161 A1 surface):
//   addTask({ id, title, kind, files, deps, verify, instructions }) -> task
//       throws on duplicate id, unknown dep, bad kind, or a dep set that
//       closes a dependency cycle.
//   addDep(id, depId)               add one prerequisite edge (cycle-checked).
//   ready()                         pending tasks whose deps are all 'done'.
//   mark(id, { status, evidence?, error?, errorCategory? })
//   get(id) / all() / failed() / repairables()
//       Snapshots, never live references. repairables(): failed tasks with no
//       repair attempt yet.
//   addRepairTask(failedId) -> task kind 'repair', deps [failedId], inherits
//       files/verify/instructions (+ a "[repair]" note with the failure).
//   toJSON() / load(state)          persistence for A12 session_store.
//   run(executor, { concurrency = 2 }) -> Promise<result>
//       Executes in dependency order; independent tasks run concurrently
//       bounded by `concurrency`; emits onTask(cb) events; on failure marks
//       the task failed and auto-adds ONE repair task (targeted repair, not
//       a full restart). executor(snapshot) may return any value (stored as
//       the task's evidence) or throw (task marked failed; err.message ->
//       error, err.category -> errorCategory).
//   onTask(cb) -> unsubscribe
//       Events: 'added' | 'dep-added' | 'start' | 'done' | 'failed' |
//       'repair' | 'repaired' | 'status'. Payload: { type, task, ... } where
//       `task` is a post-change snapshot; status moves also carry from/to.
//   summary() -> { total, done, failed, running, pending }
//
// Semantics worth knowing:
// - Pure state machine: no timers, no I/O, no clock reads — deterministic
//   given the same call sequence. `verify` is metadata consumed by the
//   executor/orchestrator; A3 verify.js runs commands, never this module.
// - ready() is strict (deps all 'done'). run() additionally picks repair
//   tasks whose repair target failed — that is the targeted-repair path.
// - mark(..., 'failed') cascade-blocks transitive pending dependents
//   ('blocked'). Blocked tasks still count under `pending` in summary()
//   (total = done + failed + running + pending always holds). They never
//   auto-unblock; the orchestrator decides (developer control).
// - A successful repair task links back via original.repairedBy ('repaired'
//   event). Auto-repair never chains: a failed repair task is a final
//   failure. Manual addRepairTask() stays allowed on any failed id.
// - run() reconciles stale 'running' tasks left by a recovered session
//   (SPEC-153): they are marked failed ('interrupted') and get the one auto
//   repair task, then execute like any other repair.
// - run() waits on executor promises; timeouts are the executor's concern
//   (verify.js / tools.js own those). Re-entrant run() throws.
// - load() applies saved state verbatim (statuses included), drops dep edges
//   that would close a cycle or reference missing tasks, and emits nothing.

const GRAPH_VERSION = 1;

const MAX_TASKS = 200;        // in-memory tasks kept at once (incl. repairs)
const MAX_ID = 100;           // user-supplied id length cap
const MAX_TITLE = 200;
const MAX_REQUEST = 2000;
const MAX_INSTRUCTIONS = 4000;
const MAX_FILES = 64;         // allowed files per task
const MAX_FILE = 400;         // path length cap per entry
const MAX_DEPS = 32;          // prerequisite edges per task
const MAX_COMMAND = 1000;     // verify.command length cap
const MAX_ERROR = 800;
const MAX_CATEGORY = 40;
const MAX_CONCURRENCY = 64;
const DEFAULT_CONCURRENCY = 2;

const KINDS = new Set(['research', 'build', 'review', 'verify', 'repair']);
const STATUSES = new Set(['pending', 'running', 'done', 'failed', 'blocked']);

// mark() -> event type for terminal/active statuses; anything else is 'status'.
const STATUS_EVENTS = { running: 'start', done: 'done', failed: 'failed' };

function cleanString(value, limit) {
  if (typeof value !== 'string') return '';
  return value.replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '').slice(0, limit);
}

// Identifiers are trimmed on top of cleanString so whitespace-only ids can
// never collide with real task ids.
function cleanId(value) {
  return cleanString(value, MAX_ID).trim();
}

// JSON-safe deep copy; unusable values collapse to null. Keeps every read
// (get/all/ready/events) a snapshot so callers can never mutate graph state.
function snap(value) {
  if (value === undefined) return null;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch (err) {
    return null;
  }
}

function sanitizeFiles(files) {
  if (!Array.isArray(files)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of files) {
    if (typeof raw !== 'string') continue;
    const file = cleanString(raw, MAX_FILE).trim();
    if (!file || seen.has(file)) continue;
    seen.add(file);
    out.push(file);
    if (out.length >= MAX_FILES) break;
  }
  return out;
}

function sanitizeDeps(deps) {
  if (!Array.isArray(deps)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of deps) {
    const dep = cleanId(raw);
    if (!dep || seen.has(dep)) continue;
    seen.add(dep);
    out.push(dep);
    if (out.length >= MAX_DEPS) break;
  }
  return out;
}

// verify is declarative metadata: only { command } survives sanitization.
function sanitizeVerify(verify) {
  if (!verify || typeof verify !== 'object') return null;
  const command = cleanString(verify.command, MAX_COMMAND).trim();
  return command ? { command } : null;
}

function sanitizeCount(value) {
  const n = typeof value === 'number' && isFinite(value) ? Math.floor(value) : 0;
  return n > 0 ? n : 0;
}

function sanitizeConcurrency(value) {
  if (typeof value !== 'number' || !isFinite(value) || value < 1) {
    return DEFAULT_CONCURRENCY;
  }
  return Math.min(MAX_CONCURRENCY, Math.floor(value));
}

function newTask(id, kind, status) {
  return {
    id,
    title: id,
    kind,
    files: [],
    deps: [],
    verify: null,
    instructions: '',
    status,
    evidence: null,
    error: null,
    errorCategory: null,
    attempts: 0,
    repairOf: null,
    repairAttempt: 0,
    repairAttempted: false,
    repairTaskId: null,
    repairedBy: null,
  };
}

function createTaskGraph(opts) {
  let request = cleanString(opts && opts.request, MAX_REQUEST);
  const tasks = new Map(); // id -> live task record
  const order = [];        // task ids in creation order (deterministic picks)
  let listeners = [];
  let running = false;

  function emit(event) {
    for (const cb of listeners.slice()) {
      try {
        cb(event);
      } catch (err) {
        // A broken listener must never corrupt graph state or the run loop.
      }
    }
  }

  // Canonical stored id for a lookup (exact first, cleaned as fallback).
  function findId(id) {
    if (typeof id !== 'string') return null;
    if (tasks.has(id)) return id;
    const cleaned = cleanId(id);
    return tasks.has(cleaned) ? cleaned : null;
  }

  function requireTask(id, what) {
    const key = findId(id);
    const task = key ? tasks.get(key) : null;
    if (!task) throw new Error(what + ': unknown task "' + id + '"');
    return task;
  }

  // True when `fromId` transitively depends on `targetId` (following deps).
  function dependsOn(fromId, targetId, seen) {
    const task = tasks.get(fromId);
    if (!task) return false;
    const visited = seen || new Set();
    if (visited.has(fromId)) return false;
    visited.add(fromId);
    for (const depId of task.deps) {
      if (depId === targetId) return true;
      if (dependsOn(depId, targetId, visited)) return true;
    }
    return false;
  }

  // Adding edges id -> depIds closes a cycle iff id is reachable from any of
  // them through existing dep edges.
  function wouldCycle(id, depIds) {
    for (const depId of depIds) {
      if (depId === id) return true;
      if (dependsOn(depId, id)) return true;
    }
    return false;
  }

  function addTask(spec) {
    if (!spec || typeof spec !== 'object') {
      throw new TypeError('addTask(spec): spec object required');
    }
    const id = cleanId(spec.id);
    if (!id) throw new TypeError('addTask: id is required');
    if (tasks.has(id)) throw new Error('addTask: duplicate task id "' + id + '"');
    if (!KINDS.has(spec.kind)) {
      throw new TypeError('addTask: kind must be one of research|build|review|verify|repair');
    }
    if (order.length >= MAX_TASKS) {
      throw new Error('addTask: task cap reached (' + MAX_TASKS + ')');
    }
    const deps = sanitizeDeps(spec.deps);
    if (wouldCycle(id, deps)) {
      throw new Error('addTask: deps for "' + id + '" close a dependency cycle');
    }
    for (const depId of deps) {
      if (!tasks.has(depId)) {
        throw new Error('addTask: unknown dep "' + depId + '" for task "' + id + '"');
      }
    }
    const task = newTask(id, spec.kind, 'pending');
    task.title = cleanString(spec.title, MAX_TITLE) || id;
    task.files = sanitizeFiles(spec.files);
    task.deps = deps;
    task.verify = sanitizeVerify(spec.verify);
    task.instructions = cleanString(spec.instructions, MAX_INSTRUCTIONS);
    tasks.set(id, task);
    order.push(id);
    emit({ type: 'added', task: snap(task) });
    return snap(task);
  }

  function addDep(id, depId) {
    const task = requireTask(id, 'addDep');
    const dep = cleanId(depId);
    if (!dep) throw new TypeError('addDep: depId is required');
    if (!tasks.has(dep)) throw new Error('addDep: unknown dep "' + dep + '"');
    if (task.deps.indexOf(dep) !== -1) return snap(task); // idempotent no-op
    if (task.deps.length >= MAX_DEPS) {
      throw new Error('addDep: dep cap reached (' + MAX_DEPS + ') for "' + task.id + '"');
    }
    if (wouldCycle(task.id, [dep])) {
      throw new Error('addDep: "' + dep + '" -> "' + task.id + '" closes a dependency cycle');
    }
    task.deps.push(dep);
    emit({ type: 'dep-added', task: snap(task), depId: dep });
    return snap(task);
  }

  function depsDone(task) {
    for (const depId of task.deps) {
      const dep = tasks.get(depId);
      if (!dep || dep.status !== 'done') return false;
    }
    return true;
  }

  function ready() {
    const out = [];
    for (const id of order) {
      const task = tasks.get(id);
      if (task.status === 'pending' && depsDone(task)) out.push(snap(task));
    }
    return out;
  }

  // Cascade-block transitive pending dependents of a failed task so the DAG
  // shows exactly what cannot run anymore. Deterministic: creation order,
  // repeated to fixpoint so blocked tasks block their own dependents.
  function blockDependents(failedId) {
    const hit = new Set([failedId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const id of order) {
        if (hit.has(id)) continue;
        const task = tasks.get(id);
        if (task.status !== 'pending') continue;
        let blocked = false;
        for (const depId of task.deps) {
          if (hit.has(depId)) {
            blocked = true;
            break;
          }
        }
        if (blocked) {
          task.status = 'blocked';
          hit.add(id);
          changed = true;
        }
      }
    }
  }

  function mark(id, patch) {
    const task = requireTask(id, 'mark');
    if (!patch || typeof patch !== 'object') {
      throw new TypeError('mark(id, patch): patch object required');
    }
    if (!STATUSES.has(patch.status)) {
      throw new TypeError('mark: status must be one of pending|running|done|failed|blocked');
    }
    const from = task.status;
    if ('evidence' in patch) task.evidence = snap(patch.evidence);
    if (typeof patch.error === 'string') task.error = cleanString(patch.error, MAX_ERROR);
    if (typeof patch.errorCategory === 'string') {
      task.errorCategory = cleanString(patch.errorCategory, MAX_CATEGORY);
    }
    if (patch.status === 'done' || patch.status === 'failed') task.attempts += 1;
    task.status = patch.status;
    if (patch.status === 'failed') blockDependents(task.id);
    emit({
      type: STATUS_EVENTS[patch.status] || 'status',
      task: snap(task),
      from,
      to: patch.status,
    });
    return snap(task);
  }

  function get(id) {
    const key = findId(id);
    const task = key ? tasks.get(key) : null;
    return task ? snap(task) : null;
  }

  function all() {
    return order.map(function (id) {
      return snap(tasks.get(id));
    });
  }

  function failed() {
    return all().filter(function (task) {
      return task.status === 'failed';
    });
  }

  // failed + no repair attempt yet.
  function repairables() {
    return failed().filter(function (task) {
      return !task.repairAttempted;
    });
  }

  function addRepairTask(failedId) {
    const src = requireTask(failedId, 'addRepairTask');
    if (src.status !== 'failed') {
      throw new Error('addRepairTask: task "' + src.id + '" is not failed (status ' + src.status + ')');
    }
    if (order.length >= MAX_TASKS) {
      throw new Error('addRepairTask: task cap reached (' + MAX_TASKS + ')');
    }
    const base = src.id + ':repair';
    let repairId = base;
    let n = 2;
    while (tasks.has(repairId)) {
      repairId = base + ':' + n;
      n += 1;
    }
    const attempt = (src.repairAttempt || 0) + 1;
    const note = src.error
      ? '[repair] previous attempt failed (' + (src.errorCategory || 'unclassified') + '): ' + src.error
      : '[repair] previous attempt failed';
    const task = newTask(repairId, 'repair', 'pending');
    task.title = ('repair: ' + src.title).slice(0, MAX_TITLE);
    task.files = src.files.slice();
    task.deps = [src.id];
    task.verify = src.verify ? { command: src.verify.command } : null;
    task.instructions = cleanString(src.instructions + '\n' + note, MAX_INSTRUCTIONS);
    task.repairOf = src.id;
    task.repairAttempt = attempt;
    tasks.set(repairId, task);
    order.push(repairId);
    src.repairAttempted = true;
    src.repairTaskId = repairId;
    src.repairAttempt = attempt;
    emit({ type: 'repair', task: snap(task), repairOf: src.id });
    return snap(task);
  }

  // ONE targeted repair per failed task; never chained onto repair tasks
  // (a failed repair is a final failure). Used by run() only — manual
  // addRepairTask() stays available for every failed id.
  function maybeAutoRepair(task) {
    if (task.kind === 'repair') return;
    if (task.repairAttempted) return;
    if (order.length >= MAX_TASKS) return;
    try {
      addRepairTask(task.id);
    } catch (err) {
      // Bookkeeping must never reject the worker promise.
    }
  }

  function linkRepaired(repairTask, record) {
    if (!repairTask.repairOf) return;
    const original = tasks.get(repairTask.repairOf);
    if (!original || original.status !== 'failed') return;
    original.repairedBy = repairTask.id;
    record.repaired.push(original.id);
    emit({ type: 'repaired', task: snap(original), repairId: repairTask.id });
  }

  // Pending tasks that may start now. Strict dep rule for normal tasks; a
  // repair task may also start when its repair target has failed (that
  // failure is exactly what it repairs). This set is ready() plus that
  // repair exception — it is what run() schedules from.
  function pickableIds() {
    const out = [];
    for (const id of order) {
      const task = tasks.get(id);
      if (task.status !== 'pending') continue;
      let ok = true;
      for (const depId of task.deps) {
        const dep = tasks.get(depId);
        if (!dep) continue; // dangling edges are dropped at add/load time
        if (dep.status === 'done') continue;
        if (task.kind === 'repair' && task.repairOf === dep.id && dep.status === 'failed') continue;
        ok = false;
        break;
      }
      if (ok) out.push(id);
    }
    return out;
  }

  function spawn(task, executor, active, record) {
    const work = (async function () {
      try {
        mark(task.id, { status: 'running' });
      } catch (err) {
        return; // unreachable with valid state; stay defensive
      }
      try {
        const result = await executor(snap(task));
        mark(task.id, { status: 'done', evidence: result === undefined ? null : result });
        record.completed.push(task.id);
        linkRepaired(task, record);
      } catch (err) {
        try {
          const message = err && typeof err.message === 'string' ? err.message : String(err);
          const category = err && typeof err.category === 'string' ? err.category : null;
          mark(task.id, { status: 'failed', error: message, errorCategory: category });
          record.failedIds.push(task.id);
          maybeAutoRepair(task);
        } catch (err2) {
          // Never let repair bookkeeping reject the worker promise.
        }
      }
    })();
    const settled = work.then(
      function () {
        active.delete(settled);
      },
      function () {
        active.delete(settled);
      }
    );
    active.add(settled);
    return settled;
  }

  // SPEC-153 session recovery: tasks stuck at 'running' from an interrupted
  // session are marked failed and enter the normal one-repair path.
  function reconcileInterrupted(record) {
    const ids = order.slice();
    for (const id of ids) {
      const task = tasks.get(id);
      if (!task || task.status !== 'running') continue;
      mark(id, {
        status: 'failed',
        error: 'interrupted: recovered mid-task (stale running state)',
        errorCategory: 'interrupted',
      });
      record.failedIds.push(id);
      maybeAutoRepair(task);
    }
  }

  async function run(executor, opts) {
    if (typeof executor !== 'function') {
      throw new TypeError('run(executor, opts): executor must be a function');
    }
    if (running) throw new Error('run: task graph is already running');
    const concurrency = sanitizeConcurrency(opts && opts.concurrency);
    running = true;
    const active = new Set();
    const record = { completed: [], failedIds: [], repaired: [], blocked: [] };
    try {
      reconcileInterrupted(record);
      // No timers: every iteration either starts work (progress) or exits
      // once nothing is running and nothing is pickable. Picks follow
      // creation order; each spawn marks its task 'running' synchronously.
      for (;;) {
        const picks = pickableIds();
        for (const id of picks) {
          if (active.size >= concurrency) break;
          spawn(tasks.get(id), executor, active, record);
        }
        if (active.size === 0) break;
        await Promise.race(Array.from(active));
      }
      for (const id of order) {
        if (tasks.get(id).status === 'blocked') record.blocked.push(id);
      }
      return Object.assign(summary(), record);
    } finally {
      running = false;
    }
  }

  function onTask(cb) {
    if (typeof cb !== 'function') {
      throw new TypeError('onTask(cb): callback function required');
    }
    listeners.push(cb);
    return function unsubscribe() {
      listeners = listeners.filter(function (listener) {
        return listener !== cb;
      });
    };
  }

  function summary() {
    const counts = { total: order.length, done: 0, failed: 0, running: 0, pending: 0 };
    for (const id of order) {
      const status = tasks.get(id).status;
      if (status === 'done') counts.done += 1;
      else if (status === 'failed') counts.failed += 1;
      else if (status === 'running') counts.running += 1;
      else counts.pending += 1; // 'pending' + 'blocked'
    }
    return counts;
  }

  function toJSON() {
    return { version: GRAPH_VERSION, request, tasks: all() };
  }

  function blankTaskLike(raw) {
    const id = cleanId(raw.id);
    if (!id || tasks.has(id)) return null;
    const kind = KINDS.has(raw.kind) ? raw.kind : 'build';
    const status = STATUSES.has(raw.status) ? raw.status : 'pending';
    const task = newTask(id, kind, status);
    task.title = cleanString(raw.title, MAX_TITLE) || id;
    task.files = sanitizeFiles(raw.files);
    task.verify = sanitizeVerify(raw.verify);
    task.instructions = cleanString(raw.instructions, MAX_INSTRUCTIONS);
    task.evidence = 'evidence' in raw ? snap(raw.evidence) : null;
    task.error = typeof raw.error === 'string' ? cleanString(raw.error, MAX_ERROR) : null;
    task.errorCategory = typeof raw.errorCategory === 'string'
      ? cleanString(raw.errorCategory, MAX_CATEGORY)
      : null;
    task.attempts = sanitizeCount(raw.attempts);
    task.repairAttempt = sanitizeCount(raw.repairAttempt);
    task.repairAttempted = raw.repairAttempted === true;
    return task;
  }

  function load(state) {
    if (!state || typeof state !== 'object') {
      throw new TypeError('load(state): state object required');
    }
    if (running) throw new Error('load: cannot load while run is active');
    if (!Array.isArray(state.tasks)) {
      throw new TypeError('load: state.tasks must be an array');
    }
    tasks.clear();
    order.length = 0;
    request = cleanString(state.request, MAX_REQUEST);

    const created = [];
    for (const raw of state.tasks.slice(0, MAX_TASKS)) {
      if (!raw || typeof raw !== 'object') continue;
      const task = blankTaskLike(raw);
      if (!task) continue;
      tasks.set(task.id, task);
      order.push(task.id);
      created.push({ raw, task });
    }

    // Dep edges: drop unknown/self refs, dedupe, cap; cycle-closing edges are
    // re-validated to a fixpoint because a later-created task can complete a
    // cycle through edges accepted earlier in the same pass.
    for (const entry of created) {
      const deps = sanitizeDeps(entry.raw.deps);
      for (const depId of deps) {
        if (depId === entry.task.id) continue;
        if (entry.task.deps.length >= MAX_DEPS) break;
        if (entry.task.deps.indexOf(depId) === -1) entry.task.deps.push(depId);
      }
    }
    let changed = true;
    while (changed) {
      changed = false;
      for (const id of order.slice()) {
        const task = tasks.get(id);
        for (let i = task.deps.length - 1; i >= 0; i--) {
          const depId = task.deps[i];
          if (!tasks.has(depId) || dependsOn(depId, id)) {
            task.deps.splice(i, 1);
            changed = true;
          }
        }
      }
    }

    // Lineage links must point at tasks that actually exist after the restore.
    for (const entry of created) {
      const task = entry.task;
      task.repairOf = findId(entry.raw.repairOf);
      task.repairTaskId = findId(entry.raw.repairTaskId);
      task.repairedBy = findId(entry.raw.repairedBy);
    }
  }

  return {
    get request() { return request; }, // stays truthful across load()
    addTask,
    addDep,
    ready,
    mark,
    get,
    all,
    failed,
    repairables,
    addRepairTask,
    toJSON,
    load,
    run,
    onTask,
    summary,
  };
}

module.exports = { createTaskGraph };
