#include "tool_subagent.hpp"

namespace hhr_gui {

const std::string& tool_subagent_css() {
  static const std::string css = R"CSS(
  .tool-sub-pill {
    font-family: var(--mono); font-size: 11px; color: var(--accent); background: var(--accent-soft);
    border: 1px solid var(--accent-border); border-radius: 6px; padding: 1px 7px;
  }
)CSS";
  return css;
}

const std::string& tool_subagent_js() {
  static const std::string js = R"JS(
  function renderSubagentTool(rec, tool) {
    const count = tool.args && Array.isArray(tool.args.tasks) ? `${tool.args.tasks.length} tasks` : (tool.summary || 'parallel agents');
    rec.sumEl.innerHTML = `<span class="tool-sub-pill">${escHtml(String(count))}</span>`;
    if (typeof tool.result === 'string' && tool.result) {
      rec.hasOutput = true;
      rec.outBody.textContent = tool.result;
    }
  }
)JS";
  return js;
}

} // namespace hhr_gui
