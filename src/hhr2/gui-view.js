'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { exportRunMarkdown } = require('./checkpoint-store');

function escapeHtml(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function safeScriptJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function safeEvalJs(addon, expr) {
  const safe = String(expr)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  addon.evalJs(safe);
}

function buildHhr2GuiHtml(options = {}) {
  const theme = String(options.theme || 'dark').toLowerCase() === 'light' ? 'light' : 'dark';
  const snapshot = options.snapshot || {};
  const title = escapeHtml(options.title || snapshot.title || 'HHR-2 Multi-Agent Orchestrator');
  const initialStateJson = safeScriptJson({
    id: snapshot.id || 'hhr2_preview',
    title: snapshot.title || 'HHR-2 Workflow',
    goal: snapshot.goal || '',
    preset: snapshot.preset || 'auto',
    status: snapshot.status || 'created',
    pausedAtNode: snapshot.pausedAtNode || null,
    concurrency: snapshot.concurrency || 2,
    steps: snapshot.steps || [],
    waves: snapshot.waves || [],
    criticalPathIds: snapshot.criticalPathIds || [],
    graph: snapshot.graph || { tasks: snapshot.steps || [] },
    blackboard: snapshot.blackboard || {},
    metrics: snapshot.metrics || { rounds: 0, tokens: 0, repairedCount: 0, elapsedMs: 0, changedFiles: [] },
    events: snapshot.events || [],
  });

  const palette = theme === 'light'
    ? {
        bg: '#f8fafc',
        surface: '#ffffff',
        surfaceAlt: '#f1f5f9',
        border: '#cbd5e1',
        text: '#0f172a',
        muted: '#475569',
        accent: '#0284c7',
        accentAlt: '#7c3aed',
      }
    : {
        bg: '#090d16',
        surface: '#111827',
        surfaceAlt: '#1a2335',
        border: 'rgba(148, 163, 184, 0.2)',
        text: '#e2e8f0',
        muted: '#94a3b8',
        accent: '#38bdf8',
        accentAlt: '#a78bfa',
      };

  return `<!doctype html>
<html lang="en" data-theme="${theme}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${title}</title>
<style>
  :root {
    --bg: ${palette.bg};
    --surface: ${palette.surface};
    --surface-alt: ${palette.surfaceAlt};
    --border: ${palette.border};
    --text: ${palette.text};
    --muted: ${palette.muted};
    --accent: ${palette.accent};
    --accent-alt: ${palette.accentAlt};
    --ok: #22c55e;
    --warn: #eab308;
    --err: #ef4444;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    min-height: 100vh;
    display: flex;
    flex-direction: column;
  }
  header#hhr2-topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 18px;
    border-bottom: 1px solid var(--border);
    background: var(--surface);
  }
  .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; }
  .pill {
    font-size: 12px;
    padding: 3px 10px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--surface-alt);
    color: var(--accent);
  }
  .controls { display: flex; gap: 8px; flex-wrap: wrap; }
  button {
    cursor: pointer;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--surface-alt);
    color: var(--text);
    padding: 6px 12px;
    font-size: 13px;
    font-weight: 600;
  }
  button.primary { background: var(--accent); color: #08121f; border-color: transparent; }
  button:hover { opacity: 0.9; }
  main#hhr2-layout {
    flex: 1;
    display: grid;
    grid-template-columns: 1.35fr 1fr;
    gap: 14px;
    padding: 14px 18px;
    min-height: 0;
  }
  section.panel {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 12px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .panel-title {
    padding: 10px 14px;
    font-size: 12px;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--muted);
    border-bottom: 1px solid var(--border);
    display: flex;
    justify-content: space-between;
  }
  #hhr2-waves {
    padding: 14px;
    display: flex;
    gap: 14px;
    overflow: auto;
    align-items: flex-start;
  }
  .wave-col {
    min-width: 215px;
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 10px;
    background: var(--surface-alt);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 10px;
  }
  .wave-label { font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.05em; }
  .node-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-left: 4px solid var(--muted);
    border-radius: 8px;
    padding: 10px;
    cursor: pointer;
    transition: transform 0.1s ease;
  }
  .node-card.selected { outline: 2px solid var(--accent); }
  .node-card[data-status="done"] { border-left-color: var(--ok); }
  .node-card[data-status="running"] { border-left-color: var(--accent); }
  .node-card[data-status="failed"] { border-left-color: var(--err); }
  .node-card[data-status="paused"] { border-left-color: var(--warn); }
  .node-title { font-size: 13px; font-weight: 600; margin-bottom: 4px; }
  .node-meta { font-size: 11px; color: var(--muted); display: flex; justify-content: space-between; }
  .side-stack { display: flex; flex-direction: column; gap: 14px; min-height: 0; }
  #hhr2-inspector-body, #hhr2-events-body {
    padding: 12px 14px;
    font-size: 13px;
    overflow: auto;
    max-height: 290px;
    line-height: 1.45;
  }
  .event-row { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 12px; padding: 3px 0; border-bottom: 1px dashed var(--border); }
  footer#hhr2-statusbar {
    padding: 8px 18px;
    border-top: 1px solid var(--border);
    background: var(--surface);
    font-size: 12px;
    color: var(--muted);
    display: flex;
    justify-content: space-between;
  }
</style>
</head>
<body>
<div id="hhr2-app">
  <header id="hhr2-topbar">
    <div class="brand">
      <span>HHR-2 Studio</span>
      <span class="pill" id="hhr2-status-pill">CREATED</span>
      <span class="pill" id="hhr2-preset-pill">auto</span>
    </div>
    <div class="controls">
      <button class="primary" onclick="window.__hhr2.sendOp('hhr2_approve')">Approve / Resume</button>
      <button onclick="window.__hhr2.sendOp('hhr2_pause')">Pause</button>
      <button onclick="window.__hhr2.sendOp('hhr2_retry')">Retry Failed</button>
      <button onclick="window.__hhr2.sendOp('hhr2_export_md')">Export Runbook</button>
    </div>
  </header>
  <main id="hhr2-layout">
    <section class="panel" id="hhr2-dag-panel">
      <div class="panel-title"><span>Wave DAG Execution Graph</span><span id="hhr2-wave-meta"></span></div>
      <div id="hhr2-waves"></div>
    </section>
    <div class="side-stack">
      <section class="panel" id="hhr2-inspector">
        <div class="panel-title"><span>Node Inspector & Blackboard</span><span id="hhr2-selected-id"></span></div>
        <div id="hhr2-inspector-body"></div>
      </section>
      <section class="panel" id="hhr2-events">
        <div class="panel-title"><span>Live Orchestrator Telemetry</span><span id="hhr2-event-count">0 events</span></div>
        <div id="hhr2-events-body"></div>
      </section>
    </div>
  </main>
  <footer id="hhr2-statusbar">
    <span id="hhr2-goal-text"></span>
    <span id="hhr2-metrics-text"></span>
  </footer>
</div>
<script>
(function () {
  var state = ${initialStateJson};
  var selectedId = state.graph && state.graph.tasks && state.graph.tasks[0] ? state.graph.tasks[0].id : null;

  function postMessage(payload) {
    try {
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.hhr) {
        window.webkit.messageHandlers.hhr.postMessage(JSON.stringify(payload));
      }
    } catch (_) {}
  }

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function render() {
    var tasks = (state.graph && state.graph.tasks) || [];
    var metaMap = {};
    (state.steps || []).forEach(function (s) { metaMap[s.id] = s; });
    var byWave = {};
    tasks.forEach(function (t) {
      var m = metaMap[t.id] || {};
      var w = Number(m.wave || 0);
      if (!byWave[w]) byWave[w] = [];
      byWave[w].push({ task: t, meta: m });
    });

    var wavesEl = document.getElementById('hhr2-waves');
    wavesEl.innerHTML = Object.keys(byWave).sort(function (a, b) { return a - b; }).map(function (w) {
      var cards = byWave[w].map(function (item) {
        var t = item.task;
        var st = state.pausedAtNode === t.id ? 'paused' : (t.status || 'pending');
        var selClass = selectedId === t.id ? ' selected' : '';
        var role = item.meta.role || t.kind || 'agent';
        return '<div class="node-card' + selClass + '" data-status="' + esc(st) + '" onclick="window.__hhr2.selectNode(' + JSON.stringify(t.id) + ')">'
          + '<div class="node-title">' + esc(t.title || t.id) + '</div>'
          + '<div class="node-meta"><span>' + esc(t.id) + ' · ' + esc(role) + '</span><span>' + esc(st.toUpperCase()) + '</span></div>'
          + '</div>';
      }).join('');
      return '<div class="wave-col"><div class="wave-label">Wave ' + (Number(w) + 1) + '</div>' + cards + '</div>';
    }).join('');

    var pill = document.getElementById('hhr2-status-pill');
    pill.textContent = state.pausedAtNode ? ('GATE: ' + state.pausedAtNode) : String(state.status || 'created').toUpperCase();
    document.getElementById('hhr2-preset-pill').textContent = state.preset || 'auto';
    document.getElementById('hhr2-goal-text').textContent = state.goal || '';
    var m = state.metrics || {};
    document.getElementById('hhr2-metrics-text').textContent =
      'rounds: ' + (m.rounds || 0) + ' | tokens: ' + (m.tokens || 0) + ' | repairs: ' + (m.repairedCount || 0) + ' | ' + (m.elapsedMs || 0) + 'ms';
    document.getElementById('hhr2-wave-meta').textContent = tasks.length + ' nodes';

    var selected = tasks.find(function (t) { return t.id === selectedId; }) || tasks[0];
    if (selected) {
      document.getElementById('hhr2-selected-id').textContent = selected.id;
      var bb = (state.blackboard && state.blackboard[selected.id]) || null;
      var body = '<div><strong>Title:</strong> ' + esc(selected.title) + '</div>'
        + '<div><strong>Status:</strong> ' + esc(selected.status) + '</div>'
        + '<div><strong>Deps:</strong> ' + esc((selected.deps || []).join(', ') || 'none') + '</div>'
        + '<div style="margin-top:8px"><strong>Instructions:</strong><br/>' + esc(selected.instructions || '') + '</div>';
      if (selected.error) body += '<div style="margin-top:8px;color:var(--err)"><strong>Error:</strong> ' + esc(selected.error) + '</div>';
      if (bb) body += '<div style="margin-top:8px"><strong>Blackboard Output:</strong><br/>' + esc(bb.summary || '') + '</div>';
      document.getElementById('hhr2-inspector-body').innerHTML = body;
    }

    var evs = (state.events || []).slice(-30).reverse();
    document.getElementById('hhr2-event-count').textContent = (state.events || []).length + ' events';
    document.getElementById('hhr2-events-body').innerHTML = evs.map(function (ev) {
      return '<div class="event-row">[' + esc(ev.type) + '] ' + esc(ev.nodeId || ev.originalId || '') + ' ' + esc(ev.error || ev.summary || ev.toolName || '') + '</div>';
    }).join('');
  }

  window.__hhr2 = {
    setSnapshot: function (nextState) {
      if (nextState && typeof nextState === 'object') {
        state = nextState;
        if (!selectedId && state.graph && state.graph.tasks && state.graph.tasks[0]) selectedId = state.graph.tasks[0].id;
        render();
      }
    },
    applyEvent: function (ev, nextState) {
      if (nextState) state = nextState;
      else if (ev) {
        state.events = (state.events || []).concat([ev]).slice(-120);
      }
      render();
    },
    selectNode: function (id) {
      selectedId = id;
      render();
    },
    sendOp: function (op) {
      postMessage({ op: op, nodeId: state.pausedAtNode || selectedId });
    },
  };

  render();
  document.addEventListener('DOMContentLoaded', function () {
    postMessage({ op: 'hhr2_ready' });
  });
})();
</script>
</body>
</html>`;
}

function exportHhr2Html({ outPath, spec, snapshot, theme }) {
  const abs = path.resolve(process.cwd(), String(outPath || './hhr2-workflow.html'));
  const html = buildHhr2GuiHtml({ spec, snapshot, theme, title: snapshot && snapshot.title });
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, html, 'utf8');
  return { outPath: abs, bytes: Buffer.byteLength(html, 'utf8') };
}

