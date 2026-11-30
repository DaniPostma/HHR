'use strict';

const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function runCliAndDevtoolsTests() {
  const tuiRoot = path.join(__dirname, '..', '..');

  // 1. CLI router & new inspect/catalog subcommands (`bin/hhr.js` -> `src/cli/*`)
  const binPath = path.join(tuiRoot, 'bin', 'hhr.js');
  const helpOut = execFileSync('node', [binPath, '--help'], { cwd: tuiRoot, encoding: 'utf8' });
  assert.ok(helpOut.includes('skills') && helpOut.includes('budget') && helpOut.includes('todos'));
  for (const needle of ['--crawl', '--forge', '--swarm', '--trade', '--studio', '--add-ai', 'setup-shell']) {
    assert.ok(helpOut.includes(needle), `main help output should list ${needle}`);
  }
  const helpSubcmdOut = execFileSync('node', [binPath, 'help'], { cwd: tuiRoot, encoding: 'utf8' });
  assert.strictEqual(helpSubcmdOut, helpOut, '`hhr help` should match `hhr --help` instead of booting TUI');

  const { spawnSync } = require('node:child_process');
  const unknownRes = spawnSync('node', [binPath, '--not-a-real-hhr-flag'], { cwd: tuiRoot, encoding: 'utf8' });
  assert.strictEqual(unknownRes.status, 1);
  assert.ok((unknownRes.stderr || '').includes('unknown command or option'));

  const typoRes = spawnSync('node', [binPath, 'doctr'], { cwd: tuiRoot, encoding: 'utf8' });
  assert.strictEqual(typoRes.status, 1);
  assert.ok((typoRes.stderr || '').includes('Did you mean') && typoRes.stderr.includes('hhr doctor'));

  const promptLikeRes = spawnSync('node', [binPath, 'meow'], { cwd: tuiRoot, encoding: 'utf8' });
  assert.strictEqual(promptLikeRes.status, 1);
  assert.ok((promptLikeRes.stderr || '').includes('hhr run "meow"'));

  const skillsJson = JSON.parse(execFileSync('node', [binPath, 'skills', '--json'], { cwd: tuiRoot, encoding: 'utf8' }));
  assert.strictEqual(skillsJson.ok, true);
  assert.ok(Array.isArray(skillsJson.skills) && skillsJson.skills.length >= 25);
  assert.strictEqual(skillsJson.count, skillsJson.skills.length);

  const budgetOut = execFileSync('node', [binPath, 'budget'], { cwd: tuiRoot, encoding: 'utf8' });
  assert.ok(budgetOut.includes('Files scanned:') || budgetOut.includes('Budget'));

  const licOut = execFileSync('node', [binPath, 'licenses'], { cwd: tuiRoot, encoding: 'utf8' });
  assert.ok(licOut.includes('hhr-ai') || licOut.includes('License'));

  // 2. Devtools analyzers (`src/devtools/*`)
  const devtoolsIdx = require('../../src/devtools');
  assert.strictEqual(devtoolsIdx.listDevtools().length, 12);
  assert.ok(devtoolsIdx.loadDevtool('todos'));
  assert.ok(devtoolsIdx.loadDevtool('budget'));
  assert.ok(devtoolsIdx.loadDevtool('licenses'));
  assert.ok(devtoolsIdx.loadDevtool('dead-exports'));

  const { scanWorkspaceTodos, formatTodosReport } = require('../../src/devtools/todo-tracker');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-devtools-test-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'sample.js'), '// TODO: wire caching\nconst ok = 1;\n// FIXME: edge case\nmodule.exports = { ok, unusedHelper: () => 2 };\n');
    const todos = scanWorkspaceTodos({ cwd: tmpDir });
    assert.ok(todos.items.length >= 2);
    assert.ok(formatTodosReport(todos).includes('wire caching'));

    const { analyzeWorkspaceBudget, formatBudgetReport } = require('../../src/devtools/bundle-budget');
    const budget = analyzeWorkspaceBudget({ cwd: tmpDir });
    assert.strictEqual(budget.totalFiles, 1);
    assert.ok(formatBudgetReport(budget).length > 10);

    const { findUnusedExports, formatUnusedExportsReport } = require('../../src/devtools/dead-exports');
    const dead = findUnusedExports({ cwd: tmpDir });
    assert.ok(Array.isArray(dead.unused));
    assert.ok(formatUnusedExportsReport(dead).length > 10);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 3. Gateway splits (`src/gateway/{headers,sse-parser,message-normalizer,error-messages}`)
  const gwHeaders = require('../../src/gateway/headers');
  assert.strictEqual(gwHeaders.parseRetryAfterMs({ get: (k) => (k === 'retry-after' ? '2' : null) }), 2000);
  const gwSse = require('../../src/gateway/sse-parser');
  assert.strictEqual(typeof gwSse.createSseParser, 'function');
  const gwNorm = require('../../src/gateway/message-normalizer');
  assert.deepStrictEqual(gwNorm.safeJsonParseObject('{"a":1}'), { a: 1 });
  const gwErr = require('../../src/gateway/error-messages');
  assert.ok(gwErr.requestFailureMessage(429, 'rate limit hit', 'demo-model').includes('rate limit hit'));

  // 4. Tool splits (`src/tools/{path-utils,text-clip,diff-helpers,summary,definitions,validation,tx-helpers,file-read}`)
  const clip = require('../../src/tools/text-clip');
  assert.strictEqual(clip.redactSecrets('api_key="sk-1234567890abcdef12345"').includes('sk-1234567890'), false);
  const diffHelpers = require('../../src/tools/diff-helpers');
  const added = diffHelpers.buildAddedFileDiff('const a = 1;\n', 'hello.js');
  assert.ok(added.includes('+const a = 1;'));
  const val = require('../../src/tools/validation');
  assert.ok(Array.isArray(val.FAILURE_SIGNATURES) && val.FAILURE_SIGNATURES.length > 0);
  const defs = require('../../src/tools/definitions');
  assert.ok(Array.isArray(defs) && defs.length >= 25);

  // 5. TUI & Skills splits (`src/tui/*`, `src/builtin-skills.js`)
  const grad = require('../../src/tui/color-gradient');
  assert.ok(grad.terminalCellWidth('hello') === 5);
  const pres = require('../../src/tui/tool-presentation');
  const safe = pres.safeExportFileName('my chat / topic!');
  assert.strictEqual(safe, 'my-chat-topic');
  assert.strictEqual(pres.safeExportFileName('///'), 'session');
  const skills = require('../../src/builtin-skills');
  assert.ok(skills.listBuiltinSkills().length >= 25 && Boolean(skills.getBuiltinSkill('typescript')));

  // 6. Hyper-Horizon CLI run presenter & markdown formatter
  const { formatCliAnswer } = require('../../src/cli/format-output');
  const { createInteractiveRunPresenter } = require('../../src/cli/cmd-run');
  const fakeTtyOut = { isTTY: true, write() {} };
  const fakeLines = [];
  const fakeTtyErr = { isTTY: true, write: (s) => fakeLines.push(String(s)) };
  const prevTerm = process.env.TERM;
  process.env.TERM = 'xterm-256color';
  try {
    const styledAns = formatCliAnswer('# Title\n- item `code`\n```js\nconst x = 1;\n```', fakeTtyOut);
    assert.ok(styledAns.includes('╭─') && styledAns.includes('╰─') && styledAns.includes('\x1b['), 'CLI answer should format headings, lists, and code blocks');
    assert.strictEqual(formatCliAnswer('plain', { isTTY: false }), 'plain');

    const qaPresenter = createInteractiveRunPresenter(fakeTtyErr);
    qaPresenter.onEvent({ type: 'task', status: 'start', task: 'hello', cwd: os.homedir() });
    qaPresenter.onEvent({ type: 'verify', status: 'unverified', verified: false });
    qaPresenter.onEvent({ type: 'evidence', mutations: [], checks: [], verified: false });
    qaPresenter.onEvent({ type: 'done', ok: true, durationMs: 3200 });
    qaPresenter.finish({ ok: true, durationMs: 3200, answer: 'Hello!', evidence: { mutations: [], checks: [], verified: false } });
    const joinedQa = fakeLines.join('');
    assert.ok(!joinedQa.includes('[verify]') && !joinedQa.includes('[evidence]'), 'Q&A presenter must suppress raw debug spam');
    assert.ok(joinedQa.includes('✔') && joinedQa.includes('3.2s'));
  } finally {
    if (prevTerm === undefined) delete process.env.TERM;
    else process.env.TERM = prevTerm;
  }

  return { ok: true };
}

module.exports = { runCliAndDevtoolsTests };
