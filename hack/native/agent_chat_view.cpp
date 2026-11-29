#include "agent_chat_view.hpp"
#include "agent_hero.hpp"
#include "prompt_box.hpp"

namespace hhr_hack {

const std::string& agent_chat_view_css() {
  static const std::string css = R"CSS(
  .agent-stage { flex: 1; min-height: 0; display: flex; flex-direction: column; position: relative; }
  .agent-stage.is-empty { justify-content: center; padding-bottom: 5vh; }
  .agent-stage.is-empty .agent-feed-wrap { flex: 0 0 auto; overflow: visible; padding: 0 20px 18px; }
  .agent-stage.is-empty .agent-dock { padding: 0 20px; }

  .agent-feed-wrap { flex: 1; overflow-y: auto; padding: 12px 20px 20px; scroll-behavior: smooth; }
  .agent-feed-col { max-width: 710px; margin: 0 auto; width: 100%; }

  .turn-user { display: flex; justify-content: flex-end; margin: 12px 0 16px; animation: fadeUp .14s ease-out; }
  .user-bubble {
    max-width: 78%; background: var(--surface-2); border: 1px solid var(--border);
    padding: 9px 14px; border-radius: 15px 15px 4px 15px;
    color: var(--fg); white-space: pre-wrap; word-break: break-word; font-size: 13.5px;
  }
  .turn-assistant { margin: 6px 0 22px; animation: fadeUp .16s ease-out; }
  .asst-head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
  .asst-avatar {
    width: 22px; height: 22px; border-radius: 7px; background: var(--crimson-soft);
    border: 1px solid var(--crimson-border); display: grid; place-items: center;
  }
  .asst-name { font-weight: 600; font-size: 12.5px; color: var(--fg); }
  .asst-role-tag { font-family: var(--mono); font-size: 10.5px; color: var(--crimson); }
  .asst-body { padding-left: 30px; }
)CSS";
  return css;
}

const std::string& agent_chat_view_html() {
  static const std::string html =
      std::string(R"HTML(
      <section class="pane" id="pane-agent">
        <div class="agent-stage is-empty" id="agentStage">
          <div class="agent-feed-wrap" id="agentFeedWrap">
            <div class="agent-feed-col" id="agentFeedCol"></div>
          </div>
          <div class="agent-dock">
)HTML") +
      prompt_box_html() +
      agent_hero_chips_html() +
      R"HTML(
          </div>
        </div>
        <div class="agent-pop" id="agentPop"></div>
      </section>
)HTML";
  return html;
}

