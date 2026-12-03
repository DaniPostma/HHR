#include "workflow_modal.hpp"

namespace hhr_gui {

const std::string& workflow_modal_css() {
  static const std::string css = R"CSS(
  .wf-pills { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
  .wf-pill {
    border: 1px solid var(--border-strong); background: var(--pill-bg); color: var(--fg-soft);
    border-radius: 999px; padding: 4px 10px; font-size: 12px; cursor: pointer;
  }
  .wf-pill.active { background: var(--accent-soft); border-color: var(--accent-border); color: var(--accent); font-weight: 600; }
  .wf-goal-in {
    width: 100%; margin-bottom: 10px; padding: 8px 10px; border-radius: 9px;
    border: 1px solid var(--border-strong); background: var(--surface-2); color: var(--fg); font-family: var(--ui); font-size: 13px;
  }
  .wf-step-chips { display: flex; flex-direction: column; gap: 5px; margin-bottom: 10px; max-height: 150px; overflow-y: auto; }
  .wf-step-chip {
    display: flex; justify-content: space-between; align-items: center; gap: 8px;
    padding: 5px 9px; border-radius: 8px; border: 1px solid var(--border); background: var(--surface-2); font-size: 12px;
  }
  .wf-step-badge {
    font-family: var(--mono); font-size: 10.5px; padding: 2px 7px; border-radius: 999px;
    background: var(--pill-bg); border: 1px solid var(--border); color: var(--accent);
  }
)CSS";
  return css;
}

const std::string& workflow_modal_html() {
  static const std::string html = R"HTML(
<div class="modal-backdrop" id="wfModal">
  <div class="modal-card" style="width:min(580px,92vw)">
    <h3>Workflow DAG Planner</h3>
    <div class="wf-pills" id="wfPresetRow"></div>
    <input class="wf-goal-in" id="wfGoalIn" type="text" placeholder="Describe the workflow goal…" />
    <div class="wf-step-chips" id="wfStepChips"></div>
    <div class="modal-pre" id="wfWavesPre" style="max-height:170px">Select a preset and enter a goal to preview execution waves.</div>
    <div class="modal-actions">
      <button class="modal-btn" id="wfCloseBtn">Close</button>
      <button class="modal-btn" id="wfPreviewBtn">Preview Waves</button>
      <button class="modal-btn primary" id="wfRunBtn">Launch Workflow</button>
    </div>
  </div>
</div>
)HTML";
  return html;
}

const std::string& workflow_modal_js() {
  static const std::string js = R"JS(
  let selectedWfPreset = 'auto';

  function renderWfPresets() {
    const row = $('wfPresetRow');
    row.innerHTML = '';
    const presets = (Array.isArray(state.presets) && state.presets.length)
      ? state.presets
      : [{ id: 'auto', label: 'Auto' }, { id: 'feature', label: 'Feature' }, { id: 'bugfix', label: 'Bugfix' }, { id: 'refactor', label: 'Refactor' }, { id: 'review', label: 'Review' }];
    presets.forEach((p) => {
      const b = document.createElement('button');
      b.className = 'wf-pill' + (p.id === selectedWfPreset ? ' active' : '');
      b.textContent = p.label || p.id;
      b.onclick = () => { selectedWfPreset = p.id; renderWfPresets(); previewWorkflowPlan(); };
      row.appendChild(b);
    });
  }

  function renderWfStepChips(plan) {
    const host = $('wfStepChips');
    if (!host) return;
    host.innerHTML = '';
    const steps = (plan && Array.isArray(plan.steps)) ? plan.steps : [];
    steps.forEach((s, idx) => {
      const item = document.createElement('div');
      item.className = 'wf-step-chip';
      const titleSpan = document.createElement('span');
      titleSpan.textContent = `${idx + 1}. ${s.title || s.id}`;
      const badge = document.createElement('span');
      badge.className = 'wf-step-badge';
      badge.textContent = [s.kind || 'step', s.toolHint || ''].filter(Boolean).join(' · ');
      item.appendChild(titleSpan);
      item.appendChild(badge);
      host.appendChild(item);
    });
  }

  function previewWorkflowPlan() {
    postBridge({ op: 'workflow_plan', preset: selectedWfPreset, goal: $('wfGoalIn').value.trim() || 'Inspect and execute cleanly' });
  }

  function openWorkflowModal() {
    renderWfPresets();
    $('wfModal').classList.add('open');
    previewWorkflowPlan();
  }

  function handleWorkflowMessage(msg) {
    if (msg.op === 'workflow_plan') {
      renderWfStepChips(msg.plan || null);
      $('wfWavesPre').textContent = msg.ok ? (msg.wavesText || 'Ready.') : (msg.error || 'Failed to plan workflow.');
      return true;
    }
    return false;
  }

  $('wfCloseBtn').onclick = () => $('wfModal').classList.remove('open');
  $('wfPreviewBtn').onclick = previewWorkflowPlan;
  $('wfRunBtn').onclick = () => {
    const goal = $('wfGoalIn').value.trim();
    if (!goal) { showToast('Enter a workflow goal first'); return; }
    $('wfModal').classList.remove('open');
    sendPrompt(`[Workflow: ${selectedWfPreset}] ${goal}`);
  };
  $('wfModal').onclick = (e) => { if (e.target === $('wfModal')) $('wfModal').classList.remove('open'); };
)JS";
  return js;
}

} // namespace hhr_gui
