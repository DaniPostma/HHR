#include "thinking_card.hpp"

namespace hhr_gui {

const std::string& thinking_card_css() {
  static const std::string css = R"CSS(
  .think-card {
    background: var(--think-bg); border: 1px solid var(--border);
    border-radius: 12px; margin-bottom: 12px; overflow: hidden;
  }
  .think-head {
    padding: 8px 12px; display: flex; align-items: center; justify-content: space-between;
    cursor: pointer; user-select: none; font-size: 12.5px; font-weight: 500; color: var(--fg-soft);
  }
  .think-head:hover { background: var(--hover); }
  .think-left { display: flex; align-items: center; gap: 8px; }
  .think-dot { width: 6px; height: 6px; border-radius: 99px; background: var(--accent); }
  .think-dot.live { animation: pulse 1.1s infinite ease-in-out; }
  .think-chev { color: var(--muted); font-size: 11.5px; }
  .think-body {
    padding: 4px 12px 10px 16px; font-family: var(--ui); font-size: 12.5px; line-height: 1.55;
    color: var(--muted); white-space: pre-wrap; word-break: break-word; max-height: 260px; overflow-y: auto;
    border-left: 2px solid var(--border-strong); margin-left: 14px; margin-bottom: 8px;
  }
  .think-card.collapsed .think-body { display: none; }
)CSS";
  return css;
}

const std::string& thinking_card_js() {
  static const std::string js = R"JS(
  function bindThinkingCard(turnEl) {
    const thinkCard = turnEl.querySelector('.think-card');
    const thinkHead = turnEl.querySelector('.think-head');
    const thinkChev = turnEl.querySelector('.think-chev');
    thinkHead.onclick = () => {
      thinkCard.classList.toggle('collapsed');
      thinkChev.textContent = thinkCard.classList.contains('collapsed') ? 'Show' : 'Hide';
    };
    return {
      thinkCard,
      thinkTitle: turnEl.querySelector('.think-title'),
      thinkDot: turnEl.querySelector('.think-dot'),
      thinkBody: turnEl.querySelector('.think-body'),
    };
  }
)JS";
  return js;
}

} // namespace hhr_gui
