#include "tool_bash.hpp"

namespace hhr_hack {

const std::string& tool_bash_css() {
  static const std::string css = R"CSS(
  .tool-cmd-pill {
    font-family: var(--mono); font-size: 11px; color: var(--sky); background: var(--sky-soft);
    border: 1px solid var(--sky-border); border-radius: 5px; padding: 1px 6px;
    max-width: 340px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
)CSS";
  return css;
}

const std::string& tool_bash_js() {
  static const std::string js = R"JS(
  function renderBashTool(rec, tool) {
    const cmd = (tool.args && tool.args.command) || tool.summary || '';
    if (cmd) {
      rec.sumEl.innerHTML = `<span class="tool-cmd-pill">$ ${escHtml(cmd)}</span>`;
    }
    if (typeof tool.appendOutput === 'string' && tool.appendOutput) {
      rec.hasOutput = true;
      rec.outBody.textContent += tool.appendOutput;
      rec.card.classList.add('expanded');
    } else if (typeof tool.result === 'string' && tool.result) {
      rec.hasOutput = true;
      rec.outBody.textContent = tool.result;
    }
  }
)JS";
  return js;
}

} // namespace hhr_hack
