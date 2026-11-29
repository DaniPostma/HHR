#include "quick_chips.hpp"

namespace hhr_gui {

const std::string& quick_chips_css() {
  static const std::string css = R"CSS(
  .empty-chips { display: none; }
  .main.is-empty .empty-chips {
    display: flex; flex-wrap: wrap; justify-content: center; gap: 8px;
    max-width: 660px; margin: 14px auto 0;
  }
  .chip-btn {
    background: var(--chip-bg); border: 1px solid var(--border); color: var(--fg-soft);
    border-radius: 10px; padding: 6px 12px; font-family: var(--ui); font-size: 13px; font-weight: 450; cursor: pointer;
    display: inline-flex; align-items: center; gap: 6px; transition: background .14s, border-color .14s, color .14s, transform .1s;
  }
  .chip-btn:hover { background: var(--surface); border-color: var(--border-strong); color: var(--fg); transform: translateY(-1px); }
  .chip-btn svg { color: var(--muted); }
)CSS";
  return css;
}

const std::string& quick_chips_html() {
  static const std::string html = R"HTML(
        <div class="empty-chips" id="emptyChips">
          <button class="chip-btn" data-p="Draft clear documentation or release notes summarizing the recent changes in this workspace.">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
            Write
          </button>
          <button class="chip-btn" data-p="Walk me through this codebase architecture cleanly, from entrypoint to core modules.">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/></svg>
            Learn
          </button>
          <button class="chip-btn" data-p="Inspect this repository and implement clean improvements or unit tests where helpful.">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>
            Code
          </button>
          <button class="chip-btn" data-p="Audit critical paths in this repo for subtle bugs, race conditions, or edge cases.">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/><line x1="6" y1="2" x2="6" y2="4"/><line x1="10" y1="2" x2="10" y2="4"/><line x1="14" y1="2" x2="14" y2="4"/></svg>
            Audit
          </button>
          <button class="chip-btn" data-p="Surprise me: explore the current repository deeply and recommend the single highest-value improvement.">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/></svg>
            hhr's choice
          </button>
        </div>
)HTML";
  return html;
}

const std::string& quick_chips_js() {
  static const std::string js = R"JS(
  $('emptyChips').querySelectorAll('.chip-btn').forEach((btn) => {
    btn.onclick = () => sendPrompt(btn.getAttribute('data-p'));
  });
)JS";
  return js;
}

} // namespace hhr_gui