function runHhr2GuiSelftest(options = {}) {
  const html = buildHhr2GuiHtml({
    theme: options.theme || 'dark',
    snapshot: {
      id: 'selftest',
      title: 'HHR-2 Selftest DAG',
      goal: 'Verify HHR-2 GUI shell',
      status: 'running',
      steps: [{ id: 'scan', title: 'Scan', role: 'researcher', wave: 0, deps: [] }],
      graph: { tasks: [{ id: 'scan', title: 'Scan', status: 'running', deps: [] }] },
    },
  });
  const hasZones = ['hhr2-topbar', 'hhr2-dag-panel', 'hhr2-inspector', 'hhr2-events', 'hhr2-statusbar']
    .every((id) => html.includes(`id="${id}"`));
  return {
    ok: hasZones && html.includes('__hhr2') && html.includes('<!doctype html>'),
    mode: 'hhr2-gui',
    hasZones,
    htmlBytes: Buffer.byteLength(html, 'utf8'),
  };
}

async function launchHhr2Gui({ orchestrator, theme = 'dark', outPath = '' }) {
  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    throw new Error('no DISPLAY or WAYLAND_DISPLAY found; pass --headless or --out <file.html> outside a desktop session.');
  }
  const nativeHost = require('../../gui/native/native-host');
  const addon = nativeHost.loadAddon();
  const probe = addon.probe();
  if (!probe || !probe.ok) {
    throw new Error((probe && probe.error) || 'GTK4/WebKitGTK6 unavailable');
  }

  let webReady = false;
  let started = false;
  const queue = [];
  const sendExpr = (js) => {
    if (webReady) safeEvalJs(addon, js);
    else queue.push(js);
  };
  const flush = () => {
    while (queue.length) safeEvalJs(addon, queue.shift());
  };

  const unsubscribe = typeof orchestrator.subscribe === 'function'
    ? orchestrator.subscribe((ev, snap) => {
        sendExpr(`window.__hhr2 && window.__hhr2.applyEvent(${safeScriptJson(ev)}, ${safeScriptJson(snap)});`);
      })
    : () => {};

  const kickOff = () => {
    if (started) return;
    started = true;
    orchestrator.run().then((res) => {
      sendExpr(`window.__hhr2 && window.__hhr2.setSnapshot(${safeScriptJson(res.state)});`);
      if (outPath) exportHhr2Html({ outPath, snapshot: res.state, theme });
    }).catch((err) => {
      process.stderr.write(`hhr hhr-2 --gui: ${(err && err.message) || err}\n`);
    });
  };

  const keepAlive = setInterval(() => {}, 60000);
  const initial = orchestrator.getSnapshot();
  const html = buildHhr2GuiHtml({ snapshot: initial, theme });

  return new Promise((resolve) => {
    addon.launch({
      title: `HHR-2 — ${String(initial.title || 'Workflow').slice(0, 60)}`,
      theme,
      width: 1320,
      height: 860,
      html,
      onClose: () => {
        unsubscribe();
        clearInterval(keepAlive);
        orchestrator.cancel();
        resolve({ ok: orchestrator.getSnapshot().status === 'completed', state: orchestrator.getSnapshot() });
      },
      onMessage: async (raw) => {
        let msg;
        try { msg = JSON.parse(raw); } catch (_) { return; }
        if (!msg || typeof msg !== 'object') return;
        if (msg.op === 'hhr2_ready' || msg.op === 'page_loaded') {
          webReady = true;
          flush();
          kickOff();
          return;
        }
        if (msg.op === 'hhr2_pause') {
          orchestrator.pause('Paused from HHR-2 GUI');
          sendExpr(`window.__hhr2 && window.__hhr2.setSnapshot(${safeScriptJson(orchestrator.getSnapshot())});`);
        } else if (msg.op === 'hhr2_approve') {
          orchestrator.approveGate(msg.nodeId);
          orchestrator.run().then((r) => {
            sendExpr(`window.__hhr2 && window.__hhr2.setSnapshot(${safeScriptJson(r.state)});`);
          }).catch(() => {});
        } else if (msg.op === 'hhr2_retry') {
          orchestrator.retryFailed();
          orchestrator.run().then((r) => {
            sendExpr(`window.__hhr2 && window.__hhr2.setSnapshot(${safeScriptJson(r.state)});`);
          }).catch(() => {});
        } else if (msg.op === 'hhr2_export_md') {
          const snap = orchestrator.getSnapshot();
          const mdPath = path.join(snap.cwd || process.cwd(), `${snap.id}-runbook.md`);
          fs.writeFileSync(mdPath, exportRunMarkdown(snap), 'utf8');
          try { spawn('xdg-open', [mdPath], { detached: true, stdio: 'ignore' }).unref(); } catch (_) {}
        }
      },
    });
  });
}

module.exports = {
  buildHhr2GuiHtml,
  exportHhr2Html,
  runHhr2GuiSelftest,
  launchHhr2Gui,
};
