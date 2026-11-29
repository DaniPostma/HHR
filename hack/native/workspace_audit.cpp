#include "workspace_audit.hpp"

namespace hhr_hack {

const std::string& workspace_audit_html() {
  static const std::string html = R"HTML(
      <section class="pane" id="pane-recon">
        <div class="panel" style="flex:1;min-height:0">
          <div class="panel-head">
            <div class="panel-title"><span>Host Sockets &amp; HTTP Security Header Probe</span></div>
            <div class="panel-acts">
              <span class="pill blue" id="reconStatus">Ready</span>
            </div>
          </div>
          <div class="panel-body">
            <div class="toolbar-row">
              <button class="btn emerald" id="btnPorts">Listening Ports</button>
              <input class="inp" id="probeUrl" style="flex:1;min-width:220px" placeholder="http://127.0.0.1:3000" value="http://127.0.0.1:3000" />
              <select class="inp" id="probeMethod">
                <option value="GET">GET</option>
                <option value="HEAD">HEAD</option>
                <option value="OPTIONS">OPTIONS</option>
              </select>
              <button class="btn" id="btnRunProbe">Probe Headers</button>
            </div>
            <pre class="out-pre" id="reconOutput">Inspect listening TCP sockets or probe an authorized local/target URL for headers, CORS, and latency.</pre>
          </div>
        </div>
      </section>

      <section class="pane" id="pane-audit">
        <div class="panel" style="flex:1;min-height:0">
          <div class="panel-head">
            <div class="panel-title"><span>Authorized Static Vuln, Secret &amp; Dependency Audit</span></div>
            <div class="panel-acts">
              <span class="pill" id="auditStatus">Idle</span>
            </div>
          </div>
          <div class="panel-body">
            <div class="toolbar-row">
              <button class="btn emerald" id="btnSecScan">Security &amp; Secret Scan</button>
              <button class="btn" id="btnDepAudit">Dependency Audit</button>
              <button class="btn" id="btnDiffRisk">Git Diff Risk</button>
            </div>
            <pre class="out-pre" id="auditOutput">Run an authorized workspace security scan, dependency graph check, or git diff blast-radius audit above.</pre>
          </div>
        </div>
      </section>

      <section class="pane" id="pane-logs">
        <div class="panel" style="flex:1;min-height:0">
          <div class="panel-head">
            <div class="panel-title"><span>Session Audit &amp; Telemetry Log</span></div>
            <div class="panel-acts">
              <span class="pill green" id="logsBadge">Recording</span>
              <button class="btn" id="btnClearLogs">Clear Log</button>
            </div>
          </div>
          <div class="panel-body">
            <pre class="out-pre" id="auditLogPre">[SESSION] HHR-OFFENSE telemetry log initialized.</pre>
          </div>
        </div>
      </section>
)HTML";
  return html;
}

const std::string& workspace_audit_js() {
  static const std::string js = R"JS(
  function appendLog(line) {
    const pre = $('auditLogPre');
    if (!pre) return;
    const ts = new Date().toISOString().slice(11, 19);
    pre.textContent += (pre.textContent ? '\n' : '') + `[${ts}] ${line}`;
    pre.scrollTop = pre.scrollHeight;
  }

  $('btnPorts').onclick = () => {
    $('reconStatus').textContent = 'Inspecting…';
    appendLog('Inspecting host listening TCP sockets…');
    postHack({ op: 'hack_ports' });
  };
  $('btnRunProbe').onclick = () => {
    const url = $('probeUrl').value.trim();
    if (!url) return;
    $('reconStatus').textContent = 'Probing…';
    appendLog(`HTTP ${$('probeMethod').value} probe -> ${url}`);
    postHack({ op: 'hack_http_probe', url, method: $('probeMethod').value });
  };
  $('btnSecScan').onclick = () => {
    $('auditStatus').textContent = 'Scanning…';
    appendLog('Running workspace security & secret entropy scan…');
    postHack({ op: 'hack_scan', maxFindings: 80 });
  };
  $('btnDepAudit').onclick = () => {
    $('auditStatus').textContent = 'Checking deps…';
    appendLog('Auditing module dependency graph & cycles…');
    postHack({ op: 'hack_deps' });
  };
  $('btnDiffRisk').onclick = () => {
    $('auditStatus').textContent = 'Analyzing diff…';
    appendLog('Scoring git diff blast-radius risk…');
    postHack({ op: 'hack_diff_risk' });
  };
  $('btnClearLogs').onclick = () => {
    $('auditLogPre').textContent = '[CLEARED] Audit log reset.';
  };
)JS";
  return js;
}

} // namespace hhr_hack
