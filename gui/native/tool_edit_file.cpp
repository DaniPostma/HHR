#include "tool_edit_file.hpp"

namespace hhr_gui {

const std::string& tool_edit_file_css() {
  static const std::string css = R"CSS(
  .tool-file-pill {
    font-family: var(--mono); font-size: 11px; color: var(--fg); background: var(--pill-bg);
    border: 1px solid var(--border); border-radius: 6px; padding: 1px 7px;
    max-width: 280px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
)CSS";
  return css;
}

const std::string& tool_edit_file_js() {
  static const std::string js = R"JS(
  function renderEditFileTool(rec, tool) {
    const filePath = (tool.args && (tool.args.path || tool.args.file)) || tool.target || '';
    if (filePath) rec.sumEl.innerHTML = `<span class="tool-file-pill">${escHtml(filePath)}</span>`;
    if (Array.isArray(tool.diffLines) && tool.diffLines.length) {
      rec.hasDiff = true;
      rec.diffLines = tool.diffLines.slice();
      rec.targetTitle = filePath || rec.sumEl.textContent || 'diff';
      renderRecDiff(rec);
    } else if (typeof tool.result === 'string' && tool.result) {
      rec.hasOutput = true;
      rec.outBody.textContent = tool.result;
    }
  }
)JS";
  return js;
}

} // namespace hhr_gui
