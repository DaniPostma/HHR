'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { validateWorkflowGraph, computeExecutionWaves, composeWorkflows } = require('../workflows/scheduler');
const { buildWorkflowPlanFromPreset, findPreset, suggestPresetForGoal } = require('../workflows/presets');
const { heuristicPlan } = require('../agent-planner');
const { expandSubflows } = require('./subflows');

const VALID_KINDS = new Set(['research', 'build', 'review', 'verify', 'repair']);

const ROLE_BY_KIND = Object.freeze({
  research: { role: 'researcher', mode: 'plan', approval: 'readonly' },
  review: { role: 'reviewer', mode: 'review', approval: 'readonly' },
  build: { role: 'engineer', mode: 'build', approval: 'auto' },
  verify: { role: 'verifier', mode: 'build', approval: 'auto' },
  repair: { role: 'fixer', mode: 'build', approval: 'auto' },
});

function slugId(raw, fallback) {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return clean || fallback;
}

function normalizeKind(raw, index, total) {
  const lower = String(raw || '').trim().toLowerCase();
  if (VALID_KINDS.has(lower)) return lower;
  if (lower === 'test' || lower === 'check' || lower === 'lint') return 'verify';
  if (lower === 'audit' || lower === 'inspect') return 'review';
  if (lower === 'plan' || lower === 'explore' || lower === 'investigate') return 'research';
  if (index === 0) return 'research';
  if (index === total - 1) return 'verify';
  return 'build';
}

function normalizeNode(raw, index, total, pauseSet) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const id = slugId(src.id || src.name, `step_${index + 1}`);
  const kind = normalizeKind(src.kind || src.phase || id, index, total);
  const roleDefaults = ROLE_BY_KIND[kind] || ROLE_BY_KIND.build;
  const deps = Array.isArray(src.deps)
    ? [...new Set(src.deps.map((d) => slugId(d, '')).filter((d) => d && d !== id))]
    : [];
  const files = Array.isArray(src.files)
    ? src.files.map((f) => String(f || '').trim()).filter(Boolean)
    : [];
  const toolHint = String(src.toolHint || src.tool || '').trim();
  const title = String(src.title || src.name || id).trim() || id;
  const instructions = String(src.instructions || src.prompt || src.description || title).trim();
  const verifyCmd = src.verify && typeof src.verify === 'object'
    ? String(src.verify.command || '').trim()
    : (typeof src.verify === 'string' ? src.verify.trim() : '');

  return {
    id,
    title,
    kind,
    role: String(src.role || roleDefaults.role).trim(),
    mode: String(src.mode || roleDefaults.mode).trim(),
    approval: String(src.approval || roleDefaults.approval).trim(),
    toolHint,
    deps,
    files,
    instructions,
    verify: verifyCmd ? { command: verifyCmd } : null,
    weight: Math.max(1, Math.min(20, Number(src.weight || src.estimatedRounds) || (kind === 'build' ? 3 : kind === 'verify' ? 2 : 1))),
    retries: Math.max(0, Math.min(3, Math.floor(Number(src.retries) || (kind === 'verify' ? 1 : 0)))),
    checkpointBefore: Boolean(src.checkpointBefore || src.breakpoint || (pauseSet && pauseSet.has(id))),
    skipIfNoChanges: Boolean(src.skipIfNoChanges),
    when: typeof src.when === 'function' ? src.when : null,
    modelTier: String(src.modelTier || ((kind === 'research' || kind === 'review') ? 'weak' : 'strong')),
  };
}

