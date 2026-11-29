'use strict';

// R3 (docs/research/workflow-intelligence.md §3, SPEC 1.6.0 "Goated") —
// model-owned task state, the Claude Code TodoWrite pattern. Zero deps,
// CommonJS, no I/O, no timers.
//
// The model reports its own plan progress through the `task_state` tool:
//   invoke({ op: 'set' | 'update', tasks: [{ id, title, status, ... }] })
//   op 'set'    — replace the whole task list (once, after planning)
//   op 'update' — change status/title/evidence of existing tasks by id
// The harness validates the shape, keeps the list in memory (ordered), and
// emits a snapshot event on EVERY change in the exact shape the cockpit
// view-taskgraph.js already renders — zero UI work needed:
//   { phase: 'tasks', type: 'set'|'update'|'reset', tasks: [{ id, title, kind, status, deps }] }
// render() draws the checklist with fixed status glyphs:
//   ○ pending · ● active · ✓ done · ✗ blocked
//
// Statuses are the model's own vocabulary ('active' instead of taskgraph's
// 'running'); view-taskgraph.js statusKey() already maps 'active' → ● and
// 'done' → ✓, so emitted snapshots feed it verbatim.
//
// createTaskState() -> a fresh instance; module.exports.shared is the
// process-wide instance tools.js dispatches `task_state` to (the plan
// outlives a single tool call, exactly like Claude Code's todo list).

const STATUSES = ['pending', 'active', 'done', 'blocked'];
const GLYPHS = {
  pending: '\u25cb', // ○
  active: '\u25cf',  // ●
  done: '\u2713',    // ✓
  blocked: '\u2717', // ✗
};

// Caps mirror taskgraph.js's per-task limits (MAX_ID 100, MAX_TITLE 200,
// MAX_TASKS 200) so both state stores stay within the same envelope.
const MAX_TASKS = 200;
const MAX_ID_CHARS = 100;
const MAX_TITLE_CHARS = 200;
const MAX_KIND_CHARS = 40;
const MAX_EVIDENCE_CHARS = 2000;
const MAX_RESULT_CHARS = 64 * 1024; // same clip budget as tools.js results

// The tool definition handed to the model. Registered into TOOL_DEFINITIONS
// by tools.js (kept in a separate export so task-state.js stays usable
// standalone in tests and future agent.js wiring).
const TASK_STATE_TOOL = {
  type: 'function',
  function: {
    name: 'task_state',
    description: 'Report progress on your own plan, Claude Code TodoWrite style. Right after planning, call once with op "set" to record the ordered task list. After each step, call with op "update": mark the finished task done (with evidence: what verified it) or blocked (with why), and set the next task active. Keep exactly one task active while working. The plan itself is fixed; only change the list when the plan itself was wrong.',
    parameters: {
      type: 'object',
      required: ['op', 'tasks'],
      additionalProperties: false,
      properties: {
        op: {
          type: 'string',
          enum: ['set', 'update'],
          description: '"set" replaces the whole task list (used once, after planning); "update" changes existing tasks by id and ignores unknown ids (reported back).',
        },
        tasks: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_TASKS,
          description: 'With "set": the full ordered list (id, title, status required). With "update": one entry per changed task (id, status required).',
          items: {
            type: 'object',
            required: ['id', 'status'],
            additionalProperties: false,
            properties: {
              id: { type: 'string', maxLength: MAX_ID_CHARS, description: 'Stable short task id, e.g. "s1".' },
              title: { type: 'string', maxLength: MAX_TITLE_CHARS, description: 'One-line imperative summary (required with "set", optional with "update").' },
              status: { type: 'string', enum: STATUSES, description: 'pending = not started · active = the one task in progress · done = completed · blocked = cannot proceed.' },
              evidence: { type: 'string', maxLength: MAX_EVIDENCE_CHARS, description: 'With done: what verified it (command + result). With blocked: what is missing.' },
              deps: { type: 'array', items: { type: 'string', maxLength: MAX_ID_CHARS }, description: 'With "set": ids of prerequisite tasks (informational ordering hint).' },
              kind: { type: 'string', maxLength: MAX_KIND_CHARS, description: 'With "set": optional tag such as research, build, verify, repair.' },
            },
          },
        },
      },
    },
  },
};

function isStatus(value) {
  return STATUSES.includes(value);
}

