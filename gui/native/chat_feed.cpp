#include "chat_feed.hpp"

namespace hhr_gui {

const std::string& chat_feed_css() {
  static const std::string css = R"CSS(
  .main { flex: 1; min-width: 0; display: flex; flex-direction: column; position: relative; background: var(--bg); }
  .stage { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .main.is-empty .stage { justify-content: center; padding-bottom: 6vh; }
  .main.is-empty .feed-wrap { flex: 0 0 auto; overflow: visible; padding: 0 24px 20px; }
  .main.is-empty .dock { padding: 0 24px; }

  .feed-wrap { flex: 1; overflow-y: auto; padding: 10px 24px 24px; scroll-behavior: smooth; }
  .feed-wrap::-webkit-scrollbar, .sessions::-webkit-scrollbar { width: 6px; }
  .feed-wrap::-webkit-scrollbar-thumb, .sessions::-webkit-scrollbar-thumb { background: var(--border-strong); border-radius: 99px; }
  .feed-col { max-width: 690px; margin: 0 auto; width: 100%; }

  .turn-user { display: flex; justify-content: flex-end; margin: 14px 0 18px; animation: fadeUp .14s ease-out; }
  .user-bubble {
    max-width: 78%; background: var(--surface-2); border: 1px solid var(--border);
    padding: 10px 15px; border-radius: 16px 16px 4px 16px;
    color: var(--fg); white-space: pre-wrap; word-break: break-word; font-size: 14px;
  }
  .turn-assistant { margin: 6px 0 24px; animation: fadeUp .16s ease-out; }
  .asst-head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
  .asst-avatar { width: 22px; height: 22px; display: grid; place-items: center; }
  .asst-name { font-weight: 600; font-size: 13px; color: var(--fg); }
  .asst-body { padding-left: 30px; }
)CSS";
  return css;
}

const std::string& chat_feed_stage_html() {
  static const std::string html = R"HTML(
      <div class="feed-wrap" id="feedWrap">
        <div class="feed-col" id="feedCol"></div>
      </div>
)HTML";
  return html;
}

