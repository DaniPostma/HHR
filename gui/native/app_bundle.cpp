#include "app_bundle.hpp"

#include "approval_modal.hpp"
#include "chat_feed.hpp"
#include "command_palette.hpp"
#include "context_badges.hpp"
#include "devtools_modal.hpp"
#include "diff_renderer.hpp"
#include "file_mentions.hpp"
#include "hero_welcome.hpp"
#include "keybindings.hpp"
#include "markdown_parser.hpp"
#include "prompt_box.hpp"
#include "quick_chips.hpp"
#include "session_search.hpp"
#include "shortcuts_modal.hpp"
#include "sidebar.hpp"
#include "skill_cards.hpp"
#include "skills_drawer.hpp"
#include "slash_autocomplete.hpp"
#include "slash_command_card.hpp"
#include "svg_icons.hpp"
#include "syntax_highlight.hpp"
#include "sys_prompts_panel.hpp"
#include "theme_styles.hpp"
#include "theme_tokens.hpp"
#include "thinking_card.hpp"
#include "toast_banner.hpp"
#include "tool_bash.hpp"
#include "tool_cards.hpp"
#include "tool_devtools.hpp"
#include "tool_edit_file.hpp"
#include "tool_file_read.hpp"
#include "tool_subagent.hpp"
#include "tool_web_fetch.hpp"
#include "topbar.hpp"
#include "workflow_modal.hpp"
#include "workspace_drawer.hpp"

namespace hhr_gui {

// Single master assembler combining all modular C++ UI units into one document.
std::string build_app_html() {
  std::string out;
  out.reserve(96 * 1024);

  out += "<!doctype html>\n<html lang=\"en\" data-theme=\"light\">\n<head>\n"
         "<meta charset=\"utf-8\" />\n"
         "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\" />\n"
         "<title>HHR</title>\n<style>\n";
  out += theme_tokens_css();
  out += theme_styles_css();
  out += sidebar_css();
  out += session_search_css();
  out += sys_prompts_panel_css();
  out += context_badges_css();
  out += topbar_css();
  out += hero_welcome_css();
  out += thinking_card_css();
  out += skill_cards_css();
  out += tool_edit_file_css();
  out += tool_web_fetch_css();
  out += tool_bash_css();
  out += tool_file_read_css();
  out += tool_subagent_css();
  out += tool_devtools_css();
  out += tool_cards_css();
  out += diff_renderer_css();
  out += syntax_highlight_css();
  out += markdown_parser_css();
  out += chat_feed_css();
  out += prompt_box_css();
  out += quick_chips_css();
  out += workspace_drawer_css();
  out += command_palette_css();
  out += workflow_modal_css();
  out += skills_drawer_css();
  out += devtools_modal_css();
  out += slash_command_card_css();
  out += slash_autocomplete_css();
  out += shortcuts_modal_css();
  out += "\n</style>\n</head>\n<body>\n<div class=\"layout\">\n";
  out += sidebar_html();
  out += "\n  <main class=\"main is-empty\" id=\"mainStage\">\n";
  out += topbar_html();
  out += "\n    <div class=\"stage\">\n";
  out += chat_feed_stage_html();
  out += prompt_box_html();
  out += quick_chips_html();
  out += "\n      </div>\n    </div>\n  </main>\n";
  out += workspace_drawer_html();
  out += "</div>\n";
  out += sys_prompts_drop_overlay_html();
  out += toast_banner_html();
  out += slash_autocomplete_html();
  out += file_mentions_html();
  out += approval_modal_html();
  out += command_palette_html();
  out += workflow_modal_html();
  out += skills_drawer_html();
  out += devtools_modal_html();
  out += shortcuts_modal_html();

  out += R"HTML(
<script>
(() => {
  const $ = (id) => document.getElementById(id);
  const mainStage = $('mainStage');
  const feedWrap = $('feedWrap');
  const feedCol = $('feedCol');
  const sidebar = $('sidebar');
  const openSbBtn = $('openSbBtn');
  const sessionsList = $('sessionsList');
  const promptInput = $('promptInput');
  const sendBtn = $('sendBtn');
  const popover = $('popover');
)HTML";

  out += svg_icons_js();
  out += R"HTML(
  let state = { version: '3.5.3', model: 'kilo-auto/free', mode: 'build', thinkingLevel: 'hyper', approvalMode: 'auto', models: ['kilo-auto/free'], cwd: '.' };
  let sessions = [{ id: 's_init', title: 'New chat', turns: [] }];
  let activeSessIdx = 0;
  let running = false;
  let seq = 0;
  let activeTurnUi = null;
  let curThinkingText = '';
  let pendingAprId = null;

  function postBridge(payload) {
    payload.id = ++seq;
    const raw = JSON.stringify(payload);
    if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.hhrBridge) {
      window.webkit.messageHandlers.hhrBridge.postMessage(raw);
    }
  }

  function escHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function applyTheme(theme, notifyNative = true) {
    const t = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
    $('themeKnob').innerHTML = t === 'dark' ? ICON_SUN : ICON_MOON;
    try { localStorage.setItem('hhr_gui_theme', t); } catch (_) {}
    if (notifyNative) postBridge({ op: 'set_theme', theme: t });
  }

  window.__hhrCopy = (btn) => {
    try {
      const text = decodeURIComponent(escape(atob(btn.getAttribute('data-b64') || '')));
      navigator.clipboard.writeText(text);
      btn.textContent = 'Copied';
      btn.style.color = 'var(--ok)';
      setTimeout(() => { btn.innerHTML = `${ICON_COPY} Copy`; btn.style.color = ''; }, 1300);
    } catch (_) {}
  };
)HTML";

  out += toast_banner_js();
  out += approval_modal_js();
  out += syntax_highlight_js();
  out += diff_renderer_js();
  out += markdown_parser_js();
  out += hero_welcome_js();
  out += thinking_card_js();
  out += skill_cards_js();
  out += tool_edit_file_js();
  out += tool_web_fetch_js();
  out += tool_bash_js();
  out += tool_file_read_js();
  out += tool_subagent_js();
  out += tool_devtools_js();
  out += tool_cards_js();
  out += workspace_drawer_js();
  out += workflow_modal_js();
  out += skills_drawer_js();
  out += devtools_modal_js();
  out += slash_command_card_js();
  out += shortcuts_modal_js();
  out += command_palette_js();
  out += slash_autocomplete_js();
  out += file_mentions_js();
  out += context_badges_js();
  out += sidebar_js();
  out += session_search_js();
  out += sys_prompts_panel_js();
  out += topbar_js();
  out += chat_feed_js();
  out += prompt_box_js();
  out += quick_chips_js();
  out += keybindings_js();

  out += R"HTML(
  let savedTheme = 'light';
  try { savedTheme = localStorage.getItem('hhr_gui_theme') || 'light'; } catch (_) {}
  applyTheme(savedTheme, true);
  renderSessions();
  renderWelcome();
  syncSendButton();
  postBridge({ op: 'state' });
})();
</script>
</body>
</html>
)HTML";

  return out;
}

} // namespace hhr_gui
