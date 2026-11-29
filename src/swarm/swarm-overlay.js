'use strict';

const DEFAULT_ZONES = Object.freeze([
  { id: 'zone-theme', key: 'theme', badge: 'Theme', color: '#22d3ee' },
  { id: 'zone-nav', key: 'nav', badge: 'Nav', color: '#60a5fa' },
  { id: 'zone-hero', key: 'hero', badge: 'Hero', color: '#a78bfa' },
  { id: 'zone-features', key: 'features', badge: 'Features', color: '#34d399' },
  { id: 'zone-showcase', key: 'showcase', badge: 'Showcase', color: '#fbbf24' },
  { id: 'zone-footer', key: 'footer', badge: 'Footer', color: '#f472b6' },
]);

const EXTRA_COLORS = ['#fb7185', '#2dd4bf', '#38bdf8', '#c084fc', '#4ade80', '#facc15'];

function escHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildSwarmCanvasHtml(options = {}) {
  const prompt = String(options.prompt || 'Untitled Site').trim();
  const agentCount = Math.max(1, Math.min(12, Number(options.agentCount) || 6));
  const outDisplay = String(options.outDisplay || './hhr-site/index.html');
  const bootConfig = JSON.stringify({
    prompt,
    agentCount,
    outDisplay,
    startedAt: Date.now(),
  });

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>HHR Swarm — ${escHtml(prompt.slice(0, 64))}</title>
  <style id="swarm-base-style">
    :root {
      --bg: #0d1117;
      --surface: #161b22;
      --surface-2: #1c2331;
      --text: #e6edf3;
      --muted: #8b949e;
      --accent: #22d3ee;
      --accent-2: #a78bfa;
      --border: rgba(148, 163, 184, 0.18);
      --radius: 14px;
      --font-sans: Inter, ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      min-height: 100%;
      background: var(--bg);
      color: var(--text);
      font-family: var(--font-sans);
      overflow-x: hidden;
      -webkit-font-smoothing: antialiased;
    }
    body.swarm-building { padding-bottom: 92px; }
    #swarm-canvas {
      position: relative;
      min-height: 100vh;
      width: 100%;
      background:
        radial-gradient(900px 420px at 15% -5%, rgba(34, 211, 238, 0.08), transparent 60%),
        radial-gradient(800px 380px at 85% 5%, rgba(167, 139, 250, 0.08), transparent 60%),
        var(--bg);
    }
    .swarm-zone {
      position: relative;
      min-height: 36px;
      transition: opacity 220ms ease, transform 220ms ease;
    }
    #zone-theme { min-height: 0; }
    .zone-placeholder {
      max-width: 1160px;
      margin: 14px auto;
      padding: 14px 18px;
      border-radius: 12px;
      border: 1px dashed rgba(148, 163, 184, 0.14);
      color: rgba(148, 163, 184, 0.55);
      font: 12px/1.4 var(--font-mono);
      display: flex;
      align-items: center;
      gap: 10px;
      background: rgba(22, 27, 34, 0.32);
    }
    .zone-placeholder .zp-dot {
      width: 7px;
      height: 7px;
      border-radius: 999px;
      background: currentColor;
      opacity: 0.7;
    }
    #zone-nav, #zone-hero, #zone-features, #zone-showcase, #zone-footer {
      width: 100%;
    }
  </style>
  <style id="zone-theme-style"></style>
