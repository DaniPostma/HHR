'use strict';

const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const agent = require('../../src/agent');
const guards = require('../../src/agent-guards');
const agentTools = require('../../src/agent-tools');
const agentWorkflow = require('../../src/agent-workflow');
const workflowGuard = require('../../src/workflow-guard');
const gateway = require('../../src/gateway');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function runAgentUnitTests() {
  const origCwd = process.cwd();
  const origAskWithTools = gateway.askWithTools;
  const origAsk = gateway.ask;
  const origBudgetEnv = process.env.HHR_COMPACT_BUDGET_BYTES;

  // 1. workflow-guard: canonicalCacheKey nested ordering
  const k1 = workflowGuard.canonicalCacheKey('read_file', { path: 'a.js', meta: { b: 2, a: 1, nested: [{ y: 2, x: 1 }] } });
  const k2 = workflowGuard.canonicalCacheKey('read_file', { meta: { nested: [{ x: 1, y: 2 }], a: 1, b: 2 }, path: 'a.js' });
  assert.strictEqual(k1, k2, 'canonicalCacheKey must canonicalize nested object key order');

  // 2. workflow-guard: dedupeStaleReadsInMessages respects line ranges
  const guard = workflowGuard.createSessionGuardState({ cwd: origCwd });
  const chunk1 = 'L1\n'.repeat(100);
  const chunk2 = 'L2\n'.repeat(100);
  const pagedMessages = [
    { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: 'src/app.js', start_line: 1, end_line: 100 }) } }] },
    { role: 'tool', tool_call_id: 'c1', content: chunk1 },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c2', type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: 'src/app.js', start_line: 101, end_line: 200 }) } }] },
    { role: 'tool', tool_call_id: 'c2', content: chunk2 },
  ];
  const dedupedPartial = workflowGuard.dedupeStaleReadsInMessages(pagedMessages, guard, 'read_file', { path: 'src/app.js', start_line: 101, end_line: 200 }, 'c2');
  assert.strictEqual(dedupedPartial, 0, 'non-overlapping read_file slice must NOT supersede earlier slice');
  assert.strictEqual(pagedMessages[1].content, chunk1);
  assert.strictEqual(pagedMessages[3].content, chunk2);

  const dedupedAfterEdit = workflowGuard.dedupeStaleReadsInMessages(pagedMessages, guard, 'edit_file', { path: 'src/app.js' });
  assert.strictEqual(dedupedAfterEdit, 2, 'edit_file must supersede all earlier read_file slices of that file');
  assert.ok(pagedMessages[1].content.startsWith('[Superseded read_file'));

  // 3. workflow-guard: sanitizeToolCallPairs drops orphaned tool messages
  const messy = [
    { role: 'tool', tool_call_id: 'orphan_0', content: 'stray' },
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'wrong_id', content: 'wrong' },
    { role: 'tool', tool_call_id: 't1', content: 'ok' },
  ];
  workflowGuard.sanitizeToolCallPairs(messy);
  assert.strictEqual(messy.some((m) => m.tool_call_id === 'orphan_0' || m.tool_call_id === 'wrong_id'), false);
  assert.strictEqual(messy[1].role, 'assistant');
  assert.strictEqual(messy[2].tool_call_id, 't1');

  // 4. workflow-guard: runDiffSanityCheck scoped paths, untracked files, and Setext markdown headings
  const gitTmp = makeTempDir('hhr-agent-sanity-');
  try {
    execFileSync('git', ['init'], { cwd: gitTmp, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: gitTmp, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: gitTmp, stdio: 'ignore' });
    fs.writeFileSync(path.join(gitTmp, 'unrelated.js'), 'const a = 1;\n');
    fs.writeFileSync(path.join(gitTmp, 'doc.md'), 'Title\n');
    execFileSync('git', ['add', '.'], { cwd: gitTmp, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: gitTmp, stdio: 'ignore' });

    fs.writeFileSync(path.join(gitTmp, 'unrelated.js'), '// TODO: implement\nconst a = 1;\n');
    fs.writeFileSync(path.join(gitTmp, 'doc.md'), 'Title\n=======\nBody\n');
    const mdCheck = workflowGuard.runDiffSanityCheck(gitTmp, ['doc.md']);
    assert.strictEqual(mdCheck.ok, true, 'Setext ======= heading must not trigger conflict marker and unrelated.js must be ignored');

    fs.writeFileSync(path.join(gitTmp, 'new_untracked.js'), '// FIXME: stub\n');
    const untrackedCheck = workflowGuard.runDiffSanityCheck(gitTmp, ['new_untracked.js']);
    assert.strictEqual(untrackedCheck.ok, false, 'Scoped check must inspect untracked files in changedPaths');
  } finally {
    fs.rmSync(gitTmp, { recursive: true, force: true });
  }

  // 5. agent-guards: verificationKind + extractChangedPathsFromToolArgs
  assert.strictEqual(guards.verificationKind('cmake --build build && ctest --test-dir build'), 'test');
  assert.strictEqual(guards.verificationKind('cmake --build build'), 'build');
  assert.strictEqual(guards.verificationKind('node tests/run-tests.js'), 'test');
  assert.strictEqual(guards.verificationKind('node src/index.js'), null);
  assert.deepStrictEqual(
    guards.extractChangedPathsFromToolArgs('apply_multi', { edits: [{ path: 'a.js' }, { TargetFile: 'b.js' }] }),
    ['a.js', 'b.js'],
  );

  // 6. agent-tools: runRepairLadderForFailure returns canceled when attemptRepairRound cancels
  const cancelRes = await agentTools.runRepairLadderForFailure({
    repair: {
      diagnose: () => ({ category: 'assertion', detail: 'boom' }),
      planRung: ({ rung }) => ({ rung, strategy: 'targeted-repair', category: 'assertion', modelRound: true, backoffMs: 0, instructions: 'fix' }),
    },
    failure: 'assertion failed',
    attemptRepairRound: async () => ({ canceled: true }),
    verifyNow: async () => [{ passed: false }],
    initialVerification: [{ passed: false }],
  });
  assert.strictEqual(cancelRes.canceled, true);

  // 7. agent-workflow: read-only devtools advance read steps
  assert.strictEqual(agentWorkflow.toolMatchesHint('read_file', 'symbol_refs'), true);

  // 8. runTurnCore tests with mocked gateway
  const workDir = makeTempDir('hhr-agent-turn-');
  try {
    fs.writeFileSync(path.join(workDir, 'actual_target.js'), 'const value = "v1";\nmodule.exports = value;\n');
    process.chdir(workDir);

    // 8A. Coalesced shell calls preserve order and do NOT trigger consecutiveIdenticalCalls loop breaker
    delete global.__hhrSessionGuard;
    let roundIdx = 0;
    const seenToolCounts = [];
    const stepEventsA = [];
    gateway.askWithTools = async ({ tools, messages }) => {
      roundIdx += 1;
      seenToolCounts.push(tools.length);
      if (roundIdx === 1) {
        return {
          route: 'mock',
          text: '',
          toolCalls: [
            { id: 's1', type: 'function', function: { name: 'run_command', arguments: JSON.stringify({ command: 'echo one' }) } },
            { id: 's2', type: 'function', function: { name: 'run_command', arguments: JSON.stringify({ command: 'echo two' }) } },
          ],
        };
      }
      const hasStopMsg = messages.some((m) => m.role === 'system' && /STOP calling tools immediately/i.test(String(m.content || '')));
      assert.strictEqual(hasStopMsg, false, 'Coalesced shell calls must NOT trigger identical-call STOP breaker');
      assert.ok(tools.length > 0, 'Tools must still be available after coalesced shell calls');
      return { route: 'mock', text: 'Ran both commands cleanly.', toolCalls: [] };
    };
    const resA = await agent.runTurnCore({
      question: 'explain what echo outputs',
      onToolCall: async () => true,
      onStep: (ev) => stepEventsA.push(ev),
      maxToolRounds: 4,
    });
    assert.strictEqual(resA.answer, 'Ran both commands cleanly.');
    assert.ok(seenToolCounts[1] > 0);
    const summaryA = stepEventsA.find((e) => e.phase === 'turn-summary');
    assert.strictEqual(summaryA.toolCalls, 1, 'Coalesced pair of shell commands must count as 1 executed tool call');

    // 8B. checkPathGrounding sends non-empty reason in role:'tool' message
    delete global.__hhrSessionGuard;
    let roundB = 0;
    let toolReplyToTypo = '';
    gateway.askWithTools = async ({ messages }) => {
      roundB += 1;
      if (roundB === 1) {
        return {
          route: 'mock',
          text: '',
          toolCalls: [
            { id: 'g1', type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: 'actual_targeet.js' }) } },
          ],
        };
      }
      const toolMsg = messages.find((m) => m.role === 'tool' && m.tool_call_id === 'g1');
      toolReplyToTypo = toolMsg ? toolMsg.content : '';
      return { route: 'mock', text: 'Recovered from path typo.', toolCalls: [] };
    };
    await agent.runTurnCore({
      question: 'inspect actual_target.js',
      onToolCall: async () => true,
      maxToolRounds: 4,
    });
    assert.ok(toolReplyToTypo.includes('Path not found on disk'), 'Grounding block must deliver error message, not empty string');
    assert.ok(toolReplyToTypo.includes('actual_target.js'), 'Grounding block must deliver closest-match hint');

    // 8C. Intra-round edit invalidates readCache before subsequent read_file in same round + parallel batch skips cached entries
    delete global.__hhrSessionGuard;
    let roundC = 0;
    let secondReadText = '';
    gateway.askWithTools = async ({ messages }) => {
      roundC += 1;
      if (roundC === 1) {
        return {
          route: 'mock',
          text: '',
          toolCalls: [
            { id: 'r1', type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: 'actual_target.js' }) } },
          ],
        };
      }
      if (roundC === 2) {
        return {
          route: 'mock',
          text: '',
          toolCalls: [
            { id: 'e1', type: 'function', function: { name: 'edit_file', arguments: JSON.stringify({ path: 'actual_target.js', old_text: '"v1"', new_text: '"v2"' }) } },
            { id: 'r2', type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: 'actual_target.js' }) } },
          ],
        };
      }
      const r2Msg = messages.find((m) => m.role === 'tool' && m.tool_call_id === 'r2');
      secondReadText = r2Msg ? r2Msg.content : '';
      return { route: 'mock', text: 'Updated to v2.', toolCalls: [] };
    };
    await agent.runTurnCore({
      question: 'describe actual_target.js after reading',
      onToolCall: async () => true,
      maxToolRounds: 5,
    });
    assert.ok(secondReadText.includes('"v2"'), 'Intra-round read_file after edit_file must see v2, not stale cached v1');

    // 8D. toolChoice never stays 'required' when maxToolCalls reduces tools to []
    delete global.__hhrSessionGuard;
    let roundD = 0;
    let seenEmptyToolsChoice = null;
    gateway.askWithTools = async ({ tools, toolChoice }) => {
      roundD += 1;
      if (roundD === 1) {
        return {
          route: 'mock',
          text: '',
          toolCalls: [
            { id: 'lim1', type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: 'actual_target.js' }) } },
          ],
        };
      }
      if (tools.length === 0) seenEmptyToolsChoice = toolChoice;
      return { route: 'mock', text: 'Stopped at cap.', toolCalls: [] };
    };
    await agent.runTurnCore({
      question: 'fix actual_target.js',
      onToolCall: async () => true,
      maxToolCalls: 1,
      maxToolRounds: 3,
    });
    assert.strictEqual(seenEmptyToolsChoice, 'auto', 'toolChoice must be auto whenever tools array is empty');

    // 8E. Compaction: anti-bloat on unshrinkable single prompt + no duplicate root system on multi-round compaction
    delete global.__hhrSessionGuard;
    let roundE = 0;
    let systemCountAfterCompact = 0;
    let continuityCountAfterCompact = 0;
    const hugeChunk = 'const x = "' + 'a'.repeat(5000) + '";\n';
    const bigFile = path.join(workDir, 'big_target.js');
    fs.writeFileSync(bigFile, hugeChunk.repeat(3));
    gateway.askWithTools = async ({ tools, messages }) => {
      if (tools.length === 0 && messages[0] && /context compactor/i.test(messages[0].content)) {
        return { route: 'mock', text: 'Request: read big_target.js\nNext step: finish.' };
      }
      roundE += 1;
      // 7 rounds * (assistant + read_file tool result ~15KB) -> >14 messages & >40KB -> compaction shrinks!
      if (roundE <= 7) {
        return {
          route: 'mock',
          text: '',
          toolCalls: [
            { id: `ce${roundE}`, type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: 'big_target.js', start_line: roundE, end_line: roundE + 2 }) } },
          ],
        };
      }
      const rootSystems = messages.filter((m) => m.role === 'system' && m.content.includes('You are hhr'));
      const contSystems = messages.filter((m) => m.role === 'system' && m.content.startsWith('CONTINUITY SUMMARY'));
      systemCountAfterCompact = rootSystems.length;
      continuityCountAfterCompact = contSystems.length;
      return { route: 'mock', text: 'Done after compaction.', toolCalls: [] };
    };
    const resE = await agent.runTurnCore({
      question: 'inspect big_target.js',
      provider: 'dxn1kaggle',
      onToolCall: async () => true,
      maxToolRounds: 10,
    });
    assert.strictEqual(resE.answer, 'Done after compaction.');
    assert.strictEqual(systemCountAfterCompact, 1, 'Compaction must never duplicate the root system prompt');
    assert.strictEqual(continuityCountAfterCompact, 1, 'Compaction must insert exactly one continuity summary');

    // 8F. runTurn does not record denied edit_file in changedPaths / confidence
    delete global.__hhrSessionGuard;
    if (origBudgetEnv === undefined) delete process.env.HHR_COMPACT_BUDGET_BYTES;
    else process.env.HHR_COMPACT_BUDGET_BYTES = origBudgetEnv;
    const stepEventsF = [];
    let roundF = 0;
    gateway.askWithTools = async () => {
      roundF += 1;
      if (roundF === 1) {
        return {
          route: 'mock',
          text: '',
          toolCalls: [
            { id: 'd1', type: 'function', function: { name: 'edit_file', arguments: JSON.stringify({ path: 'actual_target.js', old_text: '"v2"', new_text: '"v3"' }) } },
          ],
        };
      }
      return { route: 'mock', text: 'Edit was denied by user.', toolCalls: [] };
    };
    const resF = await agent.runTurn({
      question: 'explain actual_target.js',
      onToolCall: async () => false,
      onStep: (ev) => stepEventsF.push(ev),
      maxToolRounds: 3,
    });
    assert.strictEqual(resF.verified, undefined, 'Denied edit must not trigger verification gate');
    assert.strictEqual(stepEventsF.some((e) => e.phase === 'confidence' || e.phase === 'evidence'), false);
    assert.ok(fs.readFileSync(path.join(workDir, 'actual_target.js'), 'utf8').includes('"v2"'));

    // 8G. Denied write_file and deleted files do not leave stale verifiedPaths
    const gState = workflowGuard.createSessionGuardState({ cwd: workDir });
    assert.strictEqual(workflowGuard.checkPathGrounding(gState, 'write_file', { path: 'never_created.js' }).ok, true);
    assert.strictEqual(workflowGuard.checkPathGrounding(gState, 'read_file', { path: 'never_created.js' }).ok, false);
    const tempDel = path.join(workDir, 'ephemeral.js');
    fs.writeFileSync(tempDel, 'const e = 1;\n');
    assert.strictEqual(workflowGuard.checkPathGrounding(gState, 'read_file', { path: 'ephemeral.js' }).ok, true);
    fs.unlinkSync(tempDel);
    assert.strictEqual(workflowGuard.checkPathGrounding(gState, 'read_file', { path: 'ephemeral.js' }).ok, false);

    // 8H. runTurnCore sets verified: true when mutating turn verifies + deepCritique forwards usage & honors cancel
    delete global.__hhrSessionGuard;
    fs.mkdirSync(path.join(workDir, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(workDir, 'tests', 'demo.test.js'), 'process.exit(0);\n');
    let roundH = 0;
    let usageCountH = 0;
    gateway.askWithTools = async () => {
      roundH += 1;
      if (roundH === 1) {
        return {
          route: 'mock',
          text: '',
          usage: { total_tokens: 10 },
          toolCalls: [
            { id: 'h1', type: 'function', function: { name: 'edit_file', arguments: JSON.stringify({ path: 'actual_target.js', old_text: '"v2"', new_text: '"v4"' }) } },
            { id: 'h2', type: 'function', function: { name: 'run_command', arguments: JSON.stringify({ command: 'node tests/demo.test.js' }) } },
          ],
        };
      }
      if (roundH === 2) {
        return { route: 'mock', text: 'Updated actual_target.js.', usage: { total_tokens: 20 }, toolCalls: [] };
      }
      return { route: 'mock', text: 'Critique-verified answer.', usage: { total_tokens: 5 } };
    };
    const resH = await agent.runTurnCore({
      question: 'fix actual_target.js auth security race carefully',
      thinkingLevel: 'hyper',
      deepCritique: true,
      onUsage: () => { usageCountH += 1; },
      onToolCall: async () => true,
      maxToolRounds: 4,
    });
    assert.strictEqual(resH.verified, true, 'runTurnCore must report verified: true when verification passed');
    assert.strictEqual(resH.answer, 'Critique-verified answer.');
    assert.strictEqual(usageCountH, 3, 'deepCritique must also forward usage');

    // 8I. agent-planner heuristicPlan retains act + verify steps even on 10+ sentence prompts
    const planner = require('../../src/agent-planner').createPlanner(null);
    const longPrompt = Array.from({ length: 10 }, (_, idx) => `${idx + 1}. Fix step ${idx + 1} in src/agent.js`).join('\n');
    const longPlan = await planner.plan(longPrompt, '');
    assert.strictEqual(longPlan.steps.length, 8);
    assert.strictEqual(longPlan.steps[longPlan.steps.length - 2].title, 'Apply the minimal fix');
    assert.strictEqual(longPlan.steps[longPlan.steps.length - 1].toolHint, 'run_command');

    // 8J. Idle skill auto-eviction emits unload step event
    delete global.__hhrSessionGuard;
    let roundJ = 0;
    const skillEventsJ = [];
    gateway.askWithTools = async () => {
      roundJ += 1;
      if (roundJ === 1) {
        return {
          route: 'mock',
          text: '',
          toolCalls: [{ id: 'sk1', type: 'function', function: { name: 'load_skill', arguments: JSON.stringify({ name: 'security-audit', reason: 'test' }) } }],
        };
      }
      if (roundJ <= 4) {
        return {
          route: 'mock',
          text: '',
          toolCalls: [{ id: `rj${roundJ}`, type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: 'actual_target.js', start_line: roundJ, end_line: roundJ }) } }],
        };
      }
      return { route: 'mock', text: 'Finished skill test.', toolCalls: [] };
    };
    await agent.runTurnCore({
      question: 'explain actual_target.js',
      onToolCall: async () => true,
      onStep: (ev) => { if (ev && ev.phase === 'skill') skillEventsJ.push(ev); },
      maxToolRounds: 6,
    });
    assert.ok(skillEventsJ.some((e) => e.action === 'load' && e.name === 'security-audit'));
    assert.ok(skillEventsJ.some((e) => e.action === 'unload' && e.name === 'security-audit' && e.reason === 'idle-eviction'));

    // 8K. Collision-safe readCache detects external mtime/size modifications on disk
    const collabFile = path.join(workDir, 'collab.txt');
    fs.writeFileSync(collabFile, 'from-agent2\n');
    const cGuard = workflowGuard.createSessionGuardState({ cwd: workDir });
    workflowGuard.storeCachedReadResult(cGuard, 'read_file', { path: 'collab.txt' }, { ok: true, result: 'from-agent2\n' });
    assert.ok(workflowGuard.lookupCachedReadResult(cGuard, 'read_file', { path: 'collab.txt' }));
    fs.writeFileSync(collabFile, 'from-agent1-external-collision\n');
    assert.strictEqual(
      workflowGuard.lookupCachedReadResult(cGuard, 'read_file', { path: 'collab.txt' }),
      null,
      'External file edit must invalidate readCache automatically',
    );

    // 8L. KV-cache prefix-preserving guard notes + read_file truncation hint
    const kvMsgs = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'hi' },
      { role: 'system', content: 'note-r1', _hhrGuardNote: true },
      { role: 'assistant', content: 'ok' },
    ];
    workflowGuard.upsertGuardNoteInMessages(kvMsgs, 'note-r2');
    assert.strictEqual(kvMsgs[2].content, 'note-r1', 'Earlier prefix guard note must stay immutable for KV prompt cache');
    assert.strictEqual(kvMsgs[kvMsgs.length - 1].content, 'note-r2');
    workflowGuard.upsertGuardNoteInMessages(kvMsgs, 'note-r2-updated');
    assert.strictEqual(kvMsgs.length, 5, 'Tail guard note updates in place');
    assert.strictEqual(kvMsgs[4].content, 'note-r2-updated');
    const clippedRead = workflowGuard.compactToolResultForHistory('read_file', {}, 'line\n'.repeat(200), 900);
    assert.ok(clippedRead.includes('start_line/end_line'), 'Truncated read_file output must advise start_line/end_line paging');

    // 8M. Semantic loop detection across edit-fail-edit-fail cycles (with varying edit args)
    const sg = guards.createStallGuard();
    const failCmd = { name: 'run_command', args: { command: 'npm test' }, ok: false, result: 'FAIL src/a.test.js' };
    const editOk = (n) => ({ name: 'edit_file', args: { path: 'a.js', old_text: `v${n - 1}`, new_text: `v${n}` }, ok: true, result: 'ok' });
    assert.strictEqual(sg.observe(failCmd), null);
    assert.strictEqual(sg.observe(editOk(1)), null);
    assert.strictEqual(sg.observe(failCmd), null);
    assert.strictEqual(sg.observe(editOk(2)), null);
    const v3 = sg.observe(failCmd);
    assert.strictEqual(v3 && v3.action, 'nudge');
    assert.strictEqual(v3 && v3.kind, 'semantic-loop');
    assert.strictEqual(sg.observe(editOk(3)), null);
    assert.strictEqual(sg.observe(failCmd), null);
    assert.strictEqual(sg.observe(editOk(4)), null);
    const v5 = sg.observe(failCmd);
    assert.strictEqual(v5 && v5.action, 'stop');
    assert.strictEqual(v5 && v5.reason, 'repeated-failure-after-edits');

    // 8N. Narration-only turn recovery nudges once when model narrates action instead of calling tool
    delete global.__hhrSessionGuard;
    let roundN = 0;
    let sawActionRequiredNote = false;
    gateway.askWithTools = async ({ messages }) => {
      roundN += 1;
      if (roundN === 1) {
        return {
          route: 'mock',
          text: '',
          toolCalls: [{ id: 'n1', type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: 'actual_target.js' }) } }],
        };
      }
      if (roundN === 2) {
        return { route: 'mock', text: 'Let me edit actual_target.js now to fix the issue.', toolCalls: [] };
      }
      sawActionRequiredNote = messages.some((m) => m.role === 'system' && /Action required: you narrated your next step/i.test(String(m.content || '')));
      if (roundN === 3) {
        return {
          route: 'mock',
          text: '',
          toolCalls: [
            { id: 'n2', type: 'function', function: { name: 'edit_file', arguments: JSON.stringify({ path: 'actual_target.js', old_text: '"v4"', new_text: '"v5"' }) } },
            { id: 'n3', type: 'function', function: { name: 'run_command', arguments: JSON.stringify({ command: 'node tests/demo.test.js' }) } },
          ],
        };
      }
      return { route: 'mock', text: 'Fixed actual_target.js to v5.', toolCalls: [] };
    };
    const resN = await agent.runTurnCore({
      question: 'fix actual_target.js',
      onToolCall: async () => true,
      maxToolRounds: 6,
    });
    assert.strictEqual(sawActionRequiredNote, true, 'Narration-only response after read must trigger action-required recovery');
    assert.strictEqual(resN.verified, true);
    assert.ok(fs.readFileSync(path.join(workDir, 'actual_target.js'), 'utf8').includes('"v5"'));

    // 8O. normalizeToolInvocation maps tool/parameter aliases and blocks no-op/empty inputs + unknown tools
    const availSet = new Set(['read_file', 'write_file', 'edit_file', 'run_command']);
    const aliasedRead = guards.normalizeToolInvocation('view_file', { file: 'a.js', startLine: 1, endLine: 5 }, availSet);
    assert.strictEqual(aliasedRead.ok, true);
    assert.strictEqual(aliasedRead.name, 'read_file');
    assert.deepStrictEqual(aliasedRead.args, { path: 'a.js', start_line: 1, end_line: 5 });

    const noopEdit = guards.normalizeToolInvocation('replace_file_content', { TargetFile: 'a.js', oldText: 'x', newText: 'x' }, availSet);
    assert.strictEqual(noopEdit.ok, false);
    assert.ok(noopEdit.error.includes('No-op edit rejected'));

    const emptyShell = guards.normalizeToolInvocation('bash', {}, availSet);
    assert.strictEqual(emptyShell.ok, false);
    assert.ok(emptyShell.error.includes('non-empty "command"'));

    const unknownTool = guards.normalizeToolInvocation('read_fille', { path: 'a.js' }, availSet);
    assert.strictEqual(unknownTool.ok, false);
    assert.ok(unknownTool.error.includes('Did you mean: read_file'));

    // 8P. Alias tool calls work end-to-end inside runTurnCore (e.g. view_file + bash)
    delete global.__hhrSessionGuard;
    let roundP = 0;
    let viewFileContent = '';
    gateway.askWithTools = async ({ messages }) => {
      roundP += 1;
      if (roundP === 1) {
        return {
          route: 'mock',
          text: '',
          toolCalls: [
            { id: 'p1', type: 'function', function: { name: 'view_file', arguments: JSON.stringify({ file: 'actual_target.js' }) } },
            { id: 'p2', type: 'function', function: { name: 'bash', arguments: JSON.stringify({ cmd: 'echo aliased_ok' }) } },
          ],
        };
      }
      const m1 = messages.find((m) => m.role === 'tool' && m.tool_call_id === 'p1');
      const m2 = messages.find((m) => m.role === 'tool' && m.tool_call_id === 'p2');
      viewFileContent = `${m1 ? m1.content : ''}\n${m2 ? m2.content : ''}`;
      return { route: 'mock', text: 'Aliased calls worked.', toolCalls: [] };
    };
    const resP = await agent.runTurnCore({
      question: 'explain actual_target.js',
      onToolCall: async () => true,
      maxToolRounds: 4,
    });
    assert.strictEqual(resP.answer, 'Aliased calls worked.');
    assert.ok(viewFileContent.includes('"v5"') && viewFileContent.includes('aliased_ok'));

    // 8Q. Subagent readOnlyMode does not pollute parent consecutiveExploreRounds
    delete global.__hhrSessionGuard;
    const preGuard = workflowGuard.createSessionGuardState({ cwd: workDir });
    global.__hhrSessionGuard = preGuard;
    let roundQ = 0;
    gateway.askWithTools = async () => {
      roundQ += 1;
      if (roundQ === 1) {
        return {
          route: 'mock',
          text: '',
          toolCalls: [{ id: 'q1', type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: 'actual_target.js' }) } }],
        };
      }
      return { route: 'mock', text: 'Subagent finished.', toolCalls: [] };
    };
    await agent.runTurnCore({
      question: 'inspect actual_target.js',
      subagentMode: true,
      readOnlyMode: true,
      onToolCall: async () => false,
      maxToolRounds: 3,
    });
    assert.strictEqual(preGuard.consecutiveExploreRounds, 0, 'Subagents must not inflate parent consecutiveExploreRounds');

    // 8R. Graph orchestrated turn does not mark failed graph as verified
    const origRunTurn = agent.runTurn;
    assert.strictEqual(typeof origRunTurn, 'function');
    let roundR = 0;
    gateway.askWithTools = async ({ tools }) => {
      if (tools.length === 0) return { route: 'mock', text: 'ok' };
      roundR += 1;
      if (roundR === 1) {
        return {
          route: 'mock',
          text: '',
          toolCalls: [
            { id: 'r_edit', type: 'function', function: { name: 'edit_file', arguments: JSON.stringify({ path: 'actual_target.js', old_text: '"v5"', new_text: '"v6"' }) } },
            { id: 'r_cmd', type: 'function', function: { name: 'run_command', arguments: JSON.stringify({ command: 'node tests/demo.test.js' }) } },
          ],
        };
      }
      return { route: 'mock', text: 'Step 1 ok.', toolCalls: [] };
    };
    const orchestrate = agentWorkflow.createOrchestratedTurnRunner(async (opts) => {
      if (String(opts.question || '').includes('Step s2')) {
        return { answer: '', route: 'mock' }; // causes step s2 + repair-s2 to fail
      }
      return { answer: 'step ok', route: 'mock', verified: true };
    });
    const graphOutcome = await orchestrate({
      plan: {
        summary: 'graph verify test',
        steps: [
          { id: 's1', title: 'Step s1', kind: 'build', deps: [] },
          { id: 's2', title: 'Step s2', kind: 'build', deps: ['s1'] },
          { id: 's3', title: 'Step s3', kind: 'verify', deps: ['s2'] },
        ],
      },
      question: 'graph verify check',
      step: () => {},
      chunk: () => {},
      onToolCall: async () => true,
    });
    assert.strictEqual(graphOutcome.verified, false, 'Graph with unrepaired failed tasks must not report verified: true');

    // Test 8S: sanitizeToolCallPairs replaces empty matched tool contents with non-empty stub,
    // and checkMultiHorizonReadiness inspects apply_multi targets cleanly.
    const strictPairMsgs = [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'tc1', type: 'function', function: { name: 'edit_file', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'tc1', content: '' },
    ];
    workflowGuard.sanitizeToolCallPairs(strictPairMsgs);
    assert.strictEqual(strictPairMsgs[2].content, '[ok]', 'Empty tool content must be normalized for strict chat templates');

    const horizonCheck = workflowGuard.checkMultiHorizonReadiness({ cwd: workDir }, [
      { parts: { name: 'apply_multi', rawArguments: JSON.stringify({ edits: [{ path: 'alpha.js' }, { path: 'beta.js' }] }) } },
    ]);
    assert.strictEqual(horizonCheck.targets.length, 2, 'checkMultiHorizonReadiness must extract all apply_multi targets');

    // Test 8T: Narration without tool calls (e.g. after "continue" -> "I’m inspecting...")
    // must nudge the model to invoke a tool instead of stopping the response.
    delete global.__hhrSessionGuard;
    let roundT = 0;
    let sawNudgeNote = false;
    gateway.askWithTools = async ({ messages }) => {
      roundT += 1;
      if (roundT === 1) {
        return {
          route: 'mock',
          text: 'I\u2019m inspecting the full gateway model catalog and provider-normalization implementations to find the concrete defect.',
          toolCalls: [],
        };
      }
      if (roundT === 2) {
        sawNudgeNote = messages.some((m) => m && (m.role === 'system' || m.role === 'user') && /narrated your next step/i.test(String(m.content || '')));
        return {
          route: 'mock',
          text: '',
          toolCalls: [
            { id: 't1', type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: 'actual_target.js' }) } },
          ],
        };
      }
      return { route: 'mock', text: 'Found and inspected actual_target.js.', toolCalls: [] };
    };
    const resT = await agent.runTurnCore({
      question: 'continue',
      onToolCall: async () => true,
      maxToolRounds: 4,
    });
    assert.strictEqual(sawNudgeNote, true, 'Narration like "I’m inspecting..." after "continue" must trigger a tool-call nudge');
    assert.strictEqual(resT.answer, 'Found and inspected actual_target.js.');
  } finally {
    process.chdir(origCwd);
    delete global.__hhrSessionGuard;
    gateway.askWithTools = origAskWithTools;
    gateway.ask = origAsk;
    if (origBudgetEnv === undefined) delete process.env.HHR_COMPACT_BUDGET_BYTES;
    else process.env.HHR_COMPACT_BUDGET_BYTES = origBudgetEnv;
    fs.rmSync(workDir, { recursive: true, force: true });
  }

  return { ok: true };
}

if (require.main === module) {
  runAgentUnitTests()
    .then(() => {
      console.log('Agent unit tests passed.');
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = { runAgentUnitTests };
