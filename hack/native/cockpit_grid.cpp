#include "cockpit_grid.hpp"

namespace hhr_hack {

const std::string& cockpit_grid_css() {
  static const std::string css = R"CSS(
  .shell { display: flex; width: 100%; height: 100%; }
  .rail {
    width: 214px; flex-shrink: 0; background: var(--rail); border-right: 1px solid var(--border);
    display: flex; flex-direction: column;
  }
  .rail-head {
    height: 44px; padding: 0 14px; display: flex; align-items: center; gap: 9px;
    border-bottom: 1px solid var(--border); font-weight: 700; font-size: 14px; letter-spacing: .03em;
  }
  .rail-nav { padding: 10px 8px; flex: 1; display: flex; flex-direction: column; gap: 2px; overflow-y: auto; }
  .nav-btn {
    width: 100%; border: 1px solid transparent; background: transparent; color: var(--muted);
    padding: 7px 10px; border-radius: 7px; cursor: pointer; font-family: var(--ui); font-size: 12.5px; font-weight: 500;
    display: flex; align-items: center; gap: 9px; text-align: left; transition: all .12s;
  }
  .nav-btn:hover { background: var(--hover); color: var(--fg); }
  .nav-btn.active { background: var(--surface-2); border-color: var(--border); color: var(--fg); }
  .nav-btn.active svg { color: var(--crimson); }

  .rail-posture {
    padding: 8px; border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: 5px;
  }
  .posture-card {
    background: var(--surface); border: 1px solid var(--border); border-radius: 7px;
    padding: 6px 9px; font-size: 11.5px; color: var(--fg-soft); cursor: pointer;
    display: flex; align-items: center; justify-content: space-between; gap: 6px;
  }
  .posture-card:hover { border-color: var(--border-strong); }

  .main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .topbar {
    height: 44px; padding: 0 14px; border-bottom: 1px solid var(--border); background: var(--rail);
    display: flex; align-items: center; justify-content: space-between; flex-shrink: 0; gap: 10px;
  }
  .top-crumb {
    font-weight: 600; font-size: 12.5px; letter-spacing: .04em; color: var(--fg);
    display: flex; align-items: center; gap: 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .top-crumb .sep { color: var(--crimson); font-weight: 700; }
  .top-pills { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }

  .pane { display: none; flex: 1; min-height: 0; padding: 10px; overflow: hidden; }
  .pane.active { display: flex; flex-direction: column; }

  /* 4-Quadrant Tactical Cockpit Grid */
  .dash-grid {
    flex: 1; min-height: 0; display: grid;
    grid-template-columns: 1.05fr 0.95fr; grid-template-rows: 1.15fr 0.85fr; gap: 10px;
  }
  .panel {
    background: var(--surface); border: 1px solid var(--border); border-radius: 9px;
    display: flex; flex-direction: column; min-height: 0; overflow: hidden;
  }
  .panel-head {
    height: 36px; padding: 0 12px; border-bottom: 1px solid var(--border);
    display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-shrink: 0;
  }
  .panel-title { display: flex; align-items: center; gap: 7px; font-weight: 600; font-size: 12.5px; color: var(--fg); }
  .panel-acts { display: flex; align-items: center; gap: 6px; }
  .panel-body { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 10px; overflow: hidden; }
)CSS";
  return css;
}

const std::string& cockpit_rail_html() {
  static const std::string html = R"HTML(
  <aside class="rail">
    <div class="rail-head">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="var(--crimson-soft)" stroke="var(--crimson)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4" stroke="var(--crimson)"/></svg>
      <span>HHR-OFFENSE</span>
    </div>
    <nav class="rail-nav">
      <button class="nav-btn active" data-pane="dashboard">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/></svg>
        <span>Dashboard</span>
      </button>
      <button class="nav-btn" data-pane="agent">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L14.5 9.5L22 12L14.5 14.5L12 22L9.5 14.5L2 12L9.5 9.5Z"/></svg>
        <span>AI Agent</span>
      </button>
      <button class="nav-btn" data-pane="recon">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10"/></svg>
        <span>Host &amp; Ports</span>
      </button>
      <button class="nav-btn" data-pane="audit">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
        <span>Vuln Scan</span>
      </button>
      <button class="nav-btn" data-pane="codec">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
        <span>Codec / JWT</span>
      </button>
      <button class="nav-btn" data-pane="logs">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>
        <span>Audit Logs</span>
      </button>
    </nav>
    <div class="rail-posture">
      <div class="posture-card" id="hackCwdBtn" title="Switch target workspace">
        <span id="hackCwdLabel">workspace</span>
        <span id="hackBranch" style="color:var(--emerald);font-family:var(--mono)">master</span>
      </div>
      <div class="posture-card" id="hackAprCard" title="Toggle tool execution approval">
        <span>Tool Guard</span>
        <span id="hackAprBadge" style="color:var(--amber);font-weight:600">Ask</span>
      </div>
      <div class="posture-card" id="hackThemeCard" title="Toggle Obsidian Dark / Light">
        <span>Workbench Theme</span>
        <span id="hackThemeLabel">Obsidian</span>
      </div>
    </div>
  </aside>
)HTML";
  return html;
}

const std::string& cockpit_topbar_html() {
  static const std::string html = R"HTML(
    <header class="topbar">
      <div class="top-crumb">
        <span>HHR-OFFENSE</span>
        <span class="sep">//</span>
        <span style="color:var(--fg-soft)" id="topSectionTitle">AUTHORIZED WORKSPACE AUDIT &amp; RECON</span>
      </div>
      <div class="top-pills">
        <span class="pill green"><span class="dot"></span><span id="topWsStatus">Active Scope</span></span>
        <span class="pill" id="topModelPill">kilo-auto/free</span>
        <button class="btn emerald" id="btnQuickPipeline">Run Full Audit</button>
      </div>
    </header>
)HTML";
  return html;
}

const std::string& cockpit_grid_js() {
  static const std::string js = R"JS(
  const PANE_TITLES = {
    dashboard: 'AUTHORIZED WORKSPACE AUDIT & RECON',
    agent: 'SECURITY AI AGENT // INTERACTIVE AUDIT CHAT',
    recon: 'HOST PORTS & HTTP HEADER INSPECTOR',
    audit: 'STATIC VULNERABILITY, SECRET & DEP AUDIT',
    codec: 'OFFLINE CODEC, JWT & ENTROPY INSPECTOR',
    logs: 'SESSION AUDIT & COMMAND TELEMETRY LOG',
  };

  function switchPane(name) {
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.getAttribute('data-pane') === name));
    document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('active', p.id === `pane-${name}`));
    $('topSectionTitle').textContent = PANE_TITLES[name] || 'HHR-OFFENSE';
  }

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.onclick = () => switchPane(btn.getAttribute('data-pane'));
  });
  $('hackCwdBtn').onclick = () => postHack({ op: 'pick_cwd' });
  $('hackAprCard').onclick = () => {
    const next = ($('hackAprBadge').textContent === 'Ask') ? 'auto' : 'ask';
    postHack({ op: 'set_config', approvalMode: next });
  };
  $('hackThemeCard').onclick = () => {
    const cur = document.documentElement.getAttribute('data-theme') || 'dark';
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    $('hackThemeLabel').textContent = next === 'dark' ? 'Obsidian' : 'Light';
    postHack({ op: 'set_theme', theme: next });
  };
  $('btnQuickPipeline').onclick = () => {
    switchPane('dashboard');
    appendLog('Running full authorized workspace security pipeline…');
    postHack({ op: 'hack_run_pipeline' });
  };
)JS";
  return js;
}

} // namespace hhr_hack