function enrichFanOutResearch(goal, rawSteps) {
  const steps = rawSteps.map((s) => ({ ...s }));
  const text = String(goal || '').toLowerCase();
  const hasParallelSignals = /\b(and|plus|with|both|tests?|docs?|security|audit|refactor|architecture)\b/.test(text);

  // Convert linear preset/heuristic list into a true wave DAG when research/review can branch cleanly
  for (let i = 0; i < steps.length; i += 1) {
    if (!Array.isArray(steps[i].deps)) {
      steps[i].deps = i > 0 ? [steps[i - 1].id] : [];
    }
  }

  if (steps.length >= 4 && !hasParallelSignals) {
    // Allow first two read/research nodes to run in parallel if second node is also research/review
    if (steps[0].kind === 'research' && (steps[1].kind === 'research' || steps[1].kind === 'review')) {
      steps[1].deps = [];
      if (steps[2]) {
        steps[2].deps = [...new Set([steps[0].id, steps[1].id])];
      }
    }
    return steps;
  }

  if (steps.length >= 3 && hasParallelSignals) {
    const firstId = steps[0].id;
    const second = steps[1];
    if (second && (second.kind === 'research' || second.kind === 'review')) {
      second.deps = [];
      if (steps[2]) steps[2].deps = [firstId, second.id];
    }
    // Inject parallel quality/test audit node if prompt mentions tests or security and verify is last
    const last = steps[steps.length - 1];
    const hasTestsNode = steps.some((s) => /test|audit|sec/i.test(s.id));
    if (!hasTestsNode && steps.length < 7 && last && last.kind === 'verify') {
      const preVerifyDeps = [...last.deps];
      const testNode = {
        id: 'regression_tests',
        title: 'Write/update targeted regression unit tests',
        kind: 'build',
        toolHint: 'edit_file',
        deps: preVerifyDeps.length ? preVerifyDeps : [steps[steps.length - 2].id],
        instructions: `Add focused unit tests covering "${String(goal || '').slice(0, 100)}" and edge cases.`,
        weight: 2,
      };
      steps.splice(steps.length - 1, 0, testNode);
      last.deps = [...new Set([...preVerifyDeps, testNode.id])];
    }
  }

  return steps;
}

function buildStepsFromPresetChain(presetArg, goal) {
  const parts = String(presetArg || '')
    .split(/[+,>]/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length <= 1) {
    const plan = buildWorkflowPlanFromPreset(parts[0] || 'auto', goal);
    if (!plan) return null;
    const steps = enrichFanOutResearch(goal, plan.steps);
    return {
      title: plan.title,
      preset: plan.preset,
      autoReason: plan.autoReason,
      steps,
    };
  }

  const subPlans = [];
  for (const part of parts) {
    const p = buildWorkflowPlanFromPreset(part, goal);
    if (!p) {
      throw new Error(`Unknown workflow preset "${part}" in chain "${presetArg}"`);
    }
    subPlans.push(p);
  }
  const composed = composeWorkflows(subPlans, { title: subPlans.map((p) => p.label).join(' -> ') });
  return {
    title: goal ? `${composed.title}: ${String(goal).slice(0, 48)}` : composed.title,
    preset: parts.join('+'),
    autoReason: `chained presets: ${parts.join(' -> ')}`,
    steps: composed.steps,
  };
}

function buildStepsFromSpecFile(specFile, cwd) {
  const abs = path.resolve(cwd || process.cwd(), String(specFile || ''));
  if (!fs.existsSync(abs)) {
    throw new Error(`Workflow spec file not found: ${abs}`);
  }
  const raw = JSON.parse(fs.readFileSync(abs, 'utf8'));
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.steps) || raw.steps.length === 0) {
    throw new Error(`Workflow spec file "${abs}" must contain a non-empty "steps" array.`);
  }
  return {
    title: String(raw.title || raw.name || path.basename(abs, path.extname(abs))),
    preset: String(raw.preset || 'custom-spec'),
    autoReason: `loaded spec ${path.relative(cwd || process.cwd(), abs) || path.basename(abs)}`,
    goal: String(raw.goal || raw.description || '').trim(),
    steps: raw.steps,
  };
}

