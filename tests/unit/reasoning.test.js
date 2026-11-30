'use strict';

const assert = require('node:assert');
const path = require('node:path');

const hh = require('../../src/reasoning/hyper-horizon');
const packer = require('../../src/reasoning/context-packer');
const codeSmells = require('../../src/devtools/code-smells');
const watcher = require('../../src/devtools/test-watcher');
const gateway = require('../../src/gateway');
const settings = require('../../src/settings');
const contracts = require('../../src/tool-contracts');
const tools = require('../../src/tools');
const agent = require('../../src/agent');
const extra = require('../../src/commands/extra-commands');
const palette = require('../../src/palette');
const { renderSidebar } = require('../../src/ui/sidebar');
const { stripAnsi } = require('../../src/ansi');

async function runReasoningUnitTests() {
  const tuiRoot = path.join(__dirname, '..', '..');

  // 1. Thinking tiers & normalization
  assert.strictEqual(settings.DEFAULTS.thinkingLevel, 'hyper');
  assert.deepStrictEqual(hh.VALID_THINKING_LEVELS, ['fast', 'balanced', 'deep', 'hyper']);
  assert.strictEqual(hh.normalizeThinkingLevel('ultra'), 'hyper');
  assert.strictEqual(hh.normalizeThinkingLevel('thorough'), 'deep');
  assert.strictEqual(hh.normalizeThinkingLevel('quick'), 'fast');

  const hyperSpec = hh.getThinkingSpec('hyper');
  assert.strictEqual(hyperSpec.horizons, 6);
  assert.strictEqual(hyperSpec.openaiReasoningEffort, 'high');
  assert.strictEqual(hyperSpec.anthropicBudgetTokens, 32768);
  assert.strictEqual(hyperSpec.maxTokens, 65536);

  // 2. Prompt horizon classification + directive builder
  const analysis = hh.analyzePromptHorizon('Refactor auth session token lock & async race bug across modules carefully');
  assert.ok(analysis.complexityScore >= 5);
  assert.strictEqual(analysis.highStakes, true);
  assert.strictEqual(analysis.multiFileLikely, true);
  assert.ok(analysis.domains.some((d) => d.id === 'security'));
  assert.ok(analysis.domains.some((d) => d.id === 'concurrency'));

  const directive = hh.buildHorizonSystemDirective({ level: 'hyper', analysis, mode: 'build' });
  assert.ok(directive.includes('6 horizons') && directive.includes('Security'));
  const critique = hh.buildCritiquePrompt({ question: 'Why races?', draftAnswer: 'Locks missing', analysis });
  assert.ok(critique.includes('HYPER-HORIZON'));

  // 3. Split-chunk <think> / <thinking> / <reasoning> stream parser
  let streamedThink = '';
  let streamedOut = '';
  const parser = hh.createThinkTagStreamParser(
    (d) => { streamedThink += d; },
    (d) => { streamedOut += d; },
  );
  const rawChunks = ['Hel', 'lo <thi', 'nk>deep ', 'thought 1', '</th', 'ink> world<reason', 'ing>more', '</reasoning>!'];
  for (const c of rawChunks) parser.push(c);
  parser.end();
  assert.strictEqual(streamedThink, 'deep thought 1more');
  assert.strictEqual(streamedOut, 'Hello  world!');

  const splitFull = hh.extractThinkBlocks('<thinking>secret step</thinking>\nFinal Answer');
  assert.strictEqual(splitFull.thinking, 'secret step');
  assert.strictEqual(splitFull.text, 'Final Answer');

  // 4. Turn trace telemetry
  hh.recordTurnTrace({
    level: 'hyper',
    horizons: 6,
    complexityScore: 6,
    domains: analysis.domains,
    thinkingChars: 1420,
    rounds: 2,
    toolCalls: 3,
    critiqueRan: true,
    durationMs: 450,
    preview: 'Checked edge cases',
  });
  assert.ok(hh.formatThinkingTraceReport().includes('1420 chars'));

  // 5. Gateway OpenAI & Anthropic thinking payload wiring
  const oaiReq = gateway.buildModelRequest({
    model: 'kilo-auto/free',
    prompt: 'Solve bug',
    thinkingLevel: 'hyper',
  });
  assert.strictEqual(oaiReq.body.reasoning_effort, 'high');
  assert.ok(oaiReq.body.max_tokens >= 20480);

  const oaiNoReason = gateway.buildModelRequest({
    model: 'kilo-auto/free',
    prompt: 'Quick',
    thinkingLevel: 'fast',
  });
  assert.strictEqual(oaiNoReason.body.reasoning_effort, undefined);

  const anthReq = gateway.buildAnthropicBody({
    model: 'claude-sonnet-4-5',
    conversation: [{ role: 'user', content: 'Analyze race condition' }],
    toolChoice: 'auto',
    thinkingLevel: 'hyper',
  });
  assert.deepStrictEqual(anthReq.thinking, { type: 'enabled', budget_tokens: 32768 });
  assert.ok(anthReq.max_tokens > anthReq.thinking.budget_tokens);

  const anthReqToolForced = gateway.buildAnthropicBody({
    model: 'claude-sonnet-4-5',
    conversation: [{ role: 'user', content: 'Inspect' }],
    tools: [{ type: 'function', function: { name: 'read_file', parameters: { type: 'object' } } }],
    toolChoice: 'required',
    thinkingLevel: 'hyper',
  });
  assert.strictEqual(anthReqToolForced.thinking, undefined, 'Anthropic forbids thinking when tool_choice=any');

  // 6. Smart Context Packer
  const packed = packer.packRelevantContext('hyper horizon thinking', { cwd: tuiRoot, maxChars: 6000 });
  assert.strictEqual(packed.ok, true);
  assert.ok(packed.items.some((i) => i.file.includes('hyper-horizon.js')));
  assert.ok(packer.formatPackedContextReport(packed).includes('Smart Context Pack'));

  // 7. Code Smells + contract registration
  const smells = codeSmells.scanFileSmells('bad.js', [
    'function tooMany(a, b, c, d, e, f, g) {',
    '  try { doWork(); } catch (e) {}',
    '  if (a) { if (b) { if (c) { if (d) { if (e) { if (f) { return 1; } } } } } }',
    '}',
  ].join('\n'));
  assert.ok(smells.some((s) => s.kind === 'param-bloat'));
  assert.ok(smells.some((s) => s.kind === 'empty-catch'));
  assert.ok(smells.some((s) => s.kind === 'deep-nesting'));

  assert.ok(contracts.TOOLS_SCHEMA.scan_code_smells);
  assert.ok(tools.TOOL_DEFINITIONS.some((t) => t.function && t.function.name === 'scan_code_smells'));
  assert.ok(agent.READ_ONLY_TOOL_NAMES.has('scan_code_smells'));
  const execSmells = await tools.executeTool('scan_code_smells', { path: 'src/reasoning' }, { cwd: tuiRoot });
  assert.strictEqual(execSmells.ok, true);

  // 8. Check Watcher delta tracking
  watcher.resetWatchHistory();
  const snap1 = await watcher.runCheckSnapshot(`${process.execPath} -v`, { cwd: tuiRoot });
  assert.strictEqual(snap1.ok, true);
  assert.strictEqual(snap1.delta.transition, 'baseline-pass');
  const snap2 = await watcher.runCheckSnapshot(`${process.execPath} -e process.exit(1)`, { cwd: tuiRoot });
  assert.strictEqual(snap2.ok, false);
  assert.ok(snap2.delta.transition.startsWith('REGRESSED'));

  // 9. Slash commands & palette + sidebar
  const paletteSet = new Set(palette.COMMANDS.map(([c]) => c));
  for (const cmd of ['/think', '/think-trace', '/smells', '/stats', '/watch', '/pack']) {
    assert.ok(paletteSet.has(cmd), `palette missing ${cmd}`);
  }

  let savedThink = '';
  const thSet = await extra.runExtraCommandAction('/think', 'deep', {
    thinkingLevel: 'hyper',
    setThinkingLevel: (n) => { savedThink = n; },
  });
  assert.strictEqual(savedThink, 'deep');
  assert.ok(thSet.output.includes('deep'));

  const trRes = await extra.runExtraCommandAction('/think-trace', '', {});
  assert.ok(trRes.output.includes('Hyper-Horizon Trace'));

  const statsRes = await extra.runExtraCommandAction('/stats', 'src/reasoning', { cwd: tuiRoot, thinkingLevel: 'hyper' });
  assert.ok(statsRes.output.includes('HHR Workspace Telemetry') && statsRes.output.includes('MB RSS'));

  const sb = renderSidebar(40, { hhrVersion: '4.0.0', thinkingLevel: 'hyper', cwd: tuiRoot }).lines.map(stripAnsi).join('\n');
  assert.ok(sb.includes('Horizon') && sb.includes('hyper reasoning'));
  assert.ok(sb.includes('MB RSS') && sb.includes('heap'));

  return { ok: true };
}

module.exports = { runReasoningUnitTests };
