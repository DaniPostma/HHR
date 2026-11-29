'use strict';

// Parallel DAG wave scheduler, cycle detector, critical-path estimator, and workflow composer.

/**
 * Validate a step DAG for duplicate IDs, missing dependency targets, and cycles.
 * @param {Array<object>} steps
 * @returns {{ok: boolean, errors: string[], indegree: Map<string, number>, edges: Map<string, string[]>}}
 */
function validateWorkflowGraph(steps) {
  const list = Array.isArray(steps) ? steps : [];
  const errors = [];
  const byId = new Map();
  const indegree = new Map();
  const edges = new Map();

  for (let i = 0; i < list.length; i += 1) {
    const step = list[i];
    const id = String((step && step.id) || `step_${i + 1}`);
    if (byId.has(id)) {
      errors.push(`Duplicate step id: "${id}"`);
    } else {
      byId.set(id, step);
      indegree.set(id, 0);
      edges.set(id, []);
    }
  }

  for (let i = 0; i < list.length; i += 1) {
    const step = list[i];
    const id = String((step && step.id) || `step_${i + 1}`);
    const deps = Array.isArray(step && step.deps) ? step.deps.map(String) : [];
    for (const depId of deps) {
      if (depId === id) {
        errors.push(`Step "${id}" cannot depend on itself`);
        continue;
      }
      if (!byId.has(depId)) {
        errors.push(`Step "${id}" depends on unknown step "${depId}"`);
        continue;
      }
      edges.get(depId).push(id);
      indegree.set(id, (indegree.get(id) || 0) + 1);
    }
  }

  // Kahn's algorithm cycle detection
  const tempIndeg = new Map(indegree);
  const queue = [];
  for (const [id, deg] of tempIndeg.entries()) {
    if (deg === 0) queue.push(id);
  }
  let visited = 0;
  while (queue.length > 0) {
    const cur = queue.shift();
    visited += 1;
    for (const next of edges.get(cur) || []) {
      const nextDeg = (tempIndeg.get(next) || 0) - 1;
      tempIndeg.set(next, nextDeg);
      if (nextDeg === 0) queue.push(next);
    }
  }
  if (visited < byId.size) {
    const cyclic = [...tempIndeg.entries()].filter(([, d]) => d > 0).map(([id]) => id);
    errors.push(`Dependency cycle detected involving: ${cyclic.join(', ')}`);
  }

  return { ok: errors.length === 0, errors, indegree, edges, byId };
}

/**
 * Group workflow steps into parallelizable execution waves (topological layers).
 * Each wave's steps depend strictly on earlier waves.
 * @param {Array<object>} steps
 * @returns {{ok: boolean, errors: string[], waves: Array<Array<object>>, criticalPathIds: string[], criticalWeight: number}}
 */
function computeExecutionWaves(steps) {
  const list = Array.isArray(steps) ? steps : [];
  const check = validateWorkflowGraph(list);
  if (!check.ok) {
    return { ok: false, errors: check.errors, waves: [], criticalPathIds: [], criticalWeight: 0 };
  }

  const waveOf = new Map();
  const indeg = new Map(check.indegree);
  let frontier = [];
  for (const [id, deg] of indeg.entries()) {
    if (deg === 0) frontier.push(id);
  }

  const waves = [];
  while (frontier.length > 0) {
    const currentWave = frontier.map((id) => check.byId.get(id));
    const waveIndex = waves.length;
    waves.push(currentWave);

    const nextFrontier = [];
    for (const id of frontier) {
      waveOf.set(id, waveIndex);
      for (const nextId of check.edges.get(id) || []) {
        const rem = (indeg.get(nextId) || 0) - 1;
        indeg.set(nextId, rem);
        if (rem === 0) nextFrontier.push(nextId);
      }
    }
    frontier = nextFrontier;
  }

  // Critical path (longest weighted path over step estimatedRounds/weight or 1 per step)
  const dist = new Map();
  const prev = new Map();
  for (const wave of waves) {
    for (const step of wave) {
      const id = String(step.id);
      const w = Math.max(1, Number(step.weight) || 1);
      const deps = Array.isArray(step.deps) ? step.deps.map(String) : [];
      let bestPrev = null;
      let bestDist = 0;
      for (const d of deps) {
        const cand = dist.get(d) || 0;
        if (cand > bestDist) {
          bestDist = cand;
          bestPrev = d;
        }
      }
      dist.set(id, bestDist + w);
      prev.set(id, bestPrev);
    }
  }

  let endNode = null;
  let criticalWeight = 0;
  for (const [id, score] of dist.entries()) {
    if (score >= criticalWeight) {
      criticalWeight = score;
      endNode = id;
    }
  }

  const criticalPathIds = [];
  let cursor = endNode;
  while (cursor) {
    criticalPathIds.unshift(cursor);
    cursor = prev.get(cursor) || null;
  }

  return {
    ok: true,
    errors: [],
    waves,
    criticalPathIds,
    criticalWeight,
  };
}

