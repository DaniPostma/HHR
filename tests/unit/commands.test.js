'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const extra = require('../../src/commands/extra-commands');
const palette = require('../../src/palette');

async function runCommandsUnitTests() {
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-cmd-'));
  const projRoot = path.join(__dirname, '..', '..');

  try {
    // 1. Palette registration
    const paletteNames = new Set(palette.COMMANDS.map(([name]) => name));
    for (const cmd of ['/presets', '/ports', '/deps', '/refs', '/metrics', '/env', '/probe', '/grep', '/branches', '/history', '/bookmarks', '/shortcuts']) {
      assert.ok(paletteNames.has(cmd), `palette.COMMANDS must include ${cmd}`);
    }

    // 2. /presets catalog and auto suggestion
    const cat = await extra.runExtraCommandAction('/presets', '', { cwd: projRoot });
    assert.ok(cat.handled && cat.output.includes('security-audit'));
    const rec = await extra.runExtraCommandAction('/presets', 'fix memory leak crash', { cwd: projRoot });
    assert.ok(rec.handled && rec.output.includes('Recommended preset'));

    // 3. /grep workspace search
    const grepRes = await extra.runExtraCommandAction('/grep', 'runExtraCommandAction src/commands', { cwd: projRoot });
    assert.ok(grepRes.handled && grepRes.output.includes('extra-commands.js'));

    // 4. /refs & /metrics & /deps & /env
    const refsRes = await extra.runExtraCommandAction('/refs', 'runExtraCommandAction src/commands', { cwd: projRoot });
    assert.ok(refsRes.handled && refsRes.output.includes('Symbol XRef'));

    const metRes = await extra.runExtraCommandAction('/metrics', 'src/workflows', { cwd: projRoot });
    assert.ok(metRes.handled && metRes.output.includes('Complexity Radar'));

    const depsRes = await extra.runExtraCommandAction('/deps', '', { cwd: projRoot });
    assert.ok(depsRes.handled && depsRes.output.includes('Module Graph'));

    const envRes = await extra.runExtraCommandAction('/env', '', { cwd: projRoot });
    assert.ok(envRes.handled && envRes.output.includes('Toolchain:'));

    // 5. /branches
    const brRes = await extra.runExtraCommandAction('/branches', '', { cwd: projRoot });
    assert.ok(brRes.handled && brRes.output.includes('Git Branches:'));

    // 6. /history filtering
    const fakeChat = {
      messages: [
        { role: 'user', text: 'first prompt' },
        { role: 'assistant', text: 'alpha response' },
        { role: 'system', text: 'workflow complete' },
      ],
    };
    const histAll = await extra.runExtraCommandAction('/history', '', { chat: fakeChat });
    assert.ok(histAll.output.includes('3/3'));
    const histFiltered = await extra.runExtraCommandAction('/history', 'workflow', { chat: fakeChat });
    assert.ok(histFiltered.output.includes('1/1') && histFiltered.output.includes('workflow complete'));

    // 7. /bookmarks CRUD
    const bmAdd = await extra.runExtraCommandAction('/bm', 'add cmds src/commands', { cwd: projRoot, dataDir: tmpData });
    assert.ok(bmAdd.output.includes('Saved bookmark `cmds`'));
    const bmList = await extra.runExtraCommandAction('/bookmarks', 'list', { cwd: projRoot, dataDir: tmpData });
    assert.ok(bmList.output.includes('cmds'));
    const bmDel = await extra.runExtraCommandAction('/bm', 'del cmds', { cwd: projRoot, dataDir: tmpData });
    assert.ok(bmDel.output.includes('Removed bookmark'));

    // 8. /shortcuts overlay trigger vs filter vs audit
    let openedOverlay = false;
    const scOverlay = await extra.runExtraCommandAction('/shortcuts', '', {
      openShortcutsOverlay: () => { openedOverlay = true; },
    });
    assert.strictEqual(scOverlay.handled, true);
    assert.strictEqual(openedOverlay, true);

    const scAudit = await extra.runExtraCommandAction('/shortcuts', 'audit', {});
    assert.ok(scAudit.output.includes('Keymap Registry:'));

    // 9. Synchronous wrapper contract
    assert.strictEqual(extra.handleExtraCommand('/does-not-exist', '', {}), false);
  } finally {
    fs.rmSync(tmpData, { recursive: true, force: true });
  }

  return { ok: true };
}

module.exports = { runCommandsUnitTests };
