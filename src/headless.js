'use strict';

// SPEC 1.5.3 "Foundry" — headless mode (message(3) addendum: P1 headless
// execution + P1 structured output). runHeadless() drives the full agent.js
// Atlas loop (runTurn) WITHOUT the TUI and converts runTurn step events into
// a small structured event vocabulary for scripts, CI and automation:
//
//   {type:'plan',     steps, summary, replan?, failedTool?}
//   {type:'task',     status, text, taskId?, stepId?, index?, title?}
//   {type:'tool',     action, id?, name?, args?, ok?, status?, summary?,
//                     result?, output?, durationMs?, verification?}
//   {type:'verify',   status:'passed'|'failed'|'not-counted'|'unverified',
//                     kind?, command?, verified?}
//   {type:'evidence', task, cwd, model?, route, verified, mutations[],
//                     checks[], toolCalls, addressed}
//   {type:'done',     ok, answer, verified, durationMs, route?,
//                     canceled?, error?}
//
// Every event carries `ts` (epoch ms). `hhr run --json` serializes each event
// as exactly one JSON line (JSONL) on stdout; without --json the launcher
// renders short progress lines on stderr and prints the final answer on
// stdout. headless.js itself never writes to the console — everything flows
// through the onEvent callback.
//
// Exit contract (enforced by the `hhr run` launchers): result.ok is the
// evidence-addressed completion — a non-empty answer plus either no project
// mutation (pure answers and read-only runs count as addressed) or a
// mutation that a verification command actually passed. A mutated-but-
// unverified run resolves with ok === false so the launcher exits 1.
//
// Zero new deps; agent.js is required guarded so a broken or absent keystone
// surfaces as a structured done event instead of a stack trace.

const path = require('path');

let agentModule = null;
try { agentModule = require('./agent'); } catch (_) {}
// Prefer the keystone runTurn export; fall back to runTurnCore, the same
// Atlas loop under its pre-integration name, so headless still works against
// in-flight or older keystone builds that export only the core loop.
const runTurn = agentModule && typeof agentModule.runTurn === 'function'
  ? agentModule.runTurn
  : agentModule && typeof agentModule.runTurnCore === 'function' ? agentModule.runTurnCore : null;

const READ_ONLY_TOOL_NAMES = new Set(['read_file', 'list_files', 'search_files', 'find_files']);
const MUTATING_TOOL_NAMES = new Set(['write_file', 'edit_file', 'apply_patch', 'apply_multi']);
const APPROVAL_POLICIES = new Set(['auto', 'readonly', 'none']);

const ARGS_CLIP_CHARS = 1000;      // per-string cap inside tool event args
const RESULT_CLIP_CHARS = 4000;    // per-string cap for tool results/outputs

function now() { return Date.now(); }

function resolveApprovalPolicy(approval) {
  for (const candidate of [approval, process.env.HHR_HEADLESS_APPROVAL]) {
    const value = String(candidate == null ? '' : candidate).trim().toLowerCase();
    if (APPROVAL_POLICIES.has(value)) return value;
  }
  return 'auto';
}

// Deep, bounded string clip so one huge write_file argument or tool dump can
// not flood a CI log through the JSONL stream. Plain strings are clipped;
// plain objects/arrays are traversed; everything else passes through.
function clipValue(value, maxChars, depth = 0) {
  if (typeof value === 'string') {
    return value.length <= maxChars ? value : `${value.slice(0, Math.max(0, maxChars - 1))}…`;
  }
  if (!value || typeof value !== 'object' || depth > 4) return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => clipValue(item, maxChars, depth + 1));
  const out = {};
  for (const key of Object.keys(value).slice(0, 50)) out[key] = clipValue(value[key], maxChars, depth + 1);
  return out;
}

// Headless approval policy for runTurn's onToolCall. Non-interactive means no
// human is reachable, so the policy is explicit instead of prompt-based:
//   auto     approve every approval-gated tool (default; full autonomous run)
//   readonly approve inspection tools only; deny file writes and shell runs
//   none     deny everything that asks for approval
// Read-only tools never reach tools.js authorize(), so the allow-list here is
// defensive; the policy really decides writes and run_command.
function makeApproval(policy, allowedPaths = null) {
  const allowSet = Array.isArray(allowedPaths) && allowedPaths.length
    ? new Set(allowedPaths.map((p) => path.resolve(String(p))))
    : null;
  return async (action) => {
    const name = String((action && action.name) || '');
    if (READ_ONLY_TOOL_NAMES.has(name)) {
      if (!allowSet) return true;
      const target = action && action.args && (action.args.path || action.args.Path || action.args.file);
      return !target || allowSet.has(path.resolve(String(target)));
    }
    if (policy !== 'auto') return false;
    if (allowSet) {
      if (name === 'run_command') {
        const cmd = String((action && action.args && (action.args.command || action.args.CommandLine)) || '').trim();
        return /^(?:zsh|bash|fish)\s+-n\s+/.test(cmd);
      }
      const rawTarget = (action && (action.target || (action.args && (action.args.path || action.args.Path || action.args.file)))) || '';
      if (!rawTarget) return false;
      return allowSet.has(path.resolve(String(rawTarget)));
    }
    return true;
  };
}

