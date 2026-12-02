'use strict';

// extracted from agent.js — subagent spawner, tool execution wrapper, and repair ladder driver
const {
  MAX_SUBAGENTS,
  SUBAGENT_TOOL_CALLS,
  SUBAGENT_TOOL_ROUNDS,
  MAX_LADDER_RUNGS,
  MAX_LADDER_ESCALATIONS_PER_TURN,
  READ_ONLY_TOOL_NAMES,
  normalizeToolInvocation,
  parseArguments,
  toolCallParts,
  resultContent,
  toolSummary,
  authorized,
} = require('./agent-guards');

let localTools = null;
try { localTools = require('./tools'); } catch (_) {}

function createToolRunner(runTurnFn) {
  async function runSubagents(args, options) {
    const tasks = Array.isArray(args.tasks) ? args.tasks : [];
    if (!tasks.length || tasks.length > MAX_SUBAGENTS) throw new Error(`Choose between 1 and ${MAX_SUBAGENTS} subagent tasks.`);
    if (tasks.some((task) => !task || typeof task.name !== 'string' || !task.name.trim() || typeof task.task !== 'string' || !task.task.trim() || task.task.length > 3000)) {
      throw new Error('Each subagent needs a name and a task of 1–3000 characters.');
    }
    if (tasks.length > options.budget.remaining) throw new Error(`Only ${options.budget.remaining} subagent slot(s) remain for this request.`);
    options.budget.remaining -= tasks.length;

    const subagentTools = Array.isArray(options.readOnlyTools)
      ? options.readOnlyTools.filter((tool) => {
        const name = tool && tool.function && tool.function.name;
        return name !== 'load_skill' && name !== 'unload_skill';
      })
      : options.readOnlyTools;
    const settled = await Promise.allSettled(tasks.map(async (task) => {
      const name = task.name.trim().replace(/[\r\n\x00-\x1f]/g, ' ').slice(0, 40);
      let failure = '';
      let stallDetail = '';
      options.step({ phase: 'subagent-progress', text: `${name}: starting read-only investigation` });
      const turn = await runTurnFn({
        question: `Parent request: ${String(options.parentQuestion || '').slice(0, 3000)}\n\nYour read-only assignment: ${task.task}\n\nReturn concise findings with file paths and line numbers. Do not edit files or run commands.`,
        model: options.model,
        provider: options.provider,
        signal: options.signal,
        onUsage: options.onUsage,
        onChunk: () => {},
        onToolCall: async () => false,
        onStep: (event) => {
          if (event && (event.phase === 'tool' || event.phase === 'tool-result' || event.phase === 'error')) {
            options.step({ phase: 'subagent-progress', text: `${name}: ${event.text || event.phase}` });
          }
          if (event && event.phase === 'error') failure = String(event.text || 'Gateway error');
          if (event && event.phase === 'stall') stallDetail = String(event.text || event.reason || 'stalled');
        },
        toolsOverride: subagentTools,
        subagentMode: true,
        readOnlyMode: true,
        allowSubagents: false,
        maxToolCalls: SUBAGENT_TOOL_CALLS,
        maxToolRounds: SUBAGENT_TOOL_ROUNDS,
      });
      if (turn && turn.canceled) return { canceled: true, name };
      const answer = String((turn && turn.answer) || '').trim();
      const reason = failure || stallDetail || (turn && turn.stall && turn.stall.detail) || '';
      const summary = answer || (reason ? `Could not complete: ${reason}` : 'Could not complete this investigation.');
      options.step({ phase: 'subagent-progress', text: `${name}: ${answer ? 'finished' : 'failed'}` });
      return { ok: Boolean(answer), content: `### ${name}\nAssignment: ${task.task.trim()}\n${summary}` };
    }));
    const results = settled.map((item, index) => (item.status === 'fulfilled'
      ? item.value
      : { ok: false, content: `### ${tasks[index].name}\nSubagent failed: ${String((item.reason && item.reason.message) || item.reason || 'Unknown error')}` }));
    if ((options.signal && options.signal.aborted) || results.some((item) => item && item.canceled)) return { canceled: true };
    const completed = results.filter((item) => item && item.ok).length;
    return {
      ok: completed === results.length,
      content: `Subagent investigations completed: ${completed}/${results.length}.\n\n${results.map((item) => item.content).join('\n\n')}`,
    };
  }

  async function runToolCall(call, index, onToolCall, step, normalizedParts, execution = {}) {
    const startedAt = Date.now();
    const elapsed = () => Math.max(0, Date.now() - startedAt);
    const parts = normalizedParts || toolCallParts(call, index);
    let parsedRawArgs;
    try {
      parsedRawArgs = parseArguments(parts.rawArguments);
    } catch (error) {
      step({ phase: 'tool', text: `Preparing ${parts.name}`, tool: { id: parts.id, name: parts.name, args: {}, action: 'start', target: process.cwd(), startedAt, summary: toolSummary(parts.name, {}, '') } });
      return { id: parts.id, name: parts.name, args: {}, target: process.cwd(), result: `Invalid arguments: ${error.message}`, ok: false, startedAt, durationMs: elapsed(), summary: toolSummary(parts.name, {}, `Invalid arguments: ${error.message}`) };
    }

    const norm = normalizeToolInvocation(parts.name, parsedRawArgs, execution.availableToolNames || null);
    const toolName = norm.name;
    const args = norm.args;
    const target = args.path || args.cwd || process.cwd();
    step({ phase: 'tool', text: `Preparing ${toolName || parts.name}`, tool: { id: parts.id, name: toolName || parts.name, args, action: 'start', target, startedAt, summary: toolSummary(toolName || parts.name, args, '') } });
    if (!norm.ok) {
      return { id: parts.id, name: toolName || parts.name, args, target, result: norm.error, ok: false, startedAt, durationMs: elapsed(), summary: toolSummary(toolName || parts.name, args, norm.error) };
    }
    if (!toolName || !localTools || typeof localTools.executeTool !== 'function') {
      return { id: parts.id, name: toolName, args, target, result: 'This tool is unavailable in the current HHR install.', ok: false, startedAt, durationMs: elapsed(), summary: toolSummary(toolName, args, 'This tool is unavailable in the current HHR install.') };
    }
    if (execution.readOnlyMode && !READ_ONLY_TOOL_NAMES.has(toolName) && toolName !== 'spawn_subagents') {
      return {
        id: parts.id,
        name: toolName,
        args,
        target,
        result: 'Plan mode allows inspection tools only; no file or command action was run.',
        ok: false,
        startedAt,
        durationMs: elapsed(),
        summary: toolSummary(toolName, args, 'Plan mode allows inspection tools only; no file or command action was run.'),
      };
    }

    try {
      if (toolName === 'spawn_subagents') {
        if (!execution.allowSubagents) throw new Error('Nested subagents are disabled.');
        const result = await runSubagents(args, {
          budget: execution.subagentBudget,
          model: execution.model,
          provider: execution.provider,
          signal: execution.signal,
          onUsage: execution.onUsage,
          parentQuestion: execution.parentQuestion,
          step,
          readOnlyTools: execution.readOnlyTools,
        });
        if (result && result.canceled) {
          return { id: parts.id, name: toolName, args, target, result: 'Subagent research canceled.', ok: false, canceled: true, startedAt, durationMs: elapsed(), summary: toolSummary(toolName, args, 'Subagent research canceled.') };
        }
        return { id: parts.id, name: toolName, args, target, result: resultContent(result), ok: result.ok === true, startedAt, durationMs: elapsed(), summary: toolSummary(toolName, args, result) };
      }
      let denialRedirect = null;
      const result = await localTools.executeTool(toolName, args, {
        cwd: process.cwd(),
        signal: execution.signal,
        skillRuntime: execution.skillRuntime || null,
        onStep: step,
        authorize: async (action) => {
          if (execution.signal && execution.signal.aborted) return false;
          if (typeof onToolCall !== 'function') return false;
          step({
            phase: 'tool-approval',
            text: action && action.summary ? action.summary : `Approval needed: ${toolName}`,
            tool: { id: parts.id, name: toolName, args, action: 'approval-required', ...(action || {}) },
          });
          const decision = await onToolCall({
            id: parts.id,
            name: toolName,
            args,
            ...(action && typeof action === 'object' ? action : {}),
          });
          if (execution.signal && execution.signal.aborted) return false;
          const allowed = authorized(decision);
          if (!allowed && decision && typeof decision === 'object' && typeof decision.reason === 'string') {
            denialRedirect = decision.reason;
          }
          if (allowed) step({ phase: 'tool-running', text: `Running ${toolName}`, tool: { id: parts.id, name: toolName, args, action: 'running', target } });
          return allowed;
        },
        onOutput: (text) => step({ phase: 'tool-output', text, tool: { id: parts.id, name: toolName, args, action: 'output', target } }),
      });
      const succeeded = Boolean(result && result.ok === true);
      const abortedDuringCall = Boolean(!succeeded && execution.signal && execution.signal.aborted);
      const toolResult = resultContent(result);
      return {
        id: parts.id,
        name: toolName,
        args,
        result: toolResult || (succeeded ? '(no output)' : 'Tool returned no result or did not report success.'),
        ok: succeeded,
        canceled: Boolean((result && result.canceled) || abortedDuringCall),
        startedAt,
        durationMs: elapsed(),
        summary: toolSummary(toolName, args, toolResult || (succeeded ? '(no output)' : 'Tool returned no result or did not report success.')),
        target,
        diffLines: Array.isArray(result && result.diffLines) ? result.diffLines : undefined,
        skillEvent: result && result.skillEvent ? result.skillEvent : undefined,
        stopTurn: Boolean(result && result.stopTurn),
        redirectHint: denialRedirect || undefined,
      };
    } catch (error) {
      return { id: parts.id, name: toolName, args, target, result: `Tool failed: ${error.message || error}`, ok: false, startedAt, durationMs: elapsed(), summary: toolSummary(toolName, args, `Tool failed: ${error.message || error}`) };
    }
  }

  return { runSubagents, runToolCall };
}

