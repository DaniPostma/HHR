'use strict';

const assert = require('node:assert');
const tot = require('../../src/reasoning/tree-of-thought');
const extra = require('../../src/commands/extra-commands');
const tools = require('../../src/tools');

async function runReasoningTotTests() {
  // 1. Pareto dominance pruning + ranking
  const res = tot.evaluateThoughtBranches('Pick diff engine', [
    { id: 'legacy', title: 'Regex patch', correctness: 5, simplicity: 5, safety: 5, performance: 5, testability: 5 },
    { id: 'ast', title: 'AST safe surgical patch', correctness: 9, simplicity: 7, safety: 9, performance: 7, testability: 9, reversible: true },
  ]);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.winner.id, 'ast');
  const pruned = res.ranked.find((b) => b.id === 'legacy');
  assert.strictEqual(pruned.dominated, true);
  assert.ok(tot.formatDecisionReport(res).includes('WINNER'));

  // 2. Quick CLI syntax + /decide command + decide_architecture tool
  const quick = tot.parseQuickDecisionPrompt('Cache layer :: Pure in-memory LRU | Full external Redis rewrite');
  assert.strictEqual(quick.ok, true);
  assert.ok(quick.winner.title.includes('LRU'));

  const cmdRes = await extra.runExtraCommandAction('/decide', 'Storage :: Pure JSON store | Unsafe temp hack', {});
  assert.ok(cmdRes.handled && cmdRes.output.includes('Tree-of-Thought Matrix'));

  const toolRes = await tools.executeTool('decide_architecture', {
    topic: 'Transport',
    branches: ['Simple built-in HTTP', 'Complex custom socket protocol'],
  }, { cwd: process.cwd() });
  assert.strictEqual(toolRes.ok, true);
  assert.ok(toolRes.content.includes('Tree-of-Thought Matrix'));

  return { ok: true };
}

module.exports = { runReasoningTotTests };
