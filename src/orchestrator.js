'use strict';

// orchestrator.js — HHR 1.7.0 (R1 "plan as a task graph", keystone)
//
// Maps a planner plan onto a taskgraph DAG and executes it step by step with
// dependency-ordered scheduling and ONE targeted repair per failed task.
// Design source: docs/research/workflow-intelligence.md §R1 + §5.1/§5.2.
//
//   planToGraph(plan, { request })   plan.steps -> createTaskGraph tasks
//       - kind: step.kind when valid, else inferred from step.toolHint
//         (read/search/find/list -> research, write/edit/patch -> build,
//         run_command -> verify), else from whole-word title keywords
//         (verify/test/lint -> verify, review/audit -> review,
//         find/locate/scan -> research; setup/install/release stay build),
//         default build.
//       - verify: step.verify ("cmd" or { command }) or
//         step.constraints.verify; the planner's literal { verify: 'command' }
//         flag carries no command text and maps to no verify task.
//       - deps: explicit step.deps kept only when they reference an
//         already-added (earlier) task id — acyclic by construction; when the
//         plan declares no deps at all, steps chain sequentially in declared
//         order, preserving the flat loop's ordering semantics.
//       - unusable steps (no title) are skipped; a step whose id collides is
//         re-id'd with a suffix; a step that cannot be added at all is
//         skipped. planToGraph throws only when NO step could be added.
//
//   createOrchestrator({ graph, executeTask, onEvent, verifyTask, repair,
//   signal }) -> { run({ concurrency = 2 }) }
//       - executeTask(task) is the agent's tool loop scoped to ONE step
//         (agent.js wires it to a focused runTurnCore with the step as
//         question + files context). Resolve = step done (return value is
//         stored as the task's evidence); throw = step failed
//         (err.message -> error, err.category -> errorCategory).
//       - onEvent receives { phase: 'task-step', taskId, status, ... }
//         events: pending (repair task added), running, done, failed.
//       - Failed tasks get exactly ONE targeted repair task via
//         graph.addRepairTask() (never chained: a failed repair is final,
//         matching the taskgraph invariant). The repair task inherits
//         files/verify/instructions, deps on its failed target, and runs as
//         soon as that target has failed. Category-specific repair
//         instructions come from repair.js planRepair() and are composed
//         onto the prompt the executor sees for repair tasks — the stored
//         task text stays addRepairTask's own; verify commands pass through
//         untouched (repair.js invariant: never weaken verification).
//       - Dep-satisfaction is orchestrator-owned: taskgraph docs state
//         blocked tasks "never auto-unblock; the orchestrator decides".
//         A dep counts as satisfied when it is done, failed and successfully
//         repaired (its repair task completed — tracked here because
//         taskgraph marks repairedBy only on its own run()), or — for a
//         repair task — is exactly its failed target. Dependents un-block by
//         this rule and rejoin scheduling.
//       - verifyTask(task, command) is the declarative per-step verify hook
//         (task.verify.command runs AFTER the step succeeds; a failing
//         verify fails the step with category 'assertion'). Optional.
//       - signal (optional AbortSignal) stops NEW scheduling: queued steps
//         fail fast with category 'interrupted', in-flight steps finish,
//         and no repair tasks are spawned for the interruption.
//       - run() returns the final graph summary:
//         { total, done, failed, running, pending, completed[], failedIds[],
//           repaired[], blocked[], repairsAdded[], canceled? }.
//
// Scheduling loop (bounded, no timers): each pass un-blocks newly satisfied
// dependents, adds due repair tasks, spawns every pickable pending task up
// to `concurrency`, and waits for one in-flight task to settle. Every task
// executes at most once and repair tasks are bounded by the one-per-failure
// invariant, so the loop always terminates. Pure orchestration: no I/O, no
// clock reads — execution belongs to executeTask/verifyTask.

const { createTaskGraph } = require('./taskgraph');

// repair.js is optional at the orchestrator level: without it failures keep
// the plain taskgraph repair note instead of category-specific instructions.
let repairModule = null;
try { repairModule = require('./repair'); } catch (_) { repairModule = null; }

