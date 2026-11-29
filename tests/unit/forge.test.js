'use strict';

const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function runForgeTests() {
  const tuiRoot = path.join(__dirname, '..', '..');
  const binPath = path.join(tuiRoot, 'bin', 'hhr.js');

  // 1. CLI --forge --help & arg parser
  const helpOut = execFileSync('node', [binPath, '--forge', '--help'], { cwd: tuiRoot, encoding: 'utf8' });
  assert.ok(helpOut.includes('--forge') && helpOut.includes('--theme') && helpOut.includes('--out'));

  const { parseForgeArgs, exportForgeSite } = require('../../src/cli/cmd-forge');
  const p1 = parseForgeArgs(['--forge', '--gui', 'linux', 'telemetry', '--theme', 'light', '--out', './custom-forge']);
  assert.strictEqual(p1.gui, true);
  assert.strictEqual(p1.theme, 'light');
  assert.strictEqual(p1.out, './custom-forge');
  assert.strictEqual(p1.prompt, 'linux telemetry');

  const pDef = parseForgeArgs(['--forge', '--gui', 'dashboard']);
  assert.strictEqual(pDef.theme, 'dark');
  assert.strictEqual(pDef.out, './hhr-forge-out');

  // 2. Shell blueprint HTML, 8px grid, laser reticle overlay, HUD & valid JS syntax
  const { buildForgeShellHtml, compileZoneFragments, assembleStandaloneForgeHtml } = require('../../src/forge/compiler');
  const shellHtml = buildForgeShellHtml({
    prompt: 'build a real-time Linux server & Docker telemetry dashboard',
    theme: 'dark',
    outDisplay: './hhr-forge-out/index.html',
  });
  for (const id of ['forge-topbar', 'forge-kpis', 'forge-visual', 'forge-actions', 'forge-table']) {
    assert.ok(shellHtml.includes(`id="${id}"`), `Missing container ${id}`);
  }
  assert.ok(shellHtml.includes('#0d1117') && shellHtml.includes('forge-blueprint-grid'));
  assert.ok(shellHtml.includes('__hhr_forge_overlay') && shellHtml.includes('Export App') && shellHtml.includes('Refine'));

  const bootScriptMatch = /<script>([\s\S]*?)<\/script>/.exec(shellHtml);
  assert.ok(bootScriptMatch, 'Shell HTML missing boot script');
  new Function(bootScriptMatch[1]);

  // 3. Deterministic fallback + compiler across all 5 primary visual types + runtime syntax
  const {
    buildFallbackForgeSpec,
    normalizeForgeSpec,
    runForgeAssembly,
    refineForgeSpec,
  } = require('../../src/forge/orchestrator');

  const infraSpec = buildFallbackForgeSpec('build a real-time Linux server & Docker telemetry dashboard', 'dark');
  assert.strictEqual(infraSpec.app.theme, 'dark');
  assert.ok(infraSpec.kpis.length >= 3 && infraSpec.table.rows.length >= 5 && infraSpec.commandPalette.length >= 5);

  for (const visType of ['line_chart', 'bar_chart', 'topology', 'code_diff', 'kanban']) {
    const modSpec = normalizeForgeSpec({ ...infraSpec, primaryVisual: { ...infraSpec.primaryVisual, type: visType } }, 'test');
    const frags = compileZoneFragments(modSpec);
    assert.ok(frags.visual.length > 100, `Empty visual for ${visType}`);
    new Function(frags.runtimeScript);
  }

  // 4. Mock gateway test: strictly 1 fast AI call drives full 4-stage live assembly + delta refine + standalone export
  const gateway = require('../../src/gateway');
  const origAsk = gateway.ask;
  let calls = 0;
  gateway.ask = async ({ prompt }) => {
    calls += 1;
    if (prompt.includes('delta change')) {
      return {
        text: JSON.stringify({
          ...infraSpec,
          app: { ...infraSpec.app, theme: 'light' },
          primaryVisual: { ...infraSpec.primaryVisual, type: 'bar_chart' },
        }),
        error: null,
      };
    }
    return { text: JSON.stringify(infraSpec), error: null };
  };

  try {
    const events = [];
    const res = await runForgeAssembly({
      prompt: 'build a real-time Linux server & Docker telemetry dashboard',
      theme: 'dark',
      stageStepMs: 0,
      onEvent: (e) => events.push(e),
    });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.usedFallback, false);
    assert.strictEqual(calls, 1, 'Forge build must perform only 1 AI call');
    assert.ok(events.some((e) => e.type === 'spec'));
    assert.strictEqual(events.filter((e) => e.type === 'mount_zone').length, 6);
    assert.ok(events.some((e) => e.type === 'audit'));
    assert.ok(events.some((e) => e.type === 'complete'));

    // Offline fallback check
    gateway.ask = async () => ({ text: '', error: 'offline' });
    const fbRes = await runForgeAssembly({
      prompt: 'build a real-time Linux server & Docker telemetry dashboard',
      stageStepMs: 0,
    });
    assert.strictEqual(fbRes.ok, true);
    assert.strictEqual(fbRes.usedFallback, true);

    // Deterministic refine check
    const refined = await refineForgeSpec({
      prompt: 'telemetry',
      instruction: 'switch to light mode and add a latency histogram',
      currentSpec: res.spec,
    });
    assert.strictEqual(refined.spec.app.theme, 'light');
    assert.strictEqual(refined.spec.primaryVisual.type, 'bar_chart');

    const standalone = assembleStandaloneForgeHtml(refined.spec);
    assert.ok(!standalone.includes('__hhr_forge_overlay') && !standalone.includes('Export App'));
    assert.ok(standalone.includes('data-theme="light"') && standalone.includes('forge-table-search'));

    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-forge-test-'));
    try {
      const exp = exportForgeSite({ outPath: path.join(tmpOut, 'index.html'), spec: refined.spec });
      assert.ok(fs.existsSync(exp.outPath) && exp.bytes > 2000);
    } finally {
      fs.rmSync(tmpOut, { recursive: true, force: true });
    }
  } finally {
    gateway.ask = origAsk;
  }

  // 5. CLI --forge --gui --selftest check
  const selftest = JSON.parse(execFileSync('node', [binPath, '--forge', '--gui', 'telemetry', '--selftest'], { cwd: tuiRoot, encoding: 'utf8' }));
  assert.strictEqual(selftest.ok, true);
  assert.strictEqual(selftest.mode, 'forge-gui');

  return { ok: true };
}

module.exports = { runForgeTests };
