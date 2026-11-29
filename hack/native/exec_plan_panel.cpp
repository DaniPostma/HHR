#include "exec_plan_panel.hpp"

namespace hhr_hack {

const std::string& exec_plan_panel_css() {
  static const std::string css = R"CSS(
  .plan-crumb { font-size: 11px; color: var(--muted); margin-bottom: 8px; }
  .plan-list { display: flex; flex-direction: column; gap: 7px; overflow-y: auto; flex: 1; }
  .plan-step {
    background: var(--code-bg); border: 1px solid var(--border); border-radius: 7px;
    padding: 8px 10px; transition: border-color .15s;
  }
  .plan-step.done { border-color: var(--emerald-border); }
  .plan-step.running { border-color: var(--sky-border); }
  .plan-step-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 3px; }
  .plan-step-title { font-weight: 600; font-size: 12.5px; color: var(--fg); display: flex; align-items: center; gap: 7px; }
  .plan-step-desc { font-size: 11.5px; color: var(--muted); line-height: 1.4; }
)CSS";
  return css;
}

const std::string& exec_plan_panel_html() {
  static const std::string html = R"HTML(
        <section class="panel">
          <div class="panel-head">
            <div class="panel-title">Security Audit Pipeline</div>
            <div class="panel-acts">
              <button class="btn" id="btnRefreshPlan">Run Checks</button>
            </div>
          </div>
          <div class="panel-body">
            <div class="plan-crumb">Scope &gt; Local Workspace &gt; Defense &amp; Verification Plan</div>
            <div class="plan-list" id="execPlanList">
              <div class="plan-step" id="planStep0">
                <div class="plan-step-top">
                  <div class="plan-step-title"><span>1. Surface &amp; Socket Recon</span></div>
                  <span class="pill" id="planBadge0">Ready</span>
                </div>
                <div class="plan-step-desc" id="planDesc0">Map module call-graph hubs, exposed ports, and entrypoint surfaces.</div>
              </div>
              <div class="plan-step" id="planStep1">
                <div class="plan-step-top">
                  <div class="plan-step-title"><span>2. Static Vuln, Secret &amp; Dep Audit</span></div>
                  <span class="pill" id="planBadge1">Pending</span>
                </div>
                <div class="plan-step-desc" id="planDesc1">Scan workspace for secret entropy, injection sinks, and circular or undeclared deps.</div>
              </div>
              <div class="plan-step" id="planStep2">
                <div class="plan-step-top">
                  <div class="plan-step-title"><span>3. Git Diff Risk &amp; Verification</span></div>
                  <span class="pill" id="planBadge2">Pending</span>
                </div>
                <div class="plan-step-desc" id="planDesc2">Score blast radius on uncommitted diffs and verify findings cleanly.</div>
              </div>
            </div>
          </div>
        </section>
)HTML";
  return html;
}

const std::string& exec_plan_panel_js() {
  static const std::string js = R"JS(
  function setPipelineStep(idx, status, descText) {
    const card = $(`planStep${idx}`);
    const badge = $(`planBadge${idx}`);
    const desc = $(`planDesc${idx}`);
    if (!card || !badge) return;
    card.className = 'plan-step' + (status === 'done' ? ' done' : status === 'running' ? ' running' : '');
    if (status === 'done') {
      badge.className = 'pill green';
      badge.textContent = 'Completed';
    } else if (status === 'running') {
      badge.className = 'pill blue';
      badge.textContent = 'Executing…';
    } else if (status === 'fail') {
      badge.className = 'pill red';
      badge.textContent = 'Attention';
    } else {
      badge.className = 'pill';
      badge.textContent = 'Pending';
    }
    if (descText && desc) desc.textContent = descText;
  }

  $('btnRefreshPlan').onclick = () => $('btnQuickPipeline').click();
)JS";
  return js;
}

} // namespace hhr_hack
