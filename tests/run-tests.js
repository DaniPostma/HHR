#!/usr/bin/env node
'use strict';

const assert = require('assert');
const { execFileSync } = require('child_process');
const path = require('path');

const root = path.join(__dirname, '..');

// 1. Version check
const ver = execFileSync(process.execPath, [path.join(root, 'bin/hhr.js'), '--version'], { encoding: 'utf8' }).trim();
assert.strictEqual(ver, require(path.join(root, 'package.json')).version, 'CLI --version must match package.json');

// 2. View renderers
const { renderTaskGraph } = require('../src/view-taskgraph');
const { renderEvidence } = require('../src/view-evidence');
const { renderTimeline } = require('../src/view-timeline');
const { renderRollback, renderCompare } = require('../src/view-rollback');

assert.ok(renderTaskGraph({ request: 'test', tasks: [{ id: '1', title: 'step 1', kind: 'code', status: 'done', deps: [] }] }, 80).length > 0);
assert.ok(renderEvidence({ summary: 'ok', checks: [] }, 80).length > 0);
assert.ok(renderTimeline([{ ts: 1000, phase: 'plan', label: 'planned', status: 'done' }], 80).length > 0);
assert.ok(renderRollback([], 80).length > 0);
assert.ok(renderCompare(['a'], ['b'], 80).length > 0);

// 3. Loader components at multiple widths + NO_COLOR / HHR_ASCII
const { determinateBar, indeterminateSweep, brailleSpinner } = require('../src/ui/loader');
for (const w of [20, 40, 80]) {
  assert.ok(determinateBar(null, w, 0.42, 'updating', '2.5.1').includes('42%'));
  assert.ok(indeterminateSweep(null, w, 3).length > 0);
  assert.ok(brailleSpinner(null, 2).length > 0);
}
process.env.NO_COLOR = '1';
assert.ok(!determinateBar(null, 30, 0.5).includes('\x1b['), 'NO_COLOR must strip ANSI');
delete process.env.NO_COLOR;
process.env.HHR_ASCII = '1';
assert.ok(determinateBar(null, 30, 0.5).includes('#'), 'HHR_ASCII must use ASCII');
delete process.env.HHR_ASCII;

// 4. Frame-diff check
function diffFrames(prev, next) {
  const changes = [];
  const len = Math.max(prev.length, next.length);
  for (let i = 0; i < len; i++) {
    if (prev[i] !== next[i]) changes.push({ row: i, line: next[i] || '' });
  }
  return changes;
}
const diff = diffFrames(['line1', 'line2', 'line3'], ['line1', 'line2-updated', 'line3']);
assert.strictEqual(diff.length, 1);
assert.strictEqual(diff[0].row, 1);

// 5. Boot-order & cursor-restore check
const idx = require('../src/index');
idx.paintFirstFrame();
assert.ok(typeof idx.getFirstFrameMs() === 'number' && idx.getFirstFrameMs() >= 0);

// 6. v3.0.0 Subsystems: Compositor, LSP Mux, Bytecode VM, Diagnostics Engine, and Structural Indexer
const { CellGrid, diffGrids, renderDiffAnsi, buildDiagnosticCompositorSnapshot } = require('../src/compositor');
const g1 = new CellGrid(10, 2);
const g2 = new CellGrid(10, 2);
g2.writeRow(0, 'HHR v3');
assert.strictEqual(diffGrids(g1, g2).length, 5);
assert.ok(renderDiffAnsi(g1, g2).includes('\x1b[?2026h'));
assert.ok(buildDiagnosticCompositorSnapshot(80, 20, { noColor: true }).lines.length === 20);

const { LspMultiplexer } = require('../src/lsp-mux');
const lsp = new LspMultiplexer();
lsp.register('js', 'typescript-language-server', ['--stdio']);
assert.strictEqual(lsp.request('js', 'textDocument/hover').method, 'textDocument/hover');

const { OP, WorkflowVM } = require('../src/bytecode-vm');
const vm = new WorkflowVM({ inc: (x) => x + 1 });
const vmRes = vm.run([{ op: OP.PUSH, val: 41 }, { op: OP.CALL, name: 'inc' }, { op: OP.HALT }]);
assert.strictEqual(vmRes.stack[0], 42);

const diagnostics = require('../src/diagnostics-engine');
const quickDiag = diagnostics.runQuickHealthCheck(root);
assert.ok(quickDiag.requires.checked > 0);
assert.strictEqual(quickDiag.requires.missing.length, 0);

// 7. Structural Indexer (Phases 4 & 13)
const { extractSkeleton, indexDirectory, RepoIndex } = require('../src/indexer');
const skel = extractSkeleton(path.join(root, 'src/ansi.js'));
assert.ok(skel.symbols.some((s) => s.name === 'stripAnsi'));
assert.ok(indexDirectory(path.join(root, 'src/ui')).size >= 1);
const repoIdx = new RepoIndex(root);
repoIdx.scan(['.js']);
assert.ok(repoIdx.lookupSymbol('stripAnsi').length >= 1);

// 8. Stack-Trace Parser (Phase 42) & Adaptive Router (Phases 31-32)
const { parseStackTrace } = require('../src/bugswatter');
const frames = parseStackTrace('    at Object.<anonymous> (/app/src/index.js:42:10)');
assert.strictEqual(frames.length, 1);
assert.strictEqual(frames[0].file, '/app/src/index.js');
assert.strictEqual(frames[0].line, 42);

const { classifyTask, selectTier } = require('../src/router');
assert.strictEqual(classifyTask('fix typo in readme'), 'boilerplate');
assert.strictEqual(selectTier('fix typo', 0), 'fast');
assert.strictEqual(selectTier('fix typo', 2), 'heavy');

