#include "sidebar.hpp"
#include "session_search.hpp"
#include "sys_prompts_panel.hpp"

namespace hhr_gui {

const std::string& sidebar_css() {
  static const std::string css = R"CSS(
  .sidebar {
    width: 248px; flex-shrink: 0; background: var(--sidebar);
    border-right: 1px solid var(--border);
    display: flex; flex-direction: column;
    transition: margin-left .22s cubic-bezier(.22,1,.36,1), opacity .16s ease, background .2s ease;
  }
  .sidebar.collapsed { margin-left: -248px; opacity: 0; pointer-events: none; }
  .sb-top { padding: 12px 12px 6px; display: flex; align-items: center; justify-content: space-between; }
  .brand { display: flex; align-items: center; gap: 8px; padding-left: 4px; font-weight: 700; font-size: 15px; color: var(--fg); letter-spacing: -.02em; }
  .icon-btn {
    background: transparent; border: 1px solid transparent; color: var(--muted); cursor: pointer;
    width: 30px; height: 30px; border-radius: 8px; display: grid; place-items: center;
    transition: background .14s, color .14s, border-color .14s;
  }
  .icon-btn:hover { background: var(--hover); color: var(--fg); }
  .icon-btn.framed { border-color: var(--border); background: var(--chip-bg); }
  .icon-btn.framed:hover { border-color: var(--border-strong); background: var(--surface); }

  .new-chat-btn {
    margin: 6px 10px 12px; padding: 8px 11px; border-radius: 10px;
    background: var(--chip-bg); border: 1px solid var(--border); color: var(--fg-soft);
    font-family: var(--ui); font-size: 13px; font-weight: 500; cursor: pointer;
    display: flex; align-items: center; gap: 8px; transition: background .14s, border-color .14s, color .14s;
  }
  .new-chat-btn:hover { background: var(--surface); border-color: var(--border-strong); color: var(--fg); }

  .sb-label { padding: 4px 14px 6px; font-size: 11px; font-weight: 600; color: var(--muted); letter-spacing: .04em; text-transform: uppercase; display: flex; align-items: center; justify-content: space-between; }
  .sb-label-acts { display: inline-flex; align-items: center; gap: 2px; }
  .sb-mini-btn {
    background: transparent; border: none; color: var(--muted); cursor: pointer;
    width: 22px; height: 22px; border-radius: 6px; display: grid; place-items: center;
  }
  .sb-mini-btn:hover { background: var(--hover); color: var(--fg); }

  .sessions { flex: 1; min-height: 80px; overflow-y: auto; padding: 0 8px; }
  .sess-item {
    padding: 7px 10px; border-radius: 9px; cursor: pointer; font-size: 13px; color: var(--muted);
    display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 2px;
    transition: background .12s, color .12s;
  }
  .sess-title { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 1; }
  .sess-del {
    opacity: 0; border: none; background: transparent; color: var(--muted); cursor: pointer;
    font-size: 14px; line-height: 1; padding: 1px 4px; border-radius: 4px;
  }
  .sess-item:hover { background: var(--hover); color: var(--fg-soft); }
  .sess-item:hover .sess-del { opacity: .85; }
  .sess-del:hover { color: var(--bad); }
  .sess-item.active { background: var(--surface); color: var(--fg); font-weight: 500; box-shadow: 0 1px 2px rgba(0,0,0,.04); }

  .sb-controls {
    padding: 8px 10px; border-top: 1px solid var(--border);
    display: flex; flex-direction: column; gap: 4px;
  }
  .sb-ctrl-btn {
    width: 100%; background: transparent; border: none; color: var(--fg-soft);
    padding: 6px 8px; border-radius: 8px; cursor: pointer; font-family: var(--ui); font-size: 12px;
    display: flex; align-items: center; justify-content: space-between;
  }
  .sb-ctrl-btn:hover { background: var(--hover); color: var(--fg); }
  .sb-ctrl-val { color: var(--muted); font-size: 11.5px; }
  .sb-foot {
    padding: 10px 14px; border-top: 1px solid var(--border);
    font-size: 11.5px; color: var(--muted); display: flex; justify-content: space-between; align-items: center;
  }
)CSS";
  return css;
}