const KIND_BY_HINT = {
  read_file: 'research',
  search_files: 'research',
  find_files: 'research',
  list_files: 'research',
  write_file: 'build',
  edit_file: 'build',
  apply_patch: 'build',
  run_command: 'verify',
};
// Title-keyword fallback when neither an explicit kind nor a mapped toolHint
// exists. Whole words only — "run test suite" -> verify, "rewrite validator"
// stays build. setup/install/release/publish/deploy keywords are mutation
// work and land on the 'build' default, which covers them.
const KIND_BY_KEYWORD = [
  [/\b(?:verify|test|tests|testing|lint|typecheck|validate|assert|smoke|regression)\b/i, 'verify'],
  [/\b(?:review|audit)\b/i, 'review'],
  [/\b(?:find|locate|search|scan|inspect|explore|investigate|analyze|analyse|read)\b/i, 'research'],
];
const VALID_KINDS = new Set(['research', 'build', 'review', 'verify']);
const MAX_PLAN_STEPS = 12;        // mirrors agent.js MAX_PLAN_STEPS
const MAX_FILES = 64;             // mirrors taskgraph MAX_FILES
const MAX_VERIFY_COMMAND = 1000;  // mirrors taskgraph MAX_COMMAND
const MAX_INSTRUCTIONS = 4000;    // mirrors taskgraph MAX_INSTRUCTIONS
const MAX_CONCURRENCY = 64;       // mirrors taskgraph MAX_CONCURRENCY

function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, max);
}

function kindForStep(step) {
  const explicit = typeof step.kind === 'string' ? step.kind.trim().toLowerCase() : '';
  if (VALID_KINDS.has(explicit)) return explicit;
  const hint = typeof step.toolHint === 'string' ? step.toolHint.trim().toLowerCase() : '';
  if (KIND_BY_HINT[hint]) return KIND_BY_HINT[hint];
  const title = typeof step.title === 'string' ? step.title : '';
  for (const [pattern, kind] of KIND_BY_KEYWORD) {
    if (pattern.test(title)) return kind;
  }
  return 'build';
}

// Only a real command text becomes declarative verify metadata. The planner
// constraint shape { verify: 'command' } is a flag ("verify by running a
// command"), not a command — it yields no verify task by itself.
function verifyForStep(step) {
  const direct = step.verify;
  if (typeof direct === 'string' && direct.trim()) {
    return { command: direct.trim().slice(0, MAX_VERIFY_COMMAND) };
  }
  if (direct && typeof direct === 'object' && typeof direct.command === 'string' && direct.command.trim()) {
    return { command: direct.command.trim().slice(0, MAX_VERIFY_COMMAND) };
  }
  const constraints = step.constraints;
  if (constraints && typeof constraints === 'object') {
    const flag = typeof constraints.verify === 'string' ? constraints.verify.trim() : '';
    if (flag && flag.toLowerCase() !== 'command') {
      return { command: flag.slice(0, MAX_VERIFY_COMMAND) };
    }
    if (constraints.verify && typeof constraints.verify === 'object'
      && typeof constraints.verify.command === 'string' && constraints.verify.command.trim()) {
      return { command: constraints.verify.command.trim().slice(0, MAX_VERIFY_COMMAND) };
    }
  }
  return null;
}

function filesForStep(step) {
  const raw = Array.isArray(step.files) ? step.files : [];
  const seen = new Set();
  const out = [];
  for (const entry of raw) {
    const file = cleanText(entry, 400);
    if (!file || seen.has(file)) continue;
    seen.add(file);
    out.push(file);
    if (out.length >= MAX_FILES) break;
  }
  return out;
}