// 9. God-Mode (Phase 2) & Hybrid BM25 Search (Phase 74)
const { isGodMode } = require('../src/permissions');
process.env.HHR_GOD = '1';
assert.strictEqual(isGodMode(), true);
delete process.env.HHR_GOD;

const { searchBM25 } = require('../src/hybrid-search');
const hits = searchBM25([
  { id: 'a.js', text: 'function stripAnsi(s) { return s; }' },
  { id: 'b.js', text: 'const x = 1;' },
], 'stripAnsi');
assert.strictEqual(hits[0].id, 'a.js');

// 10. AST Repair & Hallucination Guillotine, Swarm Scheduler, and Episodic Brain
const astRepair = require('../src/ast-repair');
assert.strictEqual(astRepair.repairMalformedJson('{"a": 1,}').value.a, 1);
assert.strictEqual(astRepair.scanBracketsAndStrings('function f(){ return `${1+2}`; }').ok, true);
assert.strictEqual(astRepair.verifyWorkspaceAstSanity(root).ok, true);

const swarm = require('../src/swarm-scheduler');
const stressDag = swarm.generateSyntheticStressDag(24);
const sim = swarm.simulateSwarmExecution(stressDag, 4, ['t-3']);
assert.strictEqual(sim.completed, true);
assert.strictEqual(swarm.validateSwarmPlanIntegrity(stressDag).ok, true);

const brainMod = require('../src/episodic-brain');
const brain = new brainMod.EpisodicBrain(null);
brain.recordEpisode({ symptom: 'ENOENT missing manifest', fix: 'run npm run manifest', project: root });
assert.strictEqual(brain.recallEpisodes('ENOENT manifest').length, 1);
brain.blacklistFailure({ pattern: 'require("fake-pkg")', reason: 'not installed' });
assert.strictEqual(brain.checkAgainstBlacklist('const x = require("fake-pkg");').length, 1);

// 11. Standalone Zero-Flicker Prompt Box (src/ui/prompt-box.js)
const { renderPromptBox, renderCursorBlinkDelta } = require('../src/ui/prompt-box');
const pbOn = renderPromptBox({ width: 50, value: 'hello', cursor: 2, blinkOn: true, noColor: false });
const pbOff = renderPromptBox({ width: 50, value: 'hello', cursor: 2, blinkOn: false, noColor: false });
assert.strictEqual(pbOn.lines[0].includes('╭'), true);
assert.strictEqual(pbOn.lines[1].includes('\x1b[7ml\x1b[27m'), true);
assert.strictEqual(pbOff.lines[1].includes('\x1b[7m'), false);
assert.strictEqual(pbOn.lines[1].includes('│ > │'), false);
const delta = renderCursorBlinkDelta({ row1Based: 10, col1Based: 6, charAtCursor: 'l', blinkOn: true, noColor: false });
assert.strictEqual(delta, '\x1b[?2026h\x1b[10;6H\x1b[7ml\x1b[27m\x1b[?2026l');

// 12. Standalone Scrollable High-Density Telemetry Sidebar (src/ui/sidebar.js)
const { renderSidebar: renderUiSidebar } = require('../src/ui/sidebar');
const { stripAnsi, visibleWidth } = require('../src/ansi');
const sbLines = renderUiSidebar(36, {
  height: 14,
  scrollOffset: 4,
  hhrVersion: '3.0.0',
  sessionTitle: 'Fix layout',
  model: 'kilo-auto/free',
  provider: 'Kilo Code',
  usage: { inputTokens: 2000, outputTokens: 1500, cacheReadTokens: 1000, cacheWriteTokens: 200, contextLimit: 128000 },
  git: { isRepo: true, branch: 'main', dirty: true, totalChanged: 3 },
  cwd: root,
});
assert.strictEqual(sbLines.length, 14);
assert.ok(sbLines.maxScroll > 0 && sbLines.contentHeight > 14);
assert.strictEqual(sbLines.scrollOffset, 4);
for (const line of sbLines) {
  assert.strictEqual(visibleWidth(line), 36);
  assert.strictEqual(stripAnsi(line).includes('◂'), false);
}
assert.ok(stripAnsi(sbLines[0]).startsWith('╭') && stripAnsi(sbLines[0]).endsWith('╮'));
assert.ok(stripAnsi(sbLines[sbLines.length - 1]).startsWith('╰') && stripAnsi(sbLines[sbLines.length - 1]).endsWith('╯'));
const sbFull = renderUiSidebar(36, {
  hhrVersion: ver,
  sessionTitle: 'Fix layout',
  model: 'kilo-auto/free',
  usage: { inputTokens: 2000, outputTokens: 1500, cacheReadTokens: 1000, contextLimit: 128000 },
  git: { isRepo: true, branch: 'main', dirty: true, totalChanged: 3 },
  cwd: root,
}).lines.map(stripAnsi).join('\n');
assert.ok(sbFull.includes('TOKENS & CACHE') && sbFull.includes('WORKSPACE & SYSTEM') && sbFull.includes(`v${ver}`));
assert.strictEqual(sbFull.includes('📁'), false);

// 13. Prompt Box Mode Badge, Token Counter, and Slash Popup
const { renderSlashPopup } = require('../src/ui/prompt-box');
const pbMode = renderPromptBox({ width: 60, value: 'hello world', cursor: 2, mode: 'plan', noColor: false });
assert.ok(stripAnsi(pbMode.lines[0]).includes('⏸ plan'));
assert.ok(stripAnsi(pbMode.lines[pbMode.lines.length - 2]).includes('3 tok'));
const slashLines = renderSlashPopup({
  width: 60,
  query: '/mod',
  commands: [['/model', 'Switch model'], ['/help', 'Show help']],
  selection: 0,
});
assert.ok(slashLines.length === 3 && stripAnsi(slashLines[1]).includes('/model'));

