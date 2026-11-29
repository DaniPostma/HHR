'use strict';

const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const bridge = require('../../src/gui-bridge');
const sysPromptLoader = require('../../src/prompts/sys-prompt-loader');
const skillManager = require('../../src/skills/skill-manager');
const toolsMod = require('../../src/tools');

async function runGuiBridgeTests() {
  const tuiRoot = path.join(__dirname, '..', '..');
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-gui-home-'));
  const prevHome = process.env.HOME;
  process.env.HOME = tmpHome;

  try {
    const events = [];
    const session = bridge.createBridgeSession((ev) => events.push(ev), { cwd: tuiRoot });

    // 1. Ping & State snapshot
    const ping = await session.handleMessage({ id: 1, op: 'ping' });
    assert.strictEqual(ping.ok, true);

    const st = await session.handleMessage({ id: 2, op: 'state' });
    assert.strictEqual(st.ok, true);
    assert.strictEqual(st.state.version, require('../../package.json').version);
    assert.ok(Array.isArray(st.state.presets) && st.state.presets.length === 12);
    assert.ok(typeof st.state.memoryRssMb === 'number');

    // 2. File tree + file preview + path traversal rejection
    const tree = await session.handleMessage({ id: 3, op: 'list_files', maxEntries: 40 });
    assert.strictEqual(tree.ok, true);
    assert.ok(tree.entries.some((e) => e.path === 'package.json'));

    const rd = await session.handleMessage({ id: 4, op: 'read_file', path: 'package.json' });
    assert.strictEqual(rd.ok, true);
    assert.ok(rd.content.includes('"hhr-ai"'));

    const traversal = await session.handleMessage({ id: 5, op: 'read_file', path: '../../etc/passwd' });
    assert.strictEqual(traversal.ok, false);

    // 3. Slash command & workflow planner via bridge
    const stats = await session.handleMessage({ id: 6, op: 'command', command: '/stats', argument: '' });
    assert.strictEqual(stats.ok, true);
    assert.ok(stats.output.includes('HHR Workspace Telemetry'));

    const wf = await session.handleMessage({ id: 7, op: 'workflow_plan', preset: 'security-audit', goal: 'audit tokens' });
    assert.strictEqual(wf.ok, true);
    assert.ok(wf.wavesText.includes('Security Audit'));

    // 4. Config toggle validation
    const cfg = await session.handleMessage({ id: 8, op: 'set_config', thinkingLevel: 'deep', mode: 'review' });
    assert.strictEqual(cfg.ok, true);
    assert.strictEqual(cfg.state.thinkingLevel, 'deep');
    assert.strictEqual(cfg.state.mode, 'review');

    const hist = await session.handleMessage({
      id: 9,
      op: 'set_history',
      history: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }],
    });
    assert.strictEqual(hist.ok, true);
    assert.strictEqual(hist.count, 2);

    // 5. Python modular GUI launcher selftest (`gui/launcher.py`)
    const guiScript = path.join(tuiRoot, 'gui', 'launcher.py');
    const pyOut = execFileSync('python3', ['-B', guiScript, '--repo-root', tuiRoot, '--selftest'], {
      encoding: 'utf8',
      timeout: 5000,
    });
    const pyParsed = JSON.parse(pyOut.trim());
    assert.strictEqual(pyParsed.ok, true);
    assert.ok(pyParsed.tkVersion >= 8.5);
    assert.ok(pyParsed.guiDir.endsWith('/gui') || pyParsed.guiDir.endsWith('\\gui'));

    // 6. Native C++ N-API GTK4+WebKitGTK6 addon build & probe selftest (`gui/native/`)
    const nativeHost = require('../../gui/native/native-host');
    const { buildNativeAddon } = require('../../gui/native/build');
    const buildRes = buildNativeAddon({ quiet: true });
    assert.strictEqual(buildRes.ok, true);
    const addon = nativeHost.loadAddon();
    assert.strictEqual(typeof addon.probe, 'function');
    assert.strictEqual(typeof addon.launch, 'function');
    assert.strictEqual(typeof addon.evalJs, 'function');
    assert.strictEqual(typeof addon.close, 'function');
    const probe = addon.probe();
    assert.strictEqual(probe.ok, true);
    assert.strictEqual(probe.backend, 'gtk4-webkitgtk6');
    assert.strictEqual(typeof addon.setTheme, 'function');
    assert.strictEqual(typeof addon.renderHtml, 'function');
    assert.strictEqual(typeof addon.highlightCode, 'function');
    assert.strictEqual(typeof addon.renderDiffHtml, 'function');
    const assembledHtml = addon.renderHtml();
    assert.ok(assembledHtml.includes('<!doctype html>') && assembledHtml.includes('id="promptInput"') && assembledHtml.includes('id="sysPromptsList"'));
    assert.ok(assembledHtml.includes('id="devtoolsModal"') && assembledHtml.includes('openDevtoolsModal'));
    assert.ok(assembledHtml.includes('maybeDispatchGuiSlashCommand') && assembledHtml.includes('id="shortcutsModal"'));
    assert.ok(assembledHtml.includes('id="cmdPalModal"') && assembledHtml.includes('id="wsDrawer"'));
    const hlCode = addon.highlightCode('const x = 42; // hi', 'js');
    assert.ok(hlCode.includes('tok-kw') && hlCode.includes('tok-num') && hlCode.includes('tok-cm'));
    const diffOut = addon.renderDiffHtml('@@ -1,1 +1,2 @@\n-old\n+const ok = true;\n+// done', 'app.js', false);
    assert.strictEqual(diffOut.added, 2);
    assert.strictEqual(diffOut.removed, 1);
    assert.ok(diffOut.html.includes('diff-row add') && diffOut.html.includes('tok-kw'));

    // 7. System prompts folder loader + bridge ops
    const spList = await session.handleMessage({ id: 10, op: 'list_sys_prompts' });
    assert.strictEqual(spList.ok, true);
    assert.ok(spList.prompts.some((p) => p.id === 'default.md'));
    assert.ok(spList.prompts.some((p) => p.id === 'architect.md'));

    const spSet = await session.handleMessage({ id: 11, op: 'set_sys_prompt', id: 'architect.md' });
    assert.strictEqual(spSet.ok, true);
    assert.strictEqual(spSet.state.sysPrompt, 'architect.md');
    await session.handleMessage({ id: 12, op: 'set_sys_prompt', id: 'default.md' });

    const tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-ws-prompts-'));
    try {
      fs.mkdirSync(path.join(tmpWs, 'gui'), { recursive: true });
      const saved = sysPromptLoader.saveSystemPrompt({
        filename: '../../evil-test.md',
        content: '# Evil Custom\nStay concise.',
        cwd: tmpWs,
      });
      assert.strictEqual(saved.ok, true);
      assert.strictEqual(saved.id, 'evil-test.md');
      assert.ok(fs.existsSync(path.join(tmpWs, 'gui', 'sys_prompts', 'evil-test.md')));
      const del = sysPromptLoader.deleteSystemPrompt('evil-test.md', { cwd: tmpWs });
      assert.strictEqual(del.ok, true);
    } finally {
      fs.rmSync(tmpWs, { recursive: true, force: true });
    }

    // 8. Dynamic Skill Load & Unload system (`skill-manager.js` + `tools.js`)
    const rt = skillManager.createSkillRuntime({ cwd: tuiRoot, maxActive: 2 });
    const catalog = rt.formatCatalogPrompt();
    assert.ok(catalog.includes('load_skill') && catalog.includes('typescript'));

    const loadRes = await toolsMod.executeTool('load_skill', { name: 'typescript', reason: 'verify strict types' }, { cwd: tuiRoot, skillRuntime: rt });
    assert.strictEqual(loadRes.ok, true);
    assert.strictEqual(loadRes.skillEvent.action, 'load');
    assert.strictEqual(rt.activeList().length, 1);
    assert.strictEqual(rt.buildActiveSkillMessages().length, 1);

    await toolsMod.executeTool('load_skill', { name: 'node-backend', reason: 'check streams' }, { cwd: tuiRoot, skillRuntime: rt });
    assert.strictEqual(rt.activeList().length, 2);

    // LRU cap test (maxActive: 2)
    const loadRes3 = await toolsMod.executeTool('load_skill', { name: 'react-nextjs', reason: 'check ui' }, { cwd: tuiRoot, skillRuntime: rt });
    assert.strictEqual(loadRes3.ok, true);
    assert.strictEqual(rt.activeList().length, 2);
    assert.ok(loadRes3.skillEvent.evicted.some((e) => e.name === 'typescript'));

    const unloadRes = await toolsMod.executeTool('unload_skill', { name: 'node-backend', summary: 'checked streams' }, { cwd: tuiRoot, skillRuntime: rt });
    assert.strictEqual(unloadRes.ok, true);
    assert.strictEqual(unloadRes.skillEvent.action, 'unload');
    assert.ok(unloadRes.skillEvent.tokensFreed > 0);
    assert.strictEqual(rt.activeList().length, 1);
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }

  return { ok: true };
}

module.exports = { runGuiBridgeTests };