const std::string& chat_feed_js() {
  static const std::string js = R"JS(
  function setEmptyMode(isEmpty) {
    if (isEmpty) mainStage.classList.add('is-empty');
    else mainStage.classList.remove('is-empty');
  }

  function appendUserBubble(text) {
    const wrap = document.createElement('div');
    wrap.className = 'turn-user';
    const b = document.createElement('div');
    b.className = 'user-bubble';
    b.textContent = text;
    wrap.appendChild(b);
    feedCol.appendChild(wrap);
  }

  function createAssistantTurn() {
    const turn = document.createElement('div');
    turn.className = 'turn-assistant';
    turn.innerHTML = `
      <div class="asst-head"><div class="asst-avatar">${BLOOM_SVG_XS}</div><div class="asst-name">hhr</div></div>
      <div class="asst-body">
        <div class="think-card" style="display:none">
          <div class="think-head">
            <span class="think-left"><span class="think-dot live"></span><span class="think-title">Thinking deeply…</span></span>
            <span class="think-chev">Hide</span>
          </div>
          <div class="think-body"></div>
        </div>
        <div class="tool-list" style="display:none"></div>
        <div class="stream-out prose"></div>
        <div class="turn-usage-meta"></div>
      </div>`;
    const tc = bindThinkingCard(turn);
    feedCol.appendChild(turn);
    return {
      el: turn,
      startedAt: performance.now(),
      ...tc,
      toolsEl: turn.querySelector('.tool-list'),
      outEl: turn.querySelector('.stream-out'),
      usageEl: turn.querySelector('.turn-usage-meta'),
      toolCards: new Map(),
      timeline: [],
      rawText: '',
      thinkChars: 0,
    };
  }

  function scrollBottom() {
    feedWrap.scrollTop = feedWrap.scrollHeight;
  }

  function sendPrompt(text) {
    if (running || !text || !text.trim()) return;
    if (maybeDispatchGuiSlashCommand(text)) return;
    const clean = text.trim();
    const sess = sessions[activeSessIdx];
    if (!sess.turns.length) {
      setEmptyMode(false);
      feedCol.innerHTML = '';
      sess.title = clean.split('\n')[0].slice(0, 32);
      renderSessions();
    }
    sess.turns.push({ role: 'user', text: clean });
    appendUserBubble(clean);
    activeTurnUi = createAssistantTurn();
    curThinkingText = '';
    running = true;
    syncSendButton();
    scrollBottom();
    postBridge({ op: 'prompt', question: clean });
  }

  function switchSession(idx, force = false) {
    if (running || (!force && idx === activeSessIdx)) return;
    activeSessIdx = idx;
    renderSessions();
    const sess = sessions[idx];
    const hist = [];
    feedCol.innerHTML = '';
    if (!sess.turns.length) {
      renderWelcome();
    } else {
      setEmptyMode(false);
      for (const t of sess.turns) {
        if (t.role === 'user') {
          appendUserBubble(t.text);
          hist.push({ role: 'user', content: t.text });
        } else {
          const ui = createAssistantTurn();
          if (t.thinking) {
            ui.thinkCard.style.display = 'block';
            ui.thinkCard.classList.add('collapsed');
            ui.thinkDot.classList.remove('live');
            ui.thinkTitle.textContent = `Thought (${t.thinking.length} chars)`;
            ui.thinkBody.textContent = t.thinking;
          }
          if (Array.isArray(t.timeline)) {
            for (const item of t.timeline) {
              if (item.kind === 'skill') renderSkillEventInto(ui.toolsEl, item.ev);
              else if (item.kind === 'tool') upsertToolCard(ui, item.tool, item.status);
            }
          }
          ui.outEl.outerHTML = renderMarkdown(t.text);
          hist.push({ role: 'assistant', content: t.text });
        }
      }
    }
    postBridge({ op: 'set_history', history: hist });
    scrollBottom();
  }

  function applyState(st) {
    if (!st) return;
    state = { ...state, ...st };
    $('modelLabel').textContent = state.model || 'kilo-auto/free';
    const curMode = state.mode || 'build';
    $('modeTray').querySelectorAll('.seg-btn').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-mode') === curMode);
    });

    const cwdParts = String(state.cwd || '.').split('/').filter(Boolean);
    const cwdName = cwdParts[cwdParts.length - 1] || state.cwd;
    $('cwdLabel').textContent = cwdName;
    $('sbCwdVal').textContent = cwdName;

    const tl = state.thinkingLevel || 'hyper';
    const tMap = { hyper: 'Hyper', deep: 'Deep', balanced: 'Balanced', fast: 'Fast' };
    $('deepThinkLabel').textContent = tMap[tl] || tl;
    $('deepThinkBtn').className = 'think-badge' + (tl === 'hyper' || tl === 'deep' ? ' deep' : '');
    const aprText = state.approvalMode === 'ask' ? 'Ask' : 'Auto';
    $('aprVal').textContent = aprText;
    $('aprPillVal').textContent = aprText;

    const git = state.git || {};
    $('topMeta').textContent = git.isRepo ? `${git.branch}${git.dirtyCount ? ` (${git.dirtyCount})` : ''}` : `v${state.version || '3.5.1'}`;
    const activePrompt = (Array.isArray(state.sysPrompts) ? state.sysPrompts : []).find((p) => p.id === state.sysPrompt);
    const showPromptBadge = activePrompt && !activePrompt.isDefault;
    $('topPromptSep').style.display = showPromptBadge ? 'inline' : 'none';
    $('topPromptName').style.display = showPromptBadge ? 'inline' : 'none';
    if (showPromptBadge) $('topPromptName').textContent = activePrompt.name || activePrompt.id;
    renderSysPrompts();
    $('sbVer').textContent = `hhr v${state.version || '3.5.1'}`;
    $('sbMem').textContent = `${state.memoryRssMb || 0} MB`;
  }

  window.__hhrReceive = (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.state) applyState(msg.state);
    if (msg.type === 'ready') return;
    if (handleWorkspaceMessage(msg)) return;
    if (handleWorkflowMessage(msg)) return;
    if (handleDevtoolsModalMsg(msg)) return;
    if (handleSlashCardMsg(msg)) return;

    if (msg.type === 'approval_request') {
      openApprovalModal(msg);
      return;
    }

    if (!activeTurnUi) return;
    if (msg.type === 'turn_usage' && msg.usage) {
      applyTurnUsage(activeTurnUi, msg.usage);
      return;
    }
    if (msg.type === 'turn_chunk') {
      if (!activeTurnUi.rawText && activeTurnUi.thinkChars > 0) {
        activeTurnUi.thinkDot.classList.remove('live');
        const sec = Math.max(0.1, (performance.now() - activeTurnUi.startedAt) / 1000).toFixed(1);
        activeTurnUi.thinkTitle.textContent = `Thought for ${sec}s (${activeTurnUi.thinkChars} chars)`;
      }
      activeTurnUi.rawText += msg.delta || '';
      activeTurnUi.outEl.innerHTML = renderMarkdown(activeTurnUi.rawText, true);
      scrollBottom();
    } else if (msg.type === 'turn_event' && msg.event) {
      const ev = msg.event;
      if (ev.phase === 'horizon') {
        activeTurnUi.thinkCard.style.display = 'block';
        activeTurnUi.thinkTitle.textContent = `Thinking (${ev.level} · ${ev.horizons} horizons)…`;
      } else if (ev.phase === 'thinking') {
        activeTurnUi.thinkCard.style.display = 'block';
        const d = ev.delta || '';
        curThinkingText += d;
        activeTurnUi.thinkChars += d.length;
        activeTurnUi.thinkBody.textContent += d;
        activeTurnUi.thinkBody.scrollTop = activeTurnUi.thinkBody.scrollHeight;
        scrollBottom();
      } else if (ev.phase === 'skill' && ev.name) {
        renderSkillEventInto(activeTurnUi.toolsEl, ev);
        activeTurnUi.timeline.push({ kind: 'skill', ev });
        scrollBottom();
      } else if (ev.phase === 'tool' || ev.phase === 'tool-running' || ev.phase === 'tool-output' || ev.phase === 'tool-result' || ev.phase === 'tool-denied') {
        const tool = ev.tool && typeof ev.tool === 'object' ? { ...ev.tool } : { ...ev };
        if (tool.name === 'load_skill' || tool.name === 'unload_skill') {
          if (ev.phase === 'tool-denied' || tool.ok === false) upsertToolCard(activeTurnUi, tool, 'fail');
          return;
        }
        if (ev.phase === 'tool-output') {
          tool.appendOutput = ev.text || '';
          upsertToolCard(activeTurnUi, tool, 'running');
        } else if (ev.phase === 'tool' || ev.phase === 'tool-running') {
          upsertToolCard(activeTurnUi, tool, 'running');
        } else {
          const st = ev.phase === 'tool-denied' || tool.ok === false ? 'fail' : 'ok';
          upsertToolCard(activeTurnUi, tool, st);
          activeTurnUi.timeline.push({ kind: 'tool', tool, status: st });
        }
        scrollBottom();
      } else if (ev.phase === 'error' && ev.text) {
        activeTurnUi.outEl.innerHTML = renderMarkdown(`**Error:** ${ev.text}`);
        scrollBottom();
      }
    } else if (msg.type === 'turn_done') {
      running = false;
      syncSendButton();
      activeTurnUi.thinkDot.classList.remove('live');
      const ans = msg.answer || (msg.canceled ? '_Generation stopped._' : activeTurnUi.rawText);
      if (activeTurnUi.thinkChars > 0) {
        const sec = Math.max(0.1, (performance.now() - activeTurnUi.startedAt) / 1000).toFixed(1);
        activeTurnUi.thinkTitle.textContent = `Thought for ${sec}s (${activeTurnUi.thinkChars} chars)`;
      }
      activeTurnUi.outEl.outerHTML = renderMarkdown(ans, false);
      sessions[activeSessIdx].turns.push({ role: 'assistant', text: ans, thinking: curThinkingText, timeline: activeTurnUi.timeline });
      activeTurnUi = null;
      scrollBottom();
    } else if (msg.type === 'turn_error') {
      running = false;
      syncSendButton();
      activeTurnUi.thinkDot.classList.remove('live');
      activeTurnUi.outEl.outerHTML = renderMarkdown(`**Error:** ${msg.error || 'Unknown error'}`);
      activeTurnUi = null;
      scrollBottom();
    }
  };
)JS";
  return js;
}

} // namespace hhr_gui
