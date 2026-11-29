'use strict';

// Tree-of-Thought branch evaluator & Architecture Decision Record (ADR) generator
// for Hyper-Horizon Reasoning.

const DEFAULT_WEIGHTS = Object.freeze({
  correctness: 0.30,
  simplicity: 0.22,
  safety: 0.20,
  performance: 0.14,
  testability: 0.14,
});

function clampScore(val, fallback = 5) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(10, n));
}

/**
 * Score and rank competing architectural hypotheses or fix candidates across weighted criteria.
 * Prunes dominated options and emits a concise comparison matrix.
 * @param {string} topic
 * @param {Array<object>} branches
 * @param {{weights?: object}} [options]
 * @returns {object}
 */
function evaluateThoughtBranches(topic, branches = [], options = {}) {
  const cleanTopic = String(topic || 'Design Decision').trim();
  const weights = { ...DEFAULT_WEIGHTS, ...(options.weights || {}) };
  const weightSum = Object.values(weights).reduce((a, b) => a + Number(b || 0), 0) || 1;

  const list = Array.isArray(branches) ? branches.filter(Boolean) : [];
  if (list.length === 0) {
    return { ok: false, topic: cleanTopic, error: 'Provide at least one candidate branch to evaluate.', ranked: [] };
  }

  const scored = list.map((b, idx) => {
    const raw = typeof b === 'string' ? { title: b } : b;
    const criteria = {
      correctness: clampScore(raw.correctness, 7),
      simplicity: clampScore(raw.simplicity, 6),
      safety: clampScore(raw.safety, 7),
      performance: clampScore(raw.performance, 6),
      testability: clampScore(raw.testability, 7),
    };

    // Apply small heuristic adjustments when branch carries explicit risk/cost flags
    if (raw.breakingChange) criteria.safety = Math.max(0, criteria.safety - 2);
    if (raw.zeroDeps) criteria.simplicity = Math.min(10, criteria.simplicity + 1.5);
    if (raw.reversible) criteria.safety = Math.min(10, criteria.safety + 1);

    let weighted = 0;
    for (const [k, v] of Object.entries(criteria)) {
      weighted += (Number(weights[k]) || 0) * v;
    }
    const normalizedScore = Number(((weighted / weightSum) * 10).toFixed(1)); // out of 100

    return {
      id: String(raw.id || `opt_${idx + 1}`),
      title: String(raw.title || raw.name || `Option ${idx + 1}`).trim(),
      rationale: String(raw.rationale || raw.summary || '').trim(),
      criteria,
      score: normalizedScore,
      dominated: false,
      pros: Array.isArray(raw.pros) ? raw.pros.map(String) : [],
      cons: Array.isArray(raw.cons) ? raw.cons.map(String) : [],
    };
  });

  // Pareto dominance check: branch A dominates B if A >= B on all criteria and > on at least one
  const keys = Object.keys(DEFAULT_WEIGHTS);
  for (let i = 0; i < scored.length; i += 1) {
    for (let j = 0; j < scored.length; j += 1) {
      if (i === j) continue;
      const a = scored[i];
      const b = scored[j];
      const allGte = keys.every((k) => a.criteria[k] >= b.criteria[k]);
      const strictlyGt = keys.some((k) => a.criteria[k] > b.criteria[k]);
      if (allGte && strictlyGt) {
        b.dominated = true;
      }
    }
  }

  scored.sort((a, b) => Number(a.dominated) - Number(b.dominated) || b.score - a.score);

  return {
    ok: true,
    topic: cleanTopic,
    winner: scored[0],
    ranked: scored,
  };
}

/**
 * Synthesize candidate comparison from quick CLI syntax `/decide topic :: opt1 | opt2 | opt3`.
 * @param {string} rawInput
 * @returns {object}
 */
function parseQuickDecisionPrompt(rawInput) {
  const raw = String(rawInput || '').trim();
  const [topicPart, optsPart] = raw.includes('::') ? raw.split('::', 2) : ['Decision', raw];
  const opts = String(optsPart || '').split('|').map((s) => s.trim()).filter(Boolean);
  const branches = opts.map((title, idx) => {
    const lower = title.toLowerCase();
    return {
      id: `branch_${idx + 1}`,
      title,
      simplicity: /simple|minimal|built-in|pure|surgical/.test(lower) ? 8.5 : /rewrite|custom|complex/.test(lower) ? 4.5 : 6.5,
      safety: /safe|guard|reversible|readonly|atomic/.test(lower) ? 8.5 : /unsafe|force|delete/.test(lower) ? 4 : 7,
      correctness: /verify|test|typed|schema|contract/.test(lower) ? 8.5 : 7,
      testability: /unit|pure|modular|isolated/.test(lower) ? 8.5 : 6.5,
    };
  });
  return evaluateThoughtBranches(topicPart.trim() || 'Decision', branches);
}

function formatDecisionReport(evalRes) {
  if (!evalRes || !evalRes.ok) return `Tree-of-Thought Error: ${(evalRes && evalRes.error) || 'invalid input'}`;
  const lines = [
    `Tree-of-Thought Matrix — ${evalRes.topic} (recommended: **${evalRes.winner.title}** @ ${evalRes.winner.score}/100)`,
    '',
  ];
  evalRes.ranked.forEach((b, idx) => {
    const tag = idx === 0 ? '★ WINNER' : (b.dominated ? 'pruned (dominated)' : `rank #${idx + 1}`);
    lines.push(`  ${idx + 1}. ${b.title} — ${b.score}/100 [${tag}]`);
    lines.push(`     corr=${b.criteria.correctness} simp=${b.criteria.simplicity} safe=${b.criteria.safety} perf=${b.criteria.performance} test=${b.criteria.testability}`);
    if (b.rationale) lines.push(`     note: ${b.rationale}`);
  });
  return lines.join('\n');
}

module.exports = {
  DEFAULT_WEIGHTS,
  evaluateThoughtBranches,
  parseQuickDecisionPrompt,
  formatDecisionReport,
};
