#include "prompt_box.hpp"

namespace hhr_gui {

const std::string& prompt_box_css() {
  static const std::string css = R"CSS(
  .dock { padding: 4px 24px 18px; flex-shrink: 0; }
  .composer {
    max-width: 650px; margin: 0 auto; background: var(--surface);
    border: 1px solid var(--border); border-radius: 18px; padding: 14px 14px 10px;
    box-shadow: var(--shadow-card); transition: border-color .15s, box-shadow .15s, background .2s;
  }
  .composer:focus-within {
    border-color: var(--border-strong);
    box-shadow: var(--shadow-focus);
  }
  .composer textarea {
    width: 100%; border: none; outline: none; resize: none; background: transparent;
    color: var(--fg); font-family: var(--ui); font-size: 15px; line-height: 1.5;
    min-height: 36px; max-height: 180px; padding: 0 4px;
  }
  .composer textarea::placeholder { color: var(--muted); }
  .comp-bar { display: flex; align-items: center; justify-content: space-between; margin-top: 10px; gap: 8px; }
  .comp-left { display: flex; align-items: center; gap: 8px; }
  .comp-right { display: flex; align-items: center; gap: 6px; }

  .plus-btn {
    width: 28px; height: 28px; border-radius: 8px; border: none; background: transparent;
    color: var(--fg-soft); cursor: pointer; display: grid; place-items: center; transition: background .12s;
  }
  .plus-btn:hover { background: var(--hover); color: var(--fg); }

  .seg-tray {
    display: inline-flex; align-items: center; background: var(--tray);
    border-radius: 9px; padding: 2px; border: 1px solid var(--border);
  }
  .seg-btn {
    background: transparent; border: none; color: var(--muted); font-family: var(--ui);
    font-size: 12px; font-weight: 500; padding: 3.5px 9px; border-radius: 7px; cursor: pointer;
    transition: all .14s;
  }
  .seg-btn:hover { color: var(--fg); }
  .seg-btn.active {
    background: var(--surface); color: var(--fg); font-weight: 600; box-shadow: 0 1px 2px rgba(0,0,0,.07);
  }

  .plain-pill {
    background: transparent; border: none; color: var(--fg-soft); font-family: var(--ui);
    font-size: 12.5px; font-weight: 500; padding: 4px 8px; border-radius: 7px; cursor: pointer;
    display: inline-flex; align-items: center; gap: 4px; transition: background .12s, color .12s;
  }
  .plain-pill:hover { background: var(--hover); color: var(--fg); }
  .think-badge {
    background: transparent; border: 1px solid transparent; color: var(--muted); font-family: var(--ui);
    font-size: 12px; font-weight: 500; padding: 4px 7px; border-radius: 7px; cursor: pointer;
    display: inline-flex; align-items: center; gap: 4px; transition: all .14s;
  }
  .think-badge:hover { background: var(--hover); color: var(--fg); }
  .think-badge.deep { color: var(--accent); background: var(--accent-soft); border-color: var(--accent-border); }

  .send-btn {
    width: 28px; height: 28px; border-radius: 999px; border: none; cursor: pointer;
    background: var(--accent); color: #ffffff;
    display: grid; place-items: center; transition: background .14s, opacity .14s, transform .1s;
  }
  .send-btn:hover { background: var(--accent-hover); }
  .send-btn.empty { background: var(--tray); color: var(--muted); }
  .send-btn.empty:hover { background: var(--surface-2); color: var(--fg-soft); }
  .send-btn.stop { background: var(--fg); color: var(--bg); }
)CSS";
  return css;
}

