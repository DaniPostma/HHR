#include "hero_welcome.hpp"

namespace hhr_gui {

const std::string& hero_welcome_css() {
  static const std::string css = R"CSS(
  .hero {
    display: flex; align-items: center; justify-content: center; gap: 10px;
    padding: 0 12px; animation: fadeUp .2s ease-out;
  }
  .hero-brand {
    display: inline-flex; align-items: center; gap: 8px;
    font-family: var(--ui); font-weight: 700; font-size: 29px; letter-spacing: -.03em; color: var(--fg);
  }
  .hero-serif {
    font-family: var(--serif); font-weight: 400; font-size: 31px; letter-spacing: -.015em;
    color: var(--fg); margin-left: 2px;
  }
)CSS";
  return css;
}

const std::string& hero_welcome_js() {
  static const std::string js = R"JS(
  function getGreetingPhrase() {
    const h = new Date().getHours();
    if (h >= 5 && h < 12) return 'Good morning';
    if (h >= 12 && h < 17) return "How's your day going?";
    if (h >= 17 && h < 21) return "How's your day been?";
    if (h >= 21 && h < 23) return 'Moonlit chat?';
    return 'Up late?';
  }

  function renderWelcome() {
    setEmptyMode(true);
    feedCol.innerHTML = `
      <div class="hero">
        <div class="hero-brand">${BLOOM_SVG_LG}<span>hhr</span></div>
        <div class="hero-serif">${escHtml(getGreetingPhrase())}</div>
      </div>`;
  }
)JS";
  return js;
}

} // namespace hhr_gui