// Add one plan step as a task; returns the stored snapshot or null when the
// step cannot be represented. Duplicate ids get a suffix; a step whose deps
// cannot be honored runs dep-free rather than being lost.
function addStepTask(graph, spec, declaredId, seq) {
  const base = typeof declaredId === 'string' && declaredId.trim() ? declaredId.trim() : `step_${seq}`;
  let id = base;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const deps = attempt === 1 ? (spec.deps || []).filter((dep) => dep && dep !== id) : [];
    try {
      return graph.addTask({
        id,
        title: spec.title,
        kind: spec.kind,
        files: spec.files,
        deps,
        verify: spec.verify,
        instructions: spec.instructions,
      });
    } catch (err) {
      const message = String((err && err.message) || err);
      if (/duplicate task id/i.test(message)) {
        id = `${base}_${attempt + 1}`;
        continue;
      }
      if (attempt === 1) continue; // drop the dep edges and retry once
      return null;
    }
  }
  return null;
}

function planToGraph(plan, opts) {
  if (!plan || typeof plan !== 'object' || !Array.isArray(plan.steps) || !plan.steps.length) {
    throw new TypeError('planToGraph(plan): plan with a non-empty steps array is required');
  }
  const request = cleanText((opts && opts.request) || plan.summary || plan.question || '', 2000);
  const graph = createTaskGraph({ request });
  const steps = plan.steps.slice(0, MAX_PLAN_STEPS);
  const hasExplicitDeps = steps.some((step) => step && typeof step === 'object'
    && Array.isArray(step.deps) && step.deps.length > 0);
  const idMap = new Map(); // declared plan id -> stored task id
  let previousId = null;
  let seq = 0;
  let added = 0;
  for (const step of steps) {
    if (!step || typeof step !== 'object') continue;
    const title = cleanText(step.title || step.name || step.action, 200);
    if (!title) continue;
    seq += 1;
    const declaredId = typeof step.id === 'string' ? step.id.trim() : '';
    const files = filesForStep(step);
    const instructionParts = [cleanText(step.instructions, MAX_INSTRUCTIONS) || title];
    if (files.length) instructionParts.push('Files in scope: ' + files.join(', '));
    const deps = [];
    if (hasExplicitDeps) {
      const declared = Array.isArray(step.deps) ? step.deps : [];
      for (const dep of declared) {
        const key = typeof dep === 'string' ? dep.trim() : '';
        const mapped = key ? idMap.get(key) : null;
        if (mapped) deps.push(mapped);
      }
    } else if (previousId) {
      deps.push(previousId); // sequential chain: preserves flat-loop ordering
    }
    const task = addStepTask(graph, {
      title,
      kind: kindForStep(step),
      files,
      deps,
      verify: verifyForStep(step),
      instructions: instructionParts.join('\n').slice(0, MAX_INSTRUCTIONS),
    }, declaredId, seq);
    if (!task) { seq -= 1; continue; }
    if (declaredId) idMap.set(declaredId, task.id);
    previousId = task.id;
    added += 1;
  }
  if (!added) throw new TypeError('planToGraph: no usable plan steps');
  return graph;
}

