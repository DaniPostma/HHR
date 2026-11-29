#include "context_badges.hpp"

namespace hhr_gui {

const std::string& context_badges_css() {
  static const std::string css = R"CSS(
  .turn-usage-meta {
    margin-top: 8px; display: none; align-items: center; gap: 8px;
    font-family: var(--mono); font-size: 11px; color: var(--muted);
  }
  .turn-usage-meta.visible { display: flex; }
  .usage-chip {
    background: var(--pill-bg); border: 1px solid var(--border); border-radius: 6px;
    padding: 1.5px 7px;
  }
)CSS";
  return css;
}

const std::string& context_badges_js() {
  static const std::string js = R"JS(
  function applyTurnUsage(turnUi, usage) {
    if (!turnUi || !usage || !turnUi.usageEl) return;
    const parts = [];
    if (usage.inputTokens) parts.push(`${Number(usage.inputTokens).toLocaleString()} in`);
    if (usage.outputTokens) parts.push(`${Number(usage.outputTokens).toLocaleString()} out`);
    if (usage.tokensPerSec) parts.push(`${Number(usage.tokensPerSec).toFixed(1)} tok/s`);
    if (!parts.length) return;
    turnUi.usageEl.innerHTML = `<span class="usage-chip">${escHtml(parts.join(' · '))}</span>`;
    turnUi.usageEl.classList.add('visible');
  }
)JS";
  return js;
}

} // namespace hhr_gui
