#!/usr/bin/env node
'use strict';

const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { selectBlueprint, buildBlueprintTasks, ORCHESTRATION_BLUEPRINTS } = require('../../src/hhr2/roles');
const { createHhr2Session, detectFileLockConflicts } = require('../../src/hhr2/engine');
const { renderHhr2Frame } = require('../../src/hhr2/tui');
const { buildHhr2GuiHtml } = require('../../src/hhr2/gui-html');
const { parseHhr2Args, exportHhr2Html, runGuiSelftest } = require('../../src/cli/cmd-hhr2');
const { stripAnsi } = require('../../src/ansi');

async function testBlueprintsAndArgParsing() {
  const parsed = parseHhr2Args(['--hhr-2', '--gui', '--blueprint', 'bug-hunter-swarm', '--concurrency', '4', '--live', 'fix', 'crash']);
  assert.strictEqual(parsed.gui, true);
  assert.strictEqual(parsed.blueprint, 'bug-hunter-swarm');
  assert.strictEqual(parsed.concurrency, 4);
  assert.strictEqual(parsed.live, true);
  assert.strictEqual(parsed.goal, 'fix crash');

  const autoSec = selectBlueprint('auto', 'audit secrets and xss injection boundary');
  assert.strictEqual(autoSec.blueprint.id, 'security-audit-team');

  const legacyRef = selectBlueprint('refactor', 'clean up modules');
  assert.strictEqual(legacyRef.source, 'workflow-preset');
  assert.ok(legacyRef.blueprint.steps.length >= 4);

  const built = buildBlueprintTasks({
    blueprint: ORCHESTRATION_BLUEPRINTS[0],
    goal: 'Build dashboard',
    hotspotFiles: ['src/a.js', 'src/b.js', 'src/c.js'],
    buildSystems: [{ type: 'npm', scripts: ['lint', 'test'] }],
  });
  assert.ok(built.length >= 6);
  assert.strictEqual(built[built.length - 1].verify, 'npm run lint && npm test');
}

