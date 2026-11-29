#include "tool_edit_file.hpp"

namespace hhr_hack {

const std::string& tool_edit_file_css() {
  static const std::string css = R"CSS(
  .tool-file-pill {
    font-family: var(--mono); font-size: 11px; color: var(--fg); background: var(--surface-2);
    border: 1px solid var(--border); border-radius: 5px; padding: 1px 6px;
    max-width: 280px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
)CSS";
  return css;
}

const std::string& tool_edit_file_js() {
  static const std::string js = R"JS(
  function renderEditFileTool(rec, tool) {
    const filePath = (tool.args && (tool.args.path || tool.args.file)) || tool.target || '';
    if (filePath) {
      rec.sumEl.innerHTML = `<span class="tool-file-pill">${escHtml(filePath)}</span>`;
    }
    if (Array.isArray(tool.diffLines) && tool.diffLines.length) {
      rec.hasDiff = true;
      rec.diffLines = tool.diffLines.slice();
      rec.targetTitle = filePath || rec.sumEl.textContent || 'diff';
      const d = renderDiffHtml(rec.diffLines, rec.targetTitle, rec.diffExpanded);
      rec.diffSlot.innerHTML = d.html;
      const toggle = rec.diffSlot.querySelector('[data-diff-toggle]');
      if (toggle) {
        toggle.onclick = (e) => {
          e.stopPropagation();
          rec.diffExpanded = !rec.diffExpanded;
          renderEditFileTool(rec, tool);
        };
      }
      const durEl = rec.rightEl.querySelector('[data-dur]');
      const durTag = durEl ? durEl.outerHTML : (rec.rightEl.textContent ? `<span data-dur>${escHtml(rec.rightEl.textContent)}</span>` : '');
      rec.rightEl.innerHTML = `<span class="diff-stats-pill"><span class="st-add">+${d.added}</span><span class="st-del">-${d.removed}</span></span>${durTag}`;
    } else if (typeof tool.result === 'string' && tool.result) {
      rec.hasOutput = true;
      rec.outBody.textContent = tool.result;
    }
  }
)JS";
  return js;
}

} // namespace hhr_hack
