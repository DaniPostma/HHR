#include "workspace_drawer.hpp"

namespace hhr_gui {

const std::string& workspace_drawer_css() {
  static const std::string css = R"CSS(
  .ws-drawer {
    width: 0; opacity: 0; pointer-events: none; overflow: hidden; flex-shrink: 0;
    background: var(--sidebar); border-left: 1px solid var(--border);
    display: flex; flex-direction: column;
    transition: width .22s cubic-bezier(.22,1,.36,1), opacity .16s ease;
  }
  .ws-drawer.open { width: 320px; opacity: 1; pointer-events: auto; }
  .ws-head {
    height: 48px; padding: 0 12px; display: flex; align-items: center; justify-content: space-between;
    border-bottom: 1px solid var(--border); flex-shrink: 0;
  }
  .ws-title { font-size: 13px; font-weight: 600; color: var(--fg); }
  .ws-search {
    margin: 8px 10px; padding: 6px 9px; border-radius: 8px; border: 1px solid var(--border-strong);
    background: var(--surface); color: var(--fg); font-family: var(--ui); font-size: 12px; outline: none;
  }
  .ws-tree { flex: 1; min-height: 120px; overflow-y: auto; padding: 0 8px 8px; }
  .ws-entry {
    width: 100%; border: none; background: transparent; color: var(--fg-soft); text-align: left;
    padding: 5px 8px; border-radius: 7px; font-family: var(--mono); font-size: 11.5px; cursor: pointer;
    display: flex; align-items: center; justify-content: space-between; gap: 6px;
  }
  .ws-entry:hover { background: var(--hover); color: var(--fg); }
  .ws-entry.sel { background: var(--surface); color: var(--accent); font-weight: 600; }
  .ws-preview {
    border-top: 1px solid var(--border); height: 220px; display: none; flex-direction: column; flex-shrink: 0;
  }
  .ws-preview.open { display: flex; }
  .ws-preview-bar {
    padding: 5px 10px; background: var(--tray); border-bottom: 1px solid var(--border);
    display: flex; align-items: center; justify-content: space-between; gap: 6px; font-family: var(--mono); font-size: 11px;
  }
  .ws-preview pre {
    margin: 0; flex: 1; overflow: auto; padding: 8px 10px; background: var(--code-bg); color: var(--code-fg);
    font-family: var(--mono); font-size: 11.2px; line-height: 1.48;
  }
)CSS";
  return css;
}

const std::string& workspace_drawer_html() {
  static const std::string html = R"HTML(
  <aside class="ws-drawer" id="wsDrawer">
    <div class="ws-head">
      <span class="ws-title">Workspace Files</span>
      <div style="display:flex;gap:4px">
        <button class="icon-btn" id="wsRefreshBtn" title="Refresh files">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
        </button>
        <button class="icon-btn" id="wsCloseBtn" title="Close drawer">✕</button>
      </div>
    </div>
    <input class="ws-search" id="wsFilterIn" type="text" placeholder="Filter files… (Ctrl+E)" />
    <div class="ws-tree" id="wsTreeList"></div>
    <div class="ws-preview" id="wsPreview">
      <div class="ws-preview-bar">
        <span id="wsPreviewPath" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></span>
        <button class="plain-pill" id="wsInsertBtn" style="padding:2px 6px;font-size:11px">Insert @path</button>
      </div>
      <pre id="wsPreviewCode"></pre>
    </div>
  </aside>
)HTML";
  return html;
}

const std::string& workspace_drawer_js() {
  static const std::string js = R"JS(
  let wsEntries = [];
  let wsSelectedPath = '';

  function toggleWorkspaceDrawer(forceOpen) {
    const drawer = $('wsDrawer');
    const willOpen = typeof forceOpen === 'boolean' ? forceOpen : !drawer.classList.contains('open');
    drawer.classList.toggle('open', willOpen);
    if (willOpen && !wsEntries.length) postBridge({ op: 'list_files', maxEntries: 260 });
  }

  function renderWorkspaceTree() {
    const q = String($('wsFilterIn').value || '').trim().toLowerCase();
    const list = $('wsTreeList');
    list.innerHTML = '';
    const filtered = wsEntries.filter((e) => !q || String(e.path || '').toLowerCase().includes(q));
    for (const ent of filtered.slice(0, 180)) {
      const btn = document.createElement('button');
      btn.className = 'ws-entry' + (ent.path === wsSelectedPath ? ' sel' : '');
      btn.style.paddingLeft = `${8 + (ent.depth || 0) * 10}px`;
      btn.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${ent.isDir ? '▸ ' : ''}${escHtml(ent.name || ent.path)}</span>`;
      btn.onclick = () => {
        if (ent.isDir) return;
        wsSelectedPath = ent.path;
        renderWorkspaceTree();
        postBridge({ op: 'read_file', path: ent.path });
      };
      list.appendChild(btn);
    }
  }

  function handleWorkspaceMessage(msg) {
    if (msg.op === 'list_files' && Array.isArray(msg.entries)) {
      wsEntries = msg.entries;
      renderWorkspaceTree();
      return true;
    }
    if (msg.op === 'read_file' && msg.ok) {
      $('wsPreviewPath').textContent = `${msg.path} (${msg.totalLines || 0}L)`;
      $('wsPreviewCode').innerHTML = highlightCode(msg.content || '', langFromTitle(msg.path));
      $('wsPreview').classList.add('open');
      return true;
    }
    return false;
  }

  $('wsCloseBtn').onclick = () => toggleWorkspaceDrawer(false);
  $('wsRefreshBtn').onclick = () => postBridge({ op: 'list_files', maxEntries: 260 });
  $('wsFilterIn').addEventListener('input', renderWorkspaceTree);
  $('wsInsertBtn').onclick = () => {
    if (!wsSelectedPath) return;
    const prefix = promptInput.value && !promptInput.value.endsWith(' ') ? ' ' : '';
    promptInput.value += `${prefix}@${wsSelectedPath} `;
    promptInput.focus();
    syncSendButton();
    showToast(`Added @${wsSelectedPath}`);
  };
)JS";
  return js;
}

} // namespace hhr_gui
