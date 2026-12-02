'use strict';

// extracted from agent.js — planner normalization, workflow step tracking, and task-graph orchestration
const gateway = require('./gateway');
const {
  atlasModules,
  PLANNER_TIMEOUT_MS,
  WORKFLOW_MIN_STEPS,
  MAX_PLAN_STEPS,
  READ_ONLY_TOOL_NAMES,
  verificationKind,
  splitVerifyCommand,
  previewOfText,
  abortError,
  boundedSignal,
} = require('./agent-guards');

let localTools = null;
try { localTools = require('./tools'); } catch (_) {}

let plannerFactory = null;
try {
  const plannerModule = require('./agent-planner');
  if (typeof (plannerModule && plannerModule.createPlanner) === 'function') plannerFactory = plannerModule.createPlanner;
} catch (_) {}

let workflowFactory = null;
try {
  const workflowModule = require('./workflow');
  if (typeof (workflowModule && workflowModule.createWorkflow) === 'function') workflowFactory = workflowModule.createWorkflow;
} catch (_) {}

let orchestratorApi = null;
try {
  const orchestratorModule = require('./orchestrator');
  if (orchestratorModule && typeof orchestratorModule.planToGraph === 'function'
    && typeof orchestratorModule.createOrchestrator === 'function') orchestratorApi = orchestratorModule;
} catch (_) {}

let workflowStoreCache;
function workflowStoreAdapter() {
  if (workflowStoreCache !== undefined) return workflowStoreCache;
  try {
    const storeModule = require('./session_store');
    if (storeModule && typeof storeModule.saveWorkflowCheckpoint === 'function'
      && typeof storeModule.loadWorkflowCheckpoints === 'function') {
      workflowStoreCache = storeModule;
    } else if (storeModule && typeof storeModule.createSessionStore === 'function') {
      const instance = storeModule.createSessionStore();
      if (instance && typeof instance.saveWorkflowCheckpoint === 'function'
        && typeof instance.loadWorkflowCheckpoints === 'function') workflowStoreCache = instance;
    }
  } catch (_) {}
  if (workflowStoreCache === undefined) {
    workflowStoreCache = { saveWorkflowCheckpoint() {}, loadWorkflowCheckpoints() { return []; } };
  }
  return workflowStoreCache;
}

function normalizePlan(plan) {
  if (!plan || typeof plan !== 'object') return null;
  const rawSteps = Array.isArray(plan.steps) ? plan.steps : [];
  const steps = rawSteps.slice(0, MAX_PLAN_STEPS).map((item, index) => {
    const source = item && typeof item === 'object' ? item : { title: item };
    const title = String(source.title || source.name || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!title) return null;
    const toolHint = String(source.toolHint || '').trim().slice(0, 64);
    const kind = typeof source.kind === 'string' && source.kind.trim() ? source.kind.trim().toLowerCase().slice(0, 24) : null;
    const deps = Array.isArray(source.deps)
      ? source.deps.map((dep) => String(dep || '').trim()).filter(Boolean).slice(0, 32) : [];
    const files = Array.isArray(source.files)
      ? source.files.map((file) => String(file || '').trim()).filter(Boolean).slice(0, 64) : [];
    const constraints = source.constraints && typeof source.constraints === 'object'
      && !Array.isArray(source.constraints) ? source.constraints : null;
    const verifyRaw = source.verify;
    const verifyCommand = typeof verifyRaw === 'string' && verifyRaw.trim()
      ? verifyRaw.trim().slice(0, 1000)
      : (verifyRaw && typeof verifyRaw === 'object' && !Array.isArray(verifyRaw)
        && typeof verifyRaw.command === 'string' && verifyRaw.command.trim()
        ? verifyRaw.command.trim().slice(0, 1000) : null);
    const instructions = typeof source.instructions === 'string' && source.instructions.trim()
      ? source.instructions.trim().slice(0, 4000) : null;
    return {
      id: String(source.id || `step_${index + 1}`).slice(0, 64),
      title,
      ...(toolHint ? { toolHint } : {}),
      ...(kind ? { kind } : {}),
      ...(deps.length ? { deps } : {}),
      ...(files.length ? { files } : {}),
      ...(constraints ? { constraints } : {}),
      ...(verifyCommand ? { verify: { command: verifyCommand } } : {}),
      ...(instructions ? { instructions } : {}),
    };
  }).filter(Boolean);
  if (!steps.length) return null;
  return { steps, summary: String(plan.summary || '').trim().slice(0, 500) };
}

