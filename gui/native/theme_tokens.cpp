#include "theme_tokens.hpp"

namespace hhr_gui {

const std::string& theme_tokens_css() {
  static const std::string css = R"CSS(
  :root,
  html[data-theme="light"] {
    --bg: #f5f4ef;
    --sidebar: #eeece5;
    --surface: #ffffff;
    --surface-2: #eae8e0;
    --tray: #edece5;
    --pill-bg: #ebe9e1;
    --chip-bg: rgba(255, 255, 255, 0.52);
    --hover: rgba(31, 30, 27, 0.055);
    --border: rgba(31, 30, 27, 0.09);
    --border-strong: rgba(31, 30, 27, 0.15);
    --fg: #1f1e1b;
    --fg-soft: #3a3833;
    --muted: #757269;
    --accent: #3651d4;
    --accent-hover: #2941b8;
    --accent-soft: rgba(54, 81, 212, 0.09);
    --accent-border: rgba(54, 81, 212, 0.28);
    --think-bg: #eeece5;
    --code-bg: #1e2028;
    --code-head: #272a34;
    --code-fg: #e7eaf0;
    --diff-bg: #faf9f5;
    --diff-fg: #1f2328;
    --diff-foot-bg: #f1efe7;
    --diff-foot-fg: #5f5c54;
    --diff-gutter-fg: #7a776e;
    --diff-add-bg: #e6f5eb;
    --diff-add-gutter: #ceecd8;
    --diff-add-fg: #166534;
    --diff-del-bg: #fcdfdf;
    --diff-del-gutter: #fac0c0;
    --diff-del-fg: #b91c1c;
    --diff-meta-bg: #eef2fb;
    --diff-meta-fg: #3651d4;
    --diff-kw: #2941b8;
    --diff-str: #0f6d31;
    --diff-cm: #6e7781;
    --diff-num: #9a5b13;
    --inline-code-bg: rgba(31, 30, 27, 0.07);
    --inline-code-fg: #2b2924;
    --shadow-card: 0 2px 14px rgba(31, 30, 27, 0.05), 0 1px 2px rgba(31, 30, 27, 0.04);
    --shadow-focus: 0 6px 24px rgba(31, 30, 27, 0.08), 0 1px 3px rgba(31, 30, 27, 0.05);
    --ok: #2e8b57;
    --warn: #b7791f;
    --bad: #c53030;
    --ui: "Inter", "Cantarell", "Noto Sans", system-ui, -apple-system, sans-serif;
    --serif: Georgia, "Liberation Serif", "Noto Serif", "Times New Roman", serif;
    --mono: "JetBrains Mono", "Liberation Mono", "DejaVu Sans Mono", monospace;
  }

  html[data-theme="dark"] {
    --bg: #1c1d22;
    --sidebar: #16171b;
    --surface: #25272e;
    --surface-2: #2f323c;
    --tray: #1f2127;
    --pill-bg: #25272e;
    --chip-bg: rgba(255, 255, 255, 0.035);
    --hover: rgba(255, 255, 255, 0.06);
    --border: rgba(255, 255, 255, 0.085);
    --border-strong: rgba(255, 255, 255, 0.15);
    --fg: #eceef4;
    --fg-soft: #cfd4e0;
    --muted: #8b91a3;
    --accent: #6884ff;
    --accent-hover: #7c96ff;
    --accent-soft: rgba(104, 132, 255, 0.14);
    --accent-border: rgba(104, 132, 255, 0.38);
    --think-bg: #22242b;
    --code-bg: #13151b;
    --code-head: #191c24;
    --code-fg: #e2e5ef;
    --diff-bg: #15171c;
    --diff-fg: #e6edf3;
    --diff-foot-bg: #1c1f27;
    --diff-foot-fg: #9ba1b3;
    --diff-gutter-fg: #6b7280;
    --diff-add-bg: #1a4432;
    --diff-add-gutter: #194d36;
    --diff-add-fg: #56d39a;
    --diff-del-bg: #46292b;
    --diff-del-gutter: #693032;
    --diff-del-fg: #f97583;
    --diff-meta-bg: rgba(104, 132, 255, 0.14);
    --diff-meta-fg: #8aa4ff;
    --diff-kw: #8aa4ff;
    --diff-str: #96d19e;
    --diff-cm: #7e8494;
    --diff-num: #e2be7d;
    --inline-code-bg: rgba(255, 255, 255, 0.08);
    --inline-code-fg: #eceef4;
    --shadow-card: 0 4px 20px rgba(0, 0, 0, 0.28);
    --shadow-focus: 0 8px 28px rgba(0, 0, 0, 0.38);
    --ok: #4ade80;
    --warn: #fbbf24;
    --bad: #f87171;
  }
)CSS";
  return css;
}

} // namespace hhr_gui
