#include "session_search.hpp"

namespace hhr_gui {

const std::string& session_search_css() {
  static const std::string css = R"CSS(
  .sb-search-wrap { padding: 0 10px 8px; }
  .sb-search {
    width: 100%; border: 1px solid var(--border); background: var(--chip-bg); color: var(--fg);
    border-radius: 8px; padding: 5px 9px; font-family: var(--ui); font-size: 12px; outline: none;
  }
  .sb-search:focus { border-color: var(--border-strong); background: var(--surface); }
)CSS";
  return css;
}

const std::string& session_search_html() {
  static const std::string html = R"HTML(
    <div class="sb-search-wrap">
      <input class="sb-search" id="sbSessFilter" type="text" placeholder="Filter conversations…" />
    </div>
)HTML";
  return html;
}

const std::string& session_search_js() {
  static const std::string js = R"JS(
  function exportCurrentChatMarkdown() {
    const sess = sessions[activeSessIdx];
    if (!sess || !sess.turns.length) { showToast('Nothing to export yet'); return; }
    const md = sess.turns.map((t) => (t.role === 'user' ? `## User\n\n${t.text}` : `## hhr\n\n${t.text}`)).join('\n\n---\n\n');
    try {
      navigator.clipboard.writeText(md);
      showToast('Copied chat Markdown to clipboard');
    } catch (_) {
      showToast('Clipboard unavailable');
    }
  }
  $('sbSessFilter').addEventListener('input', () => renderSessions());
)JS";
  return js;
}

} // namespace hhr_gui