const std::string& prompt_box_html() {
  static const std::string html = R"HTML(
      <div class="dock">
        <div class="composer">
          <textarea id="promptInput" rows="1" placeholder="How can I help you today?"></textarea>
          <div class="comp-bar">
            <div class="comp-left">
              <button class="plus-btn" id="plusBtn" title="System prompts & workspace">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
              </button>
              <div class="seg-tray" id="modeTray" title="Agent mode">
                <button class="seg-btn active" data-mode="build">Build</button>
                <button class="seg-btn" data-mode="plan">Plan</button>
                <button class="seg-btn" data-mode="review">Review</button>
              </div>
              <button class="plain-pill" id="aprPill" title="Toggle tool execution approval">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                <span id="aprPillVal">Auto</span>
              </button>
            </div>

            <div class="comp-right">
              <button class="think-badge deep" id="deepThinkBtn" title="Cycle Hyper-Horizon reasoning depth">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/></svg>
                <span id="deepThinkLabel">Hyper</span>
              </button>
              <button class="plain-pill" id="modelBtn" title="Switch model">
                <span id="modelLabel">kilo-auto/free</span>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
              </button>
              <button class="send-btn empty" id="sendBtn" title="Send (Enter)">
                <svg id="sendIcon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>
              </button>
            </div>
          </div>
        </div>
)HTML";
  return html;
}

const std::string& prompt_box_js() {
  static const std::string js = R"JS(
  function syncSendButton() {
    if (running) {
      sendBtn.className = 'send-btn stop';
      sendBtn.innerHTML = ICON_STOP;
      return;
    }
    const hasText = Boolean(promptInput.value.trim());
    sendBtn.className = hasText ? 'send-btn' : 'send-btn empty';
    sendBtn.innerHTML = ICON_ARROW_UP;
  }

  $('modelBtn').onclick = (e) => {
    e.stopPropagation();
    openPopover($('modelBtn'), state.models || [state.model], state.model, (m) => postBridge({ op: 'set_config', model: m }), true);
  };
  $('modeTray').querySelectorAll('.seg-btn').forEach((btn) => {
    btn.onclick = () => postBridge({ op: 'set_config', mode: btn.getAttribute('data-mode') });
  });
  $('aprPill').onclick = () => $('aprBtn').click();
  $('plusBtn').onclick = (e) => {
    e.stopPropagation();
    const prompts = Array.isArray(state.sysPrompts) ? state.sysPrompts : [];
    const promptOpts = prompts.map((p) => ({ label: `Prompt: ${p.name || p.id}`, val: `prompt:${p.id}` }));
    openPopover(
      $('plusBtn'),
      [
        ...promptOpts,
        { label: 'Workflow DAG planner…', val: 'workflows' },
        { label: 'Devtools inspector…', val: 'devtools' },
        { label: 'Browse skills catalog…', val: 'skills' },
        { label: 'Toggle workspace files (Ctrl+E)', val: 'files' },
        { label: 'Open gui/sys_prompts/ folder…', val: 'open_prompts' },
        { label: 'Change workspace folder…', val: 'cwd' },
        { label: 'Clear conversation', val: 'clear' },
      ],
      state.sysPrompt ? `prompt:${state.sysPrompt}` : '',
      (v) => {
        if (v === 'cwd') postBridge({ op: 'pick_cwd' });
        else if (v === 'workflows') openWorkflowModal();
        else if (v === 'devtools') openDevtoolsModal();
        else if (v === 'skills') openSkillsModal();
        else if (v === 'files') toggleWorkspaceDrawer();
        else if (v === 'open_prompts') postBridge({ op: 'open_sys_prompts_dir' });
        else if (v === 'clear') $('newChatBtn').click();
        else if (v.startsWith('prompt:')) {
          postBridge({ op: 'set_sys_prompt', id: v.slice(7) });
          showToast(`System prompt: ${v.slice(7)}`);
        }
      },
      true
    );
  };
  $('deepThinkBtn').onclick = () => {
    const order = ['hyper', 'deep', 'balanced', 'fast'];
    const nxt = order[(order.indexOf(state.thinkingLevel) + 1) % order.length];
    postBridge({ op: 'set_config', thinkingLevel: nxt });
  };

  sendBtn.onclick = () => {
    if (running) { postBridge({ op: 'cancel' }); return; }
    const v = promptInput.value.trim();
    if (!v) return;
    promptInput.value = '';
    promptInput.style.height = 'auto';
    syncSendButton();
    sendPrompt(v);
  };
  promptInput.addEventListener('input', () => {
    promptInput.style.height = 'auto';
    promptInput.style.height = Math.min(180, promptInput.scrollHeight) + 'px';
    syncSendButton();
  });
  promptInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendBtn.click();
    }
  });
)JS";
  return js;
}

} // namespace hhr_gui