const std::string& agent_chat_view_js() {
  static const std::string js = R"JS(
  let agentState = { model: 'kilo-auto/free', models: [], sysPrompts: [], sysPrompt: 'security-auditor.md', mode: 'build', thinkingLevel: 'hyper', approvalMode: 'auto' };
  let agentRunning = false;
  let activeAgentTurn = null;
  let agentExecTurn = null;
  let agentHasTurns = false;

  const AGENT_SHIELD = `<svg width="13" height="13" viewBox="0 0 24 24" fill="var(--crimson-soft)" stroke="var(--crimson)" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`;

  function scrollAgentBottom() {
    const w = $('agentFeedWrap');
    if (w) w.scrollTop = w.scrollHeight;
  }

  function createAgentTurn() {
    const turn = document.createElement('div');
    turn.className = 'turn-assistant';
    turn.innerHTML = `
      <div class="asst-head"><div class="asst-avatar">${AGENT_SHIELD}</div><span class="asst-name">HHR-OFFENSE</span><span class="asst-role-tag">${escHtml(agentState.sysPrompt || 'security-auditor.md')}</span></div>
      <div class="asst-body">
        <div class="think-card" style="display:none">
          <div class="think-head">
            <span class="think-left"><span class="think-dot live"></span><span class="think-title">Thinking…</span></span>
            <span class="think-chev">Hide</span>
          </div>
          <div class="think-body"></div>
        </div>
        <div class="tool-list" style="display:none"></div>
        <div class="stream-out prose"></div>
      </div>`;
    const tc = bindThinkingCard(turn);
    $('agentFeedCol').appendChild(turn);
    return {
      el: turn,
      startedAt: performance.now(),
      ...tc,
      toolsEl: turn.querySelector('.tool-list'),
      outEl: turn.querySelector('.stream-out'),
      toolCards: new Map(),
      rawText: '',
      thinkChars: 0,
    };
  }

  function appendAgentUser(text) {
    if (!agentHasTurns) {
      agentHasTurns = true;
      $('agentStage').classList.remove('is-empty');
      $('agentQuickChips').style.display = 'none';
      $('agentFeedCol').innerHTML = '';
    }
    const wrap = document.createElement('div');
    wrap.className = 'turn-user';
    const b = document.createElement('div');
    b.className = 'user-bubble';
    b.textContent = text;
    wrap.appendChild(b);
    $('agentFeedCol').appendChild(wrap);
  }

  function sendAgentPrompt(text) {
    const clean = String(text || '').trim();
    if (!clean || agentRunning) return;
    appendAgentUser(clean);
    if (clean.startsWith('//')) {
      const cmd = clean.slice(2).trim();
      if (!cmd) return;
      agentExecTurn = createAgentTurn();
      upsertToolCard(agentExecTurn, { id: 'exec_0', name: 'bash', args: { command: cmd }, summary: cmd }, 'running');
      agentRunning = true;
      syncAgentSendBtn();
      scrollAgentBottom();
      postHack({ op: 'hack_exec', command: cmd });
      return;
    }
    activeAgentTurn = createAgentTurn();
    agentRunning = true;
    syncAgentSendBtn();
    scrollAgentBottom();
    postHack({ op: 'prompt', question: clean });
  }

  function applyAgentState(st) {
    if (!st) return;
    agentState = { ...agentState, ...st };
    $('agentModelLabel').textContent = agentState.model || 'kilo-auto/free';
    const curMode = agentState.mode || 'build';
    $('agentModeTray').querySelectorAll('.seg-btn').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-mode') === curMode);
    });
    const tl = agentState.thinkingLevel || 'hyper';
    const tMap = { hyper: 'Hyper', deep: 'Deep', balanced: 'Balanced', fast: 'Fast' };
    $('agentThinkLabel').textContent = tMap[tl] || tl;
    $('agentThinkBtn').className = 'think-badge' + (tl === 'hyper' || tl === 'deep' ? ' deep' : '');
    $('agentAprVal').textContent = agentState.approvalMode === 'ask' ? 'Ask' : 'Auto';
  }

  function handleAgentEvent(msg) {
    if (msg.state) applyAgentState(msg.state);

    if (msg.op === 'hack_exec' && agentExecTurn) {
      agentRunning = false;
      syncAgentSendBtn();
      upsertToolCard(agentExecTurn, {
        id: 'exec_0',
        name: 'bash',
        args: { command: msg.command || 'shell' },
        summary: msg.command || 'shell',
        result: msg.output || msg.error || '(no output)',
      }, msg.ok ? 'ok' : 'fail');
      agentExecTurn = null;
      scrollAgentBottom();
      return true;
    }

    if (msg.type === 'approval_request' && activeAgentTurn) {
      $('agentAprInfo').textContent = `Allow ${msg.tool || 'tool'}: ${msg.summary || msg.command || ''}`;
      $('agentAprBar').classList.add('open');
    }

    if (!activeAgentTurn) return false;

    if (msg.op === 'prompt' && msg.ok === false) {
      agentRunning = false;
      syncAgentSendBtn();
      activeAgentTurn.outEl.innerHTML = renderMarkdown(`> **Busy:** ${msg.error || 'Request rejected'}`);
      activeAgentTurn = null;
      return true;
    }

    if (msg.type === 'turn_chunk') {
      if (!activeAgentTurn.rawText && activeAgentTurn.thinkChars > 0) {
        activeAgentTurn.thinkDot.classList.remove('live');
        const sec = Math.max(0.1, (performance.now() - activeAgentTurn.startedAt) / 1000).toFixed(1);
        activeAgentTurn.thinkTitle.textContent = `Thought for ${sec}s (${activeAgentTurn.thinkChars} chars)`;
      }
      activeAgentTurn.rawText += msg.delta || '';
      activeAgentTurn.outEl.innerHTML = renderMarkdown(activeAgentTurn.rawText, true);
      scrollAgentBottom();
    } else if (msg.type === 'turn_event' && msg.event) {
      const ev = msg.event;
      if (ev.phase === 'horizon') {
        activeAgentTurn.thinkCard.style.display = 'block';
        activeAgentTurn.thinkTitle.textContent = `Thinking (${ev.level} · ${ev.horizons} horizons)…`;
      } else if (ev.phase === 'thinking') {
        activeAgentTurn.thinkCard.style.display = 'block';
        const d = ev.delta || '';
        activeAgentTurn.thinkChars += d.length;
        activeAgentTurn.thinkBody.textContent += d;
        activeAgentTurn.thinkBody.scrollTop = activeAgentTurn.thinkBody.scrollHeight;
        scrollAgentBottom();
      } else if (ev.phase === 'skill' && ev.name) {
        renderSkillEventInto(activeAgentTurn.toolsEl, ev);
        scrollAgentBottom();
      } else if (ev.phase === 'tool' || ev.phase === 'tool-running' || ev.phase === 'tool-output' || ev.phase === 'tool-result' || ev.phase === 'tool-denied') {
        const tool = ev.tool && typeof ev.tool === 'object' ? { ...ev.tool } : { ...ev };
        if (tool.name === 'load_skill' || tool.name === 'unload_skill') return true;
        const st = ev.phase === 'tool-output' || ev.phase === 'tool' || ev.phase === 'tool-running'
          ? 'running'
          : (ev.phase === 'tool-denied' || tool.ok === false ? 'fail' : 'ok');
        if (ev.phase === 'tool-output') tool.appendOutput = ev.text || '';
        upsertToolCard(activeAgentTurn, tool, st);
        scrollAgentBottom();
      }
    } else if (msg.type === 'turn_done' || msg.type === 'turn_error') {
      $('agentAprBar').classList.remove('open');
      agentRunning = false;
      syncAgentSendBtn();
      activeAgentTurn.thinkDot.classList.remove('live');
      if (activeAgentTurn.thinkChars > 0) {
        activeAgentTurn.thinkCard.classList.add('collapsed');
        activeAgentTurn.el.querySelector('.think-chev').textContent = 'Show';
      }
      const txt = msg.type === 'turn_error'
        ? `**Error:** ${msg.error || 'Unknown error'}`
        : (msg.answer || activeAgentTurn.rawText || '');
      activeAgentTurn.outEl.outerHTML = renderMarkdown(txt, false);
      activeAgentTurn = null;
      scrollAgentBottom();
    }
    return true;
  }
)JS";
  return js;
}

} // namespace hhr_hack
