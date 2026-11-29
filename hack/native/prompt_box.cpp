#include "prompt_box.hpp"

namespace hhr_hack {

const std::string& prompt_box_css() {
  static const std::string css = R"CSS(
  .agent-dock { padding: 4px 20px 14px; flex-shrink: 0; }
  .agent-apr-bar {
    display: none; max-width: 670px; margin: 0 auto 8px; padding: 8px 12px; border-radius: 12px;
    background: var(--amber-soft); border: 1px solid var(--amber-border);
    align-items: center; justify-content: space-between; gap: 10px;
  }
  .agent-apr-bar.open { display: flex; }
  .agent-apr-info { min-width: 0; font-family: var(--mono); font-size: 11.5px; color: var(--fg); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

  .agent-composer {
    max-width: 670px; margin: 0 auto; background: var(--surface);
    border: 1px solid var(--border-strong); border-radius: 16px; padding: 12px 13px 9px;
    box-shadow: var(--shadow-card); transition: border-color .15s, box-shadow .15s;
  }
  .agent-composer:focus-within { border-color: var(--border-strong); box-shadow: var(--shadow-focus); }
  .agent-composer textarea {
    width: 100%; border: none; outline: none; resize: none; background: transparent;
    color: var(--fg); font-family: var(--ui); font-size: 14px; line-height: 1.5;
    min-height: 34px; max-height: 170px; padding: 0 3px;
  }
  .agent-composer textarea::placeholder { color: var(--muted); }
  .comp-bar { display: flex; align-items: center; justify-content: space-between; margin-top: 8px; gap: 8px; }
  .comp-left, .comp-right { display: flex; align-items: center; gap: 6px; }

  .plus-btn {
    width: 26px; height: 26px; border-radius: 7px; border: none; background: transparent;
    color: var(--fg-soft); cursor: pointer; display: grid; place-items: center;
  }
  .plus-btn:hover { background: var(--hover); color: var(--fg); }
  .seg-tray {
    display: inline-flex; align-items: center; background: var(--tray);
    border-radius: 8px; padding: 2px; border: 1px solid var(--border);
  }
  .seg-btn {
    background: transparent; border: none; color: var(--muted); font-family: var(--ui);
    font-size: 11.5px; font-weight: 500; padding: 3px 8px; border-radius: 6px; cursor: pointer;
  }
  .seg-btn:hover { color: var(--fg); }
  .seg-btn.active { background: var(--surface); color: var(--fg); font-weight: 600; }

  .plain-pill {
    background: transparent; border: none; color: var(--fg-soft); font-family: var(--ui);
    font-size: 12px; font-weight: 500; padding: 4px 7px; border-radius: 7px; cursor: pointer;
    display: inline-flex; align-items: center; gap: 4px;
  }
  .plain-pill:hover { background: var(--hover); color: var(--fg); }
  .think-badge {
    background: transparent; border: 1px solid transparent; color: var(--muted); font-family: var(--ui);
    font-size: 11.5px; font-weight: 500; padding: 3px 7px; border-radius: 7px; cursor: pointer;
    display: inline-flex; align-items: center; gap: 4px;
  }
  .think-badge.deep { color: var(--crimson); background: var(--crimson-soft); border-color: var(--crimson-border); }

  .send-btn {
    width: 27px; height: 27px; border-radius: 999px; border: none; cursor: pointer;
    background: var(--crimson); color: #ffffff; display: grid; place-items: center;
  }
  .send-btn.empty { background: var(--tray); color: var(--muted); }
  .send-btn.stop { background: var(--fg); color: var(--bg); }

  .agent-pop {
    position: fixed; background: var(--surface); border: 1px solid var(--border-strong);
    border-radius: 11px; box-shadow: var(--shadow-focus); padding: 5px; z-index: 60;
    min-width: 210px; max-height: 290px; overflow-y: auto; display: none;
  }
  .agent-pop.open { display: block; }
  .agent-pop-item {
    display: flex; align-items: center; justify-content: space-between; width: 100%; border: none;
    background: transparent; color: var(--fg); text-align: left; padding: 6px 9px; border-radius: 7px;
    font-family: var(--ui); font-size: 12px; cursor: pointer;
  }
  .agent-pop-item:hover { background: var(--hover); }
  .agent-pop-item.cur { color: var(--crimson); font-weight: 600; }
)CSS";
  return css;
}

const std::string& prompt_box_html() {
  static const std::string html = R"HTML(
            <div class="agent-apr-bar" id="agentAprBar">
              <div class="agent-apr-info" id="agentAprInfo">Tool approval requested</div>
              <div style="display:flex;gap:6px;flex-shrink:0">
                <button class="btn crimson" id="agentAprDeny">Deny</button>
                <button class="btn amber" id="agentAprAllow">Approve</button>
              </div>
            </div>
            <div class="agent-composer">
              <textarea id="agentPromptIn" rows="1" placeholder="Ask HHR-OFFENSE to audit code, search docs/web, or // cmd…"></textarea>
              <div class="comp-bar">
                <div class="comp-left">
                  <button class="plus-btn" id="agentPlusBtn" title="System prompts, workspace, clear">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
                  </button>
                  <div class="seg-tray" id="agentModeTray" title="HHR-OFFENSE mode">
                    <button class="seg-btn" data-mode="plan" title="Read-only recon, ports &amp; surface inspection">Recon</button>
                    <button class="seg-btn active" data-mode="build" title="Active security audit, hardening &amp; verification">Audit</button>
                    <button class="seg-btn" data-mode="review" title="Findings triage, diff risk &amp; security report">Report</button>
                  </div>
                  <button class="plain-pill" id="agentAprBtn" title="Toggle tool execution approval">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                    <span id="agentAprVal">Auto</span>
                  </button>
                </div>
                <div class="comp-right">
                  <button class="think-badge deep" id="agentThinkBtn" title="Cycle reasoning depth">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/></svg>
                    <span id="agentThinkLabel">Hyper</span>
                  </button>
                  <button class="plain-pill" id="agentModelBtn" title="Switch model">
                    <span id="agentModelLabel">kilo-auto/free</span>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>
                  </button>
                  <button class="send-btn empty" id="agentSendBtn" title="Send (Enter)">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>
                  </button>
                </div>
              </div>
            </div>
)HTML";
  return html;
}