function buildStepsFromHeuristicOrPreset(goal, preset) {
  if (preset && preset !== 'auto' && findPreset(preset)) {
    return buildStepsFromPresetChain(preset, goal);
  }
  if (preset && /[+,>]/.test(preset)) {
    return buildStepsFromPresetChain(preset, goal);
  }
  const suggested = suggestPresetForGoal(goal);
  if (suggested && suggested.score >= 2) {
    const plan = buildWorkflowPlanFromPreset(suggested.preset.id, goal);
    return {
      title: plan.title,
      preset: plan.preset,
      autoReason: suggested.reason,
      steps: enrichFanOutResearch(goal, plan.steps),
    };
  }
  const fallbackPlan = heuristicPlan(goal || 'Analyze workspace and summarize status');
  const rawSteps = (fallbackPlan.steps || []).map((s, idx) => ({
    id: slugId(s.id, `step_${idx + 1}`),
    title: s.title,
    toolHint: s.toolHint || '',
    kind: normalizeKind(s.toolHint || s.title, idx, fallbackPlan.steps.length),
    instructions: `${s.title} for goal: ${goal || 'workspace task'}`,
  }));
  return {
    title: goal ? `HHR-2: ${String(goal).trim().slice(0, 60)}` : 'HHR-2 Workflow',
    preset: 'heuristic',
    autoReason: 'planner heuristic decomposition',
    steps: enrichFanOutResearch(goal, rawSteps),
  };
}

async function compileWorkflowSpec(options = {}) {
  const cwd = path.resolve(options.cwd || process.cwd());
  const pauseSet = new Set(
    (Array.isArray(options.pauseBefore) ? options.pauseBefore : String(options.pauseBefore || '').split(','))
      .map((s) => slugId(s, ''))
      .filter(Boolean)
  );
  let goal = String(options.goal || '').trim();
  let draft = null;

  if (options.specFile) {
    draft = buildStepsFromSpecFile(options.specFile, cwd);
    if (!goal && draft.goal) goal = draft.goal;
  } else if (Array.isArray(options.steps) && options.steps.length > 0) {
    draft = {
      title: String(options.title || (goal ? `HHR-2: ${goal.slice(0, 60)}` : 'HHR-2 Custom DAG')),
      preset: String(options.preset || 'inline'),
      autoReason: 'inline step list',
      steps: options.steps,
    };
  } else if (typeof options.aiPlanFn === 'function' && goal) {
    const aiDraft = await options.aiPlanFn(goal);
    if (aiDraft && Array.isArray(aiDraft.steps) && aiDraft.steps.length > 0) {
      draft = {
        title: String(aiDraft.summary || `HHR-2: ${goal.slice(0, 60)}`),
        preset: 'ai-planner',
        autoReason: 'AI DAG planner',
        steps: aiDraft.steps,
      };
    }
  }

  if (!draft) {
    draft = buildStepsFromHeuristicOrPreset(goal, options.preset);
  }

  const expandedList = expandSubflows(Array.isArray(draft.steps) ? draft.steps : []);
  const steps = expandedList.map((s, idx) => normalizeNode(s, idx, expandedList.length, pauseSet));

  // Ensure every node carries goal context when instructions match bare title
  const normalizedGoal = goal || draft.title || 'Inspect workspace cleanly and verify results';
  for (const step of steps) {
    if (step.instructions === step.title && normalizedGoal) {
      step.instructions = `${step.title} — Context: ${normalizedGoal}`;
    }
  }

  const graphCheck = validateWorkflowGraph(steps);
  if (!graphCheck.ok) {
    return {
      ok: false,
      errors: graphCheck.errors,
      title: draft.title,
      goal: normalizedGoal,
      preset: draft.preset,
      autoReason: draft.autoReason,
      steps,
      waves: [],
      criticalPathIds: [],
      criticalWeight: 0,
      parallelFactor: 1,
    };
  }

  const waveInfo = computeExecutionWaves(steps);
  const waveIndexById = new Map();
  waveInfo.waves.forEach((wave, waveIdx) => {
    for (const step of wave) waveIndexById.set(step.id, waveIdx);
  });
  const criticalSet = new Set(waveInfo.criticalPathIds);
  const enrichedSteps = steps.map((s) => ({
    ...s,
    wave: waveIndexById.has(s.id) ? waveIndexById.get(s.id) : 0,
    critical: criticalSet.has(s.id),
  }));
  const maxWaveWidth = waveInfo.waves.reduce((acc, w) => Math.max(acc, w.length), 1);

  return {
    ok: true,
    errors: [],
    id: `hhr2_${Date.now().toString(36)}`,
    title: draft.title,
    goal: normalizedGoal,
    preset: draft.preset,
    autoReason: draft.autoReason,
    steps: enrichedSteps,
    waves: waveInfo.waves.map((wave, waveIdx) => wave.map((s) => ({
      ...s,
      wave: waveIdx,
      critical: criticalSet.has(s.id),
    }))),
    criticalPathIds: waveInfo.criticalPathIds,
    criticalWeight: waveInfo.criticalWeight,
    parallelFactor: maxWaveWidth,
  };
}