const std::string& sidebar_html() {
  static const std::string html = std::string(R"HTML(
  <aside id="sidebar" class="sidebar collapsed">
    <div class="sb-top">
      <div class="brand">
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
          <defs>
            <linearGradient id="hhrBloomSm" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stop-color="#5b8cff"/><stop offset="52%" stop-color="#3651d4"/><stop offset="100%" stop-color="#222e7a"/>
            </linearGradient>
          </defs>
          <g stroke="url(#hhrBloomSm)" stroke-width="2.1" stroke-linecap="round">
            <line x1="12" y1="2.5" x2="12" y2="7.2"/><line x1="12" y1="16.8" x2="12" y2="21.5"/>
            <line x1="2.5" y1="12" x2="7.2" y2="12"/><line x1="16.8" y1="12" x2="21.5" y2="12"/>
            <line x1="5.3" y1="5.3" x2="8.8" y2="8.8"/><line x1="15.2" y1="15.2" x2="18.7" y2="18.7"/>
            <line x1="18.7" y1="5.3" x2="15.2" y2="8.8"/><line x1="8.8" y1="15.2" x2="5.3" y2="18.7"/>
          </g>
          <circle cx="12" cy="12" r="1.8" fill="#3651d4"/>
        </svg>
        <span>hhr</span>
      </div>
      <button class="icon-btn" id="closeSbBtn" title="Hide sidebar">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><line x1="9" y1="3" x2="9" y2="21"/></svg>
      </button>
    </div>
    <button class="new-chat-btn" id="newChatBtn">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
      <span>New chat</span>
    </button>
    <div class="sb-label"><span>Recent</span></div>
)HTML" + session_search_html() + R"HTML(
    <div class="sessions" id="sessionsList"></div>
)HTML") + sys_prompts_panel_html() + R"HTML(
    <div class="sb-controls">
      <button class="sb-ctrl-btn" id="sbCwdBtn">
        <span>Folder</span>
        <span class="sb-ctrl-val" id="sbCwdVal">workspace</span>
      </button>
      <button class="sb-ctrl-btn" id="aprBtn">
        <span>Tool approval</span>
        <span class="sb-ctrl-val" id="aprVal">Auto</span>
      </button>
    </div>
    <div class="sb-foot">
      <span id="sbVer">hhr v3.5.1</span>
      <span id="sbMem">0 MB</span>
    </div>
  </aside>
)HTML";
  return html;
}

const std::string& sidebar_js() {
  static const std::string js = R"JS(
  function renderSessions() {
    const filterEl = $('sbSessFilter');
    const q = filterEl ? String(filterEl.value || '').trim().toLowerCase() : '';
    sessionsList.innerHTML = '';
    sessions.forEach((s, idx) => {
      if (q && !String(s.title || '').toLowerCase().includes(q)) return;
      const div = document.createElement('div');
      div.className = 'sess-item' + (idx === activeSessIdx ? ' active' : '');
      const titleSpan = document.createElement('span');
      titleSpan.className = 'sess-title';
      titleSpan.textContent = s.title;
      div.appendChild(titleSpan);
      if (sessions.length > 1) {
        const del = document.createElement('button');
        del.className = 'sess-del';
        del.textContent = '×';
        del.onclick = (e) => {
          e.stopPropagation();
          if (running) return;
          sessions.splice(idx, 1);
          if (activeSessIdx >= sessions.length) activeSessIdx = sessions.length - 1;
          switchSession(activeSessIdx, true);
        };
        div.appendChild(del);
      }
      div.onclick = () => switchSession(idx);
      sessionsList.appendChild(div);
    });
  }

  $('closeSbBtn').onclick = () => { sidebar.classList.add('collapsed'); openSbBtn.style.visibility = 'visible'; };
  openSbBtn.onclick = () => {
    sidebar.classList.toggle('collapsed');
    openSbBtn.style.visibility = sidebar.classList.contains('collapsed') ? 'visible' : 'hidden';
  };
  $('newChatBtn').onclick = () => {
    if (running) return;
    sessions.unshift({ id: 's_' + Date.now(), title: 'New chat', turns: [] });
    activeSessIdx = 0;
    renderSessions();
    renderWelcome();
    postBridge({ op: 'clear_history' });
  };
  $('sbCwdBtn').onclick = () => postBridge({ op: 'pick_cwd' });
  $('aprBtn').onclick = () => {
    const nxt = state.approvalMode === 'ask' ? 'auto' : 'ask';
    postBridge({ op: 'set_config', approvalMode: nxt });
  };
)JS";
  return js;
}

} // namespace hhr_gui
