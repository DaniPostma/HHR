'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { resolveCrawlTarget, crawlStorageDir, normalizeHttpUrl } = require('../crawl/seed-resolver');
const { synthesizeCrawlReport } = require('../crawl/synthesizer');
const { runHeadlessCrawl, extractPageLinks } = require('../crawl/crawler');
const { buildLiveOverlayScript } = require('../crawl/live-overlay');
const { buildCrawlReportHtml } = require('../crawl/report-view');
const { createSpinner, formatCliAnswer, formatCliError } = require('./format-output');
const { crawlUsage } = require('./help');

function parseCrawlArgs(argv) {
  const opts = {
    target: '',
    gui: false,
    guiExplicit: false,
    headless: false,
    maxPages: 6,
    maxDepth: 1,
    sameOrigin: false,
    json: false,
    dryRun: false,
    selftest: false,
    help: false,
  };
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--crawl' || arg === 'crawl') continue;
    if (arg === '--gui') { opts.gui = true; opts.guiExplicit = true; }
    else if (arg === '--headless' || arg === '--no-gui') { opts.headless = true; opts.gui = false; }
    else if (arg === '--json') opts.json = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--selftest' || arg === '--self-test') opts.selftest = true;
    else if (arg === '--same-origin') opts.sameOrigin = true;
    else if (arg === '--max-pages') opts.maxPages = Number(argv[++i]) || 6;
    else if (arg.startsWith('--max-pages=')) opts.maxPages = Number(arg.slice('--max-pages='.length)) || 6;
    else if (arg === '--depth' || arg === '--max-depth') opts.maxDepth = Number(argv[++i]) || 1;
    else if (arg.startsWith('--depth=')) opts.maxDepth = Number(arg.slice('--depth='.length)) || 1;
    else if (arg.startsWith('--crawl=')) positional.push(arg.slice('--crawl='.length));
    else if (arg === '-h' || arg === '--help') opts.help = true;
    else positional.push(arg);
  }
  opts.target = positional.join(' ').trim();
  const hasDisplay = Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
  if (!opts.gui && !opts.headless && !opts.json && !opts.dryRun && hasDisplay) {
    opts.gui = true;
  }
  return opts;
}