function createOrchestrator(opts) {
  if (!opts || typeof opts !== 'object') {
    throw new TypeError('createOrchestrator(opts): options object required');
  }
  const graph = opts.graph;
  if (!graph || typeof graph.addTask !== 'function' || typeof graph.mark !== 'function'
    || typeof graph.addRepairTask !== 'function' || typeof graph.repairables !== 'function') {
    throw new TypeError('createOrchestrator({ graph }): a taskgraph instance is required');
  }
  if (typeof opts.executeTask !== 'function') {
    throw new TypeError('createOrchestrator({ executeTask }): executor function required');
  }
  const executeTask = opts.executeTask;
  const verifyTask = typeof opts.verifyTask === 'function' ? opts.verifyTask : null;
  const signal = opts.signal && typeof opts.signal.aborted === 'boolean' ? opts.signal : null;
  const repair = opts.repair && typeof opts.repair.diagnose === 'function'
    && typeof opts.repair.planRepair === 'function'
    ? opts.repair
    : (repairModule && typeof repairModule.createRepair === 'function'
      ? repairModule.createRepair() : null);

  function emit(event) {
    if (typeof opts.onEvent === 'function') {
      try { opts.onEvent(event); } catch (_) { /* listeners never break the run */ }
    }
  }
  function aborted() { return Boolean(signal && signal.aborted); }
  function isAbortError(err) {
    return Boolean(err) && (err.name === 'AbortError' || /aborted/i.test(String(err.message || '')));
  }

  function diagnoseFailure(value) {
    if (repair) {
      try { return repair.diagnose(value); } catch (_) { /* fall through */ }
    }
    return { category: 'infra', detail: cleanText(typeof value === 'string' ? value : '', 200) };
  }

  // Originals whose repair task completed successfully. taskgraph sets
  // repairedBy only on its own run(); this orchestrator owns scheduling, so
  // it tracks the same fact here.
  const repairedIds = new Set();

  // Category-specific repair instructions (repair.js planRepair), composed
  // onto the prompt the executor sees for repair tasks. Same files, same
  // verify command — planRepair never weakens either.
  function instructionsFor(task) {
    const base = task.instructions || task.title;
    if (task.kind !== 'repair' || !task.repairOf || !repair) return base;
    const original = graph.get(task.repairOf);
    if (!original) return base;
    const diagnosis = original.errorCategory
      ? { category: original.errorCategory, detail: original.error || '' }
      : diagnoseFailure(original.error || original);
    try {
      const spec = repair.planRepair(original, diagnosis);
      if (spec && spec.instructions) return `${spec.instructions}\n${base}`;
    } catch (_) { /* stored note still applies */ }
    return base;
  }

  async function runOne(task) {
    if (aborted()) throw abortedSignalError();
    emit({ phase: 'task-step', taskId: task.id, status: 'running', title: task.title, kind: task.kind });
    const instructions = instructionsFor(task);
    const effective = instructions === (task.instructions || task.title)
      ? task
      : Object.assign({}, task, { instructions });
    try {
      const evidence = await executeTask(effective);
      if (task.verify && task.verify.command && verifyTask) {
        const check = await verifyTask(task, task.verify.command);
        if (!check || check.passed !== true) {
          const failure = new Error(`Step verify failed: ${task.verify.command}`
            + (check && check.exitCode != null ? ` (exit ${check.exitCode})` : ''));
          failure.category = 'assertion';
          failure.detail = check && typeof check.output === 'string' ? check.output.slice(0, 400) : '';
          throw failure;
        }
      }
      if (task.repairOf) repairedIds.add(task.repairOf);
      emit({ phase: 'task-step', taskId: task.id, status: 'done', title: task.title, kind: task.kind });
      return evidence === undefined ? null : evidence;
    } catch (err) {
      const message = String((err && err.message) || err);
      const wasAbort = aborted() || isAbortError(err);
      let category = err && typeof err.category === 'string' && err.category ? err.category : null;
      if (!category && !wasAbort) category = diagnoseFailure(message).category;
      if (!category) category = 'interrupted';
      try { if (err && typeof err === 'object' && !err.category) err.category = category; } catch (_) { /* keep going */ }
      emit({
        phase: 'task-step',
        taskId: task.id,
        status: 'failed',
        title: task.title,
        kind: task.kind,
        error: message.slice(0, 200),
        category,
        ...(wasAbort ? { canceled: true } : {}),
      });
      throw err;
    }
  }

  function abortedSignalError() {
    const err = new Error('Orchestration canceled by user.');
    err.name = 'AbortError';
    return err;
  }

  // A dep is satisfied when: done; failed and successfully repaired; or —
  // for the repair task itself — exactly its failed repair target.
  function depSatisfied(task, dep) {
    if (dep.status === 'done') return true;
    if (dep.status === 'failed' && dep.repairedBy) return true;
    if (dep.status === 'failed' && repairedIds.has(dep.id)) return true;
    if (task.kind === 'repair' && task.repairOf === dep.id && dep.status === 'failed') return true;
    return false;
  }

  function pickableIds() {
    const out = [];
    for (const task of graph.all()) {
      if (task.status !== 'pending') continue;
      let ok = true;
      for (const depId of task.deps) {
        const dep = graph.get(depId);
        if (!dep || depSatisfied(task, dep)) continue;
        ok = false;
        break;
      }
      if (ok) out.push(task.id);
    }
    return out;
  }

  // ONE targeted repair per failed non-repair task (taskgraph invariant: a
  // failed repair task is final and never chains). Skipped entirely on user
  // cancel — an interruption is not a code failure to repair.
  function ensureRepairTasks(record) {
    if (aborted()) return;
    for (const task of graph.repairables()) {
      if (task.kind === 'repair') continue;
      try {
        const repairTask = graph.addRepairTask(task.id);
        record.repairsAdded.push(repairTask.id);
        emit({
          phase: 'task-step',
          taskId: repairTask.id,
          status: 'pending',
          title: repairTask.title,
          kind: 'repair',
          repairOf: task.id,
          category: task.errorCategory || undefined,
        });
      } catch (_) { /* bookkeeping never breaks the run */ }
    }
  }

  // Blocked tasks whose deps are all satisfied rejoin scheduling (fixpoint:
  // un-blocking one task can satisfy the next level's check indirectly via
  // a repaired ancestor).
  function unblockSatisfied() {
    let changed = true;
    while (changed) {
      changed = false;
      for (const task of graph.all()) {
        if (task.status !== 'blocked' || !task.deps.length) continue;
        let ok = true;
        for (const depId of task.deps) {
          const dep = graph.get(depId);
          if (!dep || depSatisfied(task, dep)) continue;
          ok = false;
          break;
        }
        if (ok) {
          try { graph.mark(task.id, { status: 'pending' }); changed = true; } catch (_) { /* skip */ }
        }
      }
    }
  }

  function spawn(task, active, record) {
    const work = (async () => {
      try { graph.mark(task.id, { status: 'running' }); } catch (_) { return; }
      try {
        const evidence = await runOne(graph.get(task.id) || task);
        graph.mark(task.id, { status: 'done', evidence });
        record.completed.push(task.id);
      } catch (err) {
        const wasAbort = aborted() || isAbortError(err);
        const message = String((err && err.message) || err);
        let category = err && typeof err.category === 'string' && err.category ? err.category : null;
        if (!category && !wasAbort) category = diagnoseFailure(message).category;
        if (wasAbort) category = 'interrupted';
        try {
          graph.mark(task.id, { status: 'failed', error: message, errorCategory: category });
          record.failedIds.push(task.id);
          ensureRepairTasks(record);
        } catch (_) { /* bookkeeping never breaks the run */ }
      }
    })();
    const settled = work.then(
      () => { active.delete(settled); },
      () => { active.delete(settled); }
    );
    active.add(settled);
  }

  async function run(runOpts) {
    const runConfig = runOpts && typeof runOpts === 'object' ? runOpts : {};
    let concurrency = Number(runConfig.concurrency);
    if (!Number.isFinite(concurrency) || concurrency < 1) concurrency = 2;
    concurrency = Math.min(MAX_CONCURRENCY, Math.floor(concurrency));
    const active = new Set();
    const record = { completed: [], failedIds: [], repaired: [], blocked: [], repairsAdded: [] };
    ensureRepairTasks(record); // pre-existing repairables (e.g. recovered graph)
    for (;;) {
      unblockSatisfied();
      ensureRepairTasks(record);
      if (aborted()) {
        if (!active.size) break;
        await Promise.race(Array.from(active)); // in-flight steps fail fast / finish
        continue;
      }
      const picks = pickableIds();
      for (const id of picks) {
        if (active.size >= concurrency) break;
        const task = graph.get(id);
        if (task) spawn(task, active, record);
      }
      if (!active.size) break;
      await Promise.race(Array.from(active));
    }
    for (const task of graph.all()) {
      if (task.status === 'blocked') record.blocked.push(task.id);
    }
    record.repaired = Array.from(repairedIds);
    return Object.assign({}, graph.summary(), record, {
      canceled: aborted() || undefined,
    });
  }

  return { run };
}

module.exports = { planToGraph, createOrchestrator };