// 14. Standalone Session Tab Bar (src/ui/tabs.js) + Close Hit-Testing & Ctrl+W/Ctrl+T
const { renderTabBar, hitTestTabBar } = require('../src/ui/tabs');
const { Tabs } = require('../src/tabs');
const tabBar = renderTabBar(80, {
  sessions: [{ id: 's1', title: 'New session' }, { id: 's2', title: 'New session 2' }],
  activeId: 's2',
});
const tabPlain = stripAnsi(tabBar.lines[0]);
assert.strictEqual(tabPlain.includes('×>'), false);
assert.ok(tabPlain.includes('│') && tabBar.lines[0].includes('\x1b[48;5;237m'));
assert.ok(tabBar.hitRegions.some((r) => r.action === 'switch' && r.id === 's1'));
// verify exact × column hit on "New session 2 ×" closes tab s2 instead of switching
const closeCell = tabPlain.lastIndexOf('×') + 1;
const closeHit = hitTestTabBar(tabBar.hitRegions, closeCell);
assert.ok(closeHit && closeHit.action === 'close' && closeHit.id === 's2');
const tabsInst = new Tabs();
const t1 = tabsInst.newSession('New session');
const t2 = tabsInst.newSession('New session 2');
const renderedTabs = tabsInst.render(80);
const t2CloseX = stripAnsi(renderedTabs[0]).lastIndexOf('×') + 1;
const hitForT2 = tabsInst.regionAt(t2CloseX);
assert.strictEqual(hitForT2.action, 'close');
assert.strictEqual(hitForT2.id, t2);
tabsInst.closeSession(hitForT2.id);
assert.strictEqual(tabsInst.sessions.length, 1);
assert.strictEqual(tabsInst.activeId, t1);

// 15. Rich Transcript: Thinking Rail, Syntax-Highlighted Code Fence, and Red/Green Scrollable Diff Card
const { renderThinkingBlock, renderRichMarkdownLines, renderDiffCard } = require('../src/ui/transcript');
const thCol = renderThinkingBlock({ thinking: 'step 1\nstep 2', expanded: false, durationMs: 1200, width: 70 });
assert.strictEqual(thCol.length, 1);
assert.ok(stripAnsi(thCol[0]).includes('1.2s') && stripAnsi(thCol[0]).includes('Ctrl+T'));
const thExp = renderThinkingBlock({ thinking: 'step 1\nstep 2', expanded: true, durationMs: 1200, width: 70 });
assert.ok(thExp.length >= 3 && stripAnsi(thExp[1]).startsWith('│'));
const mdOut = renderRichMarkdownLines('```js\nconst x = 42;\n```', 60);
assert.ok(stripAnsi(mdOut[0]).includes('╭─ js') && mdOut[1].includes('\x1b[38;5;141mconst\x1b[39m'));
const diffOut = renderDiffCard({
  title: 'src/app.js',
  diffLines: ['-old line', '+new line', ' ctx1', ' ctx2', ' ctx3'],
  width: 60,
  collapsed: false,
  scrollOffset: 0,
  maxVisibleRows: 3,
});
assert.strictEqual(diffOut.maxScroll, 2);
assert.ok(diffOut.lines.some((l) => l.includes('\x1b[48;5;52m') && l.includes('\x1b[38;5;203m')));
assert.ok(diffOut.lines.some((l) => l.includes('\x1b[48;5;22m') && l.includes('\x1b[38;5;114m')));

// 16. 5-Line Frameless Inline Red/Green Diff Preview (Line 1 Accurate, Zero Box Pipes, Balanced Large Diff, Bash Safe)
const previewCard = renderDiffCard({
  title: 'demo.js',
  diffLines: [
    '--- a/demo.js',
    '+++ b/demo.js',
    '@@ -1,2 +1,8 @@',
    '-const a = 1;',
    '+const a = 2;',
    '+const b = 3;',
    '+const c = 4;',
    '+const d = 5;',
    '+const e = 6;',
    '+const f = 7;',
  ],
  width: 72,
  collapsed: true,
});
const previewPlain = previewCard.lines.map(stripAnsi).join('\n');
assert.strictEqual(previewCard.lines.length, 6); // 5 diff rows + "+2 more lines" footer (frameless)
assert.ok(!previewPlain.includes('╭') && !previewPlain.includes('│'));
assert.ok(stripAnsi(previewCard.lines[0]).startsWith('   1 -'));
assert.ok(stripAnsi(previewCard.lines[1]).startsWith('   1 +'));
assert.ok(previewPlain.includes('+2 more lines (click to expand & scroll)'));
assert.ok(previewCard.lines.some((l) => l.includes('\x1b[48;5;52m') && l.includes('\x1b[38;5;141mconst\x1b[39m')));
assert.ok(previewCard.lines.some((l) => l.includes('\x1b[48;5;22m') && l.includes('\x1b[38;5;141mconst\x1b[39m')));

// 16b. Balanced 5-Line Preview on 800 deletions + 10 additions
const bigDel = Array.from({ length: 800 }, (_, i) => `-const old${i} = ${i};`);
const bigAdd = Array.from({ length: 10 }, (_, i) => `+const next${i} = ${i};`);
const balanced = renderDiffCard({ title: 'big.js', diffLines: [...bigDel, ...bigAdd], width: 72, collapsed: true });
const balPlain = balanced.lines.map(stripAnsi).join('\n');
assert.strictEqual(balanced.lines.length, 6); // 2 del + divider + 2 add + footer
assert.ok(balPlain.includes('-798 more removed lines'));
assert.ok(balPlain.includes('old0') && balPlain.includes('next0'));
assert.ok(balanced.lines.some((l) => l.includes('\x1b[48;5;52m')) && balanced.lines.some((l) => l.includes('\x1b[48;5;22m')));

