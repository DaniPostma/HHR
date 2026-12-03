#!/usr/bin/env node
'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { expandSubflows, shouldSkipNode } = require('../../src/hhr2/subflows');
const { compileWorkflowSpec, formatSpecMermaid, formatSpecAsciiSummary } = require('../../src/hhr2/spec-compiler');
const { createHhr2Orchestrator, resumeHhr2Run } = require('../../src/hhr2/orchestrator');
const { listRuns, exportRunMarkdown } = require('../../src/hhr2/checkpoint-store');
const { renderTuiSnapshot } = require('../../src/hhr2/tui-view');
const { runHhr2GuiSelftest } = require('../../src/hhr2/gui-view');
const { stripAnsi } = require('../../src/ansi');

async function testSubflowsAndCompiler() {
  const expanded = expandSubflows([
    { id: 'plan', title: 'Plan changes', kind: 'research', deps: [] },
    { id: 'sec', title: 'Security Gate', subgraph: 'security-gate', deps: ['plan'] },
    { id: 'ship', title: 'Finalize', kind: 'verify', deps: ['sec'] },
  ]);
  assert.ok(expanded.some((s) => s.id === 'sec__env_audit'));
  assert.ok(expanded.some((s) => s.id === 'sec__verify_sec'));
  const ship = expanded.find((s) => s.id === 'ship');
  assert.deepStrictEqual(ship.deps, ['sec__verify_sec']);

  assert.ok(shouldSkipNode({ skipIfNoChanges: true }, { step1: { changedFiles: [] } }));
  assert.strictEqual(shouldSkipNode({ skipIfNoChanges: true }, { step1: { changedFiles: ['a.js'] } }), null);

  const spec = await compileWorkflowSpec({
    goal: 'Harden workflow pipeline',
    steps: [
      { id: 'read', title: 'Inspect files', kind: 'research', deps: [] },
      { id: 'sec', title: 'Security checks', subgraph: 'security-gate', deps: ['read'] },
      { id: 'docs', title: 'Sync notes', kind: 'build', deps: ['sec'], skipIfNoChanges: true },
    ],
  });
  assert.strictEqual(spec.ok, true);
  assert.ok(formatSpecMermaid(spec).includes('flowchart TD'));
  assert.ok(formatSpecAsciiSummary(spec).includes('HHR-2 DAG Plan:'));
}

async function testOrchestratorSuspendResumeRoutingAndBudget() {
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr2-orch-'));
  try {
    const spec = await compileWorkflowSpec({
      goal: 'Implement & verify feature',
      pauseBefore: ['build'],
      steps: [
        { id: 'prep', title: 'Research repo', kind: 'research', deps: [] },
        { id: 'build', title: 'Implement fix', kind: 'build', deps: ['prep'] },
        { id: 'skip_docs', title: 'Skip when clean', kind: 'build', deps: ['build'], skipIfNoChanges: true },
        { id: 'verify', title: 'Verify checks', kind: 'verify', deps: ['skip_docs'] },
      ],
    });

    const seenModels = {};
    const orch = createHhr2Orchestrator({
      cwd: storeDir,
      storeDir,
      spec,
      model: 'strong-pro',
      weakModel: 'fast-mini',
      strongModel: 'strong-pro',
      nodeExecutor: async ({ node, model, resumeData, suspend }) => {
        seenModels[node.id] = model;
        if (node.id === 'build' && !resumeData) {
          return suspend({ prompt: 'Need human branch choice' });
        }
        return {
          ok: true,
          summary: `${node.id} complete (${resumeData ? JSON.stringify(resumeData) : 'ok'})`,
          changedFiles: [],
          tokens: 100,
          costUsd: 0.01,
        };
      },
    });

    // First run pauses at checkpointBefore gate on `build`
    const p1 = await orch.run();
    assert.strictEqual(p1.paused, true);
    assert.strictEqual(p1.pausedAtNode, 'build');
    assert.strictEqual(seenModels.prep, 'fast-mini');

    // Resuming after checkpoint triggers dynamic node suspend() payload
    const p2 = await orch.run();
    assert.strictEqual(p2.paused, true);
    assert.deepStrictEqual(p2.suspendedPayload, { prompt: 'Need human branch choice' });

    // Resupply input with resumeWithInput and resume run -> finishes, skips skip_docs cleanly, uses strongModel on build
    assert.strictEqual(orch.resumeWithInput('build', { branch: 'feat/flow' }), true);
    const p3 = await orch.run();
    assert.strictEqual(p3.ok, true);
    assert.strictEqual(p3.status, 'completed');
    assert.strictEqual(seenModels.build, 'strong-pro');
    assert.strictEqual(p3.state.blackboard.skip_docs.skipped, true);

    // Checkpoints, listRuns, resumeHhr2Run, Markdown/TUI/GUI views
    assert.ok(listRuns({ storeDir }).length >= 1);
    const md = exportRunMarkdown(p3.state);
    assert.ok(md.includes('## Orchestration Metrics') && md.includes('```mermaid'));

    const loaded = await resumeHhr2Run(orch.runId, { storeDir, cwd: storeDir });
    assert.strictEqual(loaded.runId, orch.runId);

    const tuiSnap = renderTuiSnapshot(p3.state, { cols: 84, rows: 24, noColor: true, ascii: true });
    assert.strictEqual(tuiSnap.lines.length, 24);
    assert.strictEqual(tuiSnap.lines.join('\n'), stripAnsi(tuiSnap.lines.join('\n')));
    assert.ok(tuiSnap.lines.join('\n').includes('HHR-2 DAG Graph'));

    const guiSelf = runHhr2GuiSelftest({ snapshot: p3.state });
    assert.strictEqual(guiSelf.ok, true);

    // USD budget breaker test
    const costSpec = await compileWorkflowSpec({
      goal: 'Budget check',
      steps: [
        { id: 's1', title: 'Expensive step 1', kind: 'build', deps: [] },
        { id: 's2', title: 'Step 2 should wait on budget', kind: 'verify', deps: ['s1'] },
      ],
    });
    const budgetOrch = createHhr2Orchestrator({
      cwd: storeDir,
      storeDir,
      spec: costSpec,
      maxBudgetUsd: 0.05,
      nodeExecutor: async () => ({ ok: true, summary: 'costly', tokens: 5000, costUsd: 0.08 }),
    });
    const bRes = await budgetOrch.run();
    assert.strictEqual(bRes.paused, true);
    assert.strictEqual(bRes.budgetExceeded, true);
  } finally {
    fs.rmSync(storeDir, { recursive: true, force: true });
  }
}

async function runHhr2SubflowsUnitTests() {
  await testSubflowsAndCompiler();
  await testOrchestratorSuspendResumeRoutingAndBudget();
}

if (require.main === module) {
  runHhr2SubflowsUnitTests()
    .then(() => console.log('HHR-2 subflows & orchestrator unit tests passed.'))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = { runHhr2SubflowsUnitTests };
