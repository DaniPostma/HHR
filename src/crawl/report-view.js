'use strict';

function escHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderReportMarkdownHtml(md) {
  const lines = String(md || '').split(/\r?\n/);
  const out = [];
  let inCode = false;
  let codeBuf = [];
  let inList = false;
  let inTable = false;
  let tableRows = [];

  const flushList = () => { if (inList) { out.push('</ul>'); inList = false; } };
  const flushTable = () => {
    if (!inTable) return;
    const rows = tableRows.filter((r) => !/^\|\s*---/.test(r.trim()));
    if (rows.length) {
      out.push('<div class="tbl-wrap"><table>');
      rows.forEach((row, idx) => {
        const cells = row.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
        const tag = idx === 0 ? 'th' : 'td';
        out.push(`<tr>${cells.map((c) => `<${tag}>${inlineMd(c)}</${tag}>`).join('')}</tr>`);
      });
      out.push('</table></div>');
    }
    inTable = false;
    tableRows = [];
  };

  function inlineMd(raw) {
    let html = escHtml(raw);
    html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    return html;
  }

  for (const raw of lines) {
    if (/^```/.test(raw.trim())) {
      flushList();
      flushTable();
      if (!inCode) { inCode = true; codeBuf = []; }
      else {
        out.push(`<pre><code>${escHtml(codeBuf.join('\n'))}</code></pre>`);
        inCode = false;
      }
      continue;
    }
    if (inCode) { codeBuf.push(raw); continue; }
    if (raw.trim().startsWith('|') && raw.trim().endsWith('|')) {
      flushList();
      inTable = true;
      tableRows.push(raw.trim());
      continue;
    }
    flushTable();
    const h = /^(#{1,3})\s+(.+)$/.exec(raw);
    if (h) {
      flushList();
      const lvl = h[1].length;
      out.push(`<h${lvl}>${inlineMd(h[2])}</h${lvl}>`);
      continue;
    }
    if (raw.startsWith('> ')) {
      flushList();
      out.push(`<div class="meta-quote">${inlineMd(raw.slice(2))}</div>`);
      continue;
    }
    const li = /^-\s+(.+)$/.exec(raw);
    if (li) {
      if (!inList) { out.push('<ul>'); inList = true; }
      out.push(`<li>${inlineMd(li[1])}</li>`);
      continue;
    }
    flushList();
    if (raw.trim()) out.push(`<p>${inlineMd(raw.trim())}</p>`);
  }
  flushList();
  flushTable();
  return out.join('\n');
}

function buildCrawlReportHtml(reportData = {}) {
  const target = String(reportData.target || 'Crawl Report');
  const displayPath = String(reportData.displayReportPath || reportData.reportPath || '');
  const reportMarkdown = String(reportData.reportMarkdown || '');
  const bodyHtml = renderReportMarkdownHtml(reportMarkdown);
  const rawMdJson = JSON.stringify(reportMarkdown);
  const targetJson = JSON.stringify(target);

  return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>HHR Crawl Report — ${escHtml(target)}</title>
<style>
  :root {
    --bg: #0c0f16; --surface: #131823; --card: #181f2e; --border: rgba(148,163,184,0.16);
    --fg: #eef2f7; --muted: #94a3b8; --accent: #38bdf8; --ok: #34d399;
    --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    --ui: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; background: var(--bg); color: var(--fg); font-family: var(--ui); }
  .shell { display: flex; flex-direction: column; height: 100vh; }
  .topbar {
    height: 54px; padding: 0 20px; background: var(--surface); border-bottom: 1px solid var(--border);
    display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-shrink: 0;
  }
  .brand { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--ok); box-shadow: 0 0 10px var(--ok); flex-shrink: 0; }
  .title { font-weight: 600; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .path-pill { font-family: var(--mono); font-size: 11px; color: var(--muted); background: var(--card); border: 1px solid var(--border); padding: 3px 8px; border-radius: 999px; }
  .actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
  .btn {
    border: 1px solid var(--border); background: var(--card); color: var(--fg); font-size: 12px; font-weight: 500;
    padding: 6px 12px; border-radius: 8px; cursor: pointer;
  }
  .btn:hover { border-color: var(--accent); }
  .main { flex: 1; overflow-y: auto; padding: 26px 24px 120px; }
  .doc { max-width: 900px; margin: 0 auto; }
  h1 { margin: 0 0 10px; font-size: 24px; letter-spacing: -0.02em; }
  h2 { margin: 28px 0 10px; font-size: 17px; color: var(--accent); border-bottom: 1px solid var(--border); padding-bottom: 6px; }
  h3 { margin: 18px 0 8px; font-size: 15px; }
  p, li { line-height: 1.62; color: var(--fg); font-size: 14px; }
  ul { padding-left: 20px; }
  li { margin: 6px 0; }
  a { color: var(--accent); text-decoration: none; }
  a:hover { text-decoration: underline; }
  code { font-family: var(--mono); font-size: 12.5px; background: var(--card); padding: 2px 5px; border-radius: 5px; }
  pre { background: #090c12; border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; overflow-x: auto; }
  pre code { background: none; padding: 0; }
  .meta-quote {
    margin: 10px 0 18px; padding: 10px 14px; border-left: 3px solid var(--accent);
    background: var(--surface); border-radius: 0 8px 8px 0; color: var(--muted); font-size: 12.5px;
  }
  .tbl-wrap { overflow-x: auto; margin: 12px 0; border: 1px solid var(--border); border-radius: 10px; }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  th, td { text-align: left; padding: 8px 11px; border-bottom: 1px solid var(--border); }
  th { background: var(--surface); color: var(--muted); font-weight: 600; }
  .qa-section { margin-top: 28px; display: flex; flex-direction: column; gap: 12px; }
  .qa-card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 12px 14px; }
  .qa-q { font-weight: 600; color: var(--accent); font-size: 13px; margin-bottom: 6px; }
  .qa-a { font-size: 13.5px; line-height: 1.58; white-space: pre-wrap; }
  .composer-wrap {
    padding: 12px 20px 14px; background: var(--surface); border-top: 1px solid var(--border); flex-shrink: 0;
  }
  .composer {
    max-width: 900px; margin: 0 auto; display: flex; align-items: center; gap: 10px;
    background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 6px 8px 6px 14px;
  }
  .composer input {
    flex: 1; background: transparent; border: none; outline: none; color: var(--fg); font: 13.5px/1.4 var(--ui);
  }
  .send-btn {
    border: none; background: var(--accent); color: #090d16; font-weight: 600; font-size: 12.5px;
    padding: 7px 14px; border-radius: 8px; cursor: pointer;
  }
  .send-btn:disabled { opacity: 0.5; cursor: default; }
</style>
</head>
<body>
<div class="shell">
  <header class="topbar">
    <div class="brand">
      <span class="dot"></span>
      <span class="title">Crawl Report · ${escHtml(target)}</span>
      <span class="path-pill" title="${escHtml(displayPath)}">${escHtml(displayPath)}</span>
    </div>
    <div class="actions">
      <button class="btn" id="copyBtn">Copy Markdown</button>
      <button class="btn" id="exportBtn">Open Archive Path</button>
    </div>
  </header>
  <main class="main" id="mainScroll">
    <div class="doc">
      ${bodyHtml}
      <div class="qa-section" id="qaFeed"></div>
    </div>
  </main>
  <footer class="composer-wrap">
    <form class="composer" id="qaForm">
      <input id="qaInput" type="text" placeholder="Ask a follow-up question about this compiled crawl report…" autocomplete="off" />
      <button class="send-btn" id="qaSend" type="submit">Ask HHR</button>
    </form>
  </footer>
</div>
<script>
(() => {
  const RAW_MD = ${rawMdJson};
  const TARGET = ${targetJson};
  const post = (p) => {
    if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.hhrBridge) {
      window.webkit.messageHandlers.hhrBridge.postMessage(JSON.stringify(p));
    }
  };
  document.getElementById('copyBtn').onclick = async () => {
    try {
      await navigator.clipboard.writeText(RAW_MD);
      const b = document.getElementById('copyBtn');
      b.textContent = 'Copied ✓';
      setTimeout(() => { b.textContent = 'Copy Markdown'; }, 1400);
    } catch (_) {
      post({ op: 'crawl_copy', target: TARGET });
    }
  };
  document.getElementById('exportBtn').onclick = () => post({ op: 'crawl_reveal', target: TARGET });

  let seq = 0;
  const qaFeed = document.getElementById('qaFeed');
  const qaInput = document.getElementById('qaInput');
  const qaSend = document.getElementById('qaSend');
  const pendingCards = new Map();

  window.__hhrCrawlReceive = (msg) => {
    if (!msg || msg.op !== 'crawl_followup_result') return;
    const bodyEl = pendingCards.get(msg.id);
    if (bodyEl) {
      bodyEl.textContent = msg.ok ? (msg.answer || '(empty response)') : ('Error: ' + (msg.error || 'failed'));
      pendingCards.delete(msg.id);
    }
    qaSend.disabled = false;
    qaSend.textContent = 'Ask HHR';
    document.getElementById('mainScroll').scrollTop = document.getElementById('mainScroll').scrollHeight;
  };

  document.getElementById('qaForm').onsubmit = (e) => {
    e.preventDefault();
    const q = String(qaInput.value || '').trim();
    if (!q || qaSend.disabled) return;
    qaInput.value = '';
    qaSend.disabled = true;
    qaSend.textContent = 'Thinking…';
    const id = ++seq;
    const card = document.createElement('div');
    card.className = 'qa-card';
    const qEl = document.createElement('div');
    qEl.className = 'qa-q';
    qEl.textContent = 'Q: ' + q;
    const aEl = document.createElement('div');
    aEl.className = 'qa-a';
    aEl.textContent = 'Synthesizing answer from report…';
    card.appendChild(qEl);
    card.appendChild(aEl);
    qaFeed.appendChild(card);
    pendingCards.set(id, aEl);
    document.getElementById('mainScroll').scrollTop = document.getElementById('mainScroll').scrollHeight;
    post({ op: 'crawl_followup', id, question: q });
  };
})();
</script>
</body>
</html>`;
}

module.exports = { renderReportMarkdownHtml, buildCrawlReportHtml };