function ladderSleep(ms, signal) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, Math.max(0, Number(ms) || 0));
    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
    }
  });
}

async function runRepairLadderForFailure({
  repair, failure, failedTask = null, attemptRepairRound = null, verifyNow = null,
  onStep = null, signal = null, initialVerification = null,
  escalationsUsed = 0, maxEscalations = MAX_LADDER_ESCALATIONS_PER_TURN,
}) {
  const emit = (event) => { if (typeof onStep === 'function') { try { onStep(event); } catch (_) {} } };
  const safeVerify = typeof verifyNow === 'function' ? verifyNow : async () => null;
  const diagnoseSafe = (value) => {
    try {
      if (repair && typeof repair.diagnose === 'function') return repair.diagnose(value);
    } catch (_) {}
    return { category: 'infra', detail: String(value == null ? '' : value).slice(0, 200) };
  };
  const planSafe = (input) => {
    try {
      if (repair && typeof repair.planRung === 'function') return repair.planRung(input);
    } catch (_) {}
    return {
      rung: MAX_LADDER_RUNGS,
      strategy: 'blocked',
      category: 'infra',
      detail: 'rung planning failed',
      files: [],
      verify: {},
      backoffMs: 0,
      modelRound: false,
      instructions: 'Report the failure honestly instead of retrying.',
    };
  };

  let verification = Array.isArray(initialVerification) && initialVerification.length
    ? initialVerification
    : await safeVerify();
  let rounds = 0;
  let category = null;
  const priorAttempts = [];
  for (let rung = 1; rung <= MAX_LADDER_RUNGS; rung += 1) {
    if (escalationsUsed >= maxEscalations) {
      const diagnosis = diagnoseSafe(failure);
      emit({
        phase: 'repair',
        rung: MAX_LADDER_RUNGS,
        category: diagnosis.category,
        strategy: 'blocked',
        budgetExhausted: true,
        text: `Repair budget exhausted (${maxEscalations} escalated failure(s) this turn); reporting blocked.`,
      });
      return { verification, rounds: 0, blocked: true, category: diagnosis.category };
    }
    const diagnosis = diagnoseSafe(failure);
    category = diagnosis.category;
    const spec = planSafe({
      rung,
      failure,
      failedTask,
      attempt: rung,
      diagnosis,
      priorAttempts: priorAttempts.slice(-3).join('; '),
    });
    emit({
      phase: 'repair',
      rung: spec.rung,
      category: spec.category,
      strategy: spec.strategy,
      text: `Repair rung ${spec.rung}/${MAX_LADDER_RUNGS}: ${spec.strategy} (${spec.category})`,
    });
    if (spec.strategy === 'blocked') {
      return { verification, rounds, blocked: true, category: spec.category };
    }
    rounds += 1;
    if (spec.backoffMs > 0) await ladderSleep(spec.backoffMs, signal);
    if (signal && signal.aborted) {
      return { verification, rounds, blocked: false, category, canceled: true };
    }
    if (spec.modelRound && typeof attemptRepairRound === 'function') {
      try {
        const roundRes = await attemptRepairRound(spec, diagnosis);
        if (roundRes && roundRes.canceled) {
          return { verification, rounds, blocked: false, category, canceled: true };
        }
      } catch (_) {}
    }
    if (signal && signal.aborted) {
      return { verification, rounds, blocked: false, category, canceled: true };
    }
    priorAttempts.push(`rung ${spec.rung} (${spec.strategy}): ${spec.detail || diagnosis.detail || 'failed'}`);
    verification = await safeVerify();
    const stillFailing = Array.isArray(verification) && verification.some((r) => r && r.passed === false);
    if (!stillFailing) return { verification, rounds, blocked: false, category };
  }
  return { verification, rounds, blocked: true, category };
}

module.exports = {
  createToolRunner,
  ladderSleep,
  runRepairLadderForFailure,
};