function patchTargetPath(args) {
  const match = String((args && args.patch) || '').match(/^\*\*\* (?:Update|Add) File: (.+)$/m);
  return match ? match[1].trim() : '';
}

function toolEventFromStep(step, ts) {
  const tool = (step && step.tool) || {};
  const phase = String((step && step.phase) || '');
  const action = String(tool.action
    || (phase === 'tool' ? 'start'
      : phase === 'tool-approval' ? 'approval-required'
        : phase === 'tool-running' ? 'running'
          : phase === 'tool-output' ? 'output'
            : 'result'));
  const event = { type: 'tool', ts, action };
  if (tool.id != null) event.id = String(tool.id);
  if (tool.name) event.name = String(tool.name);
  if (tool.target) event.target = String(tool.target);
  if (tool.summary) event.summary = String(tool.summary);
  if (tool.args !== undefined && tool.args !== null) event.args = clipValue(tool.args, ARGS_CLIP_CHARS);
  if (typeof tool.result === 'string') event.result = clipValue(tool.result, RESULT_CLIP_CHARS);
  if (tool.ok !== undefined) event.ok = Boolean(tool.ok);
  if (tool.status) event.status = String(tool.status);
  if (Number.isFinite(tool.durationMs)) event.durationMs = Math.max(0, tool.durationMs);
  if (tool.verification && typeof tool.verification === 'object') event.verification = tool.verification;
  if (action === 'output' && typeof step.text === 'string') event.output = clipValue(step.text, RESULT_CLIP_CHARS);
  return event;
}

