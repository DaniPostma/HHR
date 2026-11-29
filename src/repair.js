'use strict';
// tui/src/repair.js — HHR Rescue: failure diagnosis + targeted recovery.
// Atlas verified-execution loop (SPEC-161 A27, shipped in 1.5.3 per SPEC-153):
//   failure -> diagnose() -> planRepair() -> targeted repair task -> re-verify.
// Consumed by taskgraph's repair path via agent.js (A9). Contract:
//   createRepair() -> {
//     diagnose(failure) -> { category: 'invalid_args'|'permission'|'timeout'|'model'|'infra'|'assertion', detail },
//     planRepair(failedTask, diagnosis) -> repair task spec (targeted: narrow
//       instructions, same files, same verify command — never weakened)
//   }
// Pure: zero deps, no timers, no IO. Never throws — any input (including null,
// numbers, garbage shapes) degrades to a conservative diagnosis instead of an
// exception, so the rescue path itself can never take the loop down.

const CATEGORIES = Object.freeze([
  'invalid_args',
  'permission',
  'timeout',
  'model',
  'infra',
  'assertion',
]);

const MAX_DETAIL_CHARS = 220;

// Ordered text rules: first match wins, so unambiguous signals (timeout,
// typed argument errors, local permission boundaries) are checked before the
// weaker ones (model/provider wording, generic infrastructure errors).
const TEXT_RULES = Object.freeze([
  ['timeout', /\b(timed?[ _]?out|timeout|etimedout|esockettimedout|econnaborted|deadline (?:was )?exceeded|exceeded .{0,24}time[ _]?limit|killed after|aborted after)\b/i],
  ['invalid_args', /\b(invalid (?:argument|args|parameters?|input)|missing required|unknown tool|unexpected (?:argument|type|token)|must be (?:a|an) [a-z]+|expected (?:a|an )?(?:string|number|boolean|object|array|function)|schema|validation failed|malformed|failed to parse|cannot parse|unexpected end of json(?: input)?|does not conform)\b/i],
  ['permission', /\b(eacces|eperm|permission denied|operation not permitted|not permitted|access denied|read[- ]?only (?:file ?system|path|checkout)|approval (?:required|needed|denied)|requires? approval|denied by (?:permission|policy|capability|the user|user)|rejected by (?:the )?user|user (?:declined|rejected|denied)|not allowed by|blocked by permission|capability mode|outside (?:the )?allowed files)\b/i],
  ['assertion', /\b(assertion\w*|assert\(|expect(?:ed|s)?\(|\d+ (?:failing|failed tests?|tests? failed)|tests? (?:failed|failing)|test suite failed|verification failed|verify failed|did not (?:match|equal)|mismatch|snapshot (?:mismatch|failed)|to equal)\b/i],
  ['model', /\b(rate[ _]?limit(?:ed)?|too many requests|quota(?: exceeded)?|insufficient (?:credits?|funds?|balance|quota)|model (?:is )?(?:not found|unavailable|overloaded|at capacity|unknown)|invalid model|content (?:filter|policy)|context (?:length|window) (?:exceeded|too (?:long|large))|maximum context|api key|unauthorized|authentication failed|forbidden|payment required|service (?:is )?unavailable|bad gateway|overloaded)\b/i],
  ['infra', /\b(enoent|enospc|econnrefused|enotfound|econnreset|eai_again|getaddrinfo|no such file or directory|command not found|spawn \w+ enoent|disk (?:full|space)|out of (?:memory|space)|address already in use|eaddrinuse|network (?:is )?(?:down|unreachable)|socket hang ?up|epipe|corrupt(?:ed)? (?:journal|index|lock)|lock(?:ing)? failed)\b/i],
]);

function collapse(text) {
  return String(text).replace(/\s+/g, ' ').trim();
}

function clip(text, max) {
  const t = collapse(text);
  return t.length > max ? t.slice(0, Math.max(0, max - 1)) + '\u2026' : t;
}

function safeStringify(value) {
  try {
    const s = JSON.stringify(value);
    return typeof s === 'string' && s !== '{}' && s !== '[]' ? s : '';
  } catch (_) {
    return '';
  }
}

// Best-effort flat text projection of an arbitrarily shaped failure.
function failureText(failure) {
  if (typeof failure === 'string') return collapse(failure);
  if (!failure || typeof failure !== 'object') {
    return failure === null || failure === undefined ? '' : collapse(String(failure));
  }
  const parts = [];
  const push = (v) => {
    if (typeof v === 'string' && v.trim()) parts.push(collapse(v));
    else if (v && typeof v === 'object') {
      const s = safeStringify(v);
      if (s) parts.push(s);
    }
  };
  for (const key of ['error', 'message', 'detail', 'stderr', 'output', 'reason', 'body']) push(failure[key]);
  if (typeof failure.name === 'string' && failure.name && failure.name !== 'Error') parts.push(failure.name);
  // Stack traces only add signal when no message was captured (clip keeps it bounded).
  if (!parts.length) push(failure.stack);
  if (!parts.length) push(safeStringify(failure));
  return collapse(parts.join(' | '));
}

function httpStatusOf(failure) {
  if (!failure || typeof failure !== 'object') return null;
  for (const key of ['status', 'statusCode', 'httpStatus']) {
    const v = failure[key];
    if (typeof v === 'number' && v >= 100 && v <= 599) return v;
    if (typeof v === 'string' && /^\d{3}$/.test(v.trim())) return Number(v.trim());
  }
  return null;
}

function exitCodeOf(failure) {
  if (!failure || typeof failure !== 'object') return null;
  for (const key of ['exitCode', 'code']) {
    const v = failure[key];
    if (typeof v === 'number' && v >= 0 && Number.isFinite(v)) return v;
    if (typeof v === 'string' && /^\d+$/.test(v.trim())) return Number(v.trim());
  }
  return null;
}

function normalizeCategory(value) {
  return typeof value === 'string' && CATEGORIES.includes(value.trim().toLowerCase())
    ? value.trim().toLowerCase()
    : null;
}

function done(category, signal, text) {
  const detail = signal + (text ? ': ' + clip(text, MAX_DETAIL_CHARS) : '');
  return { category, detail };
}

function diagnose(failure) {
  try {
    const isObject = failure !== null && typeof failure === 'object';
    const text = failureText(failure);

    // Pre-typed failures pass through (taskgraph/tools may already classify).
    const typed = normalizeCategory(isObject ? failure.category : undefined);
    if (typed) return done(typed, 'pre-classified', text);

    // Unambiguous shape flag first: verify.js kills timed-out commands.
    if (isObject && failure.timedOut === true) return done('timeout', 'shape timedOut:true', text);

    if (!text) return done('infra', 'empty failure input', '');

    // Text signals, in priority order.
    for (const [category, re] of TEXT_RULES) {
      const m = text.match(re);
      if (m) return done(category, 'matched "' + clip(m[0], 40) + '"', text);
    }

    // HTTP-shaped status (gateway/provider responses): 4xx/5xx mapping.
    const status = httpStatusOf(failure);
    if (status !== null) {
      const category = status === 400 || status === 422
        ? 'invalid_args'
        : status === 408
          ? 'timeout'
          : 'model'; // 401/403/404/429 and all 5xx come from the model gateway
      return done(category, 'http status ' + status, text);
    }

    // Verification-result shapes: failed check or nonzero exit is an assertion
    // failure (a broken result), not an infrastructure problem.
    if (isObject) {
      if (failure.passed === false) return done('assertion', 'shape passed:false', text);
      const exitCode = exitCodeOf(failure);
      if (exitCode !== null && exitCode !== 0) return done('assertion', 'exit code ' + exitCode, text);
    }

    if (/\b(fail|failed|failure|error)\b/i.test(text)) {
      return done('infra', 'unclassified failure text', text);
    }
    return done('infra', 'unrecognized failure shape', text);
  } catch (_) {
    return { category: 'infra', detail: 'diagnosis failed; treat as infra and re-inspect raw output' };
  }
}

function unique(values) {
  return Array.from(new Set(values));
}

// Pass the verify command through untouched — a repair may never weaken or
// rewrite verification, only re-run it.
function sanitizeVerify(verify) {
  if (typeof verify === 'string' && verify.trim()) return { command: verify.trim() };
  if (!verify || typeof verify !== 'object') return {};
  const out = {};
  for (const key of Object.keys(verify)) {
    const v = verify[key];
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[key] = v;
  }
  return out;
}

function scopeClause(files) {
  return files.length
    ? 'Repair scope: ONLY these files, already owned by the failed task: ' + files.join(', ') + '.'
    : 'Repair scope: only the files already owned by the failed task; add none.';
}

function buildInstructions(diagnosis, files) {
  const scope = scopeClause(files);
  const tail = ' Keep the verify command exactly as-is; do not skip or weaken verification; do not expand scope.';
  switch (diagnosis.category) {
    case 'invalid_args':
      return 'The failed step used malformed tool arguments — ' + diagnosis.detail + '. Re-read the tool contract for exact argument names and types, then re-issue the same step with corrected arguments. No code changes should be needed; if any are, keep them minimal. ' + scope + tail;
    case 'permission':
      return 'The step was blocked by a permission or approval boundary — ' + diagnosis.detail + '. Do NOT retry silently: surface the required capability/approval to the user and wait. Only after explicit approval re-run the exact same step; never broaden permissions on your own. ' + scope + tail;
    case 'timeout':
      return 'The step timed out — ' + diagnosis.detail + '. Narrow the work: split it into smaller steps and retry only the failing part against the same files; prefer one targeted verify command over the full suite. If the timeout recurs, stop and report instead of looping. ' + scope + tail;
    case 'model':
      return 'The model/provider call failed — ' + diagnosis.detail + '. This is not a code problem: do not edit files to work around it. If it is a rate or capacity limit, wait for capacity or continue with a smaller, cheaper step (free-tier honesty: never promise unlimited inference). If it persists after one retry, surface it to the user. ' + scope + tail;
    case 'assertion':
      return 'Verification failed — ' + diagnosis.detail + '. Read the failing output verbatim, reproduce it with the same verify command, and apply the minimal targeted fix to the owned files. Do not weaken, skip, or rewrite the verify command to force a pass. ' + scope + tail;
    default:
      return 'Environment or infrastructure failure — ' + diagnosis.detail + '. Check that required tools, paths, and services exist and are reachable; restore any rolled-back files from the transaction journal before re-running. Re-run the exact same step once the environment is fixed. ' + scope + tail;
  }
}

function planRepair(failedTask, diagnosis) {
  try {
    const task = failedTask && typeof failedTask === 'object' ? failedTask : {};
    const rawId = typeof task.id === 'string' && task.id.trim() ? task.id.trim() : '';
    const baseId = rawId || 'unknown';
    const valid = diagnosis && normalizeCategory(diagnosis.category)
      && (diagnosis.detail === undefined || typeof diagnosis.detail === 'string');
    const d = valid
      ? { category: normalizeCategory(diagnosis.category), detail: typeof diagnosis.detail === 'string' ? diagnosis.detail : '' }
      : diagnose(task.failure || task.error || task);
    const files = Array.isArray(task.files)
      ? unique(task.files.filter((f) => typeof f === 'string' && f.trim()).map((f) => f.trim()))
      : [];
    return {
      id: 'repair-' + baseId,
      title: clip('Repair(' + d.category + '): ' + (typeof task.title === 'string' && task.title.trim() ? task.title.trim() : baseId), 80),
      kind: 'repair',
      files,
      deps: rawId ? [rawId] : [],
      verify: sanitizeVerify(task.verify),
      instructions: buildInstructions(d, files),
      repairOf: rawId || null,
      category: d.category,
      detail: d.detail,
    };
  } catch (_) {
    return {
      id: 'repair-unknown',
      title: 'Repair(infra): unknown task',
      kind: 'repair',
      files: [],
      deps: [],
      verify: {},
      instructions: 'Repair planning failed; re-diagnose from raw failure output before retrying. Same files only, same verify command, no scope creep, no weakened verification.',
      repairOf: null,
      category: 'infra',
      detail: '',
    };
  }
}

// ---- R2 escalation ladder (1.6.0, workflow-intelligence §R2) ----------------
// Ordered recovery ladder over a single failure:
//   1 typed-retry          invalid_args -> fix args; timeout/model -> backoff + re-run
//   2 targeted-repair      planRepair(): same files, same verify command, category text
//   3 alternative-strategy "try a different approach entirely", same goal + verify
//   4 replan               fresh plan seeded with the failure evidence
//   5 blocked              honest blocked report — no further repair attempts
// Pure data only: each rung is a *description* the caller executes. No timers,
// no IO, never throws — the caller (agent.js) owns backoff sleeping, model
// rounds, re-verification, and the structural caps (5 rungs per failure,
// per-turn budget on escalated failures). diagnose/planRepair above are
// untouched; rung 2 deliberately reuses planRepair verbatim.

const LADDER_STRATEGIES = Object.freeze([
  'typed-retry',
  'targeted-repair',
  'alternative-strategy',
  'replan',
  'blocked',
]);

const MAX_LADDER_RUNGS = LADDER_STRATEGIES.length; // 5

// Exponential backoff for transient (timeout/model) typed retries:
// 500ms doubling to an 8s cap, so a ladder can never sleep arbitrarily long.
function backoffMs(attempt) {
  const n = Number(attempt);
  const step = Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
  return Math.min(8000, 500 * 2 ** (step - 1));
}

function clampRung(rung) {
  const n = Number(rung);
  if (!Number.isFinite(n)) return 1;
  return Math.min(MAX_LADDER_RUNGS, Math.max(1, Math.floor(n)));
}

// Rung 1 category-conditioned retry text. Transient categories retry in place
// (scheduled backoff, same command); argument problems get a typed fix;
// assertion and infra failures get one verbatim re-run; permission never
// retries silently.
function typedRetryInstructions(diagnosis) {
  switch (diagnosis.category) {
    case 'invalid_args':
      return 'Typed retry (invalid arguments): the previous call used malformed arguments — ' + diagnosis.detail + '. Re-read the tool or command contract, correct the argument names and types, and re-issue the same call with fixed arguments. Change nothing else.';
    case 'timeout':
      return 'Typed retry (timeout): the step timed out — ' + diagnosis.detail + '. Wait for the scheduled backoff, then re-run the exact same verify command once. If it times out again, do not loop: escalate.';
    case 'model':
      return 'Typed retry (provider/model): the model or provider call failed — ' + diagnosis.detail + '. This is transient, not a code problem. Wait for the scheduled backoff and re-run the same check once; never edit files to work around a provider failure.';
    case 'permission':
      return 'Typed retry blocked (permission): the step was denied by a permission or approval boundary — ' + diagnosis.detail + '. Do NOT retry silently. Surface the required approval to the user and wait.';
    case 'assertion':
      return 'Typed retry (assertion): re-run the exact same verify command once, reading its output verbatim first. A flaky or order-dependent check may pass on retry; a real failure must escalate to targeted repair, never be weakened.';
    default:
      return 'Typed retry (environment): re-check that the required tools, paths, and services exist and are reachable, then re-run the exact same step once.';
  }
}

// Rungs 3 (alternative strategy) and 4 (full replan): same goal, explicitly
// different approach, same verify standard, seeded with what already failed.
function rungInstructions(rung, diagnosis, files, priorAttempts) {
  const scope = scopeClause(files);
  const tail = ' Keep the verify command exactly as-is; do not skip or weaken verification; do not expand scope.';
  const prior = priorAttempts ? ' Prior attempts failed with: ' + priorAttempts + '. Do not repeat them.' : '';
  if (clampRung(rung) === 3) {
    return 'Alternative strategy: the targeted repair did not fix the failure — ' + diagnosis.detail + '. Try a different approach entirely to reach the same goal: a different tool, algorithm, file layout, or a smaller change that sidesteps the failing path. Abandon the previous approach instead of iterating on it. ' + prior + scope + tail;
  }
  return 'Full replan: the failure survived targeted repair and an alternative strategy — ' + diagnosis.detail + '. Replan from scratch: restate the goal, list the remaining obstacles with evidence, and produce a new ordered plan of small verifiable steps starting from the current state of the files. Assume the previous attempts failed and plan around their causes. ' + prior + tail;
}

// Rung 5: honest blocked report — stop repairing, report with evidence.
function blockedInstructions(diagnosis, rungsTried) {
  return 'Blocked: the failure was not repaired after ' + rungsTried + ' ladder rung(s) — category ' + diagnosis.category + ', ' + diagnosis.detail + '. Stop repairing. Report honestly: what was attempted at each rung, what still fails (with verbatim output), which files were changed, and that the result is unverified. Do not weaken verification and do not claim success.';
}

function diagnosisOf(input, failure) {
  const source = input && typeof input === 'object' ? input : null;
  const typed = normalizeCategory(source && source.diagnosis && source.diagnosis.category);
  if (typed) {
    return {
      category: typed,
      detail: typeof source.diagnosis.detail === 'string' ? source.diagnosis.detail : '',
    };
  }
  return diagnose(failure);
}

// Plan one ladder rung for a failure. Tolerates any input shape (like
// diagnose/planRepair): garbage degrades to a conservative rung instead of an
// exception. Never weakens or rewrites the verify command and never expands
// the file scope — both pass through the same sanitizers planRepair uses.
function planRung(input) {
  try {
    const source = input && typeof input === 'object' ? input : {};
    const rung = clampRung(source.rung);
    const failure = source.failure !== undefined ? source.failure : (source.failedTask || null);
    const d = diagnosisOf(source, failure);
    const task = source.failedTask && typeof source.failedTask === 'object' ? source.failedTask : {};
    const files = Array.isArray(task.files)
      ? unique(task.files.filter((f) => typeof f === 'string' && f.trim()).map((f) => f.trim()))
      : [];
    const base = {
      rung,
      strategy: LADDER_STRATEGIES[rung - 1],
      category: d.category,
      detail: d.detail,
      files,
      verify: sanitizeVerify(task.verify),
      backoffMs: 0,
      modelRound: false,
      instructions: '',
    };
    if (rung === 1) {
      const transient = d.category === 'timeout' || d.category === 'model';
      return {
        ...base,
        instructions: typedRetryInstructions(d),
        backoffMs: transient ? backoffMs(source.attempt) : 0,
        modelRound: d.category === 'invalid_args',
      };
    }
    if (rung === 2) {
      const spec = planRepair(task, d); // targeted repair, verbatim contract
      return { ...base, instructions: spec.instructions, modelRound: true, repairTaskId: spec.id };
    }
    if (rung === MAX_LADDER_RUNGS) {
      return { ...base, instructions: blockedInstructions(d, MAX_LADDER_RUNGS - 1) };
    }
    const priorAttempts = clip(typeof source.priorAttempts === 'string' && source.priorAttempts.trim()
      ? source.priorAttempts
      : d.detail, 200);
    return { ...base, instructions: rungInstructions(rung, d, files, priorAttempts), modelRound: true };
  } catch (_) {
    return {
      rung: MAX_LADDER_RUNGS,
      strategy: 'blocked',
      category: 'infra',
      detail: 'rung planning failed; treat as blocked',
      files: [],
      verify: {},
      backoffMs: 0,
      modelRound: false,
      instructions: 'Repair ladder could not plan this rung; report the failure honestly instead of retrying.',
    };
  }
}

// The full 5-rung plan for one failure — convenient for callers that want to
// preview the whole escalation (and for smoke tests asserting the order).
function planLadder(failure, failedTask) {
  const ladder = [];
  for (let rung = 1; rung <= MAX_LADDER_RUNGS; rung += 1) {
    ladder.push(planRung({ rung, failure, failedTask, attempt: rung }));
  }
  return ladder;
}

function createRepair() {
  return {
    diagnose,
    planRepair,
    planRung,
    planLadder,
    backoffMs,
  };
}

module.exports = { createRepair, planRung, planLadder, backoffMs, LADDER_STRATEGIES, MAX_LADDER_RUNGS };