function planSupportsGraph(plan) {
  if (!orchestratorApi || !plan || !Array.isArray(plan.steps) || plan.steps.length < 3) return false;
  return plan.steps.some((step) => step && ((Array.isArray(step.deps) && step.deps.length > 0)
    || (Array.isArray(step.files) && step.files.length > 0)));
}

async function requestPlan({ question, context, signal }) {
  if (typeof plannerFactory !== 'function') return null;
  const bounded = boundedSignal(signal, PLANNER_TIMEOUT_MS);
  try {
    const planner = plannerFactory(gateway);
    const plan = await planner.plan(String(question || ''), String(context || ''), bounded.signal);
    if (signal && signal.aborted) throw abortError();
    return normalizePlan(plan);
  } catch (error) {
    if (signal && signal.aborted) throw abortError();
    return null;
  } finally {
    bounded.done();
  }
}

function beginAgentWorkflow(plan, question, step) {
  if (typeof workflowFactory !== 'function' || !plan || plan.steps.length < WORKFLOW_MIN_STEPS) return null;
  let workflow = null;
  try { workflow = workflowFactory(workflowStoreAdapter()); } catch (_) { return null; }
  let vmCompiled = null;
  try {
    const vmMod = require('./bytecode-vm');
    if (vmMod && typeof vmMod.compileAndVerifyWorkflow === 'function') {
      vmCompiled = vmMod.compileAndVerifyWorkflow(plan);
    }
  } catch (_) {}
  const state = {
    workflow,
    taskId: `hhr_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e6).toString(36)}`,
    plan,
    cursor: 0,
    bytecodeChecksum: vmCompiled ? vmCompiled.checksum : null,
    instructionCount: vmCompiled ? vmCompiled.instructionCount : 0,
  };
  try { workflow.begin(state.taskId, previewOfText(question, 80), plan.steps); } catch (_) { return null; }
  markWorkflowStep(state, 'active', 0, step);
  return state;
}

function markWorkflowStep(state, status, index, step, note) {
  if (!state || !state.workflow) return;
  const item = state.plan.steps[index];
  if (!item) return;
  try { state.workflow.step(state.taskId, item.id, status, note); } catch (_) {}
  try { state.workflow.checkpoint(state.taskId); } catch (_) {}
  step({
    phase: 'workflow-step',
    taskId: state.taskId,
    stepId: item.id,
    index,
    status,
    title: item.title,
    text: `Workflow step ${index + 1}/${state.plan.steps.length} ${status}${item.title ? `: ${item.title}` : ''}`,
  });
}

const WORKFLOW_TOOL_FAMILY = {
  read_file: 'read',
  view_file: 'read',
  search_files: 'read',
  find_files: 'read',
  list_files: 'read',
  grep_search: 'read',
  web_search: 'read',
  fetch_url: 'read',
  check_ports: 'read',
  inspect_deps: 'read',
  symbol_refs: 'read',
  analyze_complexity: 'read',
  inspect_env: 'read',
  http_probe: 'read',
  git_insights: 'read',
  analyze_logs: 'read',
  map_tests: 'read',
  assess_diff_risk: 'read',
  inspect_json_schema: 'read',
  scan_code_smells: 'read',
  analyze_call_graph: 'read',
  security_scan: 'read',
  release_check: 'read',
  decide_architecture: 'read',
  edit_file: 'edit',
  write_file: 'edit',
  apply_patch: 'edit',
  apply_multi: 'edit',
  run_command: 'exec',
};

function toolMatchesHint(hint, toolName) {
  const h = String(hint || '').trim();
  if (!h) return true;
  if (h === toolName) return true;
  const fHint = WORKFLOW_TOOL_FAMILY[h];
  const fTool = WORKFLOW_TOOL_FAMILY[toolName];
  return Boolean(fHint && fTool && fHint === fTool);
}

function advanceWorkflowOnToolResult(state, result, step) {
  if (!state || !result || !result.ok) return;
  const steps = state.plan && Array.isArray(state.plan.steps) ? state.plan.steps : [];
  const active = steps[state.cursor];
  if (!active) return;
  if (toolMatchesHint(active.toolHint, result.name)) {
    markWorkflowStep(state, 'done', state.cursor, step, result.summary);
    state.cursor += 1;
    if (steps[state.cursor]) markWorkflowStep(state, 'active', state.cursor, step);
    return;
  }
  const next = steps[state.cursor + 1];
  if (next && next.toolHint && toolMatchesHint(next.toolHint, result.name)) {
    markWorkflowStep(state, 'done', state.cursor, step);
    markWorkflowStep(state, 'done', state.cursor + 1, step, result.summary);
    state.cursor += 2;
    if (steps[state.cursor]) markWorkflowStep(state, 'active', state.cursor, step);
  }
}

