#include "skill_cards.hpp"

namespace hhr_gui {

const std::string& skill_cards_css() {
  static const std::string css = R"CSS(
  .skill-event {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    padding: 7px 11px; border-radius: 10px; font-size: 12.5px; border: 1px solid var(--border);
  }
  .skill-event.loaded { background: var(--accent-soft); border-color: var(--accent-border); color: var(--fg); }
  .skill-event.unloaded { background: var(--pill-bg); color: var(--muted); }
  .skill-ev-left { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .skill-ev-badge {
    font-family: var(--mono); font-size: 10.5px; font-weight: 600; padding: 1px 6px; border-radius: 5px;
    text-transform: uppercase; letter-spacing: .04em;
  }
  .skill-event.loaded .skill-ev-badge { background: var(--accent); color: #ffffff; }
  .skill-event.unloaded .skill-ev-badge { background: var(--surface-2); color: var(--muted); }
)CSS";
  return css;
}

const std::string& skill_cards_js() {
  static const std::string js = R"JS(
  function renderSkillEventInto(container, ev) {
    const isLoad = ev.action === 'load';
    const card = document.createElement('div');
    card.className = 'skill-event ' + (isLoad ? 'loaded' : 'unloaded');
    const detail = isLoad
      ? (ev.reason ? escHtml(ev.reason) : escHtml(ev.description || 'Skill loaded into active context'))
      : (ev.summary ? escHtml(ev.summary) : 'Removed from active context');
    const tokTag = isLoad ? `+${ev.estimatedTokens || 0} tok` : `-${ev.tokensFreed || 0} tok freed`;
    card.innerHTML = `
      <div class="skill-ev-left">
        <span class="skill-ev-badge">${isLoad ? 'Loaded skill' : 'Unloaded skill'}</span>
        <strong style="font-family:var(--mono);font-size:12px">${escHtml(ev.name || '')}</strong>
        <span style="color:var(--muted);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${detail}</span>
      </div>
      <span style="font-family:var(--mono);font-size:11px;color:var(--muted);flex-shrink:0">${tokTag}</span>`;
    container.style.display = 'flex';
    container.appendChild(card);
    return card;
  }
)JS";
  return js;
}

} // namespace hhr_gui