const { Chat } = require('../src/chat');
const diffChat = new Chat();
diffChat.add({
  role: 'tool',
  toolName: 'write_file',
  label: 'Write(demo.js)',
  status: 'success',
  collapsed: true,
  diffLines: ['--- /dev/null', '+++ b/demo.js', '@@ -0,0 +1,3 @@', '+const x = 1;', '+const y = 2;', '+const z = 3;'],
});
const diffFrame = diffChat.render(70, { rows: 20, streaming: false }).map(stripAnsi).join('\n');
assert.ok(diffFrame.includes('const x = 1;') && diffFrame.includes('   1 +'));

// 16c. Bash/run_command stdout with Markdown bullets is NEVER parsed or first-char stripped as a diff
const bashChat = new Chat();
bashChat.add({
  role: 'tool',
  toolName: 'run_command',
  label: 'Bash(cat test.md)',
  text: '$ cat test.md',
  output: 'This is a test file.\nhello world\n- item one\n- item two',
  summary: 'Command completed · exit code 0',
  status: 'success',
  collapsed: false,
});
const bashRendered = bashChat.render(70, { rows: 20, streaming: false });
const bashLines = bashRendered.map(stripAnsi);
const bashPlain = bashLines.join('\n');
assert.ok(bashPlain.includes('This is a test file.') && bashPlain.includes('hello world'));
assert.ok(!bashLines.some((l) => /^\s*his is a test file\./.test(l) || /^\s*\d+\s/.test(l)));
assert.ok(!bashRendered.some((l) => l.includes('\x1b[48;5;52m')));

// 17. Quiet Permission Gate, Auto Tab Title, Head-Clipped Bash Title, Full-Width Diff Bars, Workflow Cap
const { isStrictApprovalRequired, autoSessionTitle, toolCardTitle } = require('../src/app');
assert.strictEqual(isStrictApprovalRequired({ name: 'write_file', args: { path: 'demo.js' } }, '/repo'), false);
assert.strictEqual(isStrictApprovalRequired({ name: 'write_file', args: { path: '/etc/hosts' } }, '/repo'), true);
assert.strictEqual(isStrictApprovalRequired({ name: 'run_command', args: { command: 'cat test.md && wc -l test.md' } }, '/repo'), false);
assert.strictEqual(isStrictApprovalRequired({ name: 'run_command', args: { command: 'rm -rf /tmp/foo' } }, '/repo'), true);
assert.strictEqual(isStrictApprovalRequired({ name: 'run_command', args: { command: 'git reset --hard HEAD~1' } }, '/repo'), true);
assert.strictEqual(autoSessionTitle('make a test.md file with 1000 lines of random words'), 'make a test.md file wit…');
const bashTitle = toolCardTitle({ name: 'run_command', args: { command: 'node --check demo.js && echo OK && npm test --verbose' } });
assert.ok(bashTitle.startsWith('Bash(node --check demo.js') && bashTitle.endsWith('…)'));
assert.strictEqual(visibleWidth(previewCard.lines[0]), 72);

const liveSide = renderUiSidebar(40, {
  height: 36,
  modifiedFiles: ['src/app.js', 'test.md'],
  lastToolName: 'Write(test.md)',
  lastToolLatencyMs: 14,
  ttftMs: 245,
  workflow: {
    steps: [
      { title: 'step one', status: 'done' },
      { title: 'step two', status: 'active' },
      { title: 'step three omitted', status: 'pending' },
    ],
  },
}).lines.map(stripAnsi).join('\n');
assert.ok(liveSide.includes('2 file(s)') && liveSide.includes('test.md'));
assert.ok(liveSide.includes('Write(test.md) · 14ms') && liveSide.includes('TTFT 245ms'));
assert.ok(liveSide.includes('step one') && liveSide.includes('step two') && !liveSide.includes('step three omitted'));

const ctxSide = renderUiSidebar(40, {
  height: 36,
  usage: { inputTokens: 230700, outputTokens: 3100, contextTokens: 12000, contextLimit: 128000 },
}).lines.map(stripAnsi).join('\n');
assert.ok(ctxSide.includes('230.7k / 3.1k') && ctxSide.includes('9% · 12k/128k'));

// 18. @file Fuzzy File Picker, Floating /model Quick-Switcher, and /rewind Checkpoints
const { extractAtToken, filterAtFiles, renderFilePicker } = require('../src/ui/file-picker');
const atTok = extractAtToken('inspect @src/app');
assert.deepStrictEqual(atTok, { token: '@src/app', needle: 'src/app', start: 8, end: 16 });
const atHits = filterAtFiles('sidebar', root, 6);
assert.ok(atHits.length >= 1 && atHits.some((f) => f.path.includes('sidebar.js')));
const fpOut = renderFilePicker({ width: 56, needle: 'sidebar', items: atHits, selection: 0 });
assert.ok(fpOut.hitRegions.length === atHits.length && stripAnsi(fpOut.lines[0]).includes('FILES'));

const { renderModelPickerOverlay } = require('../src/ui/model-picker');
const mpOut = renderModelPickerOverlay(90, 28, {
  query: 'free',
  choices: [
    { id: 'kilo-auto/free', provider: 'kilocode', free: true },
    { id: 'gpt-4o', provider: 'openai', free: false },
  ],
  selectedId: 'kilo-auto/free',
  selection: 0,
  provider: 'kilocode',
});
const mpPlain = mpOut.lines.map(stripAnsi).join('\n');
assert.ok(mpPlain.includes('kilo-auto/free') && mpPlain.includes('FREE') && mpOut.regions.length === 2);