// Collapse whitespace like view-taskgraph normalizeTasks does, so titles in
// the checklist, the snapshot, and the UI stay identical.
function cleanTitle(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function createTaskState() {
  const tasks = []; // ordered, in-memory; the whole plan state
  const listeners = new Set(); // onChange subscribers; each gets every change event

  // Snapshot in the exact shape view-taskgraph.js normalizeTasks() consumes:
  // { tasks: [{ id, title, kind, status, deps }] }, deps always an array.
  function snapshotTasks() {
    return tasks.map((task) => ({
      id: task.id,
      title: task.title,
      kind: task.kind || '',
      status: task.status,
      deps: task.deps.slice(),
    }));
  }

  function counts(list) {
    const tally = { pending: 0, active: 0, done: 0, blocked: 0 };
    for (const task of list) {
      if (isStatus(task.status)) tally[task.status] += 1;
    }
    return tally;
  }

  // One event per change; the phase/tasks fields are the agent step-event
  // contract ({ phase: 'tasks', tasks }) — subscribers may forward it to
  // options.onStep verbatim. Extra fields (type) are additive.
  function emitChange(type) {
    const event = { phase: 'tasks', type, tasks: snapshotTasks() };
    for (const listener of listeners) {
      try { listener(event); } catch (_) {} // one bad subscriber never blocks the rest
    }
    return event;
  }

  // Checklist lines: a summary header with per-status counts, then one
  // `glyph id  title` line per task in list order. Plain text (no ANSI) —
  // it doubles as the tool result the model reads and as UI fallback.
  function render(list) {
    const source = Array.isArray(list) ? list : snapshotTasks();
    if (!source.length) return [];
    const tally = counts(source);
    const parts = [`Tasks: ${source.length}`];
    for (const status of STATUSES) {
      if (tally[status]) parts.push(`${GLYPHS[status]} ${tally[status]} ${status}`);
    }
    const lines = [parts.join(' · ')];
    for (const task of source) {
      const status = isStatus(task.status) ? task.status : 'pending';
      const glyph = GLYPHS[status];
      const title = cleanTitle(task.title);
      lines.push(`${glyph} ${task.id}${title ? `  ${title}` : ''}`);
    }
    return lines;
  }

  // Typed invalid_args outcome, same shape executeTool's validation gate
  // produces (ok:false + category), so classifyFailure and the loop treat a
  // malformed call exactly like any other argument error.
  function invalid(message) {
    return {
      ok: false,
      category: 'invalid_args',
      content: `Invalid arguments for task_state:\n- ${message}`,
    };
  }

  function statusCheck(label, value) {
    if (!isStatus(value)) {
      return `${label}.status must be one of: ${STATUSES.join(', ')} (got ${JSON.stringify(value == null ? null : value)}).`;
    }
    return null;
  }

  function idCheck(label, value) {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!id) return `${label}.id must be a non-empty string.`;
    if (id.length > MAX_ID_CHARS) return `${label}.id exceeds ${MAX_ID_CHARS} characters.`;
    return null;
  }

  function titleCheck(label, value) {
    const title = typeof value === 'string' ? cleanTitle(value) : '';
    if (!title) return `${label}.title must be a non-empty string.`;
    if (title.length > MAX_TITLE_CHARS) return `${label}.title exceeds ${MAX_TITLE_CHARS} characters.`;
    return null;
  }

  // op 'set': validate the entire list first (all-or-nothing — a rejected
  // set never clobbers the previous list), then swap it in atomically.
  function applySet(entries) {
    const ids = new Set();
    for (let index = 0; index < entries.length; index += 1) {
      const label = `args.tasks[${index}]`;
      const entry = entries[index];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        return { error: `${label} must be an object.` };
      }
      const idError = idCheck(label, entry.id);
      if (idError) return { error: idError };
      const id = String(entry.id).trim();
      if (ids.has(id)) return { error: `${label}.id "${id}" is duplicated; ids must be unique.` };
      ids.add(id);
      const titleError = titleCheck(label, entry.title);
      if (titleError) return { error: titleError };
      const statusError = statusCheck(label, entry.status);
      if (statusError) return { error: statusError };
      if (entry.deps != null && !Array.isArray(entry.deps)) {
        return { error: `${label}.deps must be an array of task ids.` };
      }
      if (entry.kind != null && (typeof entry.kind !== 'string' || cleanTitle(entry.kind).length > MAX_KIND_CHARS)) {
        return { error: `${label}.kind must be a short string (max ${MAX_KIND_CHARS} characters).` };
      }
      if (entry.evidence != null && (typeof entry.evidence !== 'string' || entry.evidence.length > MAX_EVIDENCE_CHARS)) {
        return { error: `${label}.evidence must be a string of at most ${MAX_EVIDENCE_CHARS} characters.` };
      }
    }
    const next = entries.map((entry) => {
      const id = String(entry.id).trim();
      // deps: keep only ids declared in this same list, drop self-edges and
      // duplicates — informational ordering, cycles are the view's problem.
      const deps = Array.isArray(entry.deps)
        ? [...new Set(entry.deps
          .map((dep) => (typeof dep === 'string' ? dep.trim() : ''))
          .filter((dep) => dep && dep !== id && ids.has(dep)))]
        : [];
      return {
        id,
        title: cleanTitle(entry.title),
        status: entry.status,
        kind: typeof entry.kind === 'string' ? cleanTitle(entry.kind) : '',
        deps,
        evidence: typeof entry.evidence === 'string' ? entry.evidence.trim() : '',
      };
    });
    tasks.length = 0;
    for (const task of next) tasks.push(task);
    return { applied: next.map((task) => task.id) };
  }

  // op 'update': patch statuses (and optional title/evidence) of existing
  // tasks; unknown ids are collected and reported, never fatal (R3: the
  // harness validates and ignores, it does not punish).
  function applyUpdate(entries) {
    const byId = new Map(tasks.map((task) => [task.id, task]));
    const applied = [];
    const unknown = [];
    for (let index = 0; index < entries.length; index += 1) {
      const label = `args.tasks[${index}]`;
      const entry = entries[index];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        return { error: `${label} must be an object.` };
      }
      const idError = idCheck(label, entry.id);
      if (idError) return { error: idError };
      const id = String(entry.id).trim();
      const task = byId.get(id);
      if (!task) { unknown.push(id); continue; }
      const statusError = statusCheck(label, entry.status);
      if (statusError) return { error: statusError };
      if (entry.title != null) {
        const titleError = titleCheck(label, entry.title);
        if (titleError) return { error: titleError };
      }
      if (entry.evidence != null && (typeof entry.evidence !== 'string' || entry.evidence.length > MAX_EVIDENCE_CHARS)) {
        return { error: `${label}.evidence must be a string of at most ${MAX_EVIDENCE_CHARS} characters.` };
      }
      const from = task.status;
      task.status = entry.status;
      if (typeof entry.title === 'string' && cleanTitle(entry.title)) task.title = cleanTitle(entry.title);
      if (typeof entry.evidence === 'string') task.evidence = entry.evidence.trim();
      applied.push({ id, from, to: task.status, evidence: task.evidence });
    }
    return { applied, unknown };
  }

  // The tool implementation. Returns { ok, content, category?, tasks? };
  // `tasks` on success is the same snapshot array the emitted event carries
  // (additive field, consumers may ignore it like diffLines). `notify` (or
  // options.onStep, wired by tools.js) receives the change event after every
  // successful apply so the caller can forward it straight to agent step
  // events. Never throws.
  function invoke(args, notify) {
    try {
      if (!args || typeof args !== 'object' || Array.isArray(args)) {
        return invalid('args must be an object.');
      }
      const op = args.op;
      if (op !== 'set' && op !== 'update') {
        return invalid(`args.op must be "set" or "update" (got ${JSON.stringify(op == null ? null : op)}).`);
      }
      const entries = args.tasks;
      if (!Array.isArray(entries) || entries.length === 0) {
        return invalid('args.tasks must be a non-empty array of task objects.');
      }
      if (entries.length > MAX_TASKS) {
        return invalid(`args.tasks exceeds the ${MAX_TASKS}-task cap.`);
      }

      const result = op === 'set' ? applySet(entries) : applyUpdate(entries);
      if (result.error) return invalid(result.error);

      const event = emitChange(op);
      if (typeof notify === 'function') {
        try { notify(event); } catch (_) {}
      }

      const lines = [`✓ ${op === 'set' ? `Task list set (${tasks.length} task${tasks.length === 1 ? '' : 's'}).` : `Updated ${result.applied.length} task${result.applied.length === 1 ? '' : 's'}.`}`];
      if (op === 'update') {
        for (const item of result.applied) {
          const move = item.from === item.to ? `${item.to} (unchanged)` : `${item.from} → ${item.to}`;
          lines.push(`  ${item.id}: ${move}${item.evidence ? ` — ${item.evidence}` : ''}`);
        }
        if (result.unknown.length) {
          lines.push(`  Ignored unknown id${result.unknown.length === 1 ? '' : 's'}: ${result.unknown.join(', ')}.`);
        }
      }
      lines.push(...render());
      const activeCount = counts(tasks).active;
      if (activeCount > 1) {
        lines.push(`Note: ${activeCount} tasks are active — keep exactly one task active at a time.`);
      }
      const content = lines.join('\n').slice(0, MAX_RESULT_CHARS);
      return { ok: true, content, tasks: event.tasks };
    } catch (error) {
      return invalid(`internal error: ${error && error.message ? error.message : String(error)}`);
    }
  }

  function onChange(listener) {
    if (typeof listener !== 'function') return () => {};
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }

  // Clear the list (new turn / new plan). Emits one reset event so UI
  // subscribers drop the stale checklist; reset with an empty list is a
  // no-op that still emits, keeping subscribers consistent.
  function reset() {
    tasks.length = 0;
    return emitChange('reset');
  }

  return {
    invoke,
    render,
    snapshot: snapshotTasks,
    counts: () => counts(tasks),
    onChange,
    reset,
    definition: TASK_STATE_TOOL,
  };
}

// Process-wide instance: the plan outlives a single tool call, so tools.js
// dispatches every `task_state` call to this shared state.
const shared = createTaskState();

module.exports = { createTaskState, shared, TASK_STATE_TOOL, STATUSES };