function buildLauncherHtml(opts = {}) {
  const maxPages = Number(opts.maxPages) || 6;
  const maxDepth = Number(opts.maxDepth) || 1;
  const sameOriginChecked = opts.sameOrigin ? 'checked' : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>HHR Live Crawler</title>
  <style>
    *{box-sizing:border-box}
    body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#0b0f17;color:#e2e8f0;font:14px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;}
    .card{width:min(580px,92vw);padding:28px 30px;border-radius:16px;background:#111827;border:1px solid rgba(56,189,248,.35);box-shadow:0 22px 60px rgba(0,0,0,.55);}
    .badge{display:inline-flex;align-items:center;gap:8px;font:600 12px/1 ui-monospace,monospace;color:#38bdf8;letter-spacing:.04em;text-transform:uppercase;margin-bottom:10px;}
    .dot{width:8px;height:8px;border-radius:50%;background:#38bdf8;box-shadow:0 0 10px #38bdf8;}
    h1{margin:0 0 6px;font-size:20px;color:#f8fafc;font-weight:650;}
    p{margin:0 0 18px;color:#94a3b8;font-size:13px;}
    form{display:flex;flex-direction:column;gap:12px;}
    .row{display:flex;gap:10px;}
    input[type=text],input[type=number]{background:#0b1220;border:1px solid #334155;color:#f8fafc;border-radius:10px;padding:11px 13px;font-size:14px;outline:none;}
    input[type=text]{flex:1;}
    input:focus{border-color:#38bdf8;box-shadow:0 0 0 3px rgba(56,189,248,.16);}
    button{background:#38bdf8;color:#08101c;border:0;border-radius:10px;padding:11px 18px;font-weight:700;font-size:13.5px;cursor:pointer;}
    button:hover{background:#7dd3fc;}
    .opts{display:flex;flex-wrap:wrap;gap:14px;align-items:center;color:#94a3b8;font-size:12.5px;}
    .opts label{display:inline-flex;align-items:center;gap:6px;}
    .opts input[type=number]{width:66px;padding:5px 8px;font-size:12.5px;}
  </style></head><body><div class="card">
    <div class="badge"><span class="dot"></span> HHR WebKitGTK6 Live Crawler</div>
    <h1>Crawl URL or Research Topic</h1>
    <p>Enter any website URL or search query. HHR will browse live pages, extract structured evidence, and compile an interactive Markdown report.</p>
    <form id="f">
      <div class="row">
        <input id="q" type="text" placeholder="https://docs.python.org or &quot;rust async runtimes&quot;" autofocus required />
        <button type="submit">Start Crawl</button>
      </div>
      <div class="opts">
        <label>Max pages <input id="mp" type="number" min="1" max="30" value="${maxPages}" /></label>
        <label>Depth <input id="dp" type="number" min="0" max="4" value="${maxDepth}" /></label>
        <label><input id="so" type="checkbox" ${sameOriginChecked}/> Same origin only</label>
      </div>
    </form>
  </div>
  <script>
    document.getElementById('f').addEventListener('submit', function(ev) {
      ev.preventDefault();
      var target = document.getElementById('q').value.trim();
      if (!target) return;
      var payload = {
        op: 'crawl_start_target',
        target: target,
        maxPages: Number(document.getElementById('mp').value) || 6,
        maxDepth: Number(document.getElementById('dp').value) || 1,
        sameOrigin: Boolean(document.getElementById('so').checked)
      };
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.hhrBridge) {
        window.webkit.messageHandlers.hhrBridge.postMessage(JSON.stringify(payload));
      }
    });
  </script></body></html>`;
}

function buildSplashHtml(target) {
  const safe = String(target || '').replace(/[<>&"]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[ch]));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>HHR Crawl</title>
  <style>
    body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#0c0f16;color:#e2e8f0;font:15px/1.5 system-ui,sans-serif;}
    .box{padding:26px 32px;border-radius:14px;background:#131823;border:1px solid rgba(56,189,248,.35);text-align:center;max-width:480px;}
    .t{font-weight:600;font-size:17px;color:#38bdf8;margin-bottom:8px;}
    .s{color:#94a3b8;font-size:13px;}
  </style></head><body><div class="box"><div class="t">HHR Live Crawler</div><div class="s">Resolving seeds for <b>${safe}</b>…</div></div></body></html>`;
}

async function runGuiCrawl(opts) {
  if (opts.selftest) {
    const html = buildCrawlReportHtml({
      target: opts.target || 'selftest',
      displayReportPath: '~/.local/share/hhr-ai/crawls/selftest/report.md',
      reportMarkdown: '# Crawl Report: selftest\n\n## Executive Summary\n\nOK [[1](https://example.com)]\n',
    });
    const overlay = buildLiveOverlayScript({ crawled: 0, queued: 1, findings: 0, target: opts.target || 'selftest' });
    console.log(JSON.stringify({ ok: html.includes('qaForm') && overlay.includes('crawl_extracted'), mode: 'crawl-gui' }));
    process.exitCode = 0;
    return;
  }

  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    console.error(formatCliError('crawl GUI requires a desktop session (no DISPLAY or WAYLAND_DISPLAY)', {
      hints: ['Run with `--headless` or `--json` when on a headless terminal.'],
    }));
    process.exitCode = 1;
    return;
  }

  const nativeHost = require('../../gui/native/native-host');
  const buildSpinner = createSpinner(process.stderr, 'Preparing WebKitGTK window…');
  let addon;
  try {
    addon = nativeHost.loadAddon();
  } finally {
    buildSpinner.stop();
  }
  const probe = addon.probe();
  if (!probe || !probe.ok) {
    console.error(formatCliError(`crawl GUI unavailable: ${probe && probe.error ? probe.error : 'GTK4/WebKitGTK6 unavailable'}`, {
      hints: ['Run with `--headless` for CLI-only crawling.'],
    }));
    process.exitCode = 1;
    return;
  }

  let resolved = null;
  let outDir = '';
  let seedHosts = new Set();
  const seen = new Set();
  const queue = [];
  const pages = [];
  let findingsCount = 0;
  let activeItem = null;
  let pageTimer = null;
  let compiledReport = null;
  let compiling = false;

  const keepAlive = setInterval(() => {}, 60000);
  const finishApp = () => {
    if (pageTimer) clearTimeout(pageTimer);
    clearInterval(keepAlive);
  };

  const compileAndShowReport = () => {
    if (compiling || compiledReport || !resolved) return;
    compiling = true;
    if (pageTimer) { clearTimeout(pageTimer); pageTimer = null; }
    compiledReport = synthesizeCrawlReport({
      target: opts.target,
      mode: resolved.mode,
      slug: resolved.slug,
      outDir,
      pages,
    });
    const html = buildCrawlReportHtml({
      target: opts.target,
      displayReportPath: compiledReport.displayReportPath,
      reportPath: compiledReport.reportPath,
      reportMarkdown: compiledReport.reportMarkdown,
    });
    addon.loadHtml(html, 'https://hhr.local/report');
    process.stdout.write(`Saved crawl report -> ${compiledReport.displayReportPath}\n`);
  };

  const loadNextPage = () => {
    if (compiledReport || compiling) return;
    if (pages.length >= opts.maxPages || queue.length === 0) {
      compileAndShowReport();
      return;
    }
    activeItem = queue.shift();
    if (pageTimer) clearTimeout(pageTimer);
    pageTimer = setTimeout(() => {
      if (!compiledReport && !compiling) loadNextPage();
    }, 14000);
    addon.loadUri(activeItem.url);
  };

  const beginCrawlTarget = async (targetText) => {
    const clean = String(targetText || '').trim();
    if (!clean) return;
    opts.target = clean;
    resolved = null;
    outDir = '';
    seedHosts = new Set();
    seen.clear();
    queue.length = 0;
    pages.length = 0;
    findingsCount = 0;
    activeItem = null;
    compiledReport = null;
    compiling = false;
    addon.loadHtml(buildSplashHtml(clean), 'https://hhr.local/splash');
    try {
      resolved = await resolveCrawlTarget(clean, { maxSeeds: Math.min(opts.maxPages, 6) });
      outDir = crawlStorageDir(resolved.slug);
      seedHosts = new Set(resolved.seedUrls.map((u) => {
        try { return new URL(u).hostname; } catch { return ''; }
      }).filter(Boolean));
      for (const u of resolved.seedUrls) {
        seen.add(u);
        queue.push({ url: u, depth: 0 });
      }
      loadNextPage();
    } catch (err) {
      const safeMsg = String((err && err.message) || err).replace(/[<>&"]/g, '');
      addon.loadHtml(`<!doctype html><html><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#0c0f16;color:#fda4af;font:14px system-ui,sans-serif;"><div style="padding:24px 28px;border:1px solid rgba(244,63,94,.4);border-radius:12px;background:#131823;max-width:480px;"><b>Seed resolution failed:</b><br><br>${safeMsg}</div></body></html>`, 'https://hhr.local/error');
    }
  };

  addon.launch({
    title: opts.target ? `HHR Crawl — ${opts.target}` : 'HHR Live Crawler',
    theme: 'dark',
    width: 1280,
    height: 860,
    html: opts.target ? buildSplashHtml(opts.target) : buildLauncherHtml(opts),
    onClose: () => {
      finishApp();
      process.exit(0);
    },
    onMessage: async (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (!msg || typeof msg !== 'object') return;

      if (msg.op === 'crawl_start_target') {
        if (Number(msg.maxPages) > 0) opts.maxPages = Math.min(30, Math.max(1, Number(msg.maxPages)));
        if (Number(msg.maxDepth) >= 0) opts.maxDepth = Math.min(4, Math.max(0, Number(msg.maxDepth)));
        if (typeof msg.sameOrigin === 'boolean') opts.sameOrigin = msg.sameOrigin;
        await beginCrawlTarget(msg.target);
        return;
      }

      if (msg.op === 'page_loaded') {
        const uri = String(msg.url || '');
        if (!compiledReport && !compiling && /^https?:\/\//i.test(uri) && !uri.startsWith('https://hhr.local')) {
          const script = buildLiveOverlayScript({
            crawled: pages.length,
            queued: queue.length + 1,
            findings: findingsCount,
            maxPages: opts.maxPages,
            target: opts.target,
          });
          addon.evalJs(script);
        }
        return;
      }

      if (msg.op === 'crawl_stop_compile') {
        compileAndShowReport();
        return;
      }

      if (msg.op === 'crawl_extracted') {
        if (pageTimer) { clearTimeout(pageTimer); pageTimer = null; }
        if (compiledReport || compiling) return;
        const pageUrl = normalizeHttpUrl(msg.url) || (activeItem && activeItem.url) || '';
        const blocks = Array.isArray(msg.blocks) ? msg.blocks : [];
        findingsCount += blocks.length;
        if (pageUrl) {
          pages.push({
            url: pageUrl,
            title: String(msg.title || pageUrl),
            description: String(msg.description || ''),
            markdown: String(msg.markdown || ''),
            blocks,
            links: Array.isArray(msg.links) ? msg.links : [],
            wordCount: Number(msg.wordCount) || 0,
            fetchedAt: new Date().toISOString(),
          });
          extractPageLinks(
            msg.links,
            pageUrl,
            opts.maxDepth,
            activeItem ? activeItem.depth : 0,
            seen,
            queue,
            opts.sameOrigin,
            seedHosts,
          );
        }
        loadNextPage();
        return;
      }

      if (msg.op === 'crawl_reveal' && compiledReport) {
        addon.evalJs(`alert(${JSON.stringify(`Saved to: ${compiledReport.reportPath}`)});`);
        return;
      }

      if (msg.op === 'crawl_followup' && compiledReport) {
        try {
          const gateway = require('../gateway');
          const res = await gateway.ask({
            prompt: String(msg.question || ''),
            history: [
              {
                role: 'system',
                content: `You are HHR answering follow-up questions strictly from the compiled crawl report below. Cite source numbers/URLs when relevant.\n\n${compiledReport.reportMarkdown.slice(0, 22000)}`,
              },
            ],
          });
          const payload = {
            op: 'crawl_followup_result',
            id: msg.id,
            ok: Boolean(res && res.ok),
            answer: res && res.text ? res.text : '',
            error: res && res.error ? res.error : undefined,
          };
          addon.evalJs(`window.__hhrCrawlReceive && window.__hhrCrawlReceive(${JSON.stringify(payload)});`);
        } catch (err) {
          const payload = {
            op: 'crawl_followup_result',
            id: msg.id,
            ok: false,
            error: (err && err.message) || String(err),
          };
          addon.evalJs(`window.__hhrCrawlReceive && window.__hhrCrawlReceive(${JSON.stringify(payload)});`);
        }
      }
    },
  });

  if (opts.target) {
    await beginCrawlTarget(opts.target);
  }
}

async function runCrawlCli(argv) {
  const opts = parseCrawlArgs(argv);
  if (opts.help) {
    console.log(crawlUsage());
    process.exitCode = 0;
    return;
  }

  if (opts.gui && opts.selftest) {
    await runGuiCrawl(opts);
    return;
  }

  if (opts.dryRun) {
    if (!opts.target) {
      process.stderr.write(`${formatCliError('crawl requires a URL or search query', { hints: ['Example: `hhr --crawl "rust async"`', 'Run `hhr --crawl --help` for options.'] })}\n`);
      process.exitCode = 1;
      return;
    }
    const resolved = await resolveCrawlTarget(opts.target, { maxSeeds: Math.min(opts.maxPages, 6) });
    const outDir = crawlStorageDir(resolved.slug);
    if (opts.json) {
      console.log(JSON.stringify({ ok: true, dryRun: true, ...resolved, outDir }, null, 2));
    } else {
      console.log(`Target: ${opts.target} (${resolved.mode})`);
      console.log(`Archive: ${outDir}`);
      for (const u of resolved.seedUrls) console.log(`  - ${u}`);
    }
    process.exitCode = 0;
    return;
  }

  if (opts.gui) {
    await runGuiCrawl(opts);
    return;
  }

  if (!opts.target) {
    process.stderr.write(`${formatCliError('crawl requires a URL or search query in headless mode', { hints: ['Example: `hhr --crawl --headless "rust async"`', 'Run `hhr --crawl --help` for options.'] })}\n`);
    process.exitCode = 1;
    return;
  }

  const spinner = !opts.json ? createSpinner(process.stderr, `Crawling "${opts.target}"…`) : null;
  try {
    const result = await runHeadlessCrawl({
      target: opts.target,
      maxPages: opts.maxPages,
      maxDepth: opts.maxDepth,
      sameOrigin: opts.sameOrigin,
      onProgress: (ev) => {
        if (!spinner || !ev) return;
        if (ev.phase === 'fetch') spinner.update(`Crawling [${ev.crawled + 1}/${ev.maxPages}] ${ev.url}…`);
        else if (ev.phase === 'extracted') spinner.update(`Extracted ${ev.title || ev.url} (${ev.blocks} blocks)…`);
      },
    });
    if (spinner) spinner.stop();
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(formatCliAnswer(result.reportMarkdown, process.stdout));
      process.stderr.write(`Saved report -> ${result.displayReportPath}\n`);
    }
    process.exitCode = result.ok ? 0 : 1;
  } catch (err) {
    if (spinner) spinner.stop();
    process.stderr.write(`${formatCliError(`crawl failed: ${(err && err.message) || err}`)}\n`);
    process.exitCode = 1;
  }
}

module.exports = { parseCrawlArgs, runCrawlCli, runGuiCrawl, buildLauncherHtml };
