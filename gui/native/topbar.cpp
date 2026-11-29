#include "topbar.hpp"

namespace hhr_gui {

const std::string& topbar_css() {
  static const std::string css = R"CSS(
  .topbar {
    height: 48px; padding: 0 14px; display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; flex-shrink: 0;
  }
  .top-left { display: flex; align-items: center; gap: 6px; justify-self: start; }
  .top-center { justify-self: center; }
  .top-right { display: flex; align-items: center; gap: 8px; justify-self: end; }

  .ws-pill {
    background: var(--pill-bg); border: 1px solid var(--border); color: var(--muted);
    padding: 4px 12px; border-radius: 9px; cursor: pointer; font-family: var(--ui); font-size: 12px; font-weight: 500;
    display: inline-flex; align-items: center; gap: 6px; transition: background .14s, color .14s, border-color .14s;
  }
  .ws-pill:hover { background: var(--surface); color: var(--fg); border-color: var(--border-strong); }
  .ws-pill .sep { opacity: .45; }
  .ws-pill .linkish { text-decoration: underline; text-underline-offset: 2px; color: var(--fg-soft); }

  .theme-switch {
    position: relative; width: 40px; height: 22px; border-radius: 999px;
    border: 1px solid var(--border-strong); background: var(--pill-bg);
    cursor: pointer; padding: 2px; display: flex; align-items: center;
    transition: background .18s, border-color .18s;
  }
  .theme-knob {
    width: 16px; height: 16px; border-radius: 999px; background: var(--fg-soft); color: var(--bg);
    display: grid; place-items: center;
    transform: translateX(0); transition: transform .2s cubic-bezier(.22,1,.36,1), background .18s;
  }
  html[data-theme="dark"] .theme-knob { transform: translateX(18px); background: var(--fg); }
)CSS";
  return css;
}

const std::string& topbar_html() {
  static const std::string html = R"HTML(
    <header class="topbar">
      <div class="top-left">
        <button class="icon-btn framed" id="openSbBtn" title="Sidebar">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><line x1="9" y1="3" x2="9" y2="21"/></svg>
        </button>
      </div>

      <div class="top-center">
        <button class="ws-pill" id="cwdBtn" title="Switch workspace folder">
          <span id="cwdLabel">workspace</span>
          <span class="sep">·</span>
          <span class="linkish" id="topMeta">Hyper-Horizon</span>
          <span class="sep" id="topPromptSep" style="display:none">·</span>
          <span id="topPromptName" style="display:none;color:var(--accent);font-weight:600"></span>
        </button>
      </div>

      <div class="top-right">
        <button class="icon-btn framed" id="topPalBtn" title="Command Palette (Ctrl+K)">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        </button>
        <button class="icon-btn framed" id="topFilesBtn" title="Workspace Files (Ctrl+E)">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
        </button>
        <button class="theme-switch" id="themeToggle" title="Toggle warm light / dark theme" aria-label="Toggle theme">
          <span class="theme-knob" id="themeKnob">
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
          </span>
        </button>
      </div>
    </header>
)HTML";
  return html;
}

const std::string& topbar_js() {
  static const std::string js = R"JS(
  $('cwdBtn').onclick = () => postBridge({ op: 'pick_cwd' });
  $('topPalBtn').onclick = () => openCommandPalette();
  $('topFilesBtn').onclick = () => toggleWorkspaceDrawer();
  $('themeToggle').onclick = () => {
    const cur = document.documentElement.getAttribute('data-theme');
    applyTheme(cur === 'dark' ? 'light' : 'dark', true);
  };
)JS";
  return js;
}

} // namespace hhr_gui
