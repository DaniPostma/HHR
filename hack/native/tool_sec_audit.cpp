#include "tool_sec_audit.hpp"

namespace hhr_hack {

const std::string& tool_sec_audit_css() {
  static const std::string css = R"CSS(
  .tool-sec-pill {
    font-family: var(--mono); font-size: 10.5px; font-weight: 600; padding: 1px 6px; border-radius: 5px;
    color: var(--amber); background: var(--amber-soft); border: 1px solid var(--amber-border);
  }
)CSS";
  return css;
}

const std::string& tool_sec_audit_js() {
  static const std::string js = R"JS(
  function renderSecAuditTool(rec, tool) {
    const target = (tool.args && (tool.args.path || tool.args.port)) || tool.summary || '';
    if (target) rec.sumEl.innerHTML = `<span class="tool-sec-pill">${escHtml(String(target))}</span>`;
    if (typeof tool.result === 'string' && tool.result) {
      rec.hasOutput = true;
      rec.outBody.textContent = tool.result;
    }
  }
)JS";
  return js;
}

} // namespace hhr_hack
