'use strict';

const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function runSwarmTests() {
  const tuiRoot = path.join(__dirname, '..', '..');
  const binPath = path.join(tuiRoot, 'bin', 'hhr.js');

  // 1. CLI help & arg parsing
  const helpOut = execFileSync('node', [binPath, '--swarm', '--help'], { cwd: tuiRoot, encoding: 'utf8' });
  assert.ok(helpOut.includes('--swarm') && helpOut.includes('--agents') && helpOut.includes('--out'));

  const { parseSwarmArgs, exportSwarmSite } = require('../../src/cli/cmd-swarm');
  const parsedArgs = parseSwarmArgs(['--swarm', '--gui', 'build', 'a', 'landing', 'page', '--agents', '8', '--out', './custom-out']);
  assert.strictEqual(parsedArgs.gui, true);
  assert.strictEqual(parsedArgs.agents, 8);
  assert.strictEqual(parsedArgs.out, './custom-out');
  assert.strictEqual(parsedArgs.prompt, 'build a landing page');

  const defaultArgs = parseSwarmArgs(['--swarm', '--gui', 'saas', 'page']);
  assert.strictEqual(defaultArgs.agents, 6);
  assert.strictEqual(defaultArgs.out, './hhr-site');

  // 2. Canvas HTML, zones, fixed overlay, telemetry HUD & valid JS syntax
  const { buildSwarmCanvasHtml, assembleStandaloneHtml } = require('../../src/swarm/swarm-overlay');
  const canvasHtml = buildSwarmCanvasHtml({
    prompt: 'build a sleek cyber-minimal SaaS landing page for HHR-AI',
    agentCount: 6,
    outDisplay: './hhr-site/index.html',
  });
  for (const id of ['zone-theme', 'zone-nav', 'zone-hero', 'zone-features', 'zone-showcase', 'zone-footer']) {
    assert.ok(canvasHtml.includes(`id="${id}"`), `Missing zone ${id}`);
  }
  assert.ok(canvasHtml.includes('#0d1117'), 'Missing dark #0d1117 canvas background');
  assert.ok(canvasHtml.includes('__hhr_swarm_overlay') && canvasHtml.includes('2147483647'));
  assert.ok(canvasHtml.includes('Export Site') && canvasHtml.includes('Open in Browser') && canvasHtml.includes('Refine'));

  const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(canvasHtml);
  assert.ok(scriptMatch, 'Canvas HTML must contain boot script');
  new Function(scriptMatch[1]);

  // 3. Markup sanitization + deterministic fallback resilience
  const {
    buildFallbackBlueprint,
    buildFallbackZoneContent,
    sanitizeModelMarkup,
    isUsableMarkup,
    runSwarmBuild,
    selectRefineTasks,
  } = require('../../src/swarm/orchestrator');

  const bp = buildFallbackBlueprint('build a sleek cyber-minimal SaaS landing page for HHR-AI', 6);
  assert.strictEqual(bp.tasks.length, 6);
  assert.strictEqual(bp.brand, 'HHR-AI');

  const fencedCss = sanitizeModelMarkup('```css\n<style>.x{color:var(--accent);}</style>\n```', 'zone-theme', true);
  assert.strictEqual(fencedCss, '.x{color:var(--accent);}');
  assert.strictEqual(isUsableMarkup(fencedCss, 'zone-theme'), true);

  const partialCss = sanitizeModelMarkup(':root { --accent: #22d3ee;', 'zone-theme', false);
  assert.ok(partialCss.endsWith('}'));

  const strippedDoc = sanitizeModelMarkup('```html\n<!doctype html><html><body><div><h1>Hello</h1></div></body></html>\n```', 'zone-hero', true);
  assert.strictEqual(strippedDoc, '<div><h1>Hello</h1></div>');
  assert.strictEqual(isUsableMarkup('<div>hi</div>', 'zone-hero'), false);

  const refineTasks = selectRefineTasks('update pricing showcase toggle and accent color', bp);
  assert.ok(refineTasks.some((t) => t.zoneId === 'zone-showcase'));
  assert.ok(refineTasks.some((t) => t.zoneId === 'zone-theme'));

  // 4. Mock gateway test: simulate mixed streaming, worker error, and malformed output -> full 6-zone recovery
  const gateway = require('../../src/gateway');
  const origAsk = gateway.ask;
  let callIndex = 0;
  gateway.ask = async ({ prompt, onChunk }) => {
    callIndex += 1;
    if (prompt.includes('design blueprint JSON')) {
      return {
        text: JSON.stringify({
          brand: 'HHR-AI',
          tokens: { bg: '#0d1117', surface: '#161b22', text: '#e6edf3', muted: '#8b949e', accent: '#22d3ee', accentAlt: '#a78bfa' },
          copy: { tagline: 'Reasoning Engine', heroTitle: 'Ship at Wire Speed', heroSub: 'Autonomous parallel UI engineering.', ctaPrimary: 'Launch', ctaSecondary: 'Docs' },
          tasks: bp.tasks,
        }),
        error: null,
      };
    }
    if (callIndex % 3 === 0) {
      return { text: '', error: 'Simulated worker timeout' };
    }
    if (callIndex % 3 === 1) {
      return { text: 'sorry I cannot help', error: null };
    }
    const chunkA = '<section class="hhr-container">';
    const chunkB = '<h1>HHR-AI Parallel Engine Ready For Launch</h1><p>Deterministic build pipeline active.</p></section>';
    if (typeof onChunk === 'function') onChunk(chunkA);
    if (typeof onChunk === 'function') onChunk(chunkB);
    return { text: chunkA + chunkB, error: null };
  };

  try {
    const events = [];
    const build = await runSwarmBuild({
      prompt: 'build a sleek cyber-minimal SaaS landing page for HHR-AI',
      agentCount: 6,
      onEvent: (ev) => events.push(ev),
    });
    assert.strictEqual(build.ok, true);
    assert.strictEqual(build.workerResults.length, 6);
    assert.ok(events.some((e) => e.type === 'blueprint'));
    assert.ok(events.some((e) => e.type === 'complete'));

    const standalone = assembleStandaloneHtml({ title: 'HHR-AI', prompt: build.prompt, zones: build.zones });
    assert.ok(!standalone.includes('__hhr_swarm_overlay') && !standalone.includes('Export Site'));
    assert.ok(standalone.includes('#0d1117') && standalone.includes('<header id="zone-nav">'));

    const tmpOutDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-swarm-test-'));
    try {
      const exp = exportSwarmSite({
        outPath: path.join(tmpOutDir, 'index.html'),
        prompt: build.prompt,
        title: 'HHR-AI',
        zones: build.zones,
      });
      assert.ok(fs.existsSync(exp.outPath) && exp.bytes > 500);
    } finally {
      fs.rmSync(tmpOutDir, { recursive: true, force: true });
    }
  } finally {
    gateway.ask = origAsk;
  }

  // Fallback builder smoke for every zone
  for (const t of bp.tasks) {
    assert.ok(buildFallbackZoneContent(t, bp, 'SaaS landing page').length > 40);
  }

  // 5. CLI --swarm --gui --selftest check
  const selftest = JSON.parse(execFileSync('node', [binPath, '--swarm', '--gui', 'test prompt', '--selftest'], { cwd: tuiRoot, encoding: 'utf8' }));
  assert.strictEqual(selftest.ok, true);
  assert.strictEqual(selftest.agents, 6);

  return { ok: true };
}

module.exports = { runSwarmTests };