function sanitizeMermaidLabel(text) {
  return String(text || '').replace(/["`\[\]<>]/g, (ch) => {
    if (ch === '"') return "'";
    if (ch === '[') return '(';
    if (ch === ']') return ')';
    return ' ';
  });
}

function formatSpecMermaid(spec, statusById = {}) {
  const s = spec && Array.isArray(spec.steps) ? spec : { steps: [], waves: [] };
  const lines = ['flowchart TD'];
  const waves = Array.isArray(s.waves) && s.waves.length ? s.waves : [s.steps];

  waves.forEach((wave, waveIdx) => {
    lines.push(`  subgraph wave_${waveIdx + 1}["Wave ${waveIdx + 1}"]`);
    for (const node of wave) {
      const label = sanitizeMermaidLabel(`${node.title} (${node.role})`);
      lines.push(`    ${node.id}["${label}"]`);
    }
    lines.push('  end');
  });

  for (const node of s.steps) {
    for (const dep of node.deps || []) {
      lines.push(`  ${dep} --> ${node.id}`);
    }
    const st = String(statusById[node.id] || node.status || 'pending').toLowerCase();
    lines.push(`  class ${node.id} ${st}`);
  }

  lines.push(
    '  classDef done fill:#14532d,stroke:#4ade80,color:#f0fdf4;',
    '  classDef running fill:#0c4a6e,stroke:#38bdf8,color:#f0f9ff;',
    '  classDef paused fill:#78350f,stroke:#facc15,color:#fefce8;',
    '  classDef failed fill:#7f1d1d,stroke:#f87171,color:#fef2f2;',
    '  classDef pending fill:#1e293b,stroke:#64748b,color:#e2e8f0;'
  );
  return lines.join('\n');
}

function formatSpecAsciiSummary(spec) {
  if (!spec || !spec.ok) {
    const errs = spec && Array.isArray(spec.errors) ? spec.errors.join('; ') : 'invalid workflow spec';
    return `Invalid HHR-2 workflow spec: ${errs}`;
  }
  const out = [
    `HHR-2 DAG Plan: ${spec.title} [${spec.preset}]`,
    `Waves: ${spec.waves.length} · Steps: ${spec.steps.length} · Max Parallelism: ${spec.parallelFactor}x · Critical Path: ${spec.criticalPathIds.join(' -> ')}`,
    '',
  ];
  spec.waves.forEach((wave, idx) => {
    out.push(`Wave ${idx + 1}:`);
    for (const step of wave) {
      const deps = step.deps.length ? ` <- [${step.deps.join(', ')}]` : '';
      const gate = step.checkpointBefore ? ' [GATE]' : '';
      const star = step.critical ? ' *' : '';
      out.push(`  - ${step.id} (${step.kind}/${step.role})${star}${gate}: ${step.title}${deps}`);
    }
  });
  return out.join('\n');
}

module.exports = {
  VALID_KINDS,
  ROLE_BY_KIND,
  compileWorkflowSpec,
  formatSpecMermaid,
  formatSpecAsciiSummary,
};
