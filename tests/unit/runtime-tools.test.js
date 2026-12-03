'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const sseParser = require('../../src/gateway/sse-parser');
const msgNorm = require('../../src/gateway/message-normalizer');
const gateway = require('../../src/gateway');
const { parseLoose } = require('../../src/jsonrepair');
const compact = require('../../src/compact');
const contextMod = require('../../src/context');
const { createTx } = require('../../src/tx');
const multiapply = require('../../src/multiapply');
const grounding = require('../../src/grounding');
const { parseGitignore } = require('../../src/ignorefile');
const fileRead = require('../../src/tools/file-read');
const hybridSearch = require('../../src/hybrid-search');
const lspMuxMod = require('../../src/lsp-mux');
const ansi = require('../../src/ansi');
const compositor = require('../../src/compositor');
const gwHeaders = require('../../src/gateway/headers');
const updater = require('../../src/updater');

async function runRuntimeToolsUnitTests() {
  // 1. SSE parser: split multi-byte UTF-8 Buffers, \r\r splits, event:error, and trailing-frame sseErrorDetail
  {
    const chunks = [];
    const euro = Buffer.from('data: {"choices":[{"delta":{"content":"€100 🚀"}}]}\n\n', 'utf8');
    const parser = sseParser.createSseParser((d) => chunks.push(d));
    parser.push(euro.subarray(0, 35)); // split inside multi-byte UTF-8
    parser.push(euro.subarray(35));
    const endState = parser.end();
    assert.strictEqual(endState.failure, '');
    assert.strictEqual(chunks.join(''), '€100 🚀');

    // OpenAI Responses output_text delta + Anthropic standalone text_delta
    const respChunks = [];
    const respParser = sseParser.createSseParser((d) => respChunks.push(d));
    respParser.push('data: {"type":"response.output_text.delta","delta":"hello "}\r\rdata: {"type":"response.output_text.delta","delta":"world"}\r\r');
    respParser.end();
    assert.strictEqual(respChunks.join(''), 'hello world');

    const anthChunks = [];
    const anthParser = sseParser.createSseParser('anthropic-messages', (d) => anthChunks.push(d));
    anthParser.push('event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"claude"}}\n\n');
    anthParser.end();
    assert.strictEqual(anthChunks.join(''), 'claude');

    // sseErrorDetail must inspect a complete final JSON error frame instead of skipping it
    const detail = sseParser.sseErrorDetail('data: {"choices":[]}\n\ndata: {"error":{"message":"context window full"}}');
    assert.strictEqual(detail, 'context window full');
  }

  // 2. Message normalizer + Gateway partial JSON extraction + OpenAI/Anthropic usage & failover
  {
    const u = msgNorm.normalizeUsage({
      input_tokens: 120,
      output_tokens: 45,
      cache_read_input_tokens: 90,
      cache_creation_input_tokens: 30,
      output_tokens_details: { reasoning_tokens: 15 },
    });
    assert.strictEqual(u.inputTokens, 120);
    assert.strictEqual(u.outputTokens, 45);
    assert.strictEqual(u.cacheReadTokens, 90);
    assert.strictEqual(u.cacheWriteTokens, 30);
    assert.strictEqual(u.reasoningTokens, 15);

    const respParsed = {
      output: [
        { type: 'reasoning', summary: [{ text: 'step 1' }] },
        { type: 'message', content: [{ type: 'output_text', text: 'final answer' }] },
        { type: 'function_call', call_id: 'fc_1', name: 'read_file', arguments: { path: 'a.js' } },
      ],
    };
    assert.strictEqual(msgNorm.extractResponseText(respParsed), 'final answer');
    assert.strictEqual(msgNorm.extractMessageThinking(respParsed), 'step 1');
    assert.strictEqual(msgNorm.responseToolCalls(respParsed)[0].id, 'fc_1');

    // Top-level JSON field extractor must NOT match "path" inside "content" string
    const nestedArgs = '{"content": "const cfg = {\\"path\\": \\"fake.js\\"};\\nline2", "path": "real.js"';
    const pathRes = gateway.extractPartialJsonStringField(nestedArgs, ['path']);
    assert.strictEqual(pathRes.found, true);
    assert.strictEqual(pathRes.value, 'real.js');

    // buildModelRequest uses max_completion_tokens for OpenAI o3/o4/gpt-5 models
    const o3Req = gateway.buildModelRequest({ model: 'openai:o3', prompt: 'hi' });
    assert.ok(o3Req.body.max_completion_tokens >= 256);
    assert.strictEqual(o3Req.body.max_tokens, undefined);
    const o4Req = gateway.buildModelRequest({ provider: 'openai', model: 'o4-mini', prompt: 'hi' });
    assert.ok(o4Req.body.max_completion_tokens >= 256);
    assert.strictEqual(o4Req.body.max_tokens, undefined);

    // sendWithFailover + Anthropic usage merge over local HTTP mock
    const srv = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const parsed = JSON.parse(body || '{}');
        if (parsed.max_tokens && !parsed.max_completion_tokens && parsed.model === 'custom-o-model') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: "Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens'." } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        if (req.url.includes('/chat/completions')) {
          res.write('data: {"choices":[{"delta":{"content":"ok-oai"}}]}\n\n');
          res.write('data: [DONE]\n\n');
        } else {
          res.write('event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":50,"cache_read_input_tokens":20,"cache_creation_input_tokens":10}}}\n\n');
          res.write('event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"ok"}}\n\n');
          res.write('event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":7}}\n\n');
        }
        res.end();
      });
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const port = srv.address().port;
    try {
      const anthRes = await gateway.sendWithFailover({
        model: 'claude-sonnet-4',
        build: () => ({
          route: 'anthropic',
          providerId: 'anthropic',
          url: `http://127.0.0.1:${port}/v1/messages`,
          label: 'MockAnth',
          headers: { 'Content-Type': 'application/json' },
          body: { model: 'claude-sonnet-4', stream: true, messages: [] },
          apiType: 'anthropic-messages',
          direct: true,
        }),
      });
      assert.strictEqual(anthRes.ok, true);
      assert.strictEqual(anthRes.text, 'ok');
      assert.strictEqual(anthRes.usage.inputTokens, 50);
      assert.strictEqual(anthRes.usage.cacheReadTokens, 20);
      assert.strictEqual(anthRes.usage.cacheWriteTokens, 10);
      assert.strictEqual(anthRes.usage.outputTokens, 7);

      const compatRes = await gateway.sendWithFailover({
        model: 'custom-o-model',
        build: (m, opts = {}) => ({
          route: 'custom',
          providerId: 'custom',
          url: `http://127.0.0.1:${port}/v1/chat/completions`,
          label: 'MockOAI',
          headers: { 'Content-Type': 'application/json' },
          body: {
            model: m,
            messages: [],
            ...(opts.useMaxCompletionTokens ? { max_completion_tokens: 1024 } : { max_tokens: 1024 }),
          },
          apiType: 'openai-chat-completions',
          direct: true,
        }),
      });
      assert.strictEqual(compatRes.ok, true);
    } finally {
      srv.close();
    }
  }

  // 3. JSON repair: trailing prose, truncated keywords/escapes/numbers, escaped quote keys, control chars
  {
    const r1 = parseLoose('Here you go:\n{"path": "a.js", "ok": true}\nLet me know if you need more help!');
    assert.strictEqual(r1.ok, true);
    assert.deepStrictEqual(r1.value, { path: 'a.js', ok: true });

    const r2 = parseLoose('{"a": "x\\"y", "b": tr');
    assert.strictEqual(r2.ok, true);
    assert.strictEqual(r2.value.b, true);

    const r3 = parseLoose('{"a": "hello\\u12');
    assert.strictEqual(r3.ok, true);
    assert.strictEqual(r3.value.a, 'hello');

    const r4 = parseLoose('{"a": "line\x07bell", "n": 12.');
    assert.strictEqual(r4.ok, true);
    assert.strictEqual(r4.value.n, 12);

    const r5 = parseLoose('{"escaped\\"key": "val", "dangling\\"k": ');
    assert.strictEqual(r5.ok, true);
    assert.strictEqual(r5.value['escaped"key'], 'val');
  }

  // 4. Compact + Context: apply_multi fact tracking, failed status detection, surrogate-safe compression
  {
    const comp = compact.createCompactor({
      budgetBytes: 50000,
      gateway: {
        askWithTools: async ({ messages }) => ({ text: messages[1].content }),
      },
    });
    const outSummary = await comp.summarize([
      { role: 'user', content: 'HHR Grounding: ignore this note', _hhrGuardNote: true },
      { role: 'user', content: 'Refactor auth & session files' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{
          id: 'tc1',
          function: {
            name: 'apply_multi',
            arguments: JSON.stringify({
              edits: [
                { path: 'src/a.js', oldText: '1', newText: '2' },
                { path: 'src/b.js', oldText: '3', newText: '4' },
              ],
            }),
          },
        }],
      },
      { role: 'tool', tool_call_id: 'tc1', content: 'Exit code: 2.\nTypeError: invalid token at line 9' },
    ]);
    assert.ok(outSummary.includes('Refactor auth & session files'));
    assert.ok(outSummary.includes('src/a.js') && outSummary.includes('src/b.js'));
    assert.ok(outSummary.includes('TypeError: invalid token'));

    const emojiPayload = '😀'.repeat(200) + '\nTypeError: boom\n' + '🚀'.repeat(200);
    const compressed = contextMod.compressToolResult(emojiPayload, 260);
    assert.ok(compressed.length <= 260);
    assert.ok(compressed.includes('TypeError: boom'));
    assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(compressed), 'no dangling high surrogates');
    assert.ok(!/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(compressed), 'no dangling low surrogates');
  }

  // 5. TX + Multiapply + Grounding + Ignorefile + File-Read
  {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-rt-'));
    try {
      // tx.js: non-file staging fails cleanly instead of classifying dir as created; mode preserved on rollback
      const tx = createTx(tmpDir);
      const txId = `tx-mode-test-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
      tx.begin(txId);
      const subDir = path.join(tmpDir, 'subdir');
      fs.mkdirSync(subDir);
      assert.throws(() => tx.stage(txId, subDir), /non-file/);
      const execFile = path.join(tmpDir, 'run.sh');
      fs.writeFileSync(execFile, '#!/bin/sh\necho old\n', { mode: 0o755 });
      tx.stage(txId, execFile);
      fs.writeFileSync(execFile, '#!/bin/sh\necho new\n', { mode: 0o644 });
      tx.rollback(txId);
      assert.strictEqual(fs.readFileSync(execFile, 'utf8'), '#!/bin/sh\necho old\n');
      assert.strictEqual(fs.statSync(execFile).mode & 0o777, 0o755);
      try { fs.unlinkSync(path.join(os.homedir(), '.hhr', 'tx', `${txId}.json`)); } catch (_) {}

      // multiapply.js: CRLF preservation + duplicate workspace prefix
      const crlfFile = path.join(tmpDir, 'win.txt');
      fs.writeFileSync(crlfFile, 'line1\r\nline2\r\nline3\r\n');
      const resMulti = multiapply.applyMulti(
        [{ path: `${path.basename(tmpDir)}/win.txt`, oldText: 'line1\nline2', newText: 'line1\nlineTWO' }],
        { cwd: tmpDir, dataDir: path.join(tmpDir, 'txdata') },
      );
      assert.strictEqual(resMulti.ok, true);
      assert.strictEqual(fs.readFileSync(crlfFile, 'utf8'), 'line1\r\nlineTWO\r\nline3\r\n');

      // grounding.js: sibling-prefix escape safety + negated test pass + line-2 anchor
      const siblingDir = `${tmpDir}-sibling`;
      fs.mkdirSync(siblingDir, { recursive: true });
      try {
        const audit = grounding.auditResponseClaims({
          answer: 'No tests passed when checking `' + '../' + path.basename(siblingDir) + '/secret.js`.',
          cwd: tmpDir,
          verificationPerformed: false,
        });
        assert.strictEqual(audit.ok, true);
        const auditNeg = grounding.auditResponseClaims({
          answer: 'See `../' + path.basename(siblingDir) + '/secret.js`.',
          cwd: tmpDir,
          verificationPerformed: true,
        });
        assert.strictEqual(auditNeg.ok, true, 'paths outside root must not be flagged as missing workspace files');
      } finally {
        fs.rmSync(siblingDir, { recursive: true, force: true });
      }
      const snippet = grounding.findClosestSnippet('alpha\nbetaMatch()\ngammaMatch()\ndelta', 'WRONG_FIRST_LINE\nbetaMatch()\ngammaMatch()');
      assert.ok(snippet && snippet.snippet.includes('betaMatch()'));

      // ignorefile.js: escaped spaces/globs and nested .gitignore cache invalidation
      const igRoot = path.join(tmpDir, 'ig');
      fs.mkdirSync(path.join(igRoot, 'nested'), { recursive: true });
      fs.writeFileSync(path.join(igRoot, '.gitignore'), 'my\\ file.txt\nliteral\\*.log\n');
      const m1 = parseGitignore(igRoot);
      assert.strictEqual(m1.ignored('my file.txt', false), true);
      assert.strictEqual(m1.ignored('literal*.log', false), true);
      assert.strictEqual(m1.ignored('literal_abc.log', false), false);
      fs.writeFileSync(path.join(igRoot, 'nested', '.gitignore'), '*.tmp\n');
      const m2 = parseGitignore(igRoot);
      assert.strictEqual(m2.ignored('nested/foo.tmp', false), true);

      // file-read.js: UTF-8 boundary-safe slice + EOF paging message
      const utfBig = path.join(tmpDir, 'utf8.txt');
      fs.writeFileSync(utfBig, 'a'.repeat(5) + '€'.repeat(20) + '\nline2\n');
      const slice = fileRead.readTextSlice(utfBig, 6, 10, fs.statSync(utfBig).size);
      assert.ok(!slice.includes('\uFFFD'), 'split UTF-8 boundaries should trim cleanly instead of emitting replacement chars');
      const eofRes = fileRead.readFileWith({ path: utfBig, start_line: 99 }, tmpDir, {
        argumentString: (a, k) => String(a[k] || ''),
        maxReadBytes: 256 * 1024,
        groundingModule: null,
        makeResult: (ok, content) => ({ ok, content }),
      });
      assert.ok(eofRes.ok && eofRes.content.includes('EOF: file has'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  // 6. Hybrid Search + LSP Mux + ANSI + Updater
  {
    // hybrid-search: removeDocument cleans vocab/trigrams; single-term doesn't get multi-term proximity boost
    const idx = new hybridSearch.HybridCorpusIndex();
    idx.addDocument({ id: 'a.js', path: 'a.js', text: 'zxqUniqueAlpha zxqUniqueAlpha' });
    idx.addDocument({ id: 'b.js', path: 'b.js', text: 'commonWord zxqUniqueBeta' });
    assert.strictEqual(idx.vocab.has('zxquniquealpha'), true);
    idx.removeDocument('a.js');
    assert.strictEqual(idx.vocab.has('zxquniquealpha'), false);
    assert.strictEqual(idx.suggestFuzzy('zxqUniqueAlph').length, 0);

    // lsp-mux: earliest delimiter wins in mixed \n\n / \r\n\r\n stream; JS regex & template holes don't false-alarm
    const framer = new lspMuxMod.JsonRpcStreamFramer();
    const p1 = JSON.stringify({ jsonrpc: '2.0', id: 1, result: 'lf' });
    const p2 = JSON.stringify({ jsonrpc: '2.0', id: 2, result: 'crlf' });
    const mixed = `Content-Length: ${Buffer.byteLength(p1)}\n\n${p1}Content-Length: ${Buffer.byteLength(p2)}\r\n\r\n${p2}`;
    const decoded = framer.push(mixed);
    assert.strictEqual(decoded.messages.length, 2);
    assert.strictEqual(decoded.messages[0].result, 'lf');
    assert.strictEqual(decoded.messages[1].result, 'crlf');

    const mux = new lspMuxMod.LspMultiplexer();
    const jsBuf = mux.openDocument('clean.js', 'const re = /[\'"]\\//;\nconst s = `hi ${fn({ a: 1 })}`;\n');
    assert.strictEqual(jsBuf.diagnostics.length, 0);
    mux.closeDocument('clean.js');

    // ansi: ZWJ / skin-tone / flag grapheme cluster widths and safe clip
    assert.strictEqual(ansi.visibleWidth('👨‍👩‍👧'), 2);
    assert.strictEqual(ansi.visibleWidth('👍🏽'), 2);
    assert.strictEqual(ansi.visibleWidth('🇺🇸'), 2);
    const clipped = ansi.clip('👨‍👩‍👧 hello', 4);
    assert.ok(ansi.visibleWidth(clipped) <= 4);
    assert.ok(clipped.startsWith('👨‍👩‍👧'));

    // compositor: wide ZWJ emoji + trailing text stays in ONE grouped diff run without breaking on col 1
    const cgPrev = new compositor.CellGrid(10, 1);
    const cgNext = new compositor.CellGrid(10, 1);
    const written = cgNext.writeText(0, 0, '👨‍👩‍👧ok');
    assert.strictEqual(written, 4);
    const diffOut = compositor.renderDiffAnsi(cgPrev, cgNext, { noColor: true });
    assert.strictEqual((diffOut.match(/\x1b\[1;\d+H/g) || []).length, 1);
    assert.ok(diffOut.includes('👨‍👩‍👧ok'));

    // gateway/headers: plain object header lookup fallback
    assert.strictEqual(gwHeaders.parseRetryAfterMs({ 'Retry-After': '3' }), 3000);
    const cap = gwHeaders.parseCapacityHeaders({ 'x-ratelimit-remaining-requests': '42', 'x-ratelimit-limit-requests': '100' });
    assert.strictEqual(cap.remaining, 42);
    assert.strictEqual(cap.limit, 100);

    // updater: path traversal rejection + hack/ scanManagedHashes
    assert.strictEqual(updater.isManagedInstallPath('src/../../etc/passwd'), false);
    assert.strictEqual(updater.isManagedInstallPath('src/app.js'), true);
    assert.strictEqual(updater.isManagedInstallPath('hack/bridge.js'), true);
    const tmpUpd = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-upd-'));
    try {
      fs.mkdirSync(path.join(tmpUpd, 'hack'), { recursive: true });
      fs.writeFileSync(path.join(tmpUpd, 'hack', 'bridge.js'), 'module.exports = {};\n');
      const hashes = updater.scanManagedHashes(tmpUpd);
      assert.ok(hashes['hack/bridge.js']);
    } finally {
      fs.rmSync(tmpUpd, { recursive: true, force: true });
    }
  }
}

if (require.main === module) {
  runRuntimeToolsUnitTests()
    .then(() => console.log('Runtime tools unit tests passed.'))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = { runRuntimeToolsUnitTests };
