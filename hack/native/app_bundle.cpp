#include "app_bundle.hpp"

#include "agent_chat_view.hpp"
#include "agent_console.hpp"
#include "agent_hero.hpp"
#include "cockpit_grid.hpp"
#include "crypto_codec.hpp"
#include "diff_renderer.hpp"
#include "exec_plan_panel.hpp"
#include "hack_markdown.hpp"
#include "prompt_box.hpp"
#include "skill_cards.hpp"
#include "theme_tokens.hpp"
#include "thinking_card.hpp"
#include "tool_bash.hpp"
#include "tool_cards.hpp"
#include "tool_edit_file.hpp"
#include "tool_file_read.hpp"
#include "tool_sec_audit.hpp"
#include "tool_web_fetch.hpp"
#include "topology_graph.hpp"
#include "workspace_audit.hpp"

namespace hhr_hack {

// Assembles all hhr --hack C++ HHR-OFFENSE cockpit modules into one single HTML document.
std::string build_hack_html() {
  std::string out;
  out.reserve(64 * 1024);

  out += "<!doctype html>\n<html lang=\"en\" data-theme=\"dark\">\n<head>\n"
         "<meta charset=\"utf-8\" />\n"
         "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\" />\n"
         "<title>HHR-OFFENSE</title>\n<style>\n";
  out += theme_tokens_css();
  out += cockpit_grid_css();
  out += exec_plan_panel_css();
  out += topology_graph_css();
  out += agent_console_css();
  out += hack_markdown_css();
  out += diff_renderer_css();
  out += thinking_card_css();
  out += skill_cards_css();
  out += tool_edit_file_css();
  out += tool_web_fetch_css();
  out += tool_bash_css();
  out += tool_file_read_css();
  out += tool_sec_audit_css();
  out += tool_cards_css();
  out += agent_hero_css();
  out += prompt_box_css();
  out += agent_chat_view_css();
  out += "\n</style>\n</head>\n<body>\n";

  out += "<div class=\"shell\">\n";
  out += cockpit_rail_html();
  out += "  <main class=\"main\">\n";
  out += cockpit_topbar_html();

  out += "    <section class=\"pane active\" id=\"pane-dashboard\">\n"
         "      <div class=\"dash-grid\">\n";
  out += agent_console_html();
  out += exec_plan_panel_html();
  out += agent_console_cli_html();
  out += topology_graph_html();
  out += "      </div>\n"
         "    </section>\n";

  out += agent_chat_view_html();
  out += workspace_audit_html();
  out += crypto_codec_html();
  out += "  </main>\n</div>\n";

  out += R"HTML(
<script>
(() => {
  const $ = (id) => document.getElementById(id);
  function escHtml(s) {
    return String(s || '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  let seq = 0;
  function postHack(payload) {
    payload.id = ++seq;
    const raw = JSON.stringify(payload);
    if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.hhrHackBridge) {
      window.webkit.messageHandlers.hhrHackBridge.postMessage(raw);
    }
  }
)HTML";

  out += workspace_audit_js();
  out += cockpit_grid_js();
  out += exec_plan_panel_js();
  out += topology_graph_js();
  out += crypto_codec_js();
  out += agent_console_js();
  out += hack_markdown_js();
  out += diff_renderer_js();
  out += thinking_card_js();
  out += skill_cards_js();
  out += tool_edit_file_js();
  out += tool_web_fetch_js();
  out += tool_bash_js();
  out += tool_file_read_js();
  out += tool_sec_audit_js();
  out += tool_cards_js();
  out += agent_chat_view_js();
  out += prompt_box_js();
  out += agent_hero_js();
  out += "\n  renderAgentHero();\n";

  out += R"HTML(
  window.__hhrHackReceive = (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.state) {
      const st = msg.state;
      const parts = String(st.cwd || '.').split('/').filter(Boolean);
      $('hackCwdLabel').textContent = parts[parts.length - 1] || st.cwd;
      $('hackBranch').textContent = (st.git && st.git.isRepo) ? st.git.branch : 'local';
      const apr = st.approvalMode === 'auto' ? 'Auto' : 'Ask';
      $('hackAprBadge').textContent = apr;
      $('hackAprBadge').style.color = apr === 'Auto' ? 'var(--emerald)' : 'var(--amber)';
      $('topModelPill').textContent = st.model || 'kilo-auto/free';
      applyAgentState(st);
    }

    if (msg.type === 'hack_pipeline') {
      setPipelineStep(msg.step, msg.status, msg.text);
      appendCli(`[${String(msg.status || '').toUpperCase()}] Step ${Number(msg.step) + 1}: ${msg.text || ''}`);
      appendLog(`Pipeline step ${Number(msg.step) + 1} (${msg.status}): ${msg.text || ''}`);
      return;
    }

    if (msg.op === 'hack_topology' || msg.op === 'hack_run_pipeline') {
      renderTopology(msg);
      if (msg.stats) {
        appendCli(`[TOPO] files=${msg.stats.filesScanned} findings=${msg.stats.totalFindings} ports=${msg.stats.openPorts} cycles=${msg.stats.depCycles} risk=${msg.stats.riskScore}/100`);
      }
      if (msg.pipelineCompleted) {
        appendLog('Full authorized workspace security pipeline completed.');
      }
      return;
    }

    if (msg.op === 'hack_scan' || msg.op === 'hack_deps' || msg.op === 'hack_diff_risk') {
      $('auditStatus').textContent = msg.ok ? 'Done' : 'Error';
      $('auditStatus').className = msg.ok ? 'pill green' : 'pill red';
      $('auditOutput').textContent = msg.formatted || msg.error || JSON.stringify(msg.report || msg, null, 2);
      appendCli(`[${msg.op}] ${msg.ok ? 'completed' : 'failed'}`);
      appendLog(`${msg.op}: ${msg.ok ? 'ok' : (msg.error || 'error')}`);
      return;
    }

    if (msg.op === 'hack_ports' || msg.op === 'hack_http_probe') {
      $('reconStatus').textContent = msg.ok ? 'Done' : 'Failed';
      $('reconStatus').className = msg.ok ? 'pill green' : 'pill red';
      $('reconOutput').textContent = msg.formatted || msg.error || JSON.stringify(msg.report || msg, null, 2);
      appendCli(`[${msg.op}] ${msg.ok ? 'completed' : 'failed'}`);
      appendLog(`${msg.op}: ${msg.ok ? 'ok' : (msg.error || 'failed')}`);
      return;
    }

    if (msg.op === 'hack_codec') {
      $('codecOut').textContent = msg.ok ? (msg.output || '') : `Error: ${msg.error || 'decode failed'}`;
      return;
    }

    if (msg.type === 'approval_request') {
      pendingAprId = msg.requestId || msg.id || null;
      if (activeAgentTurn) {
        handleAgentEvent(msg);
        return;
      }
      $('aprSuggestTool').textContent = msg.tool || msg.name || 'tool';
      $('aprSuggestBody').textContent = msg.summary || msg.command || JSON.stringify(msg.args || {});
      $('aprSuggestBox').classList.add('open');
      appendConsole(`[APPROVAL] Waiting on ${$('aprSuggestTool').textContent}`, 'warn');
      return;
    }

    if (handleAgentEvent(msg)) {
      if (msg.op === 'hack_exec') appendLog(`$ ${msg.command || ''} -> ${msg.ok ? 'ok' : 'err'}`);
      return;
    }

    if (msg.op === 'hack_exec') {
      $('btnStopAgent').style.display = 'none';
      const outText = msg.output || msg.error || '(no output)';
      if (activeExecLine) {
        activeExecLine.className = msg.ok ? 'log-line' : 'log-line err';
        activeExecLine.textContent = outText;
        activeExecLine = null;
      } else {
        appendConsole(outText, msg.ok ? '' : 'err');
      }
      appendCli(outText);
      appendLog(`$ ${msg.command || ''} -> ${msg.ok ? 'ok' : 'err'}`);
      $('consoleStream').scrollTop = $('consoleStream').scrollHeight;
      return;
    }

    if (msg.op === 'prompt' && msg.ok === false) {
      const errText = `[BUSY] ${msg.error || 'Request rejected'}`;
      if (activeAnswerLine && !activeAnswerRaw) {
        activeAnswerLine.className = 'log-line err';
        activeAnswerLine.textContent = errText;
      } else {
        appendConsole(errText, 'err');
      }
      activeAnswerLine = null;
      activeAnswerRaw = '';
      thinkingTicks = 0;
      $('btnStopAgent').style.display = 'none';
      return;
    }

    if (msg.type === 'turn_chunk') {
      if (!activeAnswerLine) activeAnswerLine = appendConsole('', '');
      activeAnswerLine.className = 'log-line';
      activeAnswerRaw += msg.delta || '';
      activeAnswerLine.textContent = activeAnswerRaw;
      $('consoleStream').scrollTop = $('consoleStream').scrollHeight;
    } else if (msg.type === 'turn_event' && msg.event) {
      const ev = msg.event;
      if ((ev.phase === 'route' || ev.phase === 'horizon') && activeAnswerLine && !activeAnswerRaw) {
        activeAnswerLine.textContent = `… ${ev.text || 'Routing…'}`;
      } else if (ev.phase === 'thinking' && activeAnswerLine && !activeAnswerRaw) {
        thinkingTicks += 1;
        activeAnswerLine.textContent = `… Thinking (${thinkingTicks} tok)`;
      } else if (ev.phase === 'tool' && ev.tool) {
        const line = `[RUN] ${ev.tool.name}: ${ev.tool.summary || ''}`;
        if (activeAnswerLine && !activeAnswerRaw) {
          activeAnswerLine.className = 'log-line cmd';
          activeAnswerLine.textContent = line;
          activeAnswerLine = null;
        } else {
          appendConsole(line, 'cmd');
          activeAnswerLine = null;
          activeAnswerRaw = '';
        }
        appendCli(line);
      } else if (ev.phase === 'tool-result' && ev.tool) {
        const line = `[${ev.tool.ok ? '✓' : '✕'} ${ev.tool.name}: ${ev.tool.summary || ''}]`;
        appendConsole(line, ev.tool.ok ? 'ok' : 'err');
        appendCli(line);
        appendLog(line);
      } else if (ev.phase === 'skill' && ev.name) {
        appendCli(`[SKILL ${ev.action === 'load' ? 'LOAD' : 'UNLOAD'}] ${ev.name}`);
      } else if (ev.phase === 'error' && ev.text) {
        appendConsole(`[ERROR] ${ev.text}`, 'err');
      }
    } else if (msg.type === 'turn_done') {
      $('aprSuggestBox').classList.remove('open');
      $('btnStopAgent').style.display = 'none';
      const finalText = msg.answer || activeAnswerRaw;
      if (finalText) {
        if (!activeAnswerLine) activeAnswerLine = appendConsole('', '');
        activeAnswerLine.className = 'log-line';
        activeAnswerLine.textContent = finalText;
      } else if (activeAnswerLine && !activeAnswerRaw) {
        activeAnswerLine.remove();
      }
      activeAnswerLine = null;
      activeAnswerRaw = '';
      thinkingTicks = 0;
      $('consoleStream').scrollTop = $('consoleStream').scrollHeight;
    } else if (msg.type === 'turn_error') {
      $('aprSuggestBox').classList.remove('open');
      const errText = `[ERROR] ${msg.error || 'Unknown error'}`;
      if (activeAnswerLine && !activeAnswerRaw) {
        activeAnswerLine.className = 'log-line err';
        activeAnswerLine.textContent = errText;
      } else {
        appendConsole(errText, 'err');
      }
      activeAnswerLine = null;
      activeAnswerRaw = '';
      thinkingTicks = 0;
      $('btnStopAgent').style.display = 'none';
    }
  };

  postHack({ op: 'state' });
  postHack({ op: 'hack_topology' });
})();
</script>
</body>
</html>
)HTML";

  return out;
}

} // namespace hhr_hack
