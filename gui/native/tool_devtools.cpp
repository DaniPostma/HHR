#include "tool_devtools.hpp"

namespace hhr_gui {

const std::string& tool_devtools_css() {
  static const std::string css = R"CSS(
  .tool-diag-pill {
    font-family: var(--mono); font-size: 11px; color: var(--warn); background: rgba(251, 191, 36, 0.12);
    border: 1px solid rgba(251, 191, 36, 0.32); border-radius: 6px; padding: 1px 7px;
  }
)CSS";
  return css;
}

const std::string& tool_devtools_js() {
  static const std::string js = R"JS(
  function renderDevtoolsTool(rec, tool) {
    const target = (tool.args && (tool.args.path || tool.args.port)) || tool.summary || 'workspace check';
    rec.sumEl.innerHTML = `<span class="tool-diag-pill">${escHtml(String(target))}</span>`;
    if (typeof tool.result === 'string' && tool.result) {
      rec.hasOutput = true;
      rec.outBody.textContent = tool.result;
    }
  }
)JS";
  return js;
}

} // namespace hhr_gui