async function runHeadless(options = {}) {
  const {
    task, cwd, model, provider, onEvent, approval, history,
    timeoutMs, maxToolRounds, maxToolCalls, signal,
    systemPromptOverride, allowSubagents, allowedPaths,
  } = options;
  const startedAt = now();
  const emit = (event) => {
    if (typeof onEvent === 'function') {
      try { onEvent(event); } catch (_) {}
    }
  };
  const policy = resolveApprovalPolicy(approval);
  const evidence = {
    task: String(task || ''),
    cwd: '',
    model: model || null,
    route: null,
    verified: false,
    mutations: [],
    checks: [],
    toolCalls: 0,
    addressed: false,
  };

  const finish = (payload) => {
    const durationMs = Math.max(0, now() - startedAt);
    const result = {
      answer: String((turn && turn.answer) || ''),
      evidence: { ...evidence, addressed: Boolean(payload && payload.ok) },
      durationMs,
      ok: Boolean(payload && payload.ok),
      canceled: Boolean((turn && turn.canceled) || (payload && payload.canceled)),
      route: evidence.route,
    };
    if (payload && payload.error) result.error = String(payload.error);
    emit({ type: 'done', ts: now(), ok: result.ok, answer: result.answer, verified: evidence.verified, durationMs, route: evidence.route,
      ...(result.canceled ? { canceled: true } : {}),
      ...(payload && payload.error ? { error: String(payload.error) } : {}) });
    return result;
  };

  let turn = null;
  let turnError = '';
  let timedOut = false;
  let cleanedUp = false;
  const controller = new AbortController();
  const abortRun = () => { try { controller.abort(); } catch (_) {} };
  const onExternalAbort = () => abortRun();
  if (signal) {
    if (signal.aborted) abortRun();
    else if (typeof signal.addEventListener === 'function') signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timeout = Math.max(0, Number(timeoutMs) || 0);
  let timeoutTimer = null;
  if (timeout > 0) {
    timeoutTimer = setTimeout(() => { timedOut = true; abortRun(); }, timeout);
    if (typeof timeoutTimer.unref === 'function') timeoutTimer.unref();
  }
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (timeoutTimer) clearTimeout(timeoutTimer);
    if (signal && typeof signal.removeEventListener === 'function') signal.removeEventListener('abort', onExternalAbort);
  };

  try {
    if (!runTurn) return finish({ ok: false, error: 'Headless mode requires tui/src/agent.js (runTurn export), which is unavailable in this install.' });
    if (!evidence.task.trim()) return finish({ ok: false, error: 'No task given. Usage: hhr run "task" [--json].' });

    if (cwd) {
      const target = path.resolve(String(cwd));
      try {
        process.chdir(target);
      } catch (error) {
        return finish({ ok: false, error: `Cannot enter working directory ${target}: ${(error && error.message) || error}` });
      }
    }
    evidence.cwd = process.cwd();

    // One start event announces the exact run contract (trust brief: surface
    // limits and policy up front).
    emit({
      type: 'task', ts: now(), status: 'start', text: evidence.task,
      task: evidence.task, cwd: evidence.cwd, model: evidence.model,
      approval: policy, ...(timeout > 0 ? { timeoutMs: timeout } : {}),
    });

    const onStep = (step) => {
      if (!step || typeof step !== 'object') return;
      const phase = String(step.phase || '');
      const ts = now();
      if (phase === 'plan') {
        emit({
          type: 'plan', ts,
          steps: Array.isArray(step.steps) ? step.steps : [],
          ...(step.summary ? { summary: String(step.summary) } : {}),
          ...(step.replan ? { replan: true } : {}),
          ...(step.failedTool ? { failedTool: String(step.failedTool) } : {}),
        });
      } else if (phase === 'workflow-step') {
        emit({
          type: 'task', ts, status: String(step.status || 'active'),
          ...(step.taskId ? { taskId: String(step.taskId) } : {}),
          ...(step.stepId ? { stepId: String(step.stepId) } : {}),
          ...(Number.isFinite(step.index) ? { index: step.index } : {}),
          ...(step.title ? { title: String(step.title) } : {}),
          ...(step.text ? { text: String(step.text) } : {}),
        });
      } else if (phase === 'subagent-progress') {
        emit({ type: 'task', ts, status: 'subagent', ...(step.text ? { text: String(step.text) } : {}) });
      } else if (phase === 'tool' || phase === 'tool-approval' || phase === 'tool-running'
        || phase === 'tool-output' || phase === 'tool-result' || phase === 'tool-denied') {
        const event = toolEventFromStep(step, ts);
        emit(event);
        if (phase === 'tool-result' || phase === 'tool-denied') {
          evidence.toolCalls += 1;
          const tool = step.tool || {};
          if (tool.ok && MUTATING_TOOL_NAMES.has(String(tool.name || ''))) {
            const args = tool.args || {};
            // apply_multi carries multiple paths in args.edits[] — one ledger
            // entry per edit so the evidence report lists every mutated file.
            if (String(tool.name) === 'apply_multi' && Array.isArray(args && args.edits)) {
              for (const edit of args.edits) {
                const p = edit && String(edit.path || '');
                evidence.mutations.push({ tool: 'apply_multi', path: p || '(unknown)' });
              }
            } else {
              const mutatedPath = String(args.path || args.file || '')
                || (String(tool.name) === 'apply_patch' ? patchTargetPath(args) : '');
              evidence.mutations.push({ tool: String(tool.name), path: mutatedPath || '(unknown)' });
            }
          }
          if (String(tool.name) === 'run_command') {
            const verification = (tool.verification && typeof tool.verification === 'object') ? tool.verification : null;
            evidence.checks.push({
              command: String((tool.args && tool.args.command) || ''),
              kind: verification && verification.kind ? String(verification.kind) : null,
              ok: Boolean(tool.ok),
              status: verification && verification.status ? String(verification.status) : 'not-counted',
            });
            if (verification) {
              emit({
                type: 'verify', ts: now(), status: String(verification.status || 'not-counted'),
                ...(verification.kind ? { kind: String(verification.kind) } : {}),
                command: String((tool.args && tool.args.command) || ''),
              });
            }
          }
        }
      } else if (phase === 'error') {
        if (!turnError) turnError = String(step.text || 'Agent error');
      } else if (phase === 'canceled') {
        try { abortRun(); } catch (_) {}
      }
      // intent/route/round/thinking/vote/workflow stages stay TUI-internal:
      // they carry no automation-relevant payload and are intentionally not
      // part of the JSONL vocabulary.
    };

    turn = await runTurn({
      question: evidence.task,
      history: Array.isArray(history) ? history : [],
      model,
      provider,
      signal: controller.signal,
      onChunk: () => {},
      onToolCall: makeApproval(policy, allowedPaths),
      onStep,
      ...(typeof systemPromptOverride === 'string' && systemPromptOverride.trim() ? { systemPromptOverride } : {}),
      ...(typeof allowSubagents === 'boolean' ? { allowSubagents } : {}),
      ...(Number.isFinite(maxToolRounds) && maxToolRounds > 0 ? { maxToolRounds } : {}),
      ...(Number.isFinite(maxToolCalls) && maxToolCalls > 0 ? { maxToolCalls } : {}),
    });
  } catch (error) {
    turnError = turnError || String((error && error.message) || error || 'Headless run failed.');
  } finally {
    cleanup();
  }

  if (timedOut) turnError = turnError || `Headless run exceeded its ${timeout} ms timeout. Re-run with a larger --timeout-ms value, or narrow the task.`;
  const durationMs = Math.max(0, now() - startedAt);
  const answer = String((turn && turn.answer) || '');
  const canceled = Boolean(turn && turn.canceled);
  evidence.route = (turn && turn.route) || evidence.route;
  evidence.verified = (turn && turn.verified === true)
    || evidence.checks.some((check) => check.status === 'passed');
  evidence.addressed = !canceled && !turnError && Boolean(answer.trim())
    && (evidence.verified || evidence.mutations.length === 0);

  // Final verify verdict, then the evidence record, then done — fixed order
  // so automation can key on the last line.
  emit({ type: 'verify', ts: now(), status: evidence.verified ? 'passed' : 'unverified', verified: evidence.verified });
  emit({ type: 'evidence', ts: now(), ...evidence });
  return finish({ ok: evidence.addressed, ...(canceled ? { canceled: true } : {}), ...(turnError ? { error: turnError } : {}) });
}

module.exports = { runHeadless };