async function testSessionWavesAndRepair() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr2-engine-'));
  try {
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"demo","scripts":{"test":"echo ok"}}\n');
    fs.writeFileSync(path.join(dir, 'src/core.js'), 'function init() { return 1; }\nmodule.exports = { init };\n');
    fs.writeFileSync(path.join(dir, 'src/cli.js'), 'const { init } = require("./core");\nfunction main() { return init(); }\n');

    const session = createHhr2Session({
      cwd: dir,
      goal: 'Implement workflow dashboard',
      blueprint: 'full-stack-team',
      concurrency: 2,
    });

    const initial = session.getSnapshot();
    assert.strictEqual(initial.version, 'hhr-2');
    assert.strictEqual(initial.totalWaves, 4);
    assert.ok(initial.criticalPathIds.length >= 3);
    assert.ok(initial.hotspots.some((h) => h.file === 'src/core.js'));

    // Single wave step executes only wave 1 (ready tasks)
    const step1 = await session.stepNextWave();
    assert.strictEqual(step1.stepped, 2);
    assert.strictEqual(step1.snapshot.summary.done, 2);

    // Inject failure on a wave-2 task, verify repair spawns & finishes full run
    const failedSnap = session.markTaskFailed('w2_core', 'unit assertion failed');
    assert.ok(failedSnap.tasks.some((t) => t.kind === 'repair' && t.repairOf === 'w2_core'));

    const finalSnap = await session.runAll();
    assert.strictEqual(finalSnap.status, 'done');
    assert.strictEqual(finalSnap.summary.pending, 0);
    assert.strictEqual(finalSnap.summary.repaired, 1);
    assert.strictEqual(finalSnap.summary.unrepairedFailed, 0);
    assert.ok(finalSnap.summary.done >= initial.summary.total);

    const conflicts = detectFileLockConflicts([
      { id: 't1', readOnly: false, files: ['shared.js'] },
      { id: 't2', readOnly: false, files: ['shared.js'] },
      { id: 't3', readOnly: true, files: ['shared.js'] },
    ]);
    assert.deepStrictEqual(conflicts, [{ file: 'shared.js', owners: ['t1', 't2'] }]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function testTuiAndGuiRendering() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr2-ui-'));
  const prevNoColor = process.env.HHR_NO_COLOR;
  const prevAscii = process.env.HHR_ASCII;
  try {
    const session = createHhr2Session({ cwd: dir, goal: 'fix overlay bug</script>', blueprint: 'bug-hunter-swarm' });
    const snap = session.getSnapshot();

    process.env.HHR_NO_COLOR = '1';
    process.env.HHR_ASCII = '1';
    const plain = renderHhr2Frame(snap, { selectedIndex: 0, rightTab: 'inspector' }, 96, 28);
    assert.strictEqual(plain, stripAnsi(plain));
    assert.ok(plain.includes('HHR-2'));
    assert.ok(!plain.includes('╭'));

    const mapTab = renderHhr2Frame(snap, { rightTab: 'repomap' }, 96, 28);
    assert.ok(mapTab.includes('PageRank Repository Map'));

    const eventsTab = renderHhr2Frame(snap, { rightTab: 'events' }, 96, 28);
    assert.ok(eventsTab.includes('Orchestration Event Feed'));

    const html = buildHhr2GuiHtml(snap);
    assert.ok(html.includes('id="hhr2-waves"'));
    assert.ok(html.includes('window.__hhr2'));
    const scriptStart = html.indexOf('window.__hhr2 =');
    assert.strictEqual(html.indexOf('</script>', scriptStart), html.lastIndexOf('</script>'));

    const outPath = path.join(dir, 'dash.html');
    const exported = exportHhr2Html(outPath, snap);
    assert.ok(fs.existsSync(exported.outPath) && exported.bytes > 1000);

    const selftest = runGuiSelftest(session);
    assert.strictEqual(selftest.ok, true);
  } finally {
    if (prevNoColor === undefined) delete process.env.HHR_NO_COLOR;
    else process.env.HHR_NO_COLOR = prevNoColor;
    if (prevAscii === undefined) delete process.env.HHR_ASCII;
    else process.env.HHR_ASCII = prevAscii;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function testCliBinSubcommands() {
  const root = path.resolve(__dirname, '../..');
  const binPath = path.join(root, 'bin/hhr.js');
  const selftestOut = execFileSync(process.execPath, [binPath, '--hhr-2', '--gui', '--selftest'], { cwd: root, encoding: 'utf8' });
  const parsedSelf = JSON.parse(selftestOut);
  assert.strictEqual(parsedSelf.ok, true);
  assert.strictEqual(parsedSelf.mode, 'hhr2-gui');

  const helpOut = execFileSync(process.execPath, [binPath, 'hhr-2', '--help'], { cwd: root, encoding: 'utf8' });
  assert.ok(helpOut.includes('hhr --hhr-2'));

  const dryOut = execFileSync(process.execPath, [binPath, 'hhr-2', '--dry-run', '--json', '--blueprint', 'security-audit-team'], { cwd: root, encoding: 'utf8' });
  const dryJson = JSON.parse(dryOut);
  assert.strictEqual(dryJson.ok, true);
  assert.strictEqual(dryJson.dryRun, true);
  assert.strictEqual(dryJson.blueprintId, 'security-audit-team');

  const runOut = execFileSync(process.execPath, [binPath, '--hhr-2', '--json', 'fix bug'], { cwd: root, encoding: 'utf8' });
  const runJson = JSON.parse(runOut);
  assert.strictEqual(runJson.ok, true);
  assert.strictEqual(runJson.status, 'done');

  const mermaidOut = execFileSync(process.execPath, [binPath, '--hhr-2', '--mermaid', '--blueprint', 'overnight-prd-loop'], { cwd: root, encoding: 'utf8' });
  assert.ok(mermaidOut.includes('flowchart LR') && mermaidOut.includes('w1_prd'));
}

async function runHhr2UnitTests() {
  await testBlueprintsAndArgParsing();
  await testSessionWavesAndRepair();
  await testTuiAndGuiRendering();
  testCliBinSubcommands();
}

if (require.main === module) {
  runHhr2UnitTests()
    .then(() => console.log('HHR-2 orchestrator unit tests passed.'))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = { runHhr2UnitTests };