const fs = require('fs');
const os = require('os');
const { createCheckpointStore, renderRewindPickerOverlay } = require('../src/ui/rewind-picker');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-rewind-'));
const existingFile = path.join(tmpDir, 'note.txt');
const createdFile = path.join(tmpDir, 'new.txt');
fs.writeFileSync(existingFile, 'before', 'utf8');
const cpStore = createCheckpointStore(10);
cpStore.beginTurn('edit note and create new');
cpStore.snapshotAction({ name: 'edit_file', args: { path: 'note.txt' } }, tmpDir);
cpStore.snapshotAction({ name: 'write_file', args: { path: 'new.txt' } }, tmpDir);
fs.writeFileSync(existingFile, 'after', 'utf8');
fs.writeFileSync(createdFile, 'created', 'utf8');
const rwOverlay = renderRewindPickerOverlay(90, 28, { checkpoints: cpStore.list(), selection: 0 });
assert.ok(rwOverlay.lines.map(stripAnsi).join('\n').includes('edit note') && rwOverlay.regions.length === 1);
const rwRes = cpStore.restore(cpStore.list()[0].id, tmpDir);
assert.strictEqual(rwRes.ok, true);
assert.strictEqual(fs.readFileSync(existingFile, 'utf8'), 'before');
assert.strictEqual(fs.existsSync(createdFile), false);
fs.rmSync(tmpDir, { recursive: true, force: true });

// 19. Interactive /git Overlay, Persistent History Search, Export Diffs, and CLI Self-Updater
const { probeGitChanges, renderGitOverlay } = require('../src/ui/git-overlay');
const gitProbe = probeGitChanges(root);
assert.strictEqual(gitProbe.isRepo, true);
const gitView = renderGitOverlay(90, 26, {
  isRepo: true,
  branch: 'master',
  items: [{ path: 'src/app.js', staged: true, unstaged: false, untracked: false }],
  diffLines: ['-const a = 1;', '+const a = 2;'],
  selection: 0,
  mode: 'files',
});
assert.ok(gitView.lines.map(stripAnsi).join('\n').includes('staged') && gitView.regions.length === 1);

const { appendPromptHistory, filterPromptHistory, renderHistoryOverlay } = require('../src/ui/history-overlay');
const histDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-hist-'));
const histFile = path.join(histDir, 'history.json');
appendPromptHistory('fix diff card in transcript.js', histFile);
appendPromptHistory('run npm test', histFile);
const histMatches = filterPromptHistory('diff', [], histFile);
assert.strictEqual(histMatches[0], 'fix diff card in transcript.js');
const histUi = renderHistoryOverlay(80, 24, { query: 'diff', matches: histMatches, selection: 0 });
assert.ok(histUi.lines.map(stripAnsi).join('\n').includes('fix diff card') && histUi.regions.length === 1);
fs.rmSync(histDir, { recursive: true, force: true });

const { exportSession } = require('../src/exporter');
const mdExport = exportSession({
  id: 's1',
  title: 'Export test',
  messages: [{ role: 'tool', label: 'Update(demo.js)', status: 'success', diffLines: ['-old', '+new'] }],
}, 'md');
assert.ok(mdExport.includes('```diff') && mdExport.includes('+new'));

const { diffManifest, pruneStaleFiles, verifyStagedFiles, resolveSourceRepo, runCliUpdate } = require('../src/updater');
assert.strictEqual(resolveSourceRepo('').mode, 'remote');
const mDiff = diffManifest({ 'src/a.js': '1', 'src/old.js': '2' }, { 'src/a.js': '9', 'src/new.js': '3' });
assert.deepStrictEqual(mDiff.added, ['src/new.js']);
assert.deepStrictEqual(mDiff.updated, ['src/a.js']);
assert.deepStrictEqual(mDiff.removed, ['src/old.js']);

const pruneDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-prune-'));
fs.mkdirSync(path.join(pruneDir, 'src'), { recursive: true });
fs.mkdirSync(path.join(pruneDir, 'bin'), { recursive: true });
fs.writeFileSync(path.join(pruneDir, 'src', 'keep.js'), 'const x = 1;\n');
fs.writeFileSync(path.join(pruneDir, 'src', 'stale.js'), 'const y = 2;\n');
const prunedList = pruneStaleFiles(pruneDir, ['src/keep.js']);
assert.deepStrictEqual(prunedList, ['src/stale.js']);
const verifyPrunePromise = verifyStagedFiles(pruneDir, ['src/keep.js']).then(() => {
  fs.rmSync(pruneDir, { recursive: true, force: true });
});

const cliHelp = execFileSync(process.execPath, [path.join(root, 'bin/hhr.js'), '--help'], { encoding: 'utf8' });
assert.ok(cliHelp.includes('--update') && cliHelp.includes('--check-update'));
const cliCheck = execFileSync(process.execPath, [path.join(root, 'bin/hhr.js'), '--check-update'], {
  encoding: 'utf8',
  env: { ...process.env, HHR_REPO_DIR: root },
});
assert.match(cliCheck, /^hhr v\d+\.\d+\.\d+/m);

