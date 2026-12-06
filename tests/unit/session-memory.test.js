'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const sessionMemory = require('../../src/session-memory');
const tools = require('../../src/tools');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runSessionMemoryUnitTests() {
  const tmp = makeTempDir('hhr-session-memory-');
  const memory = sessionMemory.createSessionMemory({ directory: tmp, sessionId: 'unit-test', project: 'tui' });
  return Promise.resolve()
    .then(() => {
      // 1. Empty session: both readers report their absence instead of throwing.
      assert.strictEqual(memory.readConstraints(), '');
      const empty = memory.searchHistory('anything');
      assert.strictEqual(empty.error, 'no history for this session yet');
      assert.deepStrictEqual(empty.matches, []);
    })
    .then(() => {
      // 2. Argument validation runs before any file I/O.
      assert.strictEqual(memory.searchHistory('').error, 'query is required');
      assert.strictEqual(memory.searchHistory('(unclosed', { regex: true }).error, 'invalid regular expression');
    })
    .then(() => {
      // 3. Append + literal and regex search with context.
      memory.append({ role: 'user', text: 'wire the dispatch switch', summary: 'asked to wire dispatch' });
      memory.append({ role: 'assistant', text: 'edited src/tools.js\nresult with NEEDLE\nepilogue' });

      const literal = memory.searchHistory('needle', { before: 1, after: 1 });
      assert.strictEqual(literal.error, undefined);
      assert.strictEqual(literal.matches.length, 1);
      const hit = literal.matches[0];
      assert.ok(hit.block.some((row) => row.text.includes('NEEDLE')), 'matching line present in block');
      assert.ok(hit.block.some((row) => row.text.includes('edited src/tools.js')), 'before-context present');

      const regex = memory.searchHistory('NEEDL[E]', { regex: true });
      assert.strictEqual(regex.matches.length, 1);

      // Matching is case-insensitive for literal queries.
      assert.strictEqual(memory.searchHistory('NEEDLE').matches.length, 1);
    })
    .then(() => {
      // 4. Constraint sheet is capped and additive.
      memory.addConstraints(['- goal: wire read_history', '- keep under 100 lines']);
      const sheet = memory.readConstraints();
      assert.ok(sheet.includes('goal: wire read_history'));
      assert.ok(sheet.split('\n').length <= sessionMemory.MAX_CONSTRAINT_LINES + 1);
    })
    .then(() => {
      // 5. formatSearch renders the block with line numbers.
      const out = sessionMemory.formatSearch(memory.searchHistory('needle'), 'needle');
      assert.ok(out.includes('read_history: 1 match(es)'), out);
      assert.ok(out.includes('NEEDLE'));
    })
    .then(() => {
      // 6. The executor dispatches both tools through the same session.
      //    executeTool resolves `<cwd>/.hhr` as the memory root, so seed it there.
      const sessionDir = path.join(tmp, '.hhr', 'sessions');
      fs.mkdirSync(sessionDir, { recursive: true });
      //    The executor pins the transcript to the project base (`stable`), so an
      //    unstamped filename is what it reopens; seed with the same options.
      const seeded = sessionMemory.createSessionMemory({ directory: path.join(tmp, '.hhr'), sessionId: `${process.pid}:${tmp}`, project: path.basename(tmp), stable: true });
      seeded.addConstraints(['- goal: wire read_history']);
      seeded.append({ role: 'assistant', text: 'seeded line with NEEDLE' });
      return Promise.all([
        tools.executeTool('read_constraints', {}, { cwd: tmp }),
        tools.executeTool('read_history', { query: 'needle' }, { cwd: tmp }),
        tools.executeTool('read_history', { query: '(unclosed', regex: true }, { cwd: tmp }),
      ]);
    })
    .then(([constraints, history, badRegex]) => {
      assert.strictEqual(constraints.ok, true, 'read_constraints dispatches');
      assert.strictEqual(history.ok, true, 'read_history dispatches');
      assert.ok(String(history.content).includes('match(es)'), String(history.content));
      assert.strictEqual(badRegex.ok, false, 'invalid regex is a failure');
      assert.strictEqual(badRegex.category, 'invalid_args');
      assert.ok(String(badRegex.content).includes('invalid regular expression'), String(badRegex.content));
    })
    .then(() => {
      fs.rmSync(tmp, { recursive: true, force: true });
    });
}

if (require.main === module) {
  runSessionMemoryUnitTests()
    .then(() => {
      console.log('Session memory unit tests passed.');
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = { runSessionMemoryUnitTests };
