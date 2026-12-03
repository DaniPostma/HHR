#!/usr/bin/env node
'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  normalizeTypographicAscii,
  seekHunkSequence,
  resolveHunkReplacement,
} = require('../../src/tools/diff-helpers');
const { executeTool } = require('../../src/tools');
const { rankRepoMapPageRank } = require('../../src/indexer');
const { createMcpClient } = require('../../src/mcp');

async function testSeekHunkSequence() {
  assert.strictEqual(
    normalizeTypographicAscii('const msg = \u201cHello\u2014world\u201d;\u00a0'),
    'const msg = "Hello-world"; '
  );

  // Exact match takes precedence from cursor onward
  const exact = seekHunkSequence(['a', 'b', 'c', 'a', 'b'], ['a', 'b'], 2);
  assert.deepStrictEqual(exact, { index: 3, mode: 'exact' });

  // Unique trailing-whitespace tolerance
  const trimEnd = seekHunkSequence(['function x() {  ', '  return 1;', '}'], ['function x() {', '  return 1;'], 0);
  assert.deepStrictEqual(trimEnd, { index: 0, mode: 'trimEnd' });

  // Unique Unicode typographic tolerance
  const uni = seekHunkSequence(['// don\u2019t touch', 'const a = 1;'], ['// don\'t touch', 'const a = 1;'], 0);
  assert.deepStrictEqual(uni, { index: 0, mode: 'unicodeTrimEnd' });

  // Ambiguous relaxed matches must be rejected (zero accidental wrong-block edits)
  const ambig = seekHunkSequence(['  repeat();  ', '  other();', '  repeat();  '], ['  repeat();'], 0);
  assert.deepStrictEqual(ambig, { index: -1, mode: null });

  // Uniform indent adaptation preserves context lines and shifts added lines cleanly
  const source = ['    if (ok) {', '      run(1);', '    }'];
  const ops = [
    { marker: ' ', text: 'if (ok) {' },
    { marker: '-', text: '  run(1);' },
    { marker: '+', text: '  run(2);' },
    { marker: '+', text: '' },
    { marker: ' ', text: '}' },
  ];
  const sought = seekHunkSequence(source, ['if (ok) {', '  run(1);', '}'], 0);
  assert.deepStrictEqual(sought, { index: 0, mode: 'trim' });
  const replaced = resolveHunkReplacement(source, ops, sought.index, sought.mode);
  assert.deepStrictEqual(replaced, ['    if (ok) {', '      run(2);', '', '    }']);

  // Inconsistent leading-whitespace delta fails closed (returns null)
  const mixed = resolveHunkReplacement(['    a();', '  b();'], [{ marker: ' ', text: '  a();' }, { marker: ' ', text: '  b();' }], 0, 'trim');
  assert.strictEqual(mixed, null);
}

