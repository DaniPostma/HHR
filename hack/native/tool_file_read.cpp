#include "tool_file_read.hpp"

namespace hhr_hack {

const std::string& tool_file_read_css() {
  static const std::string css = R"CSS(
  .tool-read-pill {
    font-family: var(--mono); font-size: 11px; color: var(--fg-soft); background: var(--pill-bg);
    border: 1px solid var(--border); border-radius: 5px; padding: 1px 6px;
    max-width: 300px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
)CSS";
  return css;
}

const std::string& tool_file_read_js() {
  static const std::string js = R"JS(
  function renderFileReadTool(rec, tool) {
    const p = (tool.args && (tool.args.path || tool.args.pattern || tool.args.symbol)) || tool.target || tool.summary || '';
    if (p) rec.sumEl.innerHTML = `<span class="tool-read-pill">${escHtml(String(p))}</span>`;
    if (typeof tool.result === 'string' && tool.result) {
      rec.hasOutput = true;
      rec.outBody.textContent = tool.result;
    }
  }
)JS";
  return js;
}

} // namespace hhr_hack
