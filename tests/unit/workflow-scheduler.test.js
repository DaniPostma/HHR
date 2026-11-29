'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const scheduler = require('../../src/workflows/scheduler');
const { PipelineRunner } = require('../../src/workflows/pipeline-runner');
const { WorkflowGateRunner, createStepReceipt } = require('../../src/workflows/hooks-runner');

async function runWorkflowSchedulerUnitTests() {
  // 1. Diamond DAG wave grouping + critical path
  const diamond = [
    { id: 'init', title: 'Initialize', weight: 1, deps: [] },
    { id: 'lint', title: 'Run Lint', weight: 1, deps: ['init'] },
    { id: 'unit', title: 'Run Unit Tests', weight: 4, deps: ['init'] },
    { id: 'pack', title: 'Package Build', weight: 2, deps: ['lint', 'unit'] },
  ];
  const waveRes = scheduler.computeExecutionWaves(diamond);
  assert.strictEqual(waveRes.ok, true);
  assert.strictEqual(waveRes.waves.length, 3);
  assert.deepStrictEqual(waveRes.waves[1].map((s) => s.id), ['lint', 'unit']);
  assert.deepStrictEqual(waveRes.criticalPathIds, ['init', 'unit', 'pack']);
  assert.strictEqual(waveRes.criticalWeight, 7);
  assert.ok(scheduler.formatExecutionWaves(diamond, 'Diamond').includes('Wave 2 (2 parallel)'));

  // 2. Graph validation catches self-deps, unknown deps, duplicate IDs, and cycles
  const cyclic = [
    { id: 'a', title: 'A', deps: ['b'] },
    { id: 'b', title: 'B', deps: ['a'] },
  ];
  const cycCheck = scheduler.validateWorkflowGraph(cyclic);
  assert.strictEqual(cycCheck.ok, false);
  assert.ok(cycCheck.errors.some((e) => e.toLowerCase().includes('cycle')));

  const badRef = scheduler.validateWorkflowGraph([{ id: 'x', title: 'X', deps: ['missing'] }]);
  assert.strictEqual(badRef.ok, false);

  // 3. Pipeline composition
  const composed = scheduler.composeWorkflows([
    { label: 'Audit', steps: [{ id: 'scan', title: 'Scan' }, { id: 'check', title: 'Check' }] },
    { label: 'Ship', steps: [{ id: 'tag', title: 'Tag' }] },
  ]);
  assert.strictEqual(composed.steps.length, 3);
  assert.strictEqual(scheduler.validateWorkflowGraph(composed.steps).ok, true);

  // 4. Parallel PipelineRunner execution + gates + receipts
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-gates-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'valid.json'), '{"ok":true}', 'utf8');
    const gateRunner = new WorkflowGateRunner({ cwd: tmpDir });
    const passGate = await gateRunner.evaluate(['files-exist', 'json-valid', 'no-conflict-markers'], {
      files: ['valid.json'],
    });
    assert.strictEqual(passGate.ok, true);

    gateRunner.registerGate('needs-flag', (ctx) => ({
      ok: Boolean(ctx.blackboard && ctx.blackboard.allow),
      detail: 'checked blackboard.allow',
    }));

    const parallelLog = [];
    const runner = new PipelineRunner(
      {
        steps: [
          {
            id: 'root',
            title: 'Root setup',
            run: async (bb) => {
              bb.allow = true;
              parallelLog.push('root');
            },
          },
          {
            id: 'branchA',
            title: 'Parallel A',
            deps: ['root'],
            gates: ['needs-flag'],
            run: async () => {
              await new Promise((r) => setTimeout(r, 15));
              parallelLog.push('branchA');
            },
          },
          {
            id: 'branchB',
            title: 'Parallel B',
            deps: ['root'],
            run: async () => {
              await new Promise((r) => setTimeout(r, 15));
              parallelLog.push('branchB');
            },
          },
          {
            id: 'join',
            title: 'Final Join',
            deps: ['branchA', 'branchB'],
            run: async () => {
              parallelLog.push('join');
            },
          },
        ],
      },
      { concurrency: 4, gateRunner },
    );

    const summary = await runner.run();
    assert.strictEqual(summary.ok, true);
    assert.strictEqual(summary.status, 'done');
    assert.strictEqual(parallelLog[0], 'root');
    assert.strictEqual(parallelLog[3], 'join');
    assert.ok(runner.steps[1].receipt && runner.steps[1].receipt.digest.length === 16);

    // Cycle rejection in PipelineRunner.run()
    const badRunner = new PipelineRunner({ steps: cyclic });
    const badRes = await badRunner.run();
    assert.strictEqual(badRes.ok, false);
    assert.strictEqual(badRes.status, 'failed');

    const receipt = createStepReceipt({ id: 's1', status: 'done', attempts: 1, durationMs: 5 });
    assert.strictEqual(receipt.digest.length, 16);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  return { ok: true };
}

module.exports = { runWorkflowSchedulerUnitTests };