const std::string& prompt_box_js() {
  static const std::string js = R"JS(
  const AGENT_ICON_UP = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>`;
  const AGENT_ICON_STOP = `<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>`;

  function syncAgentSendBtn() {
    const btn = $('agentSendBtn');
    if (agentRunning) {
      btn.className = 'send-btn stop';
      btn.innerHTML = AGENT_ICON_STOP;
      return;
    }
    btn.className = $('agentPromptIn').value.trim() ? 'send-btn' : 'send-btn empty';
    btn.innerHTML = AGENT_ICON_UP;
  }

  function openAgentPop(anchor, items, curVal, onPick) {
    const pop = $('agentPop');
    pop.innerHTML = '';
    for (const item of items) {
      const val = typeof item === 'string' ? item : item.val;
      const lbl = typeof item === 'string' ? item : item.label;
      const btn = document.createElement('button');
      btn.className = 'agent-pop-item' + (val === curVal ? ' cur' : '');
      btn.textContent = lbl;
      btn.onclick = () => { pop.classList.remove('open'); onPick(val); };
      pop.appendChild(btn);
    }
    const rect = anchor.getBoundingClientRect();
    pop.classList.add('open');
    const left = Math.min(window.innerWidth - pop.offsetWidth - 10, Math.max(10, rect.left));
    const top = Math.max(10, rect.top - pop.offsetHeight - 6);
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#agentPop, #agentPlusBtn, #agentModelBtn')) $('agentPop').classList.remove('open');
  });

  $('agentSendBtn').onclick = () => {
    if (agentRunning) { postHack({ op: 'cancel' }); return; }
    const v = $('agentPromptIn').value.trim();
    if (!v) return;
    $('agentPromptIn').value = '';
    $('agentPromptIn').style.height = 'auto';
    syncAgentSendBtn();
    sendAgentPrompt(v);
  };
  $('agentPromptIn').addEventListener('input', () => {
    $('agentPromptIn').style.height = 'auto';
    $('agentPromptIn').style.height = Math.min(170, $('agentPromptIn').scrollHeight) + 'px';
    syncAgentSendBtn();
  });
  $('agentPromptIn').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      $('agentSendBtn').click();
    }
  });
  $('agentModeTray').querySelectorAll('.seg-btn').forEach((b) => {
    b.onclick = () => postHack({ op: 'set_config', mode: b.getAttribute('data-mode') });
  });
  $('agentAprBtn').onclick = () => $('hackAprCard').click();
  $('agentThinkBtn').onclick = () => {
    const order = ['hyper', 'deep', 'balanced', 'fast'];
    const nxt = order[(order.indexOf(agentState.thinkingLevel) + 1) % order.length];
    postHack({ op: 'set_config', thinkingLevel: nxt });
  };
  $('agentModelBtn').onclick = (e) => {
    e.stopPropagation();
    openAgentPop($('agentModelBtn'), agentState.models && agentState.models.length ? agentState.models : [agentState.model], agentState.model, (m) => postHack({ op: 'set_config', model: m }));
  };
  $('agentPlusBtn').onclick = (e) => {
    e.stopPropagation();
    const prompts = (Array.isArray(agentState.sysPrompts) ? agentState.sysPrompts : []).map((p) => ({ label: `Prompt: ${p.name || p.id}`, val: `prompt:${p.id}` }));
    openAgentPop($('agentPlusBtn'), [
      ...prompts,
      { label: 'Change workspace folder…', val: 'cwd' },
      { label: 'New audit chat', val: 'clear' },
    ], `prompt:${agentState.sysPrompt}`, (v) => {
      if (v === 'cwd') postHack({ op: 'pick_cwd' });
      else if (v === 'clear') { postHack({ op: 'clear_history' }); renderAgentHero(); }
      else if (v.startsWith('prompt:')) postHack({ op: 'set_sys_prompt', id: v.slice(7) });
    });
  };
  $('agentAprDeny').onclick = () => { $('btnAprDeny').click(); $('agentAprBar').classList.remove('open'); };
  $('agentAprAllow').onclick = () => { $('btnAprApprove').click(); $('agentAprBar').classList.remove('open'); };
)JS";
  return js;
}

} // namespace hhr_hack
