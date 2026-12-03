'use strict';

// Interactive Obsidian-dark SVG/HTML dashboard for `hhr --hhr-2 --gui` and
// standalone `--out` HTML exports. Works cleanly inside WebKitGTK6 (with live
// postMessage bridge controls) and standalone browsers.

function escapeHtml(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function serializeInitialState(snapshot) {
  return JSON.stringify(snapshot || {})
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function buildHhr2GuiHtml(initialSnapshot = {}) {
  const embedded = serializeInitialState(initialSnapshot);
  const titleGoal = escapeHtml(String(initialSnapshot.goal || 'AI Workflow Orchestrator').slice(0, 80));

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>HHR-2 Orchestrator — ${titleGoal}</title>
<style>
  :root {
    --bg: #0f1116;
    --surface: #171a22;
    --surface-2: #1f2430;
    --border: #2c3344;
    --fg: #eef1f6;
    --muted: #93a0b8;
    --brand: #38bdf8;
    --accent: #d4775c;
    --ok: #34d399;
    --warn: #fbbf24;
    --err: #f87171;
    --violet: #a78bfa;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif;
    background: var(--bg);
    color: var(--fg);
    display: flex;
    flex-direction: column;
    min-height: 100vh;
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 18px;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
  }
  .brand { font-weight: 700; letter-spacing: .04em; color: var(--brand); }
  .pill {
    display: inline-block; padding: 3px 9px; border-radius: 999px;
    font-size: 12px; background: var(--surface-2); border: 1px solid var(--border); color: var(--muted);
  }
  .pill.ok { color: var(--ok); border-color: rgba(52,211,153,.35); }
  .pill.warn { color: var(--warn); border-color: rgba(251,191,36,.35); }
  .pill.err { color: var(--err); border-color: rgba(248,113,113,.35); }
  .controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  button, select, input {
    background: var(--surface-2); color: var(--fg); border: 1px solid var(--border);
    border-radius: 7px; padding: 6px 11px; font-size: 13px;
  }
  button { cursor: pointer; font-weight: 600; }
  button.primary { background: var(--brand); color: #07131a; border-color: var(--brand); }
  button:hover { filter: brightness(1.12); }
  .toolbar {
    display: flex; flex-wrap: wrap; gap: 8px; padding: 10px 18px;
    background: #13161d; border-bottom: 1px solid var(--border);
  }
  .toolbar input { flex: 1 1 320px; }
  main {
    flex: 1; display: grid; grid-template-columns: 1.35fr 1fr; gap: 14px; padding: 14px 18px;
  }
  @media (max-width: 960px) { main { grid-template-columns: 1fr; } }
  section.card {
    background: var(--surface); border: 1px solid var(--border); border-radius: 10px;
    display: flex; flex-direction: column; overflow: hidden;
  }
  .card-hdr {
    padding: 10px 14px; font-size: 12px; text-transform: uppercase; letter-spacing: .06em;
    color: var(--muted); border-bottom: 1px solid var(--border); display: flex; justify-content: space-between;
  }
  .card-body { padding: 12px 14px; overflow: auto; max-height: 70vh; }
  .wave-group { margin-bottom: 14px; }
  .wave-title { font-size: 12px; color: var(--brand); font-weight: 700; margin-bottom: 6px; }
  .task-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 8px; }
  .task-card {
    background: var(--surface-2); border: 1px solid var(--border); border-radius: 8px; padding: 10px;
    cursor: pointer; transition: border-color .15s;
  }
  .task-card.selected { border-color: var(--brand); box-shadow: 0 0 0 1px rgba(56,189,248,.35); }
  .task-card.done { border-left: 3px solid var(--ok); }
  .task-card.running { border-left: 3px solid var(--brand); }
  .task-card.failed { border-left: 3px solid var(--err); }
  .task-card.blocked { border-left: 3px solid var(--warn); }
  .role-tag { font-size: 11px; font-weight: 700; color: var(--violet); }
  .task-title { font-size: 13px; margin: 4px 0; font-weight: 600; }
  .task-meta { font-size: 11px; color: var(--muted); }
  .right-stack { display: flex; flex-direction: column; gap: 14px; }
  pre, code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
  .log-row { padding: 4px 0; border-bottom: 1px solid rgba(44,51,68,.5); font-size: 12px; }
  .hs-row { display: flex; justify-content: space-between; font-size: 12px; padding: 4px 0; }
</style>
</head>
<body>
<header id="hhr2-header">
  <div>
    <span class="brand">HHR-2 ORCHESTRATOR</span>
    <span class="pill" id="hhr2-status-pill">IDLE</span>
    <span class="pill" id="hhr2-wave-pill">Wave 0/0</span>
    <span class="pill" id="hhr2-mode-pill">SIM</span>
  </div>
  <div class="controls">
    <button class="primary" onclick="__hhr2.emit({op:'run_all'})">Run All</button>
    <button onclick="__hhr2.emit({op:'step_wave'})">Step Wave</button>
    <button onclick="__hhr2.emit({op:'toggle_pause'})">Pause / Resume</button>
    <button onclick="__hhr2.emit({op:'retry_failed'})">Repair Failed</button>
    <button onclick="__hhr2.emit({op:'export_html'})">Export HTML</button>
  </div>
</header>

<form id="hhr2-goal-form" class="toolbar" onsubmit="event.preventDefault(); __hhr2.submitGoal();">
  <select id="hhr2-blueprint-select" onchange="__hhr2.submitGoal()"></select>
  <input id="hhr2-goal-input" type="text" placeholder="Enter orchestration goal and press Enter..." />
  <label class="pill">Workers <input id="hhr2-conc" type="number" min="1" max="8" value="2" style="width:54px;padding:3px 6px" onchange="__hhr2.emit({op:'set_concurrency',value:Number(this.value)})" /></label>
  <button type="submit">Compile DAG</button>
</form>

<main>
  <section class="card">
    <div class="card-hdr"><span>DAG Execution Waves</span><span id="hhr2-critical"></span></div>
    <div class="card-body" id="hhr2-waves"></div>
  </section>

  <div class="right-stack">
    <section class="card">
      <div class="card-hdr"><span>Task Inspector & Owned Scope</span><span id="hhr2-locks"></span></div>
      <div class="card-body" id="hhr2-inspector"></div>
    </section>

    <section class="card">
      <div class="card-hdr"><span>PageRank Repo Hotspots</span><span>Top Ranked Files</span></div>
      <div class="card-body" id="hhr2-repomap"></div>
    </section>

    <section class="card">
      <div class="card-hdr"><span>Orchestration Event Feed</span><span id="hhr2-count"></span></div>
      <div class="card-body" id="hhr2-events"></div>
    </section>
  </div>
</main>

<script>
window.__hhr2 = (function () {
  let state = ${embedded};
  let selectedId = state.tasks && state.tasks[0] ? state.tasks[0].id : null;

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function post(payload) {
    try {
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.hhrBridge) {
        window.webkit.messageHandlers.hhrBridge.postMessage(JSON.stringify(payload));
        return;
      }
      if (typeof window.__hhrBridgePost === 'function') {
        window.__hhrBridgePost(JSON.stringify(payload));
      }
    } catch (_) {}
  }

  function render() {
    const s = state.summary || { total: 0, done: 0, failed: 0 };
    const stPill = document.getElementById('hhr2-status-pill');
    stPill.textContent = String(state.status || 'idle').toUpperCase() + ' (' + s.done + '/' + s.total + ')';
    stPill.className = 'pill ' + (state.status === 'done' ? 'ok' : state.status === 'failed' ? 'err' : state.status === 'paused' ? 'warn' : '');
    document.getElementById('hhr2-wave-pill').textContent = 'Wave ' + (state.currentWave || 0) + '/' + (state.totalWaves || 0);
    document.getElementById('hhr2-mode-pill').textContent = state.live ? 'LIVE' : 'SIM';
    document.getElementById('hhr2-critical').textContent = 'Critical: ' + (state.criticalPathIds || []).join(' -> ');
    document.getElementById('hhr2-locks').textContent = 'Write Conflicts: ' + ((state.lockConflicts || []).length);

    const sel = document.getElementById('hhr2-blueprint-select');
    if (sel && sel.options.length === 0 && Array.isArray(state.availableBlueprints)) {
      sel.innerHTML = state.availableBlueprints.map((b) => '<option value="' + esc(b.id) + '">' + esc(b.label) + '</option>').join('');
    }
    if (sel && state.blueprintId) sel.value = state.blueprintId;
    const goalInput = document.getElementById('hhr2-goal-input');
    if (goalInput && !goalInput.value) goalInput.value = state.goal || '';
    const conc = document.getElementById('hhr2-conc');
    if (conc && state.concurrency) conc.value = state.concurrency;

    const wavesEl = document.getElementById('hhr2-waves');
    const byWave = new Map();
    for (const t of (state.tasks || [])) {
      const w = t.wave || 1;
      if (!byWave.has(w)) byWave.set(w, []);
      byWave.get(w).push(t);
    }
    wavesEl.innerHTML = Array.from(byWave.entries()).map(([w, list]) => {
      const cards = list.map((t) => {
        const cls = ['task-card', t.status || 'pending', t.id === selectedId ? 'selected' : ''].join(' ');
        const filesCount = (t.files || []).length;
        return '<div class="' + cls + '" data-task-id="' + esc(t.id) + '">' +
          '<div class="role-tag">[' + esc(t.roleBadge || t.role) + '] ' + (t.critical ? '★ CRITICAL' : '') + '</div>' +
          '<div class="task-title">' + esc(t.title) + '</div>' +
          '<div class="task-meta">' + esc(t.status) + ' · ' + filesCount + ' files' + (t.durationMs != null ? ' · ' + t.durationMs + 'ms' : '') + '</div>' +
        '</div>';
      }).join('');
      return '<div class="wave-group"><div class="wave-title">Wave ' + w + '</div><div class="task-grid">' + cards + '</div></div>';
    }).join('');
    wavesEl.onclick = (ev) => {
      const card = ev.target && ev.target.closest ? ev.target.closest('[data-task-id]') : null;
      if (card) {
        selectedId = card.getAttribute('data-task-id');
        render();
      }
    };

    const cur = (state.tasks || []).find((t) => t.id === selectedId) || (state.tasks || [])[0];
    const insp = document.getElementById('hhr2-inspector');
    insp.innerHTML = cur ? (
      '<div><strong>' + esc(cur.id) + '</strong> · <span class="role-tag">' + esc(cur.roleLabel) + '</span> · <em>' + esc(cur.status) + '</em></div>' +
      '<div style="margin-top:6px">' + esc(cur.title) + '</div>' +
      '<div class="task-meta" style="margin-top:6px">Files: ' + esc((cur.files || []).join(', ') || '(repo-wide read)') + '</div>' +
      (cur.verify ? '<div class="task-meta">Verify: <code>' + esc(cur.verify.command) + '</code></div>' : '') +
      (cur.evidence ? '<pre>' + esc(cur.evidence) + '</pre>' : '') +
      (cur.error ? '<div style="color:var(--err);margin-top:6px">' + esc(cur.error) + '</div>' : '')
    ) : '<div class="task-meta">No tasks selected.</div>';

    document.getElementById('hhr2-repomap').innerHTML = (state.hotspots || []).slice(0, 8).map((h) =>
      '<div class="hs-row"><span><code>' + esc(h.file) + '</code></span><span class="task-meta">' + h.score.toFixed(4) + ' · ' + h.symbols + ' sym</span></div>'
    ).join('') || '<div class="task-meta">No source hotspots found.</div>';

    const events = (state.events || []).slice().reverse();
    document.getElementById('hhr2-count').textContent = events.length + ' events';
    document.getElementById('hhr2-events').innerHTML = events.map((e) =>
      '<div class="log-row"><strong>[' + esc(e.kind) + ']</strong> ' + esc(e.message) + '</div>'
    ).join('');
  }

  return {
    setState(next) { state = next || state; render(); },
    select(id) { selectedId = id; render(); },
    emit(msg) { post(msg); },
    submitGoal() {
      const bp = document.getElementById('hhr2-blueprint-select').value;
      const goal = document.getElementById('hhr2-goal-input').value;
      post({ op: 'load_goal', blueprint: bp, goal });
    },
    render,
  };
})();
window.__hhr2.render();
window.__hhr2.emit({ op: 'hhr2_ready' });
</script>
</body>
</html>`;
}

module.exports = {
  buildHhr2GuiHtml,
};
