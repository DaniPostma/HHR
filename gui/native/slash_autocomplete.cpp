#include "slash_autocomplete.hpp"

namespace hhr_gui {

const std::string& slash_autocomplete_css() {
  static const std::string css = R"CSS(
  .ac-menu {
    position: fixed; z-index: 95; background: var(--surface); border: 1px solid var(--border-strong);
    border-radius: 12px; padding: 5px; width: 320px; max-height: 240px; overflow-y: auto;
    box-shadow: 0 12px 32px rgba(0,0,0,.22); display: none;
  }
  .ac-menu.open { display: block; animation: fadeUp .1s ease-out; }
  .ac-row {
    width: 100%; border: none; background: transparent; color: var(--fg); padding: 6px 10px;
    border-radius: 8px; cursor: pointer; font-family: var(--mono); font-size: 12px;
    display: flex; align-items: center; justify-content: space-between; gap: 8px; text-align: left;
  }
  .ac-row:hover, .ac-row.sel { background: var(--hover); }
  .ac-row .ac-hint { font-family: var(--ui); font-size: 11px; color: var(--muted); }
)CSS";
  return css;
}

const std::string& slash_autocomplete_html() {
  static const std::string html = R"HTML(
<div class="ac-menu" id="slashAcMenu"></div>
)HTML";
  return html;
}

const std::string& slash_autocomplete_js() {
  static const std::string js = R"JS(
  let slashAcMatches = [];
  let slashAcIdx = 0;

  function closeSlashAc() {
    $('slashAcMenu').classList.remove('open');
    slashAcMatches = [];
  }

  function renderSlashAc(query) {
    const q = String(query || '').toLowerCase();
    const list = (Array.isArray(state.extraCommands) && state.extraCommands.length ? state.extraCommands : ['/stats', '/ports', '/deps', '/todos', '/budget', '/licenses', '/smells', '/audit-sec'])
      .filter((c) => String(c).toLowerCase().startsWith(q));
    if (!list.length) { closeSlashAc(); return; }
    slashAcMatches = list.slice(0, 12);
    if (slashAcIdx >= slashAcMatches.length) slashAcIdx = 0;
    const menu = $('slashAcMenu');
    menu.innerHTML = '';
    slashAcMatches.forEach((cmd, idx) => {
      const btn = document.createElement('button');
      btn.className = 'ac-row' + (idx === slashAcIdx ? ' sel' : '');
      btn.innerHTML = `<span>${escHtml(cmd)}</span><span class="ac-hint">command</span>`;
      btn.onclick = () => {
        promptInput.value = cmd + ' ';
        closeSlashAc();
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
    const val = promptInput.value;
    if (val.startsWith('/') && !val.includes(' ') && !val.includes('\n')) {
      renderSlashAc(val);
    } else {
      closeSlashAc();
    }
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#slashAcMenu, #promptInput')) closeSlashAc();
  });
)JS";
  return js;
}

} // namespace hhr_gui
