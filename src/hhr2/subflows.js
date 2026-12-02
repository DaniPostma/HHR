'use strict';

const BUILTIN_SUBFLOWS = Object.freeze({
  'security-gate': [
    { id: 'env_audit', title: 'Audit env variables and dependencies', kind: 'research', toolHint: 'inspect_env' },
    { id: 'boundary_scan', title: 'Review trust boundaries and inputs', kind: 'review', toolHint: 'security_scan' },
    { id: 'verify_sec', title: 'Verify security regression suite', kind: 'verify', deps: ['env_audit', 'boundary_scan'], toolHint: 'run_command' },
  ],
  'test-loop': [
    { id: 'map_targets', title: 'Map affected modules to existing test files', kind: 'research', toolHint: 'map_tests' },
    { id: 'add_tests', title: 'Write targeted regression unit tests', kind: 'build', deps: ['map_targets'], toolHint: 'edit_file' },
    { id: 'run_tests', title: 'Run regression tests', kind: 'verify', deps: ['add_tests'], toolHint: 'run_command' },
  ],
  'doc-sync': [
    { id: 'diff_summary', title: 'Summarize changed symbols and contracts', kind: 'research', toolHint: 'assess_diff_risk' },
    { id: 'sync_notes', title: 'Update technical notes cleanly', kind: 'build', deps: ['diff_summary'], toolHint: 'edit_file', skipIfNoChanges: true },
  ],
});

function getTerminalNodeIds(steps) {
  const referenced = new Set();
  for (const s of steps) {
    for (const d of s.deps || []) referenced.add(d);
  }
  const terminals = steps.filter((s) => !referenced.has(s.id)).map((s) => s.id);
  if (terminals.length > 0) return terminals;
  return steps.length > 0 ? [steps[steps.length - 1].id] : [];
}

function expandSubflows(steps) {
  const list = Array.isArray(steps) ? steps : [];
  const replacementByParent = new Map();
  const expanded = [];

  for (let i = 0; i < list.length; i += 1) {
    const node = list[i];
    if (!node || typeof node !== 'object') continue;
    const isSub = node.kind === 'subgraph' || Boolean(node.subgraph) || Array.isArray(node.substeps);
    if (!isSub) {
      expanded.push({ ...node });
      continue;
    }

    const templateName = String(node.subgraph || '').trim();
    const rawChildren = Array.isArray(node.substeps) && node.substeps.length
      ? node.substeps
      : (BUILTIN_SUBFLOWS[templateName] || null);
    if (!rawChildren || rawChildren.length === 0) {
      expanded.push({ ...node, kind: node.kind === 'subgraph' ? 'build' : node.kind });
      continue;
    }

    const parentId = String(node.id || `sub_${i + 1}`);
    const parentDeps = Array.isArray(node.deps) ? [...node.deps] : [];
    const childPrefix = `${parentId}__`;
    const mapped = rawChildren.map((child, idx) => {
      const localId = String((child && child.id) || `step_${idx + 1}`);
      const fullId = `${childPrefix}${localId}`;
      const localDeps = Array.isArray(child && child.deps) ? child.deps.map((d) => `${childPrefix}${d}`) : [];
      const finalDeps = localDeps.length === 0 ? [...parentDeps] : localDeps;
      return {
        ...child,
        id: fullId,
        title: `${node.title ? `${node.title}: ` : ''}${child.title || localId}`,
        deps: finalDeps,
        files: Array.isArray(child.files) && child.files.length ? child.files : (node.files || []),
      };
    });

    const terminals = getTerminalNodeIds(mapped);
    replacementByParent.set(parentId, terminals);
    expanded.push(...mapped);
  }

  // Rewrite any downstream dep pointing at an expanded subgraph ID to its terminal nodes
  return expanded.map((step) => {
    const nextDeps = [];
    for (const d of step.deps || []) {
      const rep = replacementByParent.get(d);
      if (rep && rep.length) nextDeps.push(...rep);
      else nextDeps.push(d);
    }
    return {
      ...step,
      deps: [...new Set(nextDeps)],
    };
  });
}

function shouldSkipNode(meta, blackboard) {
  if (!meta || typeof meta !== 'object') return null;
  if (typeof meta.when === 'function') {
    try {
      if (!meta.when(blackboard || {})) return 'Condition predicate returned false';
    } catch (_) {}
  }
  if (meta.skipIfNoChanges) {
    const hasChangedFiles = Object.values(blackboard || {}).some(
      (entry) => entry && Array.isArray(entry.changedFiles) && entry.changedFiles.length > 0
    );
    if (!hasChangedFiles) return 'Skipped: upstream waves produced no changed files';
  }
  return null;
}

module.exports = {
  BUILTIN_SUBFLOWS,
  expandSubflows,
  shouldSkipNode,
};
