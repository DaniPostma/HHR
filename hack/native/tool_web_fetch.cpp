#include "tool_web_fetch.hpp"

namespace hhr_hack {

const std::string& tool_web_fetch_css() {
  static const std::string css = R"CSS(
  .tool-web-slot {
    display: none; border-top: 1px solid var(--border); background: var(--code-bg);
    padding: 8px 11px; flex-direction: column; gap: 5px;
  }
  .tool-card.expanded .tool-web-slot { display: flex; }
  .tool-web-links { display: flex; flex-wrap: wrap; gap: 5px; }
  .tool-web-link {
    font-family: var(--mono); font-size: 11px; color: var(--sky); background: var(--sky-soft);
    border: 1px solid var(--sky-border); border-radius: 5px; padding: 2px 7px; text-decoration: none;
    max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .tool-web-link:hover { text-decoration: underline; }
)CSS";
  return css;
}

const std::string& tool_web_fetch_js() {
  static const std::string js = R"JS(
  function renderWebFetchTool(rec, tool) {
    const queryOrUrl = (tool.args && (tool.args.url || tool.args.query)) || tool.summary || '';
    if (queryOrUrl) rec.sumEl.textContent = String(queryOrUrl);
    const body = String(tool.result || '');
    if (!body) return;
    rec.hasOutput = true;
    const urls = [...new Set(body.match(/https?:\/\/[^\s)>\]]+/g) || [])].slice(0, 6);
    if (!rec.webSlot) {
      rec.webSlot = document.createElement('div');
      rec.webSlot.className = 'tool-web-slot';
      rec.card.insertBefore(rec.webSlot, rec.outBody);
    }
    if (urls.length) {
      rec.webSlot.innerHTML = `<div class="tool-web-links">${urls.map((u) => {
        let host = u;
        try { host = new URL(u).hostname + new URL(u).pathname.slice(0, 26); } catch (_) {}
        return `<a class="tool-web-link" href="${escHtml(u)}" target="_blank" rel="noreferrer">${escHtml(host)}</a>`;
      }).join('')}</div>`;
    }
    rec.outBody.textContent = body;
  }
)JS";
  return js;
}

} // namespace hhr_hack