</head>
<body class="swarm-building">
  <div id="swarm-canvas">
    <div id="zone-theme" class="swarm-zone" data-zone="theme"></div>
    <header id="zone-nav" class="swarm-zone" data-zone="nav">
      <div class="zone-placeholder"><span class="zp-dot"></span><span>#zone-nav · waiting for worker…</span></div>
    </header>
    <main id="swarm-main">
      <section id="zone-hero" class="swarm-zone" data-zone="hero">
        <div class="zone-placeholder"><span class="zp-dot"></span><span>#zone-hero · waiting for worker…</span></div>
      </section>
      <section id="zone-features" class="swarm-zone" data-zone="features">
        <div class="zone-placeholder"><span class="zp-dot"></span><span>#zone-features · waiting for worker…</span></div>
      </section>
      <section id="zone-showcase" class="swarm-zone" data-zone="showcase">
        <div class="zone-placeholder"><span class="zp-dot"></span><span>#zone-showcase · waiting for worker…</span></div>
      </section>
      <section id="zone-extra" class="swarm-zone" data-zone="extra" style="display:none;"></section>
    </main>
    <footer id="zone-footer" class="swarm-zone" data-zone="footer">
      <div class="zone-placeholder"><span class="zp-dot"></span><span>#zone-footer · waiting for worker…</span></div>
    </footer>
  </div>

  <script>
  (() => {
    const BOOT = ${bootConfig};
    const post = (payload) => {
      try {
        if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.hhrBridge) {
          window.webkit.messageHandlers.hhrBridge.postMessage(JSON.stringify(payload));
        }
      } catch (_) {}
    };

    // Fixed non-blocking Figma-style SVG + cursor overlay
    const overlayRoot = document.createElement('div');
    overlayRoot.id = '__hhr_swarm_overlay';
    overlayRoot.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;overflow:hidden;';
    document.documentElement.appendChild(overlayRoot);

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;';
    overlayRoot.appendChild(svg);

    const boxLayer = document.createElementNS(svgNS, 'g');
    const cursorLayer = document.createElementNS(svgNS, 'g');
    svg.appendChild(boxLayer);
    svg.appendChild(cursorLayer);

    // Shadow DOM telemetry HUD bar pinned at bottom
    const hudHost = document.createElement('div');
    hudHost.id = '__hhr_swarm_hud_host';
    hudHost.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;pointer-events:none;';
    document.documentElement.appendChild(hudHost);

    const shadow = hudHost.attachShadow({ mode: 'open' });
    const hudStyle = document.createElement('style');
    hudStyle.textContent = [
      ':host { all: initial; }',
      '.hud-wrap { display:flex; justify-content:center; padding:12px 16px; pointer-events:none; font-family:Inter,system-ui,-apple-system,Segoe UI,sans-serif; }',
      '.hud { pointer-events:auto; display:flex; align-items:center; gap:12px; flex-wrap:wrap; max-width:min(1180px, calc(100vw - 24px)); padding:9px 14px; border-radius:14px; background:rgba(13,17,23,0.92); backdrop-filter:blur(14px); border:1px solid rgba(56,189,248,0.32); box-shadow:0 14px 40px rgba(0,0,0,0.6), 0 0 0 1px rgba(255,255,255,0.04) inset; color:#e6edf3; font-size:12.5px; }',
      '.pulse { width:9px; height:9px; border-radius:999px; background:#22d3ee; box-shadow:0 0 12px #22d3ee; flex-shrink:0; transition:background 200ms, box-shadow 200ms; }',
      '.pulse.done { background:#34d399; box-shadow:0 0 10px #34d399; }',
      '.stat-main { font-weight:600; color:#f8fafc; white-space:nowrap; }',
      '.stat-sub { font-family:ui-monospace,monospace; font-size:11.5px; color:#94a3b8; white-space:nowrap; }',
      '.timer { font-family:ui-monospace,monospace; font-size:12px; font-weight:600; color:#38bdf8; padding:3px 8px; border-radius:999px; background:rgba(56,189,248,0.1); border:1px solid rgba(56,189,248,0.22); min-width:70px; text-align:center; }',
      '.dots { display:flex; align-items:center; gap:5px; }',
      '.dot { width:8px; height:8px; border-radius:999px; opacity:0.35; transition:transform 180ms, opacity 180ms, box-shadow 180ms; }',
      '.dot.active { opacity:1; transform:scale(1.25); }',
      '.dot.done { opacity:0.95; }',
      '.actions { display:none; align-items:center; gap:8px; flex-wrap:wrap; margin-left:4px; }',
      '.actions.visible { display:flex; }',
      'button { border:1px solid rgba(148,163,184,0.28); background:rgba(30,41,59,0.75); color:#e2e8f0; padding:6px 11px; border-radius:9px; font:600 12px/1.2 Inter,system-ui,sans-serif; cursor:pointer; transition:border-color 140ms, background 140ms, transform 100ms; white-space:nowrap; }',
      'button:hover { border-color:rgba(56,189,248,0.65); background:rgba(30,41,59,0.95); }',
      'button:active { transform:translateY(1px); }',
      'button.primary { border-color:rgba(34,211,238,0.55); background:rgba(34,211,238,0.16); color:#67e8f9; }',
      'button:disabled { opacity:0.5; cursor:default; }',
      '.refine-form { display:flex; align-items:center; gap:6px; }',
      '.refine-input { width:210px; max-width:34vw; background:rgba(2,6,23,0.75); border:1px solid rgba(148,163,184,0.28); border-radius:9px; padding:6px 10px; color:#f1f5f9; font:12px/1.2 Inter,system-ui,sans-serif; outline:none; }',
      '.refine-input:focus { border-color:#22d3ee; }',
      '.toast { font-family:ui-monospace,monospace; font-size:11px; color:#34d399; max-width:260px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }',
    ].join('\\n');
    shadow.appendChild(hudStyle);

    const hudWrap = document.createElement('div');
    hudWrap.className = 'hud-wrap';
    const hud = document.createElement('div');
    hud.className = 'hud';
    hudWrap.appendChild(hud);
    shadow.appendChild(hudWrap);

    const pulseEl = document.createElement('span');
    pulseEl.className = 'pulse';
    const activeLbl = document.createElement('span');
    activeLbl.className = 'stat-main';
    activeLbl.textContent = BOOT.agentCount + ' agents initializing';
    const progressLbl = document.createElement('span');
    progressLbl.className = 'stat-sub';
    progressLbl.textContent = '0 / ' + BOOT.agentCount + ' components built';
    const timerEl = document.createElement('span');
    timerEl.className = 'timer';
    timerEl.textContent = '00:00.0s';
    const dotsEl = document.createElement('div');
    dotsEl.className = 'dots';

    const actionsEl = document.createElement('div');
    actionsEl.className = 'actions';
    const exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'primary';
    exportBtn.textContent = 'Export Site';
    const browserBtn = document.createElement('button');
    browserBtn.type = 'button';
    browserBtn.textContent = 'Open in Browser';

    const refineForm = document.createElement('form');
    refineForm.className = 'refine-form';
    const refineInput = document.createElement('input');
    refineInput.className = 'refine-input';
    refineInput.type = 'text';
    refineInput.placeholder = 'Refine design (e.g. add pricing)…';
    const refineBtn = document.createElement('button');
    refineBtn.type = 'submit';
    refineBtn.textContent = 'Refine';
    refineForm.appendChild(refineInput);
    refineForm.appendChild(refineBtn);

    const toastEl = document.createElement('span');
    toastEl.className = 'toast';

    actionsEl.appendChild(exportBtn);
    actionsEl.appendChild(browserBtn);
    actionsEl.appendChild(refineForm);
    actionsEl.appendChild(toastEl);

    hud.appendChild(pulseEl);
    hud.appendChild(activeLbl);
    hud.appendChild(progressLbl);
    hud.appendChild(timerEl);
    hud.appendChild(dotsEl);
    hud.appendChild(actionsEl);

    exportBtn.onclick = () => post({ op: 'swarm_export' });
    browserBtn.onclick = () => post({ op: 'swarm_open_browser' });
    refineForm.onsubmit = (ev) => {
      ev.preventDefault();
      const text = (refineInput.value || '').trim();
      if (!text) return;
      refineInput.value = '';
      toastEl.textContent = '';
      post({ op: 'swarm_refine', prompt: text });
    };

    const state = {
      agents: new Map(),
      startTs: Date.now(),
      total: BOOT.agentCount,
      completed: 0,
      running: true,
      phaseLabel: '',
    };

    function formatElapsed(ms) {
      const clamped = Math.max(0, ms);
      const mins = Math.floor(clamped / 60000);
      const secs = Math.floor((clamped % 60000) / 1000);
      const tenths = Math.floor((clamped % 1000) / 100);
      return String(mins).padStart(2, '0') + ':' + String(secs).padStart(2, '0') + '.' + tenths + 's';
    }

    function createAgentVisual(agent) {
      const dot = document.createElement('span');
      dot.className = 'dot active';
      dot.title = agent.id + ' · ' + agent.badge;
      dot.style.background = agent.color;
      dot.style.boxShadow = '0 0 8px ' + agent.color;
      dotsEl.appendChild(dot);

      // Figma bounding box group
      const boxG = document.createElementNS(svgNS, 'g');
      boxG.style.opacity = '0';
      const boxRect = document.createElementNS(svgNS, 'rect');
      boxRect.setAttribute('fill', agent.color);
      boxRect.setAttribute('fill-opacity', '0.06');
      boxRect.setAttribute('stroke', agent.color);
      boxRect.setAttribute('stroke-width', '1.5');
      boxRect.setAttribute('rx', '6');

      const boxTag = document.createElementNS(svgNS, 'rect');
      boxTag.setAttribute('fill', agent.color);
      boxTag.setAttribute('rx', '4');
      boxTag.setAttribute('height', '16');

      const boxTagText = document.createElementNS(svgNS, 'text');
      boxTagText.setAttribute('fill', '#090d14');
      boxTagText.setAttribute('font-size', '10');
      boxTagText.setAttribute('font-weight', '700');
      boxTagText.setAttribute('font-family', 'ui-monospace, monospace');

      const corners = [];
      for (let i = 0; i < 4; i += 1) {
        const cTxt = document.createElementNS(svgNS, 'text');
        cTxt.textContent = '+';
        cTxt.setAttribute('fill', agent.color);
        cTxt.setAttribute('font-size', '12');
        cTxt.setAttribute('font-weight', '700');
        cTxt.setAttribute('font-family', 'ui-monospace, monospace');
        cTxt.setAttribute('text-anchor', 'middle');
        cTxt.setAttribute('dominant-baseline', 'central');
        corners.push(cTxt);
      }

      boxG.appendChild(boxRect);
      boxG.appendChild(boxTag);
      boxG.appendChild(boxTagText);
      for (const cTxt of corners) boxG.appendChild(cTxt);
      boxLayer.appendChild(boxG);

      // Neon pointer cursor + badge pill
      const curG = document.createElementNS(svgNS, 'g');
      const pointer = document.createElementNS(svgNS, 'path');
      pointer.setAttribute('d', 'M 0 0 L 13 6 L 7.5 8.2 L 5 14 Z');
      pointer.setAttribute('fill', agent.color);
      pointer.setAttribute('stroke', '#090d14');
      pointer.setAttribute('stroke-width', '1.2');
      pointer.setAttribute('stroke-linejoin', 'round');

      const badgeLabel = agent.id + ' · ' + agent.badge;
      const badgeW = Math.max(66, badgeLabel.length * 6.8 + 16);
      const pill = document.createElementNS(svgNS, 'rect');
      pill.setAttribute('x', '13');
      pill.setAttribute('y', '11');
      pill.setAttribute('width', String(badgeW));
      pill.setAttribute('height', '20');
      pill.setAttribute('rx', '999');
      pill.setAttribute('fill', '#0d1117');
      pill.setAttribute('fill-opacity', '0.94');
      pill.setAttribute('stroke', agent.color);
      pill.setAttribute('stroke-width', '1.25');

      const pillText = document.createElementNS(svgNS, 'text');
      pillText.setAttribute('x', '21');
      pillText.setAttribute('y', '24.5');
      pillText.setAttribute('fill', agent.color);
      pillText.setAttribute('font-size', '10.5');
      pillText.setAttribute('font-weight', '700');
      pillText.setAttribute('font-family', 'Inter, system-ui, sans-serif');
      pillText.textContent = badgeLabel;

      curG.appendChild(pointer);
      curG.appendChild(pill);
      curG.appendChild(pillText);
      cursorLayer.appendChild(curG);

      return {
        ...agent,
        dot,
        boxG,
        boxRect,
        boxTag,
        boxTagText,
        corners,
        curG,
        x: Math.max(40, Math.min(window.innerWidth - 140, agent.initX || 120)),
        y: Math.max(40, Math.min(window.innerHeight - 140, agent.initY || 120)),
        tx: agent.initX || 120,
        ty: agent.initY || 120,
        bx: 24,
        by: 48,
        bw: 220,
        bh: 64,
        tbx: 24,
        tby: 48,
        tbw: 220,
        tbh: 64,
        boxOpacity: 0,
        targetBoxOpacity: 0,
        cursorOpacity: 1,
        targetCursorOpacity: 1,
        fadeTimer: null,
        nodeLabel: '',
        done: false,
      };
    }

    function updateHudCounts() {
      let active = 0;
      let done = 0;
      for (const a of state.agents.values()) {
        if (a.done) done += 1;
        else active += 1;
      }
      state.completed = done;
      const total = Math.max(state.total, state.agents.size || BOOT.agentCount);
      if (state.running) {
        activeLbl.textContent = active > 0
          ? active + ' agent' + (active === 1 ? '' : 's') + ' active' + (state.phaseLabel ? ' · ' + state.phaseLabel : '')
          : (state.phaseLabel || 'Coordinating swarm…');
      } else {
        activeLbl.textContent = 'Swarm complete · ' + done + ' agents finished';
      }
      progressLbl.textContent = done + ' / ' + total + ' components built';
    }

    function measureTargetElement(zoneId, selectorHint) {
      const zone = document.getElementById(zoneId);
      if (!zone) return null;
      let target = null;
      if (selectorHint) {
        try { target = zone.querySelector(selectorHint); } catch (_) {}
      }
      if (!target) {
        const candidates = zone.querySelectorAll('h1, h2, h3, nav, a, button, .card, article, pre, table, svg, section, div');
        for (let i = candidates.length - 1; i >= 0; i -= 1) {
          const el = candidates[i];
          if (el.classList && el.classList.contains('zone-placeholder')) continue;
          const r = el.getBoundingClientRect();
          if (r.width >= 24 && r.height >= 16) {
            target = el;
            break;
          }
        }
      }
      if (!target) target = zone;
      const rect = target.getBoundingClientRect();
      const vw = Math.max(320, window.innerWidth || 1280);
      const vh = Math.max(320, window.innerHeight || 860);
      if (rect.width < 4 || rect.height < 4) return null;
      const clampedY = Math.max(8, Math.min(vh - 110, rect.top));
      const clampedH = Math.max(22, Math.min(vh - clampedY - 96, rect.height));
      const clampedX = Math.max(8, Math.min(vw - 60, rect.left));
      const clampedW = Math.max(36, Math.min(vw - clampedX - 16, rect.width));
      const tag = target.tagName ? target.tagName.toLowerCase() : 'node';
      return {
        bx: clampedX,
        by: clampedY,
        bw: clampedW,
        bh: clampedH,
        cx: Math.max(18, Math.min(vw - 120, clampedX + Math.min(clampedW * 0.72, 180))),
        cy: Math.max(18, Math.min(vh - 120, clampedY + Math.min(clampedH * 0.45, 56))),
        nodeLabel: '<' + tag + '> ' + Math.round(rect.width) + '×' + Math.round(rect.height),
      };
    }

    function applyMarkupSafe(zoneId, markup, isFinal) {
      const raw = String(markup || '');
      if (zoneId === 'zone-theme') {
        const styleEl = document.getElementById('zone-theme-style');
        if (styleEl) {
          const stripped = raw.replace(/<\\/?style[^>]*>/gi, '');
          styleEl.textContent = stripped;
        }
        return;
      }
      let container = document.getElementById(zoneId);
      if (!container) {
        container = document.getElementById('zone-extra') || document.getElementById('swarm-main');
        if (container && container.id === 'zone-extra') container.style.display = '';
      }
      if (!container) return;

      // Defer script execution until zone finalizes so mid-stream HTML stays inert & glitch-free
      const safeHtml = isFinal
        ? raw
        : raw.replace(/<script\\b[\\s\\S]*?(?:<\\/script>|$)/gi, '');
      container.innerHTML = safeHtml;

      if (isFinal) {
        const scripts = container.querySelectorAll('script');
        for (const oldScript of scripts) {
          const s = document.createElement('script');
          s.textContent = '(function(){\\n' + (oldScript.textContent || '') + '\\n})();';
          oldScript.replaceWith(s);
        }
      }
    }

    function aimAgentAtNode(agent, zoneId, selectorHint, keepVisibleMs) {
      const m = measureTargetElement(zoneId === 'zone-theme' ? 'zone-hero' : zoneId, selectorHint);
      if (m) {
        agent.tbx = m.bx;
        agent.tby = m.by;
        agent.tbw = m.bw;
        agent.tbh = m.bh;
        agent.tx = m.cx;
        agent.ty = m.cy;
        agent.nodeLabel = agent.id + ' · ' + m.nodeLabel;
        agent.targetBoxOpacity = 1;
        agent.targetCursorOpacity = 1;
      }
      if (agent.fadeTimer) {
        clearTimeout(agent.fadeTimer);
        agent.fadeTimer = null;
      }
      if (keepVisibleMs > 0) {
        agent.fadeTimer = setTimeout(() => {
          agent.targetBoxOpacity = 0;
          agent.targetCursorOpacity = 0.22;
        }, keepVisibleMs);
      }
    }

    function tickFrame() {
      if (state.running) {
        timerEl.textContent = formatElapsed(Date.now() - state.startTs);
      }
      for (const a of state.agents.values()) {
        a.x += (a.tx - a.x) * 0.22;
        a.y += (a.ty - a.y) * 0.22;
        a.bx += (a.tbx - a.bx) * 0.24;
        a.by += (a.tby - a.by) * 0.24;
        a.bw += (a.tbw - a.bw) * 0.24;
        a.bh += (a.tbh - a.bh) * 0.24;
        a.boxOpacity += (a.targetBoxOpacity - a.boxOpacity) * 0.14;
        a.cursorOpacity += (a.targetCursorOpacity - a.cursorOpacity) * 0.12;

        a.curG.setAttribute('transform', 'translate(' + a.x.toFixed(1) + ',' + a.y.toFixed(1) + ')');
        a.curG.style.opacity = a.cursorOpacity.toFixed(3);

        a.boxG.style.opacity = a.boxOpacity.toFixed(3);
        if (a.boxOpacity > 0.02) {
          a.boxRect.setAttribute('x', a.bx.toFixed(1));
          a.boxRect.setAttribute('y', a.by.toFixed(1));
          a.boxRect.setAttribute('width', a.bw.toFixed(1));
          a.boxRect.setAttribute('height', a.bh.toFixed(1));

          const lbl = a.nodeLabel || (a.id + ' · ' + a.badge);
          const tagW = Math.min(260, Math.max(76, lbl.length * 6.2 + 12));
          const tagY = Math.max(2, a.by - 17);
          a.boxTag.setAttribute('x', a.bx.toFixed(1));
          a.boxTag.setAttribute('y', tagY.toFixed(1));
          a.boxTag.setAttribute('width', String(tagW));
          a.boxTagText.setAttribute('x', (a.bx + 6).toFixed(1));
          a.boxTagText.setAttribute('y', (tagY + 11.5).toFixed(1));
          a.boxTagText.textContent = lbl;

          const pts = [
            [a.bx, a.by],
            [a.bx + a.bw, a.by],
            [a.bx, a.by + a.bh],
            [a.bx + a.bw, a.by + a.bh],
          ];
          for (let i = 0; i < 4; i += 1) {
            a.corners[i].setAttribute('x', pts[i][0].toFixed(1));
            a.corners[i].setAttribute('y', pts[i][1].toFixed(1));
          }
        }
      }
      requestAnimationFrame(tickFrame);
    }
    requestAnimationFrame(tickFrame);

    window.__hhrSwarm = {
      initAgents(agents) {
        boxLayer.innerHTML = '';
        cursorLayer.innerHTML = '';
        dotsEl.innerHTML = '';
        state.agents.clear();
        state.startTs = Date.now();
        state.running = true;
        actionsEl.classList.remove('visible');
        pulseEl.classList.remove('done');
        const list = Array.isArray(agents) ? agents : [];
        state.total = list.length || BOOT.agentCount;
        list.forEach((raw, idx) => {
          const ag = createAgentVisual({
            id: raw.id || ('A' + (idx + 1)),
            badge: raw.badge || ('Worker ' + (idx + 1)),
            zoneId: raw.zoneId || 'zone-hero',
            color: raw.color || '#22d3ee',
            initX: 80 + (idx % 3) * 280,
            initY: 90 + Math.floor(idx / 3) * 200,
          });
          state.agents.set(ag.id, ag);
          aimAgentAtNode(ag, ag.zoneId, null, 0);
        });
        updateHudCounts();
      },
      setPhase(label) {
        state.phaseLabel = String(label || '');
        updateHudCounts();
      },
      patchZone(agentId, zoneId, markup, selectorHint) {
        applyMarkupSafe(zoneId, markup, false);
        const ag = state.agents.get(agentId);
        if (ag) {
          ag.done = false;
          ag.dot.classList.add('active');
          aimAgentAtNode(ag, zoneId, selectorHint, 0);
          updateHudCounts();
        }
      },
      finalizeZone(agentId, zoneId, markup, selectorHint) {
        applyMarkupSafe(zoneId, markup, true);
        const ag = state.agents.get(agentId);
        if (ag) {
          ag.done = true;
          ag.dot.classList.remove('active');
          ag.dot.classList.add('done');
          aimAgentAtNode(ag, zoneId, selectorHint, 720);
          updateHudCounts();
        }
      },
      setDone(meta) {
        state.running = false;
        pulseEl.classList.add('done');
        if (meta && typeof meta.elapsedMs === 'number') {
          timerEl.textContent = formatElapsed(meta.elapsedMs);
        }
        actionsEl.classList.add('visible');
        if (meta && meta.savedPath) {
          toastEl.textContent = 'Ready · ' + meta.savedPath;
        }
        updateHudCounts();
      },
      resetForRefine(agents, label) {
        state.running = true;
        state.startTs = Date.now();
        pulseEl.classList.remove('done');
        actionsEl.classList.remove('visible');
        state.phaseLabel = label || 'Refining…';
        for (const ag of state.agents.values()) {
          if (!agents || agents.includes(ag.id)) {
            ag.done = false;
            ag.dot.classList.add('active');
            ag.targetCursorOpacity = 1;
            ag.targetBoxOpacity = 0.85;
          }
        }
        updateHudCounts();
      },
      notifyExport(displayPath) {
        toastEl.textContent = 'Exported -> ' + displayPath;
      },
    };

    post({ op: 'swarm_ready' });
  })();
  </script>
