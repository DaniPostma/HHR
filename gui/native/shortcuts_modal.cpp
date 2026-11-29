#include "shortcuts_modal.hpp"

namespace hhr_gui {

const std::string& shortcuts_modal_css() {
  static const std::string css = R"CSS(
  .sc-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 14px; }
  .sc-row {
    display: flex; justify-content: space-between; align-items: center; gap: 8px;
    padding: 6px 9px; border-radius: 8px; border: 1px solid var(--border); background: var(--chip-bg);
    font-size: 12px; color: var(--fg-soft);
  }
  .sc-kbd {
    font-family: var(--mono); font-size: 11px; padding: 1px 6px; border-radius: 5px;
    background: var(--tray); border: 1px solid var(--border-strong); color: var(--fg);
  }
)CSS";
  return css;
}

const std::string& shortcuts_modal_html() {
  static const std::string html = R"HTML(
<div class="modal-backdrop" id="shortcutsModal">
  <div class="modal-card" style="width:min(520px,92vw)">
    <h3>Desktop Shortcuts &amp; Quick Controls</h3>
    <div class="sc-grid">
      <div class="sc-row"><span>Command Palette</span><span class="sc-kbd">Ctrl+K</span></div>
      <div class="sc-row"><span>Workspace Files</span><span class="sc-kbd">Ctrl+E</span></div>
      <div class="sc-row"><span>Toggle Sidebar</span><span class="sc-kbd">Ctrl+B</span></div>
      <div class="sc-row"><span>Focus Prompt</span><span class="sc-kbd">Ctrl+/</span></div>
      <div class="sc-row"><span>Cycle Mode</span><span class="sc-kbd">Shift+Tab</span></div>
      <div class="sc-row"><span>Slash Commands</span><span class="sc-kbd">/</span></div>
      <div class="sc-row"><span>Attach File</span><span class="sc-kbd">@</span></div>
      <div class="sc-row"><span>Stop / Close</span><span class="sc-kbd">Esc</span></div>
    </div>
    <div class="modal-actions">
      <button class="modal-btn primary" id="scCloseBtn">Done</button>
    </div>
  </div>
</div>
)HTML";
  return html;
}

const std::string& shortcuts_modal_js() {
  static const std::string js = R"JS(
  function openShortcutsModal() { $('shortcutsModal').classList.add('open'); }
  $('scCloseBtn').onclick = () => $('shortcutsModal').classList.remove('open');
  $('shortcutsModal').onclick = (e) => { if (e.target === $('shortcutsModal')) $('shortcutsModal').classList.remove('open'); };
)JS";
  return js;
}

} // namespace hhr_gui
