#include "command_palette.hpp"

namespace hhr_gui {

const std::string& command_palette_css() {
  static const std::string css = R"CSS(
  .pal-card {
    width: min(560px, 92vw); background: var(--surface); border: 1px solid var(--border-strong);
    border-radius: 16px; overflow: hidden; box-shadow: 0 24px 64px rgba(0,0,0,.32);
  }
  .pal-in-wrap { padding: 12px 14px; border-bottom: 1px solid var(--border); display: flex; align-items: center; gap: 10px; }
  .pal-in {
    flex: 1; border: none; outline: none; background: transparent; color: var(--fg);
    font-family: var(--ui); font-size: 14px;
  }
  .pal-list { max-height: 310px; overflow-y: auto; padding: 6px; }
  .pal-item {
    width: 100%; border: none; background: transparent; color: var(--fg); padding: 8px 11px;
    border-radius: 9px; cursor: pointer; font-family: var(--ui); font-size: 13px; text-align: left;
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
  }
  .pal-item:hover, .pal-item.sel { background: var(--hover); }
  .pal-tag { font-family: var(--mono); font-size: 11px; color: var(--muted); }
)CSS";
  return css;
}

const std::string& command_palette_html() {
  static const std::string html = R"HTML(
<div class="modal-backdrop" id="cmdPalModal">
  <div class="pal-card">
    <div class="pal-in-wrap">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
      <input class="pal-in" id="cmdPalInput" type="text" placeholder="Type a command, model, mode, or action…" />
      <span class="pal-tag">Esc</span>
    </div>
    <div class="pal-list" id="cmdPalList"></div>
  </div>
</div>
)HTML";
  return html;
}

const std::string& command_palette_js() {
  static const std::string js = R"JS(
  function collectPaletteActions() {
    const acts = [
      { label: 'New chat', tag: 'Ctrl+N', run: () => $('newChatBtn').click() },
      { label: 'Export chat Markdown to clipboard', tag: 'Export', run: () => exportCurrentChatMarkdown() },
      { label: 'Toggle workspace files drawer', tag: 'Ctrl+E', run: () => toggleWorkspaceDrawer() },
      { label: 'Open workflow DAG planner', tag: 'Workflow', run: () => openWorkflowModal() },
      { label: 'Open Devtools inspector…', tag: 'Tools', run: () => openDevtoolsModal() },
      { label: 'Open skills catalog', tag: 'Skills', run: () => openSkillsModal() },
      { label: 'Keyboard shortcuts cheatsheet', tag: 'Help', run: () => openShortcutsModal() },
      { label: 'Toggle light / dark theme', tag: 'Theme', run: () => $('themeToggle').click() },
      { label: 'Change workspace folder…', tag: 'Folder', run: () => postBridge({ op: 'pick_cwd' }) },
      { label: 'Toggle tool approval (Auto / Ask)', tag: state.approvalMode || 'auto', run: () => $('aprBtn').click() },
      { label: 'Mode: Build', tag: 'Mode', run: () => postBridge({ op: 'set_config', mode: 'build' }) },
      { label: 'Mode: Plan (read-only)', tag: 'Mode', run: () => postBridge({ op: 'set_config', mode: 'plan' }) },
      { label: 'Mode: Review', tag: 'Mode', run: () => postBridge({ op: 'set_config', mode: 'review' }) },
    ];
    (state.models || []).slice(0, 12).forEach((m) => {
      acts.push({ label: `Switch model: ${m}`, tag: m === state.model ? 'Active' : 'Model', run: () => postBridge({ op: 'set_config', model: m }) });
    });
    (state.sysPrompts || []).forEach((p) => {
      acts.push({ label: `System prompt: ${p.name || p.id}`, tag: p.id === state.sysPrompt ? 'Active' : 'Prompt', run: () => postBridge({ op: 'set_sys_prompt', id: p.id }) });
    });
    return acts;
  }

  let palMatches = [];
  let palIdx = 0;

  function renderPaletteList() {
    const q = String($('cmdPalInput').value || '').trim().toLowerCase();
    const list = $('cmdPalList');
    palMatches = collectPaletteActions().filter((a) => !q || a.label.toLowerCase().includes(q) || a.tag.toLowerCase().includes(q));
    if (palIdx >= palMatches.length) palIdx = 0;
    list.innerHTML = '';
    palMatches.slice(0, 30).forEach((act, idx) => {
      const btn = document.createElement('button');
      btn.className = 'pal-item' + (idx === palIdx ? ' sel' : '');
      btn.innerHTML = `<span>${escHtml(act.label)}</span><span class="pal-tag">${escHtml(act.tag)}</span>`;
      btn.onclick = () => { closeCommandPalette(); act.run(); };
      list.appendChild(btn);
    });
  }

  function openCommandPalette() {
    $('cmdPalModal').classList.add('open');
    $('cmdPalInput').value = '';
    palIdx = 0;
    renderPaletteList();
    setTimeout(() => $('cmdPalInput').focus(), 20);
  }
  function closeCommandPalette() { $('cmdPalModal').classList.remove('open'); }

  $('cmdPalModal').onclick = (e) => { if (e.target === $('cmdPalModal')) closeCommandPalette(); };
  $('cmdPalInput').addEventListener('input', () => { palIdx = 0; renderPaletteList(); });
  $('cmdPalInput').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); palIdx = Math.min(Math.max(0, palMatches.length - 1), palIdx + 1); renderPaletteList(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); palIdx = Math.max(0, palIdx - 1); renderPaletteList(); }
    else if (e.key === 'Enter' && palMatches[palIdx]) { e.preventDefault(); const act = palMatches[palIdx]; closeCommandPalette(); act.run(); }
    else if (e.key === 'Escape') { closeCommandPalette(); }
  });
)JS";
  return js;
}

} // namespace hhr_gui
