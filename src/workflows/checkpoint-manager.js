'use strict';

// workflow checkpoint inspector, schema repair, markdown exporter, and resume helper
function normalizeCheckpointWorkflow(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const payload = raw.workflow && typeof raw.workflow === 'object'
    ? raw.workflow
    : (raw.data && typeof raw.data === 'object' ? (raw.data.workflow || raw.data) : raw);
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.steps)) return null;

  const steps = [];
  for (let i = 0; i < payload.steps.length; i++) {
    const s = payload.steps[i];
    if (!s || typeof s !== 'object') continue;
    const title = String(s.title || s.name || s.id || '').trim();
    if (!title) continue;
    const st = String(s.status || 'pending').toLowerCase();
    const validStatus = ['pending', 'active', 'running', 'done', 'completed', 'failed', 'skipped'].includes(st) ? st : 'pending';
    steps.push({
      id: String(s.id || `step_${i + 1}`),
      title,
      toolHint: String(s.toolHint || ''),
      status: validStatus === 'running' ? 'active' : (validStatus === 'completed' ? 'done' : validStatus),
      note: s.note ? String(s.note) : null,
      durationMs: Number.isFinite(Number(s.durationMs)) ? Number(s.durationMs) : null,
    });
  }
  if (!steps.length) return null;

  const remainingCount = steps.filter((s) => s.status !== 'done' && s.status !== 'skipped').length;
  const defaultStatus = remainingCount === 0 ? 'done' : 'active';

  return {
    id: String(payload.id || raw.id || `wf_${Date.now().toString(36)}`),
    taskId: payload.taskId ? String(payload.taskId) : String(payload.id || raw.id || ''),
    title: String(payload.title || 'Workflow').slice(0, 120),
    status: String(payload.status || defaultStatus),
    paused: Boolean(payload.paused || payload.status === 'paused'),
    updatedAt: Number(payload.updatedAt || raw.updatedAt || Date.now()),
    steps,
  };
}

// exports a readable Markdown runbook / post-mortem report for any workflow snapshot
function exportWorkflowMarkdown(workflow) {
  const wf = normalizeCheckpointWorkflow(workflow);
  if (!wf) return '# Workflow Report\n\n(No workflow data available.)\n';
  const doneCount = wf.steps.filter((s) => s.status === 'done').length;
  const failedCount = wf.steps.filter((s) => s.status === 'failed').length;
  const skippedCount = wf.steps.filter((s) => s.status === 'skipped').length;
  const pct = Math.round(((doneCount + failedCount + skippedCount) / wf.steps.length) * 100);
  const ts = new Date(wf.updatedAt || Date.now()).toISOString();

  const lines = [
    `# Workflow: ${wf.title}`,
    '',
    `- **ID:** \`${wf.id}\``,
    `- **Status:** ${wf.paused ? 'PAUSED' : wf.status.toUpperCase()} (${pct}% — ${doneCount}/${wf.steps.length} done, ${failedCount} failed, ${skippedCount} skipped)`,
    `- **Updated:** ${ts}`,
    '',
    '## Steps',
    '',
  ];

  for (let i = 0; i < wf.steps.length; i++) {
    const s = wf.steps[i];
    const mark = s.status === 'done' ? '[x]' : s.status === 'failed' ? '[!]' : s.status === 'skipped' ? '[-]' : '[ ]';
    const hint = s.toolHint ? ` \`${s.toolHint}\`` : '';
    const dur = s.durationMs != null ? ` (${s.durationMs}ms)` : '';
    lines.push(`- ${mark} **${i + 1}. ${s.title}** (${s.status})${hint}${dur}`);
    if (s.note) lines.push(`  - Note: ${s.note}`);
  }
  lines.push('');
  return lines.join('\n');
}

// lists resumable (incomplete/paused/failed) workflows ordered newest-first from checkpoint entries
function listResumableCheckpoints(checkpointEntries) {
  const rawList = Array.isArray(checkpointEntries) ? checkpointEntries : [];
  const out = [];
  const seen = new Set();

  for (let i = rawList.length - 1; i >= 0; i--) {
    const norm = normalizeCheckpointWorkflow(rawList[i]);
    if (!norm) continue;
    if (seen.has(norm.id)) continue;
    seen.add(norm.id);
    const remaining = norm.steps.filter((s) => s.status !== 'done' && s.status !== 'skipped').length;
    if (remaining > 0 || norm.paused || norm.status === 'active' || norm.status === 'paused' || norm.status === 'failed') {
      out.push({ ...norm, remainingSteps: remaining });
    }
  }
  return out;
}

module.exports = {
  normalizeCheckpointWorkflow,
  exportWorkflowMarkdown,
  listResumableCheckpoints,
};
