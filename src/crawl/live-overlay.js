'use strict';

// Injects a CSP-safe live DOM extraction overlay + bottom Shadow DOM status HUD
// directly into any real webpage loaded in WebKitGTK during `hhr --crawl --gui`.
function buildLiveOverlayScript(meta = {}) {
  const initialMeta = JSON.stringify({
    crawled: Number(meta.crawled) || 0,
    queued: Number(meta.queued) || 0,
    findings: Number(meta.findings) || 0,
    maxPages: Number(meta.maxPages) || 8,
    target: String(meta.target || ''),
  });

  return `(() => {
    if (window.__hhrCrawlRunning) return;
    window.__hhrCrawlRunning = true;
    const META = ${initialMeta};
    const post = (payload) => {
      try {
        if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.hhrBridge) {
          window.webkit.messageHandlers.hhrBridge.postMessage(JSON.stringify(payload));
        }
      } catch (_) {}
    };

    // Guard against hanging forever on heavy SPAs
    let aborted = false;
    const overlayRoot = document.createElement('div');
    overlayRoot.id = '__hhr_crawl_overlay';
    overlayRoot.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483645;overflow:hidden;';

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;';
    overlayRoot.appendChild(svg);

    const hudHost = document.createElement('div');
    hudHost.id = '__hhr_crawl_hud_host';
    hudHost.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;pointer-events:auto;';
    const shadow = hudHost.attachShadow({ mode: 'open' });
    const bar = document.createElement('div');
    bar.style.cssText = [
      'display:flex;align-items:center;justify-content:space-between;gap:14px;',
      'margin:10px 14px;padding:10px 14px;border-radius:12px;',
      'background:rgba(14,17,23,0.92);backdrop-filter:blur(10px);',
      'border:1px solid rgba(56,189,248,0.45);box-shadow:0 10px 30px rgba(0,0,0,0.45);',
      'color:#f1f5f9;font:12.5px/1.35 system-ui,-apple-system,Segoe UI,sans-serif;',
    ].join('');

    const left = document.createElement('div');
    left.style.cssText = 'display:flex;align-items:center;gap:10px;min-width:0;flex:1;';
    const dot = document.createElement('span');
    dot.style.cssText = 'width:9px;height:9px;border-radius:50%;background:#22d3ee;box-shadow:0 0 10px #22d3ee;flex-shrink:0;';
    const urlLbl = document.createElement('span');
    urlLbl.style.cssText = 'font-family:ui-monospace,monospace;font-size:12px;color:#e2e8f0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    urlLbl.textContent = location.href;
    left.appendChild(dot);
    left.appendChild(urlLbl);

    const mid = document.createElement('div');
    mid.style.cssText = 'display:flex;align-items:center;gap:12px;flex-shrink:0;font-family:ui-monospace,monospace;font-size:11.5px;color:#94a3b8;';
    const statsSpan = document.createElement('span');
    const syncStats = (extraFindings = 0) => {
      statsSpan.textContent = \`Crawled: \${META.crawled}/\${META.crawled + META.queued} · Findings: \${META.findings + extraFindings}\`;
    };
    syncStats(0);
    mid.appendChild(statsSpan);

    const stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.textContent = 'Stop & Compile';
    stopBtn.style.cssText = [
      'border:1px solid rgba(244,63,94,0.65);background:rgba(244,63,94,0.18);color:#fecdd3;',
      'padding:6px 12px;border-radius:8px;font-weight:600;font-size:12px;cursor:pointer;flex-shrink:0;',
    ].join('');
    stopBtn.onclick = () => {
      aborted = true;
      stopBtn.disabled = true;
      stopBtn.textContent = 'Compiling…';
      post({ op: 'crawl_stop_compile' });
    };

    bar.appendChild(left);
    bar.appendChild(mid);
    bar.appendChild(stopBtn);
    shadow.appendChild(bar);

    (document.body || document.documentElement).appendChild(overlayRoot);
    (document.body || document.documentElement).appendChild(hudHost);

    const PALETTE = {
      heading: ['#38bdf8', 'rgba(56,189,248,0.14)', 'HEADING'],
      paragraph: ['#a855f7', 'rgba(168,85,247,0.11)', 'FACT'],
      table: ['#22c55e', 'rgba(34,197,94,0.12)', 'TABLE'],
      code: ['#f59e0b', 'rgba(245,158,11,0.12)', 'CODE'],
      link: ['#f43f5e', 'rgba(244,63,94,0.12)', 'LINK'],
    };

    const drawNodeBox = (rect, kind, prevCenter) => {
      const [stroke, fill, tag] = PALETTE[kind] || PALETTE.paragraph;
      const box = document.createElement('div');
      box.style.cssText = [
        'position:absolute;pointer-events:none;border-radius:4px;',
        \`left:\${Math.max(2, rect.left - 2)}px;top:\${Math.max(2, rect.top - 2)}px;\`,
        \`width:\${Math.min(window.innerWidth - 8, rect.width + 4)}px;height:\${Math.min(180, rect.height + 4)}px;\`,
        \`border:1.5px solid \${stroke};background:\${fill};box-shadow:0 0 12px \${stroke}44;\`,
      ].join('');
      const badge = document.createElement('span');
      badge.textContent = tag;
      badge.style.cssText = [
        \`position:absolute;top:-15px;left:0;background:\${stroke};color:#090d16;\`,
        'font:700 9.5px/1.2 ui-monospace,monospace;padding:1px 5px;border-radius:3px;letter-spacing:0.04em;',
      ].join('');
      box.appendChild(badge);
      overlayRoot.appendChild(box);
      setTimeout(() => { box.style.opacity = '0.35'; box.style.transition = 'opacity .5s ease'; }, 650);

      const cx = rect.left + Math.min(rect.width, 220) * 0.5;
      const cy = rect.top + Math.min(rect.height, 80) * 0.5;
      if (prevCenter) {
        const line = document.createElementNS(svgNS, 'line');
        line.setAttribute('x1', String(prevCenter.x));
        line.setAttribute('y1', String(prevCenter.y));
        line.setAttribute('x2', String(cx));
        line.setAttribute('y2', String(cy));
        line.setAttribute('stroke', stroke);
        line.setAttribute('stroke-width', '1.4');
        line.setAttribute('stroke-opacity', '0.78');
        svg.appendChild(line);
        const nodeDot = document.createElementNS(svgNS, 'circle');
        nodeDot.setAttribute('cx', String(cx));
        nodeDot.setAttribute('cy', String(cy));
        nodeDot.setAttribute('r', '3.5');
        nodeDot.setAttribute('fill', stroke);
        svg.appendChild(nodeDot);
      }
      return { x: cx, y: cy };
    };

    const normalizeLink = (href) => {
      try {
        const u = new URL(href, location.href);
        if (!/^https?:$/.test(u.protocol)) return '';
        u.hash = '';
        return u.href;
      } catch (_) { return ''; }
    };

    const candidates = Array.from(document.querySelectorAll('h1, h2, h3, article p, main p, p, table, pre, li'))
      .filter((el) => {
        if (!el || el.closest('#__hhr_crawl_overlay, #__hhr_crawl_hud_host, nav, footer, aside')) return false;
        const txt = String(el.innerText || '').trim();
        if (!txt) return false;
        if (el.tagName === 'P' && txt.length < 35) return false;
        const r = el.getBoundingClientRect();
        return r.width > 30 && r.height > 10;
      })
      .slice(0, 36);

    const blocks = [];
    const seenTexts = new Set();
    let idx = 0;
    let prevCenter = null;

    const extractOutboundLinks = () => {
      const links = [];
      const seen = new Set();
      for (const a of Array.from(document.querySelectorAll('a[href]')).slice(0, 160)) {
        if (a.closest('#__hhr_crawl_hud_host, nav, footer')) continue;
        const u = normalizeLink(a.getAttribute('href'));
        const text = String(a.innerText || '').trim().slice(0, 120);
        if (!u || seen.has(u) || text.length < 3) continue;
        seen.add(u);
        links.push({ url: u, text });
        if (links.length >= 25) break;
      }
      return links;
    };

    const finishExtraction = () => {
      if (aborted) return;
      const links = extractOutboundLinks();
      const rawText = blocks.map((b) => b.text).join('\\n\\n');
      const descEl = document.querySelector('meta[name="description"]');
      post({
        op: 'crawl_extracted',
        url: location.href,
        title: String(document.title || location.href).trim(),
        description: descEl ? String(descEl.getAttribute('content') || '').trim() : '',
        markdown: rawText.slice(0, 24000),
        blocks,
        links,
        wordCount: rawText ? rawText.split(/\\s+/).length : 0,
      });
    };

    const stepNext = () => {
      if (aborted) return;
      if (idx >= candidates.length) {
        finishExtraction();
        return;
      }
      const el = candidates[idx++];
      const tag = el.tagName;
      const rawText = String(el.innerText || '').trim();
      const rect = el.getBoundingClientRect();
      if (rect.top < 24 || rect.bottom > window.innerHeight - 84) {
        try { el.scrollIntoView({ block: 'center', behavior: 'instant' }); } catch (_) {}
      }
      const visRect = el.getBoundingClientRect();
      const kind = /^H[1-3]$/.test(tag) ? 'heading'
        : tag === 'TABLE' ? 'table'
          : tag === 'PRE' ? 'code'
            : tag === 'LI' ? 'list'
              : 'paragraph';
      const normalized = rawText.replace(/\\s*\\[\\s*edit\\s*\\]\\s*/gi, ' ').replace(/\\s+/g, ' ').trim();
      if (normalized && !seenTexts.has(normalized)) {
        seenTexts.add(normalized);
        const formatted = kind === 'heading' ? \`## \${normalized}\`
          : kind === 'code' ? \`\\\`\\\`\\\`\\n\${rawText.slice(0, 1400)}\\n\\\`\\\`\\\`\`
            : kind === 'list' ? \`- \${normalized}\`
              : normalized;
        blocks.push({ kind, text: formatted.slice(0, 1800) });
      }
      if (visRect.width > 10 && visRect.height > 6 && visRect.top >= 0 && visRect.top < window.innerHeight - 60) {
        prevCenter = drawNodeBox(visRect, kind === 'list' ? 'link' : kind, prevCenter);
      }
      syncStats(blocks.length);
      setTimeout(stepNext, 90);
    };

    stepNext();
  })();`;
}

module.exports = { buildLiveOverlayScript };
