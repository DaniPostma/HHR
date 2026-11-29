'use strict';

const assert = require('node:assert');
const path = require('node:path');

const hackBridge = require('../../hack/bridge');
const { buildHackAddon, listCppSources } = require('../../hack/native/build');
const hackHost = require('../../hack/native/hack-host');

async function runHackWorkbenchTests() {
  const tuiRoot = path.join(__dirname, '..', '..');

  // 1. Multi-file C++ native addon build & API verification
  const sources = listCppSources();
  assert.ok(sources.length >= 24, 'hack/native should contain modular C++ files per UI & tool');
  const buildRes = buildHackAddon({ quiet: true });
  assert.strictEqual(buildRes.ok, true);

  const addon = hackHost.loadAddon();
  assert.strictEqual(typeof addon.probe, 'function');
  assert.strictEqual(typeof addon.launch, 'function');
  assert.strictEqual(typeof addon.evalJs, 'function');
  assert.strictEqual(typeof addon.setTheme, 'function');
  assert.strictEqual(typeof addon.close, 'function');
  assert.strictEqual(typeof addon.renderHtml, 'function');
  assert.strictEqual(typeof addon.inspectBytes, 'function');

  const probe = addon.probe();
  assert.strictEqual(probe.ok, true);
  assert.strictEqual(probe.backend, 'gtk4-webkitgtk6');

  const html = addon.renderHtml();
  assert.ok(
    html.includes('<!doctype html>') &&
      html.includes('HHR-OFFENSE') &&
      html.includes('pane-dashboard') &&
      html.includes('pane-agent') &&
      html.includes('agentPromptIn') &&
      html.includes('pane-recon') &&
      html.includes('pane-audit') &&
      html.includes('pane-codec') &&
      html.includes('pane-logs') &&
      html.includes('topoSvg') &&
      html.includes('execPlanList') &&
      html.includes('renderEditFileTool') &&
      html.includes('renderWebFetchTool') &&
      html.includes('renderBashTool') &&
      html.includes('renderFileReadTool') &&
      html.includes('renderSecAuditTool') &&
      html.includes('Recon') &&
      html.includes('Audit') &&
      html.includes('Report'),
  );

  const inspected = addon.inspectBytes('ABC');
  assert.strictEqual(inspected.bytes, 3);
  assert.strictEqual(inspected.hexPreview, '41 42 43');
  assert.strictEqual(inspected.asciiPreview, 'ABC');
  assert.ok(inspected.entropy > 1.5);

  // 2. Hack Bridge authorized local checks + offline codec / JWT decoder
  const events = [];
  const session = hackBridge.createHackBridgeSession((ev) => events.push(ev), { cwd: tuiRoot });
  assert.strictEqual(session.state.sysPrompt, 'security-auditor.md');
  assert.strictEqual(session.state.approvalMode, 'auto');
  assert.strictEqual(session.state.persona, 'offense');

  const codecRes = await session.handleMessage({
    id: 1,
    op: 'hack_codec',
    codec: 'b64_decode',
    input: 'aGhyLWhhY2s=',
  });
  assert.strictEqual(codecRes.ok, true);
  assert.strictEqual(codecRes.output, 'hhr-hack');

  const sampleJwt = [
    Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
    Buffer.from(JSON.stringify({ sub: '123', role: 'auditor' })).toString('base64url'),
    'sig',
  ].join('.');
  const jwtRes = await session.handleMessage({
    id: 2,
    op: 'hack_codec',
    codec: 'jwt_decode',
    input: sampleJwt,
  });
  assert.strictEqual(jwtRes.ok, true);
  assert.ok(jwtRes.output.includes('"role": "auditor"'));

  const scanRes = await session.handleMessage({ id: 3, op: 'hack_scan', maxFindings: 10 });
  assert.strictEqual(scanRes.ok, true);
  assert.ok(typeof scanRes.formatted === 'string' && scanRes.formatted.length > 0);

  const depsRes = await session.handleMessage({ id: 4, op: 'hack_deps' });
  assert.strictEqual(depsRes.ok, true);
  assert.ok(typeof depsRes.formatted === 'string' && depsRes.formatted.length > 0);

  const topoRes = await session.handleMessage({ id: 5, op: 'hack_topology' });
  assert.strictEqual(topoRes.ok, true);
  assert.ok(topoRes.stats && topoRes.stats.filesScanned > 0);
  assert.ok(Array.isArray(topoRes.nodes) && topoRes.nodes.length >= 1);

  events.length = 0;
  const pipeRes = await session.handleMessage({ id: 6, op: 'hack_run_pipeline' });
  assert.strictEqual(pipeRes.ok, true);
  assert.strictEqual(pipeRes.pipelineCompleted, true);
  const pipeSteps = events.filter((e) => e && e.type === 'hack_pipeline' && e.status === 'done');
  assert.strictEqual(pipeSteps.length, 3);

  const execRes = await session.handleMessage({ id: 7, op: 'hack_exec', command: 'echo hack-direct' });
  assert.strictEqual(execRes.ok, true);
  assert.ok(String(execRes.output || '').includes('hack-direct'));

  const slashPromptRes = await session.handleMessage({ id: 8, op: 'prompt', question: '// echo hack-prefix' });
  assert.strictEqual(slashPromptRes.op, 'hack_exec');
  assert.strictEqual(slashPromptRes.ok, true);
  assert.ok(String(slashPromptRes.output || '').includes('hack-prefix'));

  return { ok: true };
}

module.exports = { runHackWorkbenchTests };
