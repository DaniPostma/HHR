'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const macros = require('../../src/workflows/macro-recorder');
const rel = require('../../src/devtools/release-checklist');
const extra = require('../../src/commands/extra-commands');
const palette = require('../../src/palette');

async function runMacrosAndReleaseTests() {
  const tuiRoot = path.join(__dirname, '..', '..');
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-macro-'));

  try {
    // 1. Macro expansion + parameter checks + persistence
    const saved = macros.handleMacroCommand('save audit /deps {{dir}} ;; /metrics {{dir}}', { dataDir: tmpData });
    assert.strictEqual(saved.ok, true);

    const listed = macros.handleMacroCommand('list', { dataDir: tmpData });
    assert.ok(listed.output.includes('audit'));

    const missingParam = macros.handleMacroCommand('run audit', { dataDir: tmpData });
    assert.strictEqual(missingParam.ok, false);
    assert.ok(missingParam.output.includes('missing parameter'));

    const executedSub = [];
    const runRes = await extra.runExtraCommandAction('/macro', 'run audit dir=src/workflows', {
      dataDir: tmpData,
      onExecuteSubcommand: (cmd) => executedSub.push(cmd),
    });
    assert.ok(runRes.handled && runRes.output.includes('/deps src/workflows'));
    assert.deepStrictEqual(executedSub, ['/deps src/workflows', '/metrics src/workflows']);

    const del = macros.handleMacroCommand('del audit', { dataDir: tmpData });
    assert.strictEqual(del.ok, true);

    // 2. Release Checklist
    const relRep = rel.checkReleaseReadiness({ cwd: tuiRoot, targetVersion: '3.2.0' });
    assert.strictEqual(relRep.version, '3.2.0');
    assert.ok(relRep.checks.some((c) => c.id === 'package.json' && c.ok));
    assert.ok(relRep.checks.some((c) => c.id === 'manifest.json' && c.ok));
    assert.ok(relRep.changelogMarkdown.includes('## Release v3.2.0'));

    const relCmd = await extra.runExtraCommandAction('/release', '3.2.0', { cwd: tuiRoot });
    assert.ok(relCmd.handled && relCmd.output.includes('Release Readiness v3.2.0'));

    // 3. Palette checks
    const pSet = new Set(palette.COMMANDS.map(([c]) => c));
    for (const c of ['/callgraph', '/audit-sec', '/microbench', '/decide', '/macro', '/release']) {
      assert.ok(pSet.has(c), `palette missing ${c}`);
    }
  } finally {
    fs.rmSync(tmpData, { recursive: true, force: true });
  }

  return { ok: true };
}

module.exports = { runMacrosAndReleaseTests };
