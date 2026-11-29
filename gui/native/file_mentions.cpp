#include "file_mentions.hpp"

namespace hhr_gui {

const std::string& file_mentions_html() {
  static const std::string html = R"HTML(
<div class="ac-menu" id="fileMentionMenu"></div>
)HTML";
  return html;
}

const std::string& file_mentions_js() {
  static const std::string js = R"JS(
  function closeFileMentions() {
    $('fileMentionMenu').classList.remove('open');
  }

  function renderFileMentions(token) {
    if (!wsEntries.length) { postBridge({ op: 'list_files', maxEntries: 200 }); return; }
    const q = String(token || '').toLowerCase();
    const matches = wsEntries.filter((e) => !e.isDir && (!q || String(e.path || '').toLowerCase().includes(q))).slice(0, 10);
    if (!matches.length) { closeFileMentions(); return; }
    const menu = $('fileMentionMenu');
    menu.innerHTML = '';
    matches.forEach((m, idx) => {
      const btn = document.createElement('button');
      btn.className = 'ac-row' + (idx === 0 ? ' sel' : '');
      btn.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">@${escHtml(m.path)}</span><span class="ac-hint">file</span>`;
      btn.onclick = () => {
        promptInput.value = promptInput.value.replace(/@([A-Za-z0-9._\/-]*)$/, `@${m.path} `);
        closeFileMentions();
        promptInput.focus();
        syncSendButton();
      };
      menu.appendChild(btn);
    });
    const r = promptInput.getBoundingClientRect();
    menu.classList.add('open');
    menu.style.left = `${Math.max(12, r.left)}px`;
    menu.style.top = `${Math.max(10, r.top - menu.offsetHeight - 8)}px`;
  }

  promptInput.addEventListener('input', () => {
    const val = promptInput.value.slice(0, promptInput.selectionStart || promptInput.value.length);
    const m = /(?:^|\s)@([A-Za-z0-9._\/-]*)$/.exec(val);
    if (m) {
      renderFileMentions(m[1] || '');
    } else {
      closeFileMentions();
    }
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#fileMentionMenu, #promptInput')) closeFileMentions();
  });
)JS";
  return js;
}

} // namespace hhr_gui
