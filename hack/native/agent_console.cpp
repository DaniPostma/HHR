#include "agent_console.hpp"

namespace hhr_hack {

const std::string& agent_console_css() {
  static const std::string css = R"CSS(
  .console-stream {
    flex: 1; min-height: 0; overflow-y: auto; background: var(--code-bg);
    border: 1px solid var(--border); border-radius: 7px; padding: 9px 11px;
    font-family: var(--mono); font-size: 11.5px; line-height: 1.5; color: var(--fg-soft);
    display: flex; flex-direction: column; gap: 6px;
  }
  .log-line { white-space: pre-wrap; word-break: break-word; }
  .log-line.cmd { color: var(--sky); }
  .log-line.ok { color: var(--emerald); }
  .log-line.warn { color: var(--amber); }
  .log-line.err { color: var(--crimson); }

  .suggest-box {
    display: none; margin-top: 8px; background: var(--amber-soft);
    border: 1px solid var(--amber-border); border-radius: 7px; padding: 8px 10px;
  }
  .suggest-box.open { display: block; }
  .suggest-head {
    display: flex; align-items: center; justify-content: space-between;
    font-size: 10.5px; font-weight: 700; color: var(--amber); letter-spacing: .04em; margin-bottom: 4px;
  }
  .suggest-msg { font-family: var(--mono); font-size: 11.5px; color: var(--fg); margin-bottom: 7px; white-space: pre-wrap; word-break: break-word; }
  .suggest-acts { display: flex; justify-content: flex-end; gap: 6px; }

  .cmd-composer {
    display: flex; align-items: center; gap: 8px; padding: 6px 10px;
    background: var(--code-bg); border: 1px solid var(--border-strong); border-radius: 7px; margin-bottom: 8px;
  }
  .cmd-composer:focus-within { border-color: var(--sky); }
  .cmd-composer input {
    flex: 1; border: none; background: transparent; color: var(--fg);
    font-family: var(--mono); font-size: 12px; outline: none;
  }
  .cmd-composer input::placeholder { color: var(--muted); }
)CSS";
  return css;
}

const std::string& agent_console_html() {
  static const std::string html = R"HTML(
        <!-- Top-Left: Agent Console & Inline Approval/Suggestion Box -->
        <section class="panel">
          <div class="panel-head">
            <div class="panel-title">
              <span>Agent Console — HHR_OFF_01</span>
            </div>
            <div class="panel-acts">
              <span class="pill amber" id="consoleModeBadge">Audit</span>
              <button class="btn" id="btnClearConsole">Clear</button>
            </div>
          </div>
          <div class="panel-body">
            <div class="console-stream" id="consoleStream">
              <div class="log-line ok">[READY] HHR-OFFENSE Console online (security-auditor.md active).</div>
            </div>
            <div class="suggest-box" id="aprSuggestBox">
              <div class="suggest-head">
                <span id="aprSuggestTitle">APPROVAL REQUIRED</span>
                <span id="aprSuggestTool" style="color:var(--fg-soft)">tool</span>
              </div>
              <div class="suggest-msg" id="aprSuggestBody"></div>
              <div class="suggest-acts">
                <button class="btn crimson" id="btnAprDeny">Deny</button>
                <button class="btn amber" id="btnAprApprove">Approve &amp; Run</button>
              </div>
            </div>
          </div>
        </section>
)HTML";
  return html;
}

const std::string& agent_console_cli_html() {
  static const std::string html = R"HTML(
        <!-- Bottom-Left: Agent Command Composer & CLI Telemetry -->
        <section class="panel">
          <div class="panel-head">
            <div class="panel-title"><span>Agent Command &amp; CLI Telemetry</span></div>
            <div class="panel-acts">
              <button class="btn" id="btnStopAgent" style="display:none">Stop</button>
            </div>
          </div>
          <div class="panel-body">
            <div class="cmd-composer">
              <span style="color:var(--crimson);font-family:var(--mono);font-weight:700">&gt;</span>
              <input id="hackPromptIn" type="text" placeholder="Type // cmd for direct shell, or send a task to HHR-OFFENSE…" />
              <button class="btn emerald" id="hackSendBtn">Send</button>
            </div>
            <pre class="out-pre" id="cliTelemetry">&gt;_ CLI Telemetry ready.
Run "Security Pipeline" or send an audit task above.</pre>
          </div>
        </section>
)HTML";
  return html;
}

const std::string& agent_console_js() {
  static const std::string js = R"JS(
  let pendingAprId = null;
  let activeAnswerLine = null;
  let activeExecLine = null;
  let activeAnswerRaw = '';
  let thinkingTicks = 0;

  function appendConsole(text, cls = '') {
    const el = $('consoleStream');
    if (!el) return;
    const div = document.createElement('div');
    div.className = 'log-line' + (cls ? ` ${cls}` : '');
    div.textContent = text;
    el.appendChild(div);
    el.scrollTop = el.scrollHeight;
    return div;
  }

  function appendCli(text) {
    const pre = $('cliTelemetry');
    if (!pre) return;
    pre.textContent += (pre.textContent ? '\n' : '') + text;
    pre.scrollTop = pre.scrollHeight;
  }

  function sendHackPrompt() {
    const q = $('hackPromptIn').value.trim();
    if (!q) return;
    $('hackPromptIn').value = '';
    if (q.startsWith('//')) {
      const cmd = q.slice(2).trim();
      if (!cmd) return;
      appendConsole(`$ ${cmd}`, 'cmd');
      appendCli(`$ ${cmd}`);
      activeExecLine = appendConsole('… running', 'warn');
      $('btnStopAgent').style.display = 'inline-flex';
      postHack({ op: 'hack_exec', command: cmd });
      return;
    }
    appendConsole(`[USER] ${q}`, 'cmd');
    appendCli(`$ hhr --hack "${q}"`);
    activeAnswerLine = appendConsole('… Dispatching to HHR-OFFENSE…', 'warn');
    activeAnswerRaw = '';
    thinkingTicks = 0;
    $('btnStopAgent').style.display = 'inline-flex';
    postHack({ op: 'prompt', question: q });
  }

  $('hackSendBtn').onclick = sendHackPrompt;
  $('hackPromptIn').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      sendHackPrompt();
    }
  });
  $('btnStopAgent').onclick = () => postHack({ op: 'cancel' });
  $('btnClearConsole').onclick = () => {
    $('consoleStream').innerHTML = '';
    appendConsole('[CLEARED] Ready.', 'ok');
  };
  $('btnAprDeny').onclick = () => {
    $('aprSuggestBox').classList.remove('open');
    if (pendingAprId) postHack({ op: 'approve', requestId: pendingAprId, allow: false });
    pendingAprId = null;
  };
  $('btnAprApprove').onclick = () => {
    $('aprSuggestBox').classList.remove('open');
    if (pendingAprId) postHack({ op: 'approve', requestId: pendingAprId, allow: true });
    pendingAprId = null;
  };
)JS";
  return js;
}

} // namespace hhr_hack