</body>
</html>`;
}

function stripScriptForStatic(markup) {
  return String(markup || '').trim();
}

function assembleStandaloneHtml(options = {}) {
  const title = String(options.title || options.prompt || 'HHR Swarm Site').trim();
  const zones = options.zones && typeof options.zones === 'object' ? options.zones : {};
  const themeCss = String(zones['zone-theme'] || '').replace(/<\/?style[^>]*>/gi, '');
  const navHtml = stripScriptForStatic(zones['zone-nav'] || '');
  const heroHtml = stripScriptForStatic(zones['zone-hero'] || '');
  const featuresHtml = stripScriptForStatic(zones['zone-features'] || '');
  const showcaseHtml = stripScriptForStatic(zones['zone-showcase'] || '');
  const extraHtml = stripScriptForStatic(zones['zone-extra'] || '');
  const footerHtml = stripScriptForStatic(zones['zone-footer'] || '');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escHtml(title.slice(0, 80))}</title>
  <style>
    :root {
      --bg: #0d1117;
      --surface: #161b22;
      --surface-2: #1c2331;
      --text: #e6edf3;
      --muted: #8b949e;
      --accent: #22d3ee;
      --accent-2: #a78bfa;
      --border: rgba(148, 163, 184, 0.18);
      --radius: 14px;
      --font-sans: Inter, ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      min-height: 100%;
      background: var(--bg);
      color: var(--text);
      font-family: var(--font-sans);
      overflow-x: hidden;
      -webkit-font-smoothing: antialiased;
    }
    #swarm-canvas {
      min-height: 100vh;
      width: 100%;
      background:
        radial-gradient(900px 420px at 15% -5%, rgba(34, 211, 238, 0.08), transparent 60%),
        radial-gradient(800px 380px at 85% 5%, rgba(167, 139, 250, 0.08), transparent 60%),
        var(--bg);
    }
  </style>
  <style id="zone-theme-style">${themeCss}</style>
</head>
<body>
  <div id="swarm-canvas">
    <header id="zone-nav">${navHtml}</header>
    <main id="swarm-main">
      <section id="zone-hero">${heroHtml}</section>
      <section id="zone-features">${featuresHtml}</section>
      <section id="zone-showcase">${showcaseHtml}</section>
      ${extraHtml ? `<section id="zone-extra">${extraHtml}</section>` : ''}
    </main>
    <footer id="zone-footer">${footerHtml}</footer>
  </div>
</body>
</html>
`;
}

module.exports = {
  DEFAULT_ZONES,
  EXTRA_COLORS,
  buildSwarmCanvasHtml,
  assembleStandaloneHtml,
};
