'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const extra = require('../../src/commands/extra-commands');
const palette = require('../../src/palette');

async function runCommandsWave2Tests() {
  const tuiRoot = path.join(__dirname, '..', '..');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-cmd2-'));

  try {
    // 1. Palette entries present
    const paletteSet = new Set(palette.COMMANDS.map(([n]) => n));
    for (const name of ['/churn', '/logs', '/tests', '/risk', '/schema', '/waves', '/resume', '/health']) {
      assert.ok(paletteSet.has(name), `palette missing ${name}`);
    }

    // 2. /churn
    const churnRes = await extra.runExtraCommandAction('/churn', '10', { cwd: tuiRoot });
    assert.ok(churnRes.handled && churnRes.output.includes('Git Insights'));

    // 3. /logs
    const sampleLog = path.join(tmpDir, 'app.log');
    fs.writeFileSync(sampleLog, '2026-11-24T12:00:00Z ERROR boom\n', 'utf8');
    const logRes = await extra.runExtraCommandAction('/logs', sampleLog, { cwd: tmpDir });
    assert.ok(logRes.handled && logRes.output.includes('Log Analyzer'));

    // 4. /tests
    const testRes = await extra.runExtraCommandAction('/tests', '', { cwd: tuiRoot });
    assert.ok(testRes.handled && testRes.output.includes('Test-to-Source Map'));

    // 5. /risk
    const riskRes = await extra.runExtraCommandAction('/risk', '', { cwd: tuiRoot });
    assert.ok(riskRes.handled && riskRes.output.includes('Diff Risk:'));

    // 6. /schema
    const sampleJson = path.join(tmpDir, 'data.json');
    fs.writeFileSync(sampleJson, JSON.stringify({ name: 'hhr', version: 3 }), 'utf8');
    const schRes = await extra.runExtraCommandAction('/schema', sampleJson, { cwd: tmpDir });
    assert.ok(schRes.handled && schRes.output.includes('Schema Sniffer'));

    // 7. /waves
    const wavRes = await extra.runExtraCommandAction('/waves', 'security-audit check env', { cwd: tuiRoot });
    assert.ok(wavRes.handled && wavRes.output.includes('Wave 1') && wavRes.output.includes('Security Audit'));

    // 8. /resume with resumable workflow checkpoint
    const resRes = await extra.runExtraCommandAction('/resume', '', {
      checkpointEntries: [{
        id: 'wf_pause_1',
        title: 'Pending rollout',
        status: 'paused',
        steps: [
          { id: 's1', title: 'Step 1', status: 'done' },
          { id: 's2', title: 'Step 2', status: 'pending' },
        ],
      }],
    });
    assert.ok(resRes.handled && resRes.output.includes('Pending rollout') && resRes.output.includes('1/2 remaining'));

    // 9. /health sweep
    const hlRes = await extra.runExtraCommandAction('/health', '', { cwd: tuiRoot });
    assert.ok(hlRes.handled && hlRes.output.includes('System Health Sweep'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  return { ok: true };
}

module.exports = { runCommandsWave2Tests };