// 20. Animated Warm Gold/Amber Frosted-Backdrop Update Modal (src/ui/update-modal.js)
const { createParticleField, renderUpdateModalOverlay } = require('../src/ui/update-modal');
const particles0 = createParticleField(12);
const bgMock = Array.from({ length: 24 }, (_, i) => `transcript line ${i}`);
const umIdle = renderUpdateModalOverlay(84, 24, bgMock, {
  currentVersion: '3.0.0',
  nextVersion: '3.1.0',
  commitHash: 'c352552',
  delta: { added: ['src/ui/update-modal.js'], updated: ['src/app.js'], removed: [] },
  selection: 0,
  particles: particles0,
});
const umPlain = umIdle.lines.map(stripAnsi).join('\n');
assert.ok(umPlain.includes('UPDATE AVAILABLE') && umPlain.includes('v3.0.0') && umPlain.includes('3.1.0'));
assert.ok(umPlain.includes('Update Now & Relaunch') && umPlain.includes('Later (Esc)'));
assert.strictEqual(umIdle.regions.length, 2);
assert.strictEqual(umIdle.frameRows.length, 24);
assert.ok(umIdle.frameRows.some((r) => r.includes('\x1b[38;2;')));

const umBusy = renderUpdateModalOverlay(84, 24, bgMock, {
  currentVersion: '3.0.0',
  nextVersion: '3.1.0',
  updating: true,
  progressPct: 65,
  progressLabel: '[3/4] Syncing files atomically…',
  particles: umIdle.particles,
});
assert.ok(umBusy.lines.map(stripAnsi).join('\n').includes('65%'));

