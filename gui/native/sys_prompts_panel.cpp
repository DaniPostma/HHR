#include "sys_prompts_panel.hpp"

namespace hhr_gui {

const std::string& sys_prompts_panel_css() {
  static const std::string css = R"CSS(
  .sb-prompts {
    max-height: 175px; overflow-y: auto; padding: 8px 8px 6px; border-top: 1px solid var(--border);
  }
  .prompt-item {
    padding: 6px 9px; border-radius: 8px; cursor: pointer; font-size: 12.5px; color: var(--muted);
    display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 2px;
    border: 1px solid transparent; transition: all .12s;
  }
  .prompt-item:hover { background: var(--hover); color: var(--fg-soft); }
  .prompt-item.active {
    background: var(--surface); border-color: var(--accent-border); color: var(--fg); font-weight: 500;
  }
  .prompt-item-info { min-width: 0; flex: 1; }
  .prompt-item-name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: block; }
  .prompt-item-desc { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 11px; color: var(--muted); display: block; }
  .prompt-drop-hint {
    margin: 4px 2px 2px; padding: 5px 8px; border-radius: 7px; border: 1px dashed var(--border-strong);
    font-size: 11px; color: var(--muted); text-align: center;
  }

  .drop-overlay {
    position: fixed; inset: 0; z-index: 150; background: rgba(245, 244, 239, 0.86);
    backdrop-filter: blur(4px); display: none; place-items: center; padding: 24px;
  }
  html[data-theme="dark"] .drop-overlay { background: rgba(28, 29, 34, 0.86); }
  .drop-overlay.open { display: grid; }
  .drop-box {
    width: min(440px, 90vw); padding: 34px 26px; border-radius: 18px;
    border: 2px dashed var(--accent); background: var(--surface); text-align: center;
    box-shadow: var(--shadow-focus);
  }
  .drop-box h3 { margin: 8px 0 4px; font-size: 16px; color: var(--fg); }
  .drop-box p { margin: 0; font-size: 13px; color: var(--muted); }
)CSS";
  return css;
}

const std::string& sys_prompts_panel_html() {
  static const std::string html = R"HTML(
    <div class="sb-label">
      <span>System Prompt</span>
      <span class="sb-label-acts">
        <button class="sb-mini-btn" id="openPromptsDirBtn" title="Open gui/sys_prompts folder">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
        </button>
        <button class="sb-mini-btn" id="refreshPromptsBtn" title="Reload gui/sys_prompts">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
        </button>
      </span>
    </div>
    <div class="sb-prompts" id="sysPromptsList"></div>
)HTML";
  return html;
}

const std::string& sys_prompts_drop_overlay_html() {
  static const std::string html = R"HTML(
<div class="drop-overlay" id="dropOverlay">
  <div class="drop-box">
    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin:0 auto"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
    <h3>Drop system prompt file</h3>
    <p>Saves into <code>gui/sys_prompts/</code> and activates immediately</p>
  </div>
</div>
)HTML";
  return html;
}

const std::string& sys_prompts_panel_js() {
  static const std::string js = R"JS(
  function renderSysPrompts() {
    const el = $('sysPromptsList');
    if (!el) return;
    el.innerHTML = '';
    const prompts = Array.isArray(state.sysPrompts) ? state.sysPrompts : [];
    const activeId = state.sysPrompt || 'default.md';

    prompts.forEach((p) => {
      const item = document.createElement('div');
      item.className = 'prompt-item' + (p.id === activeId ? ' active' : '');
      item.title = p.file || p.id;

      const info = document.createElement('div');
      info.className = 'prompt-item-info';
      info.innerHTML = `<span class="prompt-item-name">${escHtml(p.name || p.id)}</span>${p.description ? `<span class="prompt-item-desc">${escHtml(p.description)}</span>` : ''}`;
      item.appendChild(info);

      if (!p.isDefault) {
        const del = document.createElement('button');
        del.className = 'sess-del';
        del.textContent = '×';
        del.title = 'Remove custom prompt';
        del.onclick = (e) => {
          e.stopPropagation();
          postBridge({ op: 'delete_sys_prompt', id: p.id });
          showToast(`Removed ${p.id}`);
        };
        item.appendChild(del);
      }

      item.onclick = () => {
        postBridge({ op: 'set_sys_prompt', id: p.id });
        showToast(`System prompt: ${p.name || p.id}`);
      };
      el.appendChild(item);
    });

    const hint = document.createElement('div');
    hint.className = 'prompt-drop-hint';
    hint.textContent = 'Drop .md / .txt here or into gui/sys_prompts/';
    el.appendChild(hint);
  }

  $('openPromptsDirBtn').onclick = () => postBridge({ op: 'open_sys_prompts_dir' });
  $('refreshPromptsBtn').onclick = () => {
    postBridge({ op: 'list_sys_prompts' });
    showToast('Reloaded gui/sys_prompts/');
  };

  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth += 1;
    $('dropOverlay').classList.add('open');
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('dragleave', (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) $('dropOverlay').classList.remove('open');
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    $('dropOverlay').classList.remove('open');
    const files = e.dataTransfer && e.dataTransfer.files;
    if (!files || !files.length) return;
    const f = files[0];
    if (!/\.(md|txt)$/i.test(f.name || '')) {
      showToast('Drop a .md or .txt system prompt file');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      postBridge({ op: 'upload_sys_prompt', filename: f.name, content: String(reader.result || '') });
      showToast(`Loaded prompt: ${f.name}`);
    };
    reader.readAsText(f);
  });
)JS";
  return js;
}

} // namespace hhr_gui
