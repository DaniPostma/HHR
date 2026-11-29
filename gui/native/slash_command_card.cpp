#include "slash_command_card.hpp"

namespace hhr_gui {

const std::string& slash_command_card_css() {
  static const std::string css = R"CSS(
  .slash-out-card {
    margin: 8px 0 18px; border: 1px solid var(--border-strong); border-radius: 12px;
    background: var(--code-bg); overflow: hidden; animation: fadeUp .14s ease-out;
  }
  .slash-out-head {
    padding: 6px 12px; background: var(--code-head); color: #a8a49b;
    font-family: var(--mono); font-size: 11.5px; border-bottom: 1px solid rgba(255,255,255,.08);
  }
  .slash-out-pre {
    margin: 0; padding: 11px 13px; color: var(--code-fg); font-family: var(--mono);
    font-size: 11.8px; line-height: 1.5; max-height: 300px; overflow: auto; white-space: pre-wrap; word-break: break-word;
  }
)CSS";
  return css;
}

const std::string& slash_command_card_js() {
  static const std::string js = R"JS(
  let pendingSlashCmd = '';

  function maybeDispatchGuiSlashCommand(rawText) {
    const t = String(rawText || '').trim();
    if (!t.startsWith('/') || t.includes('\n')) return false;
    const [cmd, ...rest] = t.split(/\s+/);
    const known = Array.isArray(state.extraCommands) ? state.extraCommands : [];
    if (!known.includes(cmd.toLowerCase())) return false;
    const sess = sessions[activeSessIdx];
    if (!sess.turns.length) {
      setEmptyMode(false);
      feedCol.innerHTML = '';
      sess.title = cmd;
      renderSessions();
    }
    sess.turns.push({ role: 'user', text: t });
    appendUserBubble(t);
    pendingSlashCmd = cmd;
    scrollBottom();
    postBridge({ op: 'command', command: cmd.toLowerCase(), argument: rest.join(' ') });
    return true;
  }

  function handleSlashCardMsg(msg) {
    if (msg.op === 'command' && pendingSlashCmd) {
      const cmd = pendingSlashCmd;
      pendingSlashCmd = '';
      const card = document.createElement('div');
      card.className = 'slash-out-card';
      card.innerHTML = `<div class="slash-out-head">${escHtml(cmd)}</div><pre class="slash-out-pre"></pre>`;
      card.querySelector('.slash-out-pre').textContent = msg.output || 'Done.';
      feedCol.appendChild(card);
      scrollBottom();
      return true;
    }
    return false;
  }
)JS";
  return js;
}

} // namespace hhr_gui
