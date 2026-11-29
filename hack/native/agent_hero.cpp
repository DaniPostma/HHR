#include "agent_hero.hpp"

namespace hhr_hack {

const std::string& agent_hero_css() {
  static const std::string css = R"CSS(
  .agent-hero { text-align: center; padding: 6px 0 8px; animation: fadeUp .2s ease-out; }
  .agent-hero-head { display: inline-flex; align-items: center; gap: 11px; margin-bottom: 6px; }
  .agent-hero-title { font-family: var(--serif); font-size: 32px; font-weight: 400; letter-spacing: -.01em; color: var(--fg); }
  .agent-hero-sub { font-size: 13px; color: var(--muted); max-width: 500px; margin: 0 auto; }

  .agent-chips {
    display: flex; flex-wrap: wrap; justify-content: center; gap: 7px;
    max-width: 650px; margin: 12px auto 0;
  }
  .agent-chip {
    background: var(--chip-bg); border: 1px solid var(--border); color: var(--fg-soft);
    font-family: var(--ui); font-size: 12px; font-weight: 500;
    padding: 5px 11px; border-radius: 999px; cursor: pointer; display: inline-flex; align-items: center; gap: 5px;
  }
  .agent-chip:hover { background: var(--surface); border-color: var(--border-strong); color: var(--fg); }
)CSS";
  return css;
}

const std::string& agent_hero_chips_html() {
  static const std::string html = R"HTML(
            <div class="agent-chips" id="agentQuickChips">
              <button class="agent-chip" data-ask="Scan the repository for hardcoded secrets, unsafe tokens, and exposed credential patterns with exact file paths and lines.">Secret &amp; Env Audit</button>
              <button class="agent-chip" data-ask="Map this project's attack surface, entrypoints, HTTP handlers, child_process/exec sinks, and dependency risk.">Attack Surface Map</button>
              <button class="agent-chip" data-ask="Audit authentication, authorization checks, path canonicalization, and input validation boundaries.">Auth &amp; Input Review</button>
              <button class="agent-chip" data-ask="Check workspace dependency cycles, undeclared packages, listening local ports, and git diff risk.">Dep &amp; Surface Check</button>
            </div>
)HTML";
  return html;
}

const std::string& agent_hero_js() {
  static const std::string js = R"JS(
  function renderAgentHero() {
    agentHasTurns = false;
    $('agentStage').classList.add('is-empty');
    $('agentQuickChips').style.display = 'flex';
    $('agentFeedCol').innerHTML = `
      <div class="agent-hero">
        <div class="agent-hero-head">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="var(--crimson-soft)" stroke="var(--crimson)" stroke-width="1.9"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/></svg>
          <div class="agent-hero-title">HHR-OFFENSE Copilot</div>
        </div>
        <div class="agent-hero-sub">Adversarial code audit, sink tracing, diff risk &amp; workspace recon with syntax diffs.</div>
      </div>`;
  }

  $('agentQuickChips').querySelectorAll('.agent-chip').forEach((c) => {
    c.onclick = () => sendAgentPrompt(c.getAttribute('data-ask'));
  });
)JS";
  return js;
}

} // namespace hhr_hack