async function testApplyPatchAndSyntaxChecks() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-gh-tools-'));
  try {
    const jsPath = path.join(dir, 'sample.js');
    fs.writeFileSync(jsPath, 'function greet() {  \n  const a = 1;\n  return a;\n}\n', 'utf8');

    const patch = [
      '*** Begin Patch',
      `*** Update File: ${jsPath}`,
      '@@',
      ' function greet() {',
      '-  const a = 1;',
      '+  const a = 2;',
      '   return a;',
      '*** End Patch',
    ].join('\n');

    const okRes = await executeTool('apply_patch', { patch }, { cwd: dir, authorize: async () => true });
    assert.strictEqual(okRes.ok, true);
    assert.ok(okRes.content.includes('[node --check OK]'), `expected syntax check notice, got: ${okRes.content}`);
    assert.ok(fs.readFileSync(jsPath, 'utf8').includes('const a = 2;'));

    // Verify edit_file also surfaces clean syntax status (after strict read-before-edit)
    await executeTool('read_file', { path: jsPath }, { cwd: dir });
    const editRes = await executeTool('edit_file', { path: jsPath, old_text: 'const a = 2;', new_text: 'const a = 42;' }, { cwd: dir, authorize: async () => true });
    assert.strictEqual(editRes.ok, true);
    assert.ok(editRes.content.includes('[node --check OK]'), `expected edit_file syntax check OK, got: ${editRes.content}`);

    // Bad patch includes Closest match hint
    const badPatch = [
      '*** Begin Patch',
      `*** Update File: ${jsPath}`,
      '@@',
      ' function greet() {',
      '-  const totallyDifferentVarName = 999;',
      '+  const a = 3;',
      '*** End Patch',
    ].join('\n');
    const missRes = await executeTool('apply_patch', { patch: badPatch }, { cwd: dir, authorize: async () => true });
    assert.strictEqual(missRes.ok, false);
    assert.ok(missRes.content.includes('Closest match in'), `expected closest snippet hint, got: ${missRes.content}`);

    // Fast shell syntax checks via bash -n
    const shPath = path.join(dir, 'check.sh');
    const goodSh = await executeTool('write_file', { path: shPath, content: '#!/usr/bin/env bash\necho ok\n' }, { cwd: dir, authorize: async () => true });
    assert.strictEqual(goodSh.ok, true);
    assert.ok(goodSh.content.includes('[bash -n OK]'));

    const badSh = await executeTool('write_file', { path: shPath, content: '#!/usr/bin/env bash\nif [ -f x ; then\n' }, { cwd: dir, authorize: async () => true });
    assert.strictEqual(badSh.ok, true);
    assert.ok(badSh.content.includes('Auto-syntax check FAILED'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function testPageRankRepoMap() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-gh-repomap-'));
  try {
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src/core.js'), 'function coreEngine(x) { return x + 1; }\nmodule.exports = { coreEngine };\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'src/a.js'), 'const { coreEngine } = require("./core");\nfunction runA() { return coreEngine(1); }\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'src/b.js'), 'const { coreEngine } = require("./core");\nfunction runB() { return coreEngine(2); }\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'src/isolated.js'), 'function unusedHelper() { return 0; }\n', 'utf8');

    const res = rankRepoMapPageRank(dir, { focusFiles: ['src/core.js'], focusSymbols: ['coreEngine'], budgetChars: 600 });
    assert.ok(res.ranked.length === 4);
    assert.strictEqual(res.ranked[0].file, 'src/core.js');
    const coreScore = res.ranked.find((r) => r.file === 'src/core.js').score;
    const isolatedScore = res.ranked.find((r) => r.file === 'src/isolated.js').score;
    assert.ok(coreScore > isolatedScore);
    assert.ok(res.formatted.includes('coreEngine'));
    assert.ok(res.formatted.length <= 700);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function testMcpNotificationsAndPing() {
  const serverScript = [
    'const rl = require("readline").createInterface({ input: process.stdin });',
    'rl.on("line", (l) => {',
    '  if (!l.trim()) return;',
    '  const m = JSON.parse(l);',
    '  if (m.method === "initialize") {',
    '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "mock", version: "1" } } }) + "\\n");',
    '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress", params: { progress: 50, total: 100 } }) + "\\n");',
    '  } else if (m.method === "ping") {',
    '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: {} }) + "\\n");',
    '  } else if (m.method === "tools/list") {',
    '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "echo", description: "echo tool", inputSchema: { type: "object" } }] } }) + "\\n");',
    '  } else if (m.method === "tools/call") {',
    '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: m.params.arguments.msg }], isError: false } }) + "\\n");',
    '  }',
    '});',
  ].join('\n');

  const events = [];
  const client = createMcpClient({
    command: process.execPath,
    args: ['-e', serverScript],
    timeoutMs: 4000,
    onNotification: (ev) => events.push(ev),
  });

  try {
    const pingRes = await client.ping();
    assert.deepStrictEqual(pingRes, {});
    const tools = await client.listTools();
    assert.strictEqual(tools.length, 1);
    assert.strictEqual(tools[0].name, 'echo');
    const out = await client.callTool('echo', { msg: 'hello-mcp' });
    assert.strictEqual(out.content[0].text, 'hello-mcp');
    assert.strictEqual(client._notifications, 1);
    assert.deepStrictEqual(events, [{ method: 'notifications/progress', params: { progress: 50, total: 100 } }]);
  } finally {
    await client.close();
  }
}

async function runGithubPatternUnitTests() {
  await testSeekHunkSequence();
  await testApplyPatchAndSyntaxChecks();
  await testPageRankRepoMap();
  await testMcpNotificationsAndPing();
}

if (require.main === module) {
  runGithubPatternUnitTests()
    .then(() => console.log('GitHub pattern unit tests passed.'))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = { runGithubPatternUnitTests };
