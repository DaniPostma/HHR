#include "theme_styles.hpp"

namespace hhr_gui {

const std::string& theme_styles_css() {
  static const std::string css = R"CSS(
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%;
    background: var(--bg); color: var(--fg);
    font-family: var(--ui); font-size: 14px; line-height: 1.55;
    overflow: hidden; -webkit-font-smoothing: antialiased;
    transition: background .2s ease, color .2s ease;
  }
  svg { display: block; flex-shrink: 0; }
  .layout { display: flex; width: 100%; height: 100%; }

  .popover {
    position: fixed; z-index: 90; background: var(--surface); border: 1px solid var(--border-strong);
    border-radius: 12px; padding: 5px; min-width: 210px; box-shadow: 0 12px 32px rgba(0,0,0,.16);
    display: none; max-height: 300px; overflow-y: auto;
  }
  .popover.open { display: block; animation: fadeUp .1s ease-out; }
  .pop-opt {
    padding: 7px 10px; border-radius: 8px; cursor: pointer; font-size: 13px; color: var(--fg-soft);
    display: flex; justify-content: space-between; align-items: center;
  }
  .pop-opt:hover { background: var(--hover); color: var(--fg); }
  .pop-opt.sel { color: var(--fg); font-weight: 600; }

  .modal-backdrop {
    position: fixed; inset: 0; background: rgba(20, 19, 16, .45); backdrop-filter: blur(4px);
    z-index: 120; display: none; place-items: center;
  }
  .modal-backdrop.open { display: grid; }
  .modal-card {
    width: min(460px, 92vw); background: var(--surface); border: 1px solid var(--border-strong);
    border-radius: 16px; padding: 18px 20px; box-shadow: 0 24px 60px rgba(0,0,0,.28);
  }
  .modal-card h3 { margin: 0 0 8px; font-size: 15px; color: var(--fg); }
  .modal-pre {
    background: var(--code-bg); border: 1px solid var(--border); border-radius: 10px;
    padding: 10px; font-family: var(--mono); font-size: 12px; max-height: 160px; overflow: auto;
    color: var(--code-fg); white-space: pre-wrap; margin-bottom: 14px;
  }
  .modal-actions { display: flex; justify-content: flex-end; gap: 8px; }
  .modal-btn {
    border: 1px solid var(--border-strong); background: var(--pill-bg); color: var(--fg);
    border-radius: 9px; padding: 6px 14px; font-family: var(--ui); font-size: 13px; font-weight: 500; cursor: pointer;
  }
  .modal-btn.primary { background: var(--accent); border-color: var(--accent); color: #ffffff; }

  .toast {
    position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%) translateY(10px);
    background: var(--fg); color: var(--bg); padding: 7px 14px; border-radius: 999px;
    font-size: 12.5px; font-weight: 500; opacity: 0; pointer-events: none; z-index: 160;
    transition: opacity .18s, transform .18s; box-shadow: 0 8px 24px rgba(0,0,0,.22);
  }
  .toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }

  @keyframes pulse { 0%,100% { opacity: .35; transform: scale(.85); } 50% { opacity: 1; transform: scale(1.1); } }
  @keyframes fadeUp { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }
)CSS";
  return css;
}

} // namespace hhr_gui