/**
 * Chain multiple workflows cleanly by prefixing step IDs and linking boundary waves.
 * @param {Array<object>} workflows
 * @param {{title?: string, idPrefix?: boolean}} [options]
 * @returns {{title: string, steps: Array<object>}}
 */
function composeWorkflows(workflows, options = {}) {
  const list = Array.isArray(workflows) ? workflows.filter(Boolean) : [];
  const combinedSteps = [];
  let prevTerminalIds = [];

  list.forEach((wf, stageIdx) => {
    const rawSteps = Array.isArray(wf.steps) ? wf.steps : [];
    const prefix = `p${stageIdx + 1}_`;
    const localIds = new Set(rawSteps.map((s, idx) => String((s && s.id) || `step_${idx + 1}`)));
    const mapped = rawSteps.map((s, idx) => {
      const rawId = String((s && s.id) || `step_${idx + 1}`);
      const newId = `${prefix}${rawId}`;
      const localDeps = Array.isArray(s && s.deps)
        ? s.deps.map((d) => (localIds.has(String(d)) ? `${prefix}${d}` : String(d)))
        : (idx > 0 ? [`${prefix}${String(rawSteps[idx - 1].id || `step_${idx}`)}`] : []);
      const deps = idx === 0 && stageIdx > 0 && prevTerminalIds.length > 0
        ? [...new Set([...localDeps, ...prevTerminalIds])]
        : localDeps;
      return {
        ...s,
        id: newId,
        deps,
      };
    });

    // Terminal steps of this stage = steps nobody inside this stage depends on
    const referenced = new Set();
    for (const m of mapped) {
      for (const d of m.deps || []) referenced.add(d);
    }
    prevTerminalIds = mapped.filter((m) => !referenced.has(m.id)).map((m) => m.id);
    if (prevTerminalIds.length === 0 && mapped.length > 0) {
      prevTerminalIds = [mapped[mapped.length - 1].id];
    }
    combinedSteps.push(...mapped);
  });

  const title = options.title || list.map((w) => w.label || w.title || w.preset || 'Stage').join(' -> ');
  return { title, steps: combinedSteps };
}

/**
 * Render a readable ASCII/UTF-8 DAG wave plan for terminal display.
 * @param {Array<object>} steps
 * @param {string} [title='Execution Plan']
 * @returns {string}
 */
function formatExecutionWaves(steps, title = 'Execution Plan') {
  const plan = computeExecutionWaves(steps);
  if (!plan.ok) {
    return `Workflow Graph Invalid (${title}):\n  - ${plan.errors.join('\n  - ')}`;
  }
  const critSet = new Set(plan.criticalPathIds);
  const lines = [
    `${title} — ${plan.waves.length} wave(s), critical path (${plan.criticalPathIds.length} steps): ${plan.criticalPathIds.join(' -> ')}`,
  ];
  plan.waves.forEach((wave, wIdx) => {
    lines.push(`  Wave ${wIdx + 1} (${wave.length} parallel):`);
    for (const s of wave) {
      const star = critSet.has(s.id) ? '★' : '•';
      const hint = s.toolHint ? ` [${s.toolHint}]` : '';
      const deps = Array.isArray(s.deps) && s.deps.length ? ` <- ${s.deps.join(', ')}` : '';
      lines.push(`    ${star} ${s.id}: ${s.title}${hint}${deps}`);
    }
  });
  return lines.join('\n');
}

module.exports = {
  validateWorkflowGraph,
  computeExecutionWaves,
  composeWorkflows,
  formatExecutionWaves,
};