function failWorkflowOnToolResult(state, result, step) {
  if (!state || !result || result.ok) return;
  const active = state.plan.steps[state.cursor];
  if (!active) return;
  if (!toolMatchesHint(active.toolHint, result.name)) return;
  markWorkflowStep(state, 'failed', state.cursor, step, previewOfText(result.result, 160));
}

function completeAgentWorkflow(state, step, failed = false) {
  if (!state || !state.workflow || !state.plan || !Array.isArray(state.plan.steps)) return;
  const steps = state.plan.steps;
  if (failed) {
    if (steps[state.cursor]) markWorkflowStep(state, 'failed', state.cursor, step, 'Turn ended before completion');
    return;
  }
  for (let i = state.cursor; i < steps.length; i += 1) {
    const s = steps[i];
    if (!s) continue;
    if (i === state.cursor || !s.toolHint) {
      markWorkflowStep(state, 'done', i, step);
    }
  }
  state.cursor = steps.length;
}

function restartWorkflowForReplan(state, revisedPlan, question, attempt, step) {
  if (!state || !state.workflow || !revisedPlan || revisedPlan.steps.length < WORKFLOW_MIN_STEPS) return null;
  const taskId = `${state.taskId}_r${attempt}`;
  try {
    state.workflow.begin(taskId, previewOfText(question, 80), revisedPlan.steps);
    state.taskId = taskId;
    state.plan = revisedPlan;
    state.cursor = 0;
    markWorkflowStep(state, 'active', 0, step);
    return state;
  } catch (_) {
    return null;
  }
}

const ORCHESTRATION_CONCURRENCY = 2;

