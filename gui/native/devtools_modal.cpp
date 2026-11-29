#include "devtools_modal.hpp"

namespace hhr_gui {

const std::string& devtools_modal_css() {
  static const std::string css = R"CSS(
  .dt-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-bottom: 10px; }
  .dt-btn {
    border: 1px solid var(--border-strong); background: var(--chip-bg); color: var(--fg-soft);
    border-radius: 8px; padding: 6px 8px; font-family: var(--mono); font-size: 11.5px; cursor: pointer;
  }
  .dt-btn:hover { background: var(--surface-2); color: var(--fg); border-color: var(--accent-border); }
)CSS";
  return css;
}

const std::string& devtools_modal_html() {
  static const std::string html = R"HTML(
<div class="modal-backdrop" id="devtoolsModal">
  <div class="modal-card" style="width:min(640px,94vw)">
    <h3>Workspace Devtools Inspector</h3>
    <div class="dt-grid" id="dtBtnGrid">
      <button class="dt-btn" data-dt="/stats">/stats</button>
      <button class="dt-btn" data-dt="/todos">/todos</button>
      <button class="dt-btn" data-dt="/budget">/budget</button>
      <button class="dt-btn" data-dt="/licenses">/licenses</button>
      <button class="dt-btn" data-dt="/deps">/deps</button>
      <button class="dt-btn" data-dt="/ports">/ports</button>
      <button class="dt-btn" data-dt="/smells">/smells</button>
      <button class="dt-btn" data-dt="/audit-sec">/audit-sec</button>
    </div>
    <div class="modal-pre" id="dtOutPre" style="max-height:280px">Select any diagnostic tool above to run locally in your active workspace.</div>
    <div class="modal-actions">
      <button class="modal-btn primary" id="dtCloseBtn">Done</button>
    </div>
  </div>
</div>
)HTML";
  return html;
}

const std::string& devtools_modal_js() {
  static const std::string js = R"JS(
  let dtWaiting = false;
  function openDevtoolsModal() {
    $('devtoolsModal').classList.add('open');
  }
  function handleDevtoolsModalMsg(msg) {
    if (msg.op === 'command' && dtWaiting) {
      dtWaiting = false;
      $('dtOutPre').textContent = msg.output || 'Done.';
      return true;
    }
    return false;
  }
  $('dtBtnGrid').querySelectorAll('.dt-btn').forEach((btn) => {
    btn.onclick = () => {
      dtWaiting = true;
      $('dtOutPre').textContent = `Running ${btn.getAttribute('data-dt')}…`;
      postBridge({ op: 'command', command: btn.getAttribute('data-dt'), argument: '' });
    };
  });
  $('dtCloseBtn').onclick = () => $('devtoolsModal').classList.remove('open');
  $('devtoolsModal').onclick = (e) => { if (e.target === $('devtoolsModal')) $('devtoolsModal').classList.remove('open'); };
)JS";
  return js;
}

} // namespace hhr_gui
