'use strict';

const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function runCrawlTests() {
  const tuiRoot = path.join(__dirname, '..', '..');
  const binPath = path.join(tuiRoot, 'bin', 'hhr.js');

  // 1. Help & arg parser
  const helpOut = execFileSync('node', [binPath, '--crawl', '--help'], { cwd: tuiRoot, encoding: 'utf8' });
  assert.ok(helpOut.includes('--crawl') && helpOut.includes('--gui') && helpOut.includes('--max-pages'));

  const { parseCrawlArgs } = require('../../src/cli/cmd-crawl');
  const p1 = parseCrawlArgs(['--crawl', '--gui', 'quantum', 'computing', '--max-pages', '4']);
  assert.strictEqual(p1.gui, true);
  assert.strictEqual(p1.target, 'quantum computing');
  assert.strictEqual(p1.maxPages, 4);

  // 2. Seed resolution & target URL/query detection
  const { looksLikeUrl, normalizeHttpUrl, crawlSlug, resolveCrawlTarget } = require('../../src/crawl/seed-resolver');
  assert.strictEqual(looksLikeUrl('https://en.wikipedia.org/wiki/Quantum_computing'), true);
  assert.strictEqual(looksLikeUrl('example.com'), true);
  assert.strictEqual(looksLikeUrl('quantum computing'), false);
  assert.strictEqual(normalizeHttpUrl('http://127.0.0.1:8080/'), '');
  assert.strictEqual(normalizeHttpUrl('example.com/docs#sec'), 'https://example.com/docs');
  assert.strictEqual(crawlSlug('quantum computing'), 'quantum-computing');

  const direct = await resolveCrawlTarget('example.com/guide');
  assert.strictEqual(direct.mode, 'url');
  assert.deepStrictEqual(direct.seedUrls, ['https://example.com/guide']);

  // 3. HTML extraction + deduplicated multi-page report synthesis
  const { htmlToMarkdown } = require('../../src/crawl/extractor');
  const parsed = htmlToMarkdown(`<!doctype html><html><head><title>Quantum Intro</title><meta name="description" content="Intro to qubits"></head>
    <body><nav>Nav Skip</nav><main><h1>Overview</h1><p>Quantum computing uses quantum bits known as qubits that can exist in superposition states.</p>
    <h2>Architecture</h2><table><tr><th>Gate</th><th>Effect</th></tr><tr><td>H</td><td>Superposition</td></tr></table>
    <pre><code>H |0> = (|0> + |1>) / sqrt(2)</code></pre>
    <a href="/wiki/Qubit">Learn about Qubits</a></main></body></html>`, 'https://example.org/quantum');
  assert.strictEqual(parsed.title, 'Quantum Intro');
  assert.ok(parsed.markdown.includes('# Overview') && !parsed.markdown.includes('Nav Skip'));
  assert.ok(parsed.links.some((l) => l.url === 'https://example.org/wiki/Qubit'));

  const tmpCrawlRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-crawl-test-'));
  try {
    const { synthesizeCrawlReport } = require('../../src/crawl/synthesizer');
    const page2 = htmlToMarkdown('<html><head><title>Qubits</title></head><body><h1>Overview</h1><p>Quantum computing uses quantum bits known as qubits that can exist in superposition states.</p><p>Entanglement links two or more qubits across distance in quantum circuits.</p></body></html>', 'https://example.org/qubits');
    const report = synthesizeCrawlReport({
      target: 'quantum computing',
      mode: 'query',
      outDir: path.join(tmpCrawlRoot, 'quantum-computing'),
      pages: [parsed, page2],
    });
    assert.strictEqual(report.ok, true);
    assert.ok(fs.existsSync(report.reportPath));
    assert.ok(fs.existsSync(path.join(report.outDir, 'index.json')));
    assert.ok(fs.existsSync(path.join(report.outDir, 'pages', '01-example.org.md')));
    // Duplicate paragraph across both pages is deduplicated (appears only once)
    const matches = report.reportMarkdown.match(/Quantum computing uses quantum bits known as qubits/g) || [];
    assert.strictEqual(matches.length, 1);
    assert.ok(report.reportMarkdown.includes('Entanglement links two or more qubits'));
    assert.ok(report.reportMarkdown.includes('[[1](https://example.org/quantum)]'));

    // 4. Live overlay JS syntax & Report HTML builder
    const { buildLiveOverlayScript } = require('../../src/crawl/live-overlay');
    const { buildCrawlReportHtml } = require('../../src/crawl/report-view');
    const overlayScript = buildLiveOverlayScript({ crawled: 1, queued: 3, findings: 12, target: 'quantum computing' });
    new Function(overlayScript);
    assert.ok(overlayScript.includes('Stop & Compile') && overlayScript.includes('crawl_extracted'));

    const reportHtml = buildCrawlReportHtml(report);
    const mScript = /<script>([\s\S]*?)<\/script>/.exec(reportHtml);
    assert.ok(mScript);
    new Function(mScript[1]);
    assert.ok(reportHtml.includes('id="qaForm"') && reportHtml.includes('Copy Markdown'));

    // 5. CLI --crawl --gui --selftest + default GUI behavior + native bindings
    const { buildLauncherHtml } = require('../../src/cli/cmd-crawl');
    assert.ok(buildLauncherHtml().includes('crawl_start_target'));

    const prevDisplay = process.env.DISPLAY;
    process.env.DISPLAY = ':99';
    try {
      assert.strictEqual(parseCrawlArgs(['--crawl', 'rust']).gui, true, 'desktop crawl defaults to GUI');
      assert.strictEqual(parseCrawlArgs(['--crawl', '--headless', 'rust']).gui, false);
      assert.strictEqual(parseCrawlArgs(['--crawl', '--no-gui', 'rust']).gui, false);
      assert.strictEqual(parseCrawlArgs(['--crawl', '--json', 'rust']).gui, false);
    } finally {
      if (prevDisplay === undefined) delete process.env.DISPLAY;
      else process.env.DISPLAY = prevDisplay;
    }

    const nativeHost = require('../../gui/native/native-host');
    const addon = nativeHost.loadAddon();
    assert.strictEqual(typeof addon.loadUri, 'function', 'native GUI addon must export loadUri');
    assert.strictEqual(typeof addon.loadHtml, 'function', 'native GUI addon must export loadHtml');

    const selftest = JSON.parse(execFileSync('node', [binPath, '--crawl', '--gui', 'quantum computing', '--selftest'], { cwd: tuiRoot, encoding: 'utf8' }));
    assert.strictEqual(selftest.ok, true);
  } finally {
    fs.rmSync(tmpCrawlRoot, { recursive: true, force: true });
  }

  return { ok: true };
}

module.exports = { runCrawlTests };