// 21. task_state Loop Circuit Breaker (unchanged all-done + consecutive duplicate calls)
const { executeTool } = require('../src/tools');
(async () => {
  await executeTool('task_state', { op: 'set', tasks: [{ id: 't1', title: 'Write file', status: 'active' }] });
  const doneOnce = await executeTool('task_state', { op: 'update', tasks: [{ id: 't1', status: 'done', evidence: 'ok' }] });
  assert.strictEqual(Boolean(doneOnce.stopTurn), false);
  const loopCall = await executeTool('task_state', { op: 'update', tasks: [{ id: 't1', status: 'done', evidence: 'ok' }] });
  assert.strictEqual(loopCall.stopTurn, true);
  assert.ok(loopCall.content.startsWith('STOP:'));

  // 22. Remote HTTP website update + sha256 verification (default remote mode)
  const http = require('http');
  const crypto = require('crypto');
  const pkgBody = Buffer.from('{"name":"hhr-ai","version":"3.1.0"}\n');
  const binBody = Buffer.from('#!/usr/bin/env node\nif (process.argv.includes("--help")) process.exit(0);\n');
  const srcBody = Buffer.from('"use strict";\nmodule.exports = { ok: true };\n');
  const remoteFiles = {
    'package.json': pkgBody,
    'bin/hhr.js': binBody,
    'src/app.js': srcBody,
  };
  const remoteManifest = {
    version: '3.1.0',
    files: Object.fromEntries(Object.entries(remoteFiles).map(([k, v]) => [k, crypto.createHash('sha256').update(v).digest('hex')])),
  };
  const srv = http.createServer((req, res) => {
    const clean = req.url.split('?')[0].replace(/^\/+/, '');
    if (clean === 'manifest.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(remoteManifest));
      return;
    }
    if (remoteFiles[clean]) {
      res.writeHead(200);
      res.end(remoteFiles[clean]);
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const prevBase = process.env.HHR_INSTALL_BASE_URL;
  const updInst = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-remote-lib-'));
  const updBin = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-remote-bin-'));
  const pctTicks = [];
  try {
    process.env.HHR_INSTALL_BASE_URL = `http://127.0.0.1:${srv.address().port}`;
    const updRes = await runCliUpdate({
      installDir: updInst,
      binDir: updBin,
      quiet: true,
      onProgress: ({ pct }) => pctTicks.push(pct),
    });
    assert.strictEqual(updRes.ok, true);
    assert.strictEqual(updRes.version, '3.1.0');
    for (let p = 1; p <= 100; p += 1) assert.ok(pctTicks.includes(p), `missing ${p}% tick`);
    assert.ok(fs.existsSync(path.join(updInst, 'src/app.js')) && fs.existsSync(path.join(updBin, 'hhr')));
    // zero-diff suppression check: identical install must never report updateAvailable
    const sameCheck = await runCliUpdate({ checkOnly: true, installDir: updInst, binDir: updBin, quiet: true });
    assert.strictEqual(sameCheck.upToDate, true);
    assert.strictEqual(sameCheck.updateAvailable, false);
    const { prepareTtyForRelaunch } = require('../src/app');
    assert.strictEqual(typeof prepareTtyForRelaunch, 'function');
    prepareTtyForRelaunch(); // safe no-op outside active TTY
  } finally {
    if (prevBase === undefined) delete process.env.HHR_INSTALL_BASE_URL;
    else process.env.HHR_INSTALL_BASE_URL = prevBase;
    srv.close();
    fs.rmSync(updInst, { recursive: true, force: true });
    fs.rmSync(updBin, { recursive: true, force: true });
  }
  await verifyPrunePromise;

  // Verify DECSET 2004 bracketed paste is enabled/restored in app.js and large pastes never spam submits.
  const appSource = fs.readFileSync(path.join(__dirname, '..', 'src/app.js'), 'utf8');
  assert.ok(appSource.includes('\\x1b[?2004h'), 'enterTerminalMode must enable DECSET 2004 bracketed paste');
  assert.ok(appSource.includes('\\x1b[?2004l'), 'restoreTerminal must disable DECSET 2004 bracketed paste');
  {
    const { PassThrough } = require('stream');
    const pt = new PassThrough();
    pt.setRawMode = () => {};
    const origStdinDesc = Object.getOwnPropertyDescriptor(process, 'stdin');
    Object.defineProperty(process, 'stdin', { value: pt, configurable: true });
    const { Input } = require('../src/input');
    const inp = new Input();
    const submits = [];
    inp.onSubmit((line) => submits.push(line));
    const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));
    try {
      const big400 = Array.from({ length: 400 }, (_, i) => `\tline ${i + 1} payload`).join('\r\n');
      const wrapped = `\x1b[200~${big400}\x1b[201~`;
      for (let i = 0; i < wrapped.length; i += 256) pt.write(wrapped.slice(i, i + 256));
      await waitMs(20);
      assert.strictEqual(submits.length, 0);
      assert.strictEqual(inp.value.split('\n').length, 400);
      assert.ok(inp.value.startsWith('  line 1 payload'));
      pt.write('\r');
      await waitMs(45);
      assert.strictEqual(submits.length, 1);
      assert.strictEqual(submits[0].split('\n').length, 400);

      submits.length = 0;
      inp.clear();
      const raw400 = Array.from({ length: 400 }, (_, i) => `raw line ${i + 1}`).join('\n');
      const mid = Math.floor(raw400.length / 2);
      pt.write(raw400.slice(0, mid));
      await waitMs(8);
      pt.write(raw400.slice(mid));
      await waitMs(50);
      assert.strictEqual(submits.length, 0, 'unbracketed multi-line paste burst must coalesce instead of spamming submits');
      assert.strictEqual(inp.value.split('\n').length, 400);
      pt.write('\r');
      await waitMs(45);
      assert.strictEqual(submits.length, 1);
      assert.strictEqual(submits[0].split('\n').length, 400);
    } finally {
      inp.close();
      if (origStdinDesc) Object.defineProperty(process, 'stdin', origStdinDesc);
    }
  }

  // Workflow UX & engine upgrades: presets, progress tracking, windowed sidebar & /workflow view
  const workflowView = require('../src/ui/workflow-view');
  const paletteMod = require('../src/palette');
  assert.ok(paletteMod.COMMANDS.some(([cmd]) => cmd === '/workflow'), '/workflow must appear in palette');
  assert.strictEqual(workflowView.findPreset('fix').id, 'bugfix');
  assert.strictEqual(workflowView.findPreset('audit').id, 'review');
  const builtWf = workflowView.buildPresetWorkflow('bugfix', 'fix login crash');
  assert.strictEqual(builtWf.steps.length, 4);
  assert.ok(builtWf.prompt.includes('fix login crash'));
  const sampleWf = {
    id: 'wf_test',
    title: 'Upgrade workflow engine',
    status: 'active',
    steps: [
      { id: 's1', title: 'Step one search', toolHint: 'search_files', status: 'done' },
      { id: 's2', title: 'Step two read', toolHint: 'read_file', status: 'done' },
      { id: 's3', title: 'Step three active edit', toolHint: 'edit_file', status: 'active', note: 'Editing app.js' },
      { id: 's4', title: 'Step four verify', toolHint: 'run_command', status: 'pending' },
    ],
  };
  const wfProg = workflowView.computeWorkflowProgress(sampleWf);
  assert.strictEqual(wfProg.done, 2);
  assert.strictEqual(wfProg.active, 1);
  assert.strictEqual(wfProg.pct, 50);
  assert.strictEqual(wfProg.currentIndex, 2);
  const contPrompt = workflowView.buildContinuationPrompt(sampleWf);
  assert.ok(contPrompt.includes('Step three active edit') && !contPrompt.includes('Step one search (active)'));
  const wfEmptyRows = workflowView.renderWorkflowView({ workflows: [], width: 80, height: 22 });
  assert.strictEqual(wfEmptyRows.regions.filter((r) => r.kind === 'preset').length, 12);
  const wfRows = workflowView.renderWorkflowView({ workflows: [sampleWf], activeIndex: 0, stepSelection: 2, width: 84, height: 24 });
  const wfPlain = wfRows.map((l) => stripAnsi(l)).join('\n');
  assert.ok(wfPlain.includes('50%') && wfPlain.includes('Editing app.js'));
  assert.ok(wfRows.regions.some((r) => r.kind === 'step' && r.index === 2));
  assert.ok(wfRows.regions.some((r) => r.kind === 'action' && r.action === 'continue'));

  // Sidebar workflow windowing must show active later steps (not stuck on steps 1..2)
  const wfSidebar = renderUiSidebar(30, {
    height: 36,
    workflow: sampleWf,
    hhrVersion: '3.5.4',
  });
  const wfSidebarPlain = wfSidebar.map((l) => stripAnsi(l)).join('\n');
  assert.ok(wfSidebarPlain.includes('2/4 (50%)'), 'sidebar workflow should show live count & pct');
  assert.ok(wfSidebarPlain.includes('Step three active'), 'sidebar workflow must window onto active step');
  assert.ok(wfSidebar.workflowViewportRange && wfSidebar.workflowViewportRange.start >= 1);

  // Heavyweight subsystem verification: lsp-mux framing & offline analysis, bytecode-vm compiler/optimizer, hybrid-search fuzzy/BM25F
  const lspMod = require('../src/lsp-mux');
  const framer = new lspMod.JsonRpcStreamFramer();
  const enc1 = framer.encode({ jsonrpc: '2.0', id: 1, result: { ok: true } });
  const splitA = enc1.slice(0, 14);
  const splitB = enc1.slice(14);
  const fA = framer.push(splitA);
  const fB = framer.push(splitB);
  assert.strictEqual(fA.messages.length, 0);
  assert.strictEqual(fB.messages[0].id, 1);
  const lspMux = new lspMod.LspMultiplexer({ workspaceRoot: root });
  const buf = lspMux.openDocument(path.join(root, 'src/fake_broken.js'), 'function demoHelper(x) {\n  return (x + 1;\n}');
  assert.ok(buf.diagnostics.some((d) => d.code === 'mismatched-bracket' || d.code === 'unclosed-bracket'));
  const hoverRes = await lspMux.hover(path.join(root, 'src/fake_broken.js'), 0, 11);
  assert.ok(hoverRes.result && String(hoverRes.result.contents).includes('demoHelper'));
  lspMux.closeDocument(path.join(root, 'src/fake_broken.js'));

  const vmMod = require('../src/bytecode-vm');
  assert.strictEqual(vmMod.runVmSelfCheck().ok, true);
  const compiledPlan = vmMod.compileAndVerifyWorkflow({
    summary: 'Test pipeline',
    steps: [
      { id: 's1', title: 'Read config', toolHint: 'read_file' },
      { id: 's2', title: 'Edit code', toolHint: 'edit_file' },
    ],
  });
  assert.strictEqual(compiledPlan.verification.ok, true);
  assert.ok(compiledPlan.cfgBlocks.length >= 2 && compiledPlan.listing.length >= 6);
  const dslProg = vmMod.compilePipelineDsl('step scan search_files | step fix edit_file ?rollback');
  assert.strictEqual(vmMod.verifyBytecode(dslProg).ok, true);

  const hybridMod = require('../src/hybrid-search');
  assert.strictEqual(hybridMod.runHybridSearchSelfCheck().ok, true);
  const wsSearch = new hybridMod.WorkspaceHybridSearcher(path.join(root, 'src'), { maxFiles: 120 });
  const wsHits = wsSearch.search('LspMultiplexer');
  assert.ok(wsHits.length > 0 && wsHits.some((h) => h.path.includes('lsp-mux.js')));

  // Batch 2 subsystems: shortcuts chords/CSI-u, ui/loader lanes/gauges, attach ranges/redaction, autosel calibration/budgets
  const shortcutsMod = require('../src/shortcuts');
  assert.strictEqual(shortcutsMod.runShortcutsSelfCheck().ok, true);
  const loaderMod = require('../src/ui/loader');
  assert.strictEqual(loaderMod.runLoaderSelfCheck().ok, true);
  const attachMod = require('../src/attach');
  assert.strictEqual(attachMod.runAttachSelfCheck().ok, true);
  const autoselMod = require('../src/autosel');
  assert.strictEqual(autoselMod.runAutoselSelfCheck().ok, true);

  // Batch 3 v3.2.0 modular unit suites: workflows, devtools, extra commands, subsystem contracts
  const { runWorkflowUnitTests } = require('./unit/workflows.test');
  const { runDevtoolsUnitTests } = require('./unit/devtools.test');
  const { runCommandsUnitTests } = require('./unit/commands.test');
  const { runSubsystemUnitTests } = require('./unit/subsystems.test');
  await runWorkflowUnitTests();
  await runDevtoolsUnitTests();
  await runCommandsUnitTests();
  await runSubsystemUnitTests();

  // Batch 4 v3.2.0 wave 2 suites: DAG wave scheduler, gates, 5 new dev tools, 8 commands, UI panels
  const { runWorkflowSchedulerUnitTests } = require('./unit/workflow-scheduler.test');
  const { runDevtoolsWave2Tests } = require('./unit/devtools-wave2.test');
  const { runCommandsWave2Tests } = require('./unit/commands-wave2.test');
  const { runUiPanelsUnitTests } = require('./unit/ui-panels.test');
  await runWorkflowSchedulerUnitTests();
  await runDevtoolsWave2Tests();
  await runCommandsWave2Tests();
  await runUiPanelsUnitTests();

  // Batch 5 v3.2.0 Hyper-Horizon reasoning, smart context packer, code smells, check watcher, sidebar telemetry
  const { runReasoningUnitTests } = require('./unit/reasoning.test');
  await runReasoningUnitTests();

  // Batch 6 v3.2.0 Wave 3: call graph, security scanner, tree-of-thought, macros, release checklist, widgets, microbench
  const { runSecurityAndAstTests } = require('./unit/security-and-ast.test');
  const { runReasoningTotTests } = require('./unit/reasoning-tot.test');
  const { runMacrosAndReleaseTests } = require('./unit/macros-and-release.test');
  const { runWidgetsAndBenchTests } = require('./unit/widgets-and-bench.test');
  await runSecurityAndAstTests();
  await runReasoningTotTests();
  await runMacrosAndReleaseTests();
  await runWidgetsAndBenchTests();

  // Batch 7 v3.2.0 HHR --gui bridge & Tkinter GUI selftest + HHR --hack C++ GUI workbench + websearch
  const { runGuiBridgeTests } = require('./unit/gui-bridge.test');
  await runGuiBridgeTests();
  const { runHackWorkbenchTests } = require('./unit/hack-workbench.test');
  await runHackWorkbenchTests();
  const { runWebsearchUnitTests } = require('./unit/websearch.test');
  await runWebsearchUnitTests();
  const { runCliAndDevtoolsTests } = require('./unit/cli-and-devtools.test');
  await runCliAndDevtoolsTests();
  const { runModalFocusTests } = require('./unit/modal-focus.test');
  await runModalFocusTests();
  const { runSetupShellUnitTests } = require('./unit/setup-shell.test');
  await runSetupShellUnitTests();

  // package.json exports validity check
  const pkgData = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.strictEqual(pkgData.name, 'hhr-ai');
  assert.ok(pkgData.exports && pkgData.exports['./lsp-mux'] && pkgData.scripts && pkgData.scripts.verify);

  console.log('All TUI tests passed.');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
