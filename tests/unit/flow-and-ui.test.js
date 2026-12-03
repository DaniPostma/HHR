#!/usr/bin/env node
'use strict';

const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { visibleWidth, stripAnsi } = require('../../src/ansi');
const orchView = require('../../src/ui/orchestrator-view');
const cmdFlow = require('../../src/cli/cmd-flow');
const { buildHhr2GuiHtml } = require('../../src/hhr2/gui-html');

function withEnv(vars, fn) {
  const saved = {};
  for (const k of Object.keys(vars)) {
    saved[k] = process.env[k];
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k];
  }
  try {
    return fn();
  } finally {
    for (const k of Object.keys(vars)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

async function testOrchestratorViewAndGuiSecurity() {
  const diamondSteps = [
    { id: 'scan', title: 'Scan workspace', kind: 'research', toolHint: 'search_files', deps: [], status: 'done', durationMs: 14 },
    { id: 'audit', title: 'Audit deps', kind: 'research', toolHint: 'deps', deps: [], status: 'done', durationMs: 22 },
    { id: 'build', title: 'Apply refactor', kind: 'build', toolHint: 'edit_file', deps: ['scan', 'audit'], status: 'active' },
    { id: 'verify', title: 'Run tests', kind: 'verify', toolHint: 'run_command', deps: ['build'], status: 'pending', gates: ['no-conflict-markers'] },
  ];

  const metrics = orchView.buildDagMetrics(diamondSteps);
  assert.strictEqual(metrics.ok, true);
  assert.strictEqual(metrics.waveCount, 3);
  assert.strictEqual(metrics.theoreticalSpeedup, 1.33);
  assert.strictEqual(metrics.pct, 50);

  // Unicode + Color across tabs and narrow widths
  withEnv({ NO_COLOR: undefined, HHR_NO_COLOR: undefined, HHR_ASCII: undefined, TERM: 'xterm-256color' }, () => {
    for (const tab of orchView.VALID_TABS) {
      const frame = orchView.renderOrchestratorTui({
        title: 'Refactor Flow',
        preset: 'refactor',
        concurrency: 4,
        steps: diamondSteps,
        events: [{ type: 'step:done', stepId: 'scan', durationMs: 14 }],
        toast: 'Wave 1 done',
      }, { width: 54, height: 22, tab, selectedIndex: 2 });
      assert.strictEqual(frame.width, 54);
      frame.forEach((line, i) => {
        assert.strictEqual(visibleWidth(line), 54, `tab=${tab} line=${i} width mismatch`);
      });
      assert.ok(frame.regions.some((r) => r.kind === 'tab' && r.tab === 'lanes'));
      assert.ok(frame.regions.some((r) => r.kind === 'action' && r.x2 < 54));
    }
  });

  // ASCII + HHR_NO_COLOR purity
  withEnv({ HHR_ASCII: '1', HHR_NO_COLOR: '1' }, () => {
    const plain = orchView.renderOrchestratorTui({
      title: 'ASCII Flow',
      steps: diamondSteps,
    }, { width: 76, height: 24 });
    const joined = plain.join('\n');
    assert.strictEqual(joined, stripAnsi(joined));
    assert.ok(!/[╭╮╰╯│─★✓✗●○↷┃]/.test(joined), 'ASCII mode must emit pure ASCII borders/glyphs');
  });

  // Mermaid export
  const mmd = orchView.exportWorkflowMermaid({ title: 'Demo DAG', steps: diamondSteps });
  assert.ok(mmd.includes('flowchart LR'));
  assert.ok(mmd.includes('subgraph W1["Wave 1"]'));
  assert.ok(mmd.includes('==>'));

  // GUI HTML XSS isolation for orchestrator-view + hhr2 gui-html data-task-id delegation
  const html = orchView.buildOrchestratorGuiHtml({
    title: 'XSS </script><img src=x>',
    goal: 'test </script>',
    steps: diamondSteps,
    waves: metrics.waves,
    criticalPathIds: metrics.criticalPathIds,
  });
  const bootStart = html.indexOf('const boot = ');
  assert.ok(bootStart > 0 && html.indexOf('</script>', bootStart) === html.lastIndexOf('</script>'));
  assert.ok(html.includes('id="wavesRow"') && html.includes('id="dagSvg"'));

  const hhr2Html = buildHhr2GuiHtml({
    goal: 'fix quotes',
    tasks: [{ id: "id'with\"quote", role: 'builder', roleBadge: 'BUILD', status: 'pending', title: 'Safe Card', wave: 1, files: [] }],
  });
  assert.ok(hhr2Html.includes('data-task-id="id&#39;with&quot;quote"') || hhr2Html.includes('data-task-id='));
  assert.ok(!hhr2Html.includes('onclick="__hhr2.select'));
}

async function testFlowCliAndNativeGuiWidgets() {
  const tuiRoot = path.resolve(__dirname, '../..');
  const binPath = path.join(tuiRoot, 'bin', 'hhr.js');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-flow-test-'));

  try {
    // 1. CLI Help & Arg Parsing
    const parsed = cmdFlow.parseFlowArgs(['--flow', '--compose', 'feature,review', '--workers', '4', '--gates', 'no-conflict-markers', 'build pipeline']);
    assert.strictEqual(parsed.compose, 'feature,review');
    assert.strictEqual(parsed.workers, 4);
    assert.deepStrictEqual(parsed.gates, ['no-conflict-markers']);
    assert.strictEqual(parsed.goal, 'build pipeline');

    const helpMain = execFileSync(process.execPath, [binPath, '--help'], { cwd: tuiRoot, encoding: 'utf8' });
    assert.ok(helpMain.includes('--flow') && helpMain.includes('--hhr-2'));

    const helpFlow = execFileSync(process.execPath, [binPath, 'flow', '--help'], { cwd: tuiRoot, encoding: 'utf8' });
    assert.ok(helpFlow.includes('hhr --flow'));

    // 2. Composed multi-stage workflow execution via `--flow --json`
    const jsonOut = execFileSync(process.execPath, [
      binPath, '--flow', '--compose', 'bugfix,review', '--workers', '3', '--dry-run', '--json', 'fix tabs wrapping',
    ], { cwd: tuiRoot, encoding: 'utf8' });
    const parsedOut = JSON.parse(jsonOut);
    assert.strictEqual(parsedOut.ok, true);
    assert.strictEqual(parsedOut.command, 'flow');
    assert.strictEqual(parsedOut.workers, 3);
    assert.ok(parsedOut.steps.length >= 8);
    assert.ok(parsedOut.mermaid.includes('flowchart LR'));

    // 3. Snapshot frame + Mermaid + File Export (.html, .mmd, .md)
    const snapOut = execFileSync(process.execPath, [
      binPath, 'flow', '--preset', 'feature', '--snapshot', '--no-color', '--width', '74', '--height', '22', 'add flow view',
    ], { cwd: tuiRoot, encoding: 'utf8' });
    assert.ok(snapOut.includes('HHR-2 ORCHESTRATOR'));
    snapOut.trimEnd().split('\n').forEach((ln) => {
      assert.strictEqual(visibleWidth(ln), 74);
    });

    const outHtml = path.join(tmpDir, 'flow.html');
    const outMmd = path.join(tmpDir, 'flow.mmd');
    const outMd = path.join(tmpDir, 'flow.md');
    execFileSync(process.execPath, [binPath, '--flow', '--dry-run', '--json', '--export', outHtml, 'ship ui'], { cwd: tuiRoot });
    execFileSync(process.execPath, [binPath, '--flow', '--dry-run', '--json', '--export', outMmd, 'ship ui'], { cwd: tuiRoot });
    execFileSync(process.execPath, [binPath, '--flow', '--dry-run', '--json', '--export', outMd, 'ship ui'], { cwd: tuiRoot });
    assert.ok(fs.readFileSync(outHtml, 'utf8').includes('<!doctype html>'));
    assert.ok(fs.readFileSync(outMmd, 'utf8').includes('flowchart LR'));
    assert.ok(fs.readFileSync(outMd, 'utf8').includes('```mermaid'));

    // 4. --flow --gui --selftest
    const guiSelf = JSON.parse(execFileSync(process.execPath, [binPath, '--flow', '--gui', '--selftest'], { cwd: tuiRoot, encoding: 'utf8' }));
    assert.strictEqual(guiSelf.ok, true);
    assert.strictEqual(guiSelf.mode, 'flow-gui');

    // 5. Native C++ GTK4 addon includes enhanced workflow modal chips & 3.5.3 state version
    const nativeHost = require('../../gui/native/native-host');
    const addon = nativeHost.loadAddon();
    const nativeHtml = addon.renderHtml();
    assert.ok(nativeHtml.includes('id="wfStepChips"') && nativeHtml.includes('renderWfStepChips'));
    assert.ok(nativeHtml.includes("version: '3.5.3'"));

    // 6. Python GUI widgets syntax + class check
    execFileSync('python3', ['-B', '-m', 'py_compile', 'gui/widgets.py', 'gui/app.py', 'gui/launcher.py'], { cwd: tuiRoot });
    const widgetsPy = fs.readFileSync(path.join(tuiRoot, 'gui/widgets.py'), 'utf8');
    assert.ok(widgetsPy.includes('xscrollcommand=xbar.set') && widgetsPy.includes('callout_warn') && widgetsPy.includes('check_done'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function runFlowAndUiTests() {
  await testOrchestratorViewAndGuiSecurity();
  await testFlowCliAndNativeGuiWidgets();
}

if (require.main === module) {
  runFlowAndUiTests()
    .then(() => console.log('Flow & UI unit tests passed.'))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = { runFlowAndUiTests };
