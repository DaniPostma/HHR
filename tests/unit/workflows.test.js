'use strict';

const assert = require('node:assert');
const {
  PRESETS,
  findPreset,
  suggestPresetForGoal,
  buildWorkflowPlanFromPreset,
  formatPresetCatalog,
} = require('../../src/workflows/presets');
const { PipelineRunner } = require('../../src/workflows/pipeline-runner');
const {
  normalizeCheckpointWorkflow,
  exportWorkflowMarkdown,
  listResumableCheckpoints,
} = require('../../src/workflows/checkpoint-manager');
const workflowView = require('../../src/ui/workflow-view');

async function runWorkflowUnitTests() {
  // 1. All 12 presets & alias lookup
  assert.strictEqual(PRESETS.length, 12, 'expected 12 workflow presets');
  for (const preset of PRESETS) {
    assert.ok(preset.id && preset.label && Array.isArray(preset.steps) && preset.steps.length >= 3);
    assert.strictEqual(findPreset(preset.id).id, preset.id);
    if (preset.aliases && preset.aliases[0]) {
      assert.strictEqual(findPreset(preset.aliases[0]).id, preset.id);
    }
  }

  // 2. Goal-to-preset auto matching
  assert.strictEqual(suggestPresetForGoal('fix login crash error').preset.id, 'bugfix');
  assert.strictEqual(suggestPresetForGoal('audit auth security token leak').preset.id, 'security-audit');
  assert.strictEqual(suggestPresetForGoal('speed up slow loop memory lag').preset.id, 'perf-profile');
  assert.strictEqual(suggestPresetForGoal('bump version changelog release tag').preset.id, 'release-prep');

  const autoPlan = buildWorkflowPlanFromPreset('auto', 'refactor payment module');
  assert.strictEqual(autoPlan.preset, 'refactor');
  assert.ok(autoPlan.steps.every((s) => s.status === 'pending'));
  assert.ok(formatPresetCatalog().includes('security-audit'));

  // 3. PipelineRunner DAG deps, conditions, retries, blackboard, pause/resume
  const order = [];
  let flakyTries = 0;
  const runner = new PipelineRunner({
    title: 'CI pipeline',
    steps: [
      {
        id: 'scan',
        title: 'Scan workspace',
        run: async (blackboard) => {
          order.push('scan');
          blackboard.files = 42;
          return { scanned: 42 };
        },
      },
      {
        id: 'flaky',
        title: 'Flaky check with retry',
        deps: ['scan'],
        retries: 1,
        run: async () => {
          flakyTries += 1;
          if (flakyTries === 1) throw new Error('transient glitch');
          order.push('flaky');
          return 'recovered';
        },
      },
      {
        id: 'skippedStep',
        title: 'Skipped conditional step',
        deps: ['scan'],
        when: (blackboard) => blackboard.files > 100,
        run: async () => {
          order.push('should-not-run');
        },
      },
      {
        id: 'report',
        title: 'Final summary',
        deps: ['flaky'],
        run: async (blackboard) => {
          order.push('report');
          return `done:${blackboard.files}`;
        },
      },
    ],
  });

  const runSummary = await runner.run();
  assert.strictEqual(runSummary.status, 'done');
  assert.deepStrictEqual(order, ['scan', 'flaky', 'report']);
  assert.strictEqual(flakyTries, 2);
  assert.strictEqual(runSummary.steps.find((s) => s.id === 'skippedStep').status, 'skipped');
  assert.strictEqual(runSummary.blackboard.files, 42);

  // Dry run leaves handlers untouched
  const dryRunner = new PipelineRunner({
    steps: [{ id: 'a', title: 'Step A', run: () => { throw new Error('must not run'); } }],
  });
  const dryRes = await dryRunner.run(null, { dryRun: true });
  assert.strictEqual(dryRes.status, 'done');
  assert.strictEqual(dryRes.steps[0].output.dryRun, true);

  // 4. Checkpoint repair, resumable filter, Markdown export
  const repaired = normalizeCheckpointWorkflow({
    workflow: {
      id: 'wf_test_1',
      title: 'Release Cut',
      steps: [
        { id: 's1', title: 'Bump version', status: 'completed', durationMs: 25 },
        { id: 's2', title: 'Run tests', status: 'running' },
      ],
    },
  });
  assert.ok(repaired);
  assert.strictEqual(repaired.steps[0].status, 'done');
  assert.strictEqual(repaired.steps[1].status, 'active');

  const md = exportWorkflowMarkdown(repaired);
  assert.ok(md.includes('# Workflow: Release Cut'));
  assert.ok(md.includes('[x] **1. Bump version** (done)'));

  const resumable = listResumableCheckpoints([
    { id: 'done_wf', steps: [{ id: 'a', title: 'Done', status: 'done' }] },
    repaired,
  ]);
  assert.strictEqual(resumable.length, 1);
  assert.strictEqual(resumable[0].id, 'wf_test_1');

  // 5. Workflow UI integration
  assert.strictEqual(workflowView.WORKFLOW_PRESETS.length, 12);
  const emptyView = workflowView.renderWorkflowView({ workflows: [], width: 92, height: 22, presetSelection: 6 });
  assert.ok(emptyView.regions.some((r) => r.kind === 'preset'));
  const activeView = workflowView.renderWorkflowView({ workflows: [repaired], width: 92, height: 22 });
  assert.ok(activeView.regions.some((r) => r.kind === 'action' && r.action === 'export'));
  assert.ok(workflowView.exportWorkflowMarkdown(repaired).includes('Release Cut'));

  return { ok: true, presets: PRESETS.length };
}

module.exports = { runWorkflowUnitTests };
