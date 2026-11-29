#include "theme_tokens.hpp"

namespace hhr_hack {

const std::string& theme_tokens_css() {
  static const std::string css = R"CSS(
  :root,
  html[data-theme="dark"] {
    --bg: #0e1116;
    --rail: #15181f;
    --surface: #161a22;
    --surface-2: #1c222d;
    --code-bg: #0b0e13;
    --hover: rgba(255, 255, 255, 0.05);
    --border: #232a36;
    --border-strong: #2f3848;
    --fg: #e6ebf2;
    --fg-soft: #bcc6d6;
    --muted: #758195;
    --crimson: #e5484d;
    --crimson-soft: rgba(229, 72, 77, 0.14);
    --crimson-border: rgba(229, 72, 77, 0.36);
    --emerald: #22c55e;
    --emerald-soft: rgba(34, 197, 94, 0.13);
    --emerald-border: rgba(34, 197, 94, 0.34);
    --amber: #f59e0b;
    --amber-soft: rgba(245, 158, 11, 0.12);
    --amber-border: rgba(245, 158, 11, 0.36);
    --sky: #3b82f6;
    --sky-soft: rgba(59, 130, 246, 0.14);
    --sky-border: rgba(59, 130, 246, 0.36);
    --accent: #e5484d;
    --accent-hover: #f05a5f;
    --accent-soft: rgba(229, 72, 77, 0.14);
    --accent-border: rgba(229, 72, 77, 0.38);
    --tray: #11141a;
    --pill-bg: #1c222d;
    --chip-bg: rgba(255, 255, 255, 0.03);
    --think-bg: #131720;
    --code-head: #151923;
    --code-fg: #e2e5ef;
    --diff-bg: #11141a;
    --diff-fg: #e6edf3;
    --diff-foot-bg: #181c25;
    --diff-foot-fg: #9ba1b3;
    --diff-gutter-fg: #6b7280;
    --diff-add-bg: #1a4432;
    --diff-add-gutter: #194d36;
    --diff-add-fg: #56d39a;
    --diff-del-bg: #46292b;
    --diff-del-gutter: #693032;
    --diff-del-fg: #f97583;
    --diff-meta-bg: rgba(59, 130, 246, 0.14);
    --diff-meta-fg: #8aa4ff;
    --diff-kw: #8aa4ff;
    --diff-str: #96d19e;
    --diff-cm: #7e8494;
    --diff-num: #e2be7d;
    --inline-code-bg: rgba(255, 255, 255, 0.08);
    --inline-code-fg: #eceef4;
    --shadow-card: 0 4px 20px rgba(0, 0, 0, 0.32);
    --shadow-focus: 0 8px 28px rgba(0, 0, 0, 0.45);
    --ok: #22c55e;
    --warn: #f59e0b;
    --bad: #e5484d;
    --ui: "Inter", "Cantarell", "Noto Sans", system-ui, sans-serif;
    --serif: Georgia, "Liberation Serif", "Noto Serif", "Times New Roman", serif;
    --mono: "JetBrains Mono", "Liberation Mono", "DejaVu Sans Mono", monospace;
  }

  html[data-theme="light"] {
    --bg: #f3f4f7;
    --rail: #eaecf1;
    --surface: #ffffff;
    --surface-2: #e7eaf0;
    --code-bg: #f8fafc;
    --hover: rgba(17, 24, 39, 0.05);
    --border: #dce0e8;
    --border-strong: #c5ccd8;
    --fg: #141820;
    --fg-soft: #313949;
    --muted: #647084;
    --crimson: #dc2626;
    --crimson-soft: rgba(220, 38, 38, 0.10);
    --crimson-border: rgba(220, 38, 38, 0.30);
    --emerald: #16a34a;
    --emerald-soft: rgba(22, 163, 74, 0.10);
    --emerald-border: rgba(22, 163, 74, 0.30);
    --amber: #d97706;
    --amber-soft: rgba(217, 119, 6, 0.10);
    --amber-border: rgba(217, 119, 6, 0.30);
    --sky: #2563eb;
    --sky-soft: rgba(37, 99, 235, 0.10);
    --sky-border: rgba(37, 99, 235, 0.30);
    --accent: #dc2626;
    --accent-hover: #b91c1c;
    --accent-soft: rgba(220, 38, 38, 0.09);
    --accent-border: rgba(220, 38, 38, 0.28);
    --tray: #e7eaf0;
    --pill-bg: #ebedf2;
    --chip-bg: rgba(255, 255, 255, 0.65);
    --think-bg: #eef0f5;
    --code-head: #272a34;
    --code-fg: #e7eaf0;
    --diff-bg: #fafbfc;
    --diff-fg: #1f2328;
    --diff-foot-bg: #f1f3f7;
    --diff-foot-fg: #5f6674;
    --diff-gutter-fg: #7a818e;
    --diff-add-bg: #e6f5eb;
    --diff-add-gutter: #ceecd8;
    --diff-add-fg: #166534;
    --diff-del-bg: #fcdfdf;
    --diff-del-gutter: #fac0c0;
    --diff-del-fg: #b91c1c;
    --diff-meta-bg: #eef2fb;
    --diff-meta-fg: #2563eb;
    --diff-kw: #2941b8;
    --diff-str: #0f6d31;
    --diff-cm: #6e7781;
    --diff-num: #9a5b13;
    --inline-code-bg: rgba(20, 24, 32, 0.07);
    --inline-code-fg: #1f2328;
    --shadow-card: 0 2px 14px rgba(20, 24, 32, 0.06), 0 1px 2px rgba(20, 24, 32, 0.04);
    --shadow-focus: 0 6px 24px rgba(20, 24, 32, 0.10), 0 1px 3px rgba(20, 24, 32, 0.06);
    --ok: #16a34a;
    --warn: #d97706;
    --bad: #dc2626;
  }

  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%;
    background: var(--bg); color: var(--fg); font-family: var(--ui); font-size: 13px; line-height: 1.48;
    overflow: hidden; -webkit-font-smoothing: antialiased;
  }
  svg { display: block; flex-shrink: 0; }
  ::-webkit-scrollbar { width: 6px; height: 6px; }
  ::-webkit-scrollbar-thumb { background: var(--border-strong); border-radius: 99px; }