function createOrchestratedTurnRunner(runTurnCoreFn) {
  return async function runOrchestratedTurn({
    plan, question, step, model, provider, signal, chunk,
    onToolCall, onUsage, history, subagentBudget, allowSubagents, systemExtra = null, persona = '',
    thinkingLevel = null, customSystemPrompt = '', customSystemPromptName = '',
  }) {
    const startedAt = Date.now();
    let graph = null;
    let orchestrator = null;
    const atlas = atlasModules();
    const baseToolDefinitions = (localTools && (localTools.TOOL_DEFINITIONS || localTools.TOOLS)) || [];
    const researchTools = baseToolDefinitions.filter((tool) => READ_ONLY_TOOL_NAMES.has(tool && tool.function && tool.function.name));
    const completedNotes = [];
    let lastRoute = null;
    let anyVerified = false;

    async function executePlanStepTask(task) {
      const parts = [
        `Execute step ${task.id} of the approved plan for: ${previewOfText(question, 300)}`,
        `Step: ${task.instructions || task.title}`,
      ];
      if (Array.isArray(task.files) && task.files.length && !String(task.instructions || '').includes('Files in scope:')) {
        parts.push(`Files in scope: ${task.files.join(', ')}.`);
      }
      if (task.verify && task.verify.command) parts.push(`When the step work is done, this exact verification command must pass: ${task.verify.command}`);
      parts.push(task.kind === 'research'
        ? 'This is an inspection step: use read-only tools and report findings; make no edits.'
        : 'Complete this step only, within its file scope; other plan steps handle the rest. Do not replan the whole request.');
      if (completedNotes.length) parts.push(`Steps already completed:\n${completedNotes.slice(-6).join('\n')}`);
      const turn = await runTurnCoreFn({
        question: parts.join('\n'),
        history: Array.isArray(history) ? history : [],
        onStep: step,
        onChunk: chunk,
        onToolCall,
        onUsage,
        model,
        provider,
        thinkingLevel,
        customSystemPrompt,
        customSystemPromptName,
        signal,
        toolsOverride: task.kind === 'research' && researchTools.length ? researchTools : undefined,
        subagentBudget,
        allowSubagents: allowSubagents !== false,
        orchestratedStep: true,
        orchestratedReadOnly: task.kind === 'research' || task.kind === 'verify',
        systemExtra,
        persona,
      });
      lastRoute = (turn && turn.route) || lastRoute;
      if (!turn || turn.canceled) throw abortError();
      const answer = String(turn.answer || '').trim();
      if (!answer) {
        throw Object.assign(new Error(`Step ${task.id} produced no result`), { category: 'model' });
      }
      if (turn.verified === true) anyVerified = true;
      completedNotes.push(`${task.id}: ${previewOfText(answer, 160)}`);
      return { answer: previewOfText(answer, 400), verified: turn.verified === true };
    }

    async function verifyTaskCommand(task, command) {
      try {
        if (!atlas || !atlas.verify) return { passed: true, skipped: true };
        const verifier = atlas.verify.createVerifier(process.cwd());
        const kind = verificationKind(command, [], '') || 'check';
        const parsed = splitVerifyCommand(command);
        const override = parsed || (process.platform === 'win32'
          ? { command: 'cmd.exe', args: ['/d', '/s', '/c', command] }
          : { command: 'sh', args: ['-c', command] });
        const result = await verifier.run(kind, override);
        return {
          passed: Boolean(result && result.passed === true),
          exitCode: result && result.exitCode != null ? result.exitCode : null,
          output: result && typeof result.output === 'string' ? result.output : '',
        };
      } catch (error) {
        return { passed: false, output: String((error && error.message) || error) };
      }
    }

    try {
      graph = orchestratorApi.planToGraph(plan, { request: question });
      orchestrator = orchestratorApi.createOrchestrator({
        graph,
        executeTask: executePlanStepTask,
        onEvent: (event) => {
          if (event && event.phase === 'task-step') {
            try { step(event); } catch (_) {}
          }
        },
        verifyTask: atlas && atlas.verify ? verifyTaskCommand : undefined,
        repair: atlas && atlas.repair ? atlas.repair.createRepair() : undefined,
        signal,
      });
    } catch (error) {
      step({ phase: 'error', text: `Task graph planning failed (${previewOfText((error && error.message) || error, 120)}); continuing with the sequential plan.` });
      return null;
    }

    step({ phase: 'workflow', stage: 'execute' });
    const outcome = await orchestrator.run({ concurrency: ORCHESTRATION_CONCURRENCY });
    if (outcome && outcome.canceled) {
      step({ phase: 'canceled', text: 'Request canceled by user.' });
      return { answer: '', route: lastRoute, canceled: true };
    }

    const lines = [`Executed the plan as a ${outcome.total}-task graph: ${outcome.done} done, ${outcome.failed} failed, ${outcome.blocked.length} blocked`
      + `${outcome.repairsAdded.length ? `, ${outcome.repairsAdded.length} repair task(s) ran` : ''}.`];
    for (const task of graph.all()) {
      const mark = task.status === 'done' ? '\u2713' : task.status === 'failed' ? '\u2717' : task.status === 'running' ? '\u25cf' : '\u25cb';
      const detail = task.status === 'done'
        ? (task.evidence && typeof task.evidence === 'object' && task.evidence.answer
          ? ` \u2014 ${previewOfText(task.evidence.answer, 200)}` : '')
        : (task.error ? ` (${task.errorCategory || 'failed'}: ${previewOfText(task.error, 120)})` : '');
      lines.push(`${mark} ${task.id} ${task.title}${detail}`);
    }
    step({ phase: 'done', text: `answered via task graph (${outcome.done}/${outcome.total} steps done)` });
    step({
      phase: 'turn-summary',
      rounds: outcome.done + outcome.failed,
      toolCalls: 0,
      filesChanged: 0,
      thinkingChars: 0,
      durationMs: Math.max(0, Date.now() - startedAt),
    });
    step({ phase: 'workflow', stage: 'summarize' });
    const repairedSet = new Set(Array.isArray(outcome.repaired) ? outcome.repaired : []);
    const hasUnrepairedFailure = graph.all().some((t) => t.status === 'failed' && !repairedSet.has(t.id))
      || (Array.isArray(outcome.blocked) && outcome.blocked.length > 0);
    return {
      answer: lines.join('\n'),
      route: lastRoute,
      verified: Boolean(anyVerified && !hasUnrepairedFailure),
      graph: { summary: { total: outcome.total, done: outcome.done, failed: outcome.failed, blocked: outcome.blocked.length, repaired: outcome.repaired.length }, tasks: graph.all() },
    };
  };
}

module.exports = {
  plannerFactory,
  workflowStoreAdapter,
  normalizePlan,
  planSupportsGraph,
  requestPlan,
  beginAgentWorkflow,
  markWorkflowStep,
  toolMatchesHint,
  advanceWorkflowOnToolResult,
  failWorkflowOnToolResult,
  completeAgentWorkflow,
  restartWorkflowForReplan,
  createOrchestratedTurnRunner,
};