  .btn {
    border: 1px solid var(--border-strong); background: var(--surface-2); color: var(--fg);
    border-radius: 6px; padding: 4px 10px; font-family: var(--ui); font-size: 12px; font-weight: 500;
    cursor: pointer; display: inline-flex; align-items: center; gap: 5px; transition: all .14s;
  }
  .btn:hover { background: var(--hover); border-color: var(--muted); }
  .btn.amber { background: var(--amber-soft); border-color: var(--amber-border); color: var(--amber); }
  .btn.emerald { background: var(--emerald-soft); border-color: var(--emerald-border); color: var(--emerald); }
  .btn.crimson { background: var(--crimson-soft); border-color: var(--crimson-border); color: var(--crimson); }
  .pill {
    font-family: var(--ui); font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 6px;
    border: 1px solid var(--border); background: var(--surface-2); color: var(--fg-soft);
    display: inline-flex; align-items: center; gap: 5px;
  }
  .pill.green { background: var(--emerald-soft); border-color: var(--emerald-border); color: var(--emerald); }
  .pill.amber { background: var(--amber-soft); border-color: var(--amber-border); color: var(--amber); }
  .pill.red { background: var(--crimson-soft); border-color: var(--crimson-border); color: var(--crimson); }
  .pill.blue { background: var(--sky-soft); border-color: var(--sky-border); color: var(--sky); }
  .dot { width: 6px; height: 6px; border-radius: 99px; background: currentColor; }
  .inp {
    background: var(--code-bg); border: 1px solid var(--border-strong); color: var(--fg);
    border-radius: 6px; padding: 6px 10px; font-family: var(--mono); font-size: 12px; outline: none;
  }
  .inp:focus { border-color: var(--sky); }
  .out-pre {
    background: var(--code-bg); border: 1px solid var(--border); border-radius: 8px;
    padding: 10px 12px; font-family: var(--mono); font-size: 11.8px; line-height: 1.5;
    color: var(--fg-soft); white-space: pre-wrap; word-break: break-word; overflow: auto; flex: 1; margin: 0;
  }
  .toolbar-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 10px; }
  @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: .45; } }
  @keyframes fadeUp { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: translateY(0); } }
)CSS";
  return css;
}

} // namespace hhr_hack
