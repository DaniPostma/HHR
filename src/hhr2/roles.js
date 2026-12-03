'use strict';

// Specialist agent roles and parallel multi-agent team blueprints for HHR-2.
// Inspired by multi-agent coding orchestrators (oh-my-opencode roles, Overstory
// file-scope isolation, Ralph iterative PRD loops, and Kahn DAG wave teams).

let presetsModule = null;
try { presetsModule = require('../workflows/presets'); } catch (_) { presetsModule = null; }

const ORCHESTRATOR_ROLES = {
  coordinator: {
    id: 'coordinator',
    badge: 'COORD',
    label: 'Lead Coordinator',
    readOnly: true,
    taskKind: 'research',
    description: 'Decomposes goals into DAG waves, assigns exclusive file scopes, and gates merges.',
  },
  researcher: {
    id: 'researcher',
    badge: 'LIBR',
    label: 'Repo Librarian',
    readOnly: true,
    taskKind: 'research',
    description: 'Maps hot symbols via PageRank, inspects callers, and collects grounded references.',
  },
  builder: {
    id: 'builder',
    badge: 'BUILD',
    label: 'Worker Builder',
    readOnly: false,
    taskKind: 'build',
    description: 'Implements modular changes within owned files using atomic edits/patches.',
  },
  reviewer: {
    id: 'reviewer',
    badge: 'REVW',
    label: 'Adversarial Reviewer',
    readOnly: true,
    taskKind: 'review',
    description: 'Audits diffs for races, security boundaries, duplicated logic, and edge cases.',
  },
  verifier: {
    id: 'verifier',
    badge: 'VERIF',
    label: 'Gate Verifier',
    readOnly: true,
    taskKind: 'verify',
    description: 'Executes lint, test, and build gates; triggers targeted repair on failure.',
  },
  documenter: {
    id: 'documenter',
    badge: 'DOCS',
    label: 'Docs Scribe',
    readOnly: false,
    taskKind: 'build',
    description: 'Syncs READMEs, reference docs, AGENTS.md, and changelogs with verified behavior.',
  },
};

const ORCHESTRATION_BLUEPRINTS = [
  {
    id: 'full-stack-team',
    label: 'Full-Stack Team',
    summary: 'Explore & Map -> Parallel Builders across zones -> Review & Docs -> Test Gate',
    keywords: ['feature', 'build', 'orchestrate', 'team', 'agent', 'workflow', 'ui', 'tui', 'gui', 'app'],
    steps: [
      { id: 'w1_map', title: 'Coordinate goal & rank PageRank hotspots', role: 'coordinator', weight: 1, deps: [] },
      { id: 'w1_refs', title: 'Inspect module contracts & existing tests', role: 'researcher', weight: 2, deps: [] },
      { id: 'w2_core', title: 'Implement primary runtime & module logic', role: 'builder', weight: 3, deps: ['w1_map', 'w1_refs'], zoneSlice: 0 },
      { id: 'w2_surface', title: 'Wire CLI / UI / surface integration', role: 'builder', weight: 2, deps: ['w1_map', 'w1_refs'], zoneSlice: 1 },
      { id: 'w3_review', title: 'Audit diffs for edge cases & collisions', role: 'reviewer', weight: 2, deps: ['w2_core', 'w2_surface'] },
      { id: 'w3_docs', title: 'Update documentation & usage guides', role: 'documenter', weight: 1, deps: ['w2_core', 'w2_surface'] },
      { id: 'w4_verify', title: 'Run full lint, tests & self-checks', role: 'verifier', weight: 2, deps: ['w3_review', 'w3_docs'], useBuildVerify: true },
    ],
  },
  {
    id: 'bug-hunter-swarm',
    label: 'Bug-Hunter Swarm',
    summary: 'Stack & Repro -> Parallel Root Trace -> Surgical Fix -> Regression Tests -> Verify',
    keywords: ['fix', 'bug', 'crash', 'broken', 'regression', 'race', 'error', 'debug', 'hang'],
    steps: [
      { id: 'w1_triage', title: 'Triage symptom & isolate failure signature', role: 'coordinator', weight: 1, deps: [] },
      { id: 'w1_repro', title: 'Locate callers & build minimal reproducer', role: 'researcher', weight: 2, deps: [] },
      { id: 'w2_fix', title: 'Apply minimal surgical fix in root module', role: 'builder', weight: 3, deps: ['w1_triage', 'w1_repro'], zoneSlice: 0 },
      { id: 'w2_test', title: 'Add regression test locking failure path', role: 'builder', weight: 2, deps: ['w1_repro'], zoneSlice: 1 },
      { id: 'w3_review', title: 'Verify fix safety & boundary checks', role: 'reviewer', weight: 1, deps: ['w2_fix', 'w2_test'] },
      { id: 'w4_verify', title: 'Execute targeted & full verification suite', role: 'verifier', weight: 2, deps: ['w3_review'], useBuildVerify: true },
    ],
  },
  {
    id: 'security-audit-team',
    label: 'Security Audit Team',
    summary: 'Attack Surface -> Parallel Secret & Boundary Audits -> Hardening -> Security Gate',
    keywords: ['security', 'audit', 'vuln', 'xss', 'ssrf', 'secret', 'auth', 'sandbox', 'harden'],
    steps: [
      { id: 'w1_surface', title: 'Enumerate trust boundaries & entrypoints', role: 'coordinator', weight: 1, deps: [] },
      { id: 'w2_secrets', title: 'Audit secrets, env handling & path validation', role: 'reviewer', weight: 2, deps: ['w1_surface'], zoneSlice: 0 },
      { id: 'w2_exec', title: 'Audit shell/network/SSRF/injection paths', role: 'reviewer', weight: 2, deps: ['w1_surface'], zoneSlice: 1 },
      { id: 'w3_harden', title: 'Apply fail-closed hardening fixes', role: 'builder', weight: 3, deps: ['w2_secrets', 'w2_exec'], zoneSlice: 0 },
      { id: 'w4_verify', title: 'Run security audit & test suite', role: 'verifier', weight: 2, deps: ['w3_harden'], useBuildVerify: true },
    ],
  },
  {
    id: 'overnight-prd-loop',
    label: 'Overnight PRD Loop',
    summary: 'Ralph-style PRD slice -> Research -> Implement -> Audit -> Automated Test & Checkpoint',
    keywords: ['prd', 'overnight', 'loop', 'autonomous', 'ralph', 'batch', 'milestone', 'roadmap'],
    steps: [
      { id: 'w1_prd', title: 'Select next pending PRD slice & file owners', role: 'coordinator', weight: 1, deps: [] },
      { id: 'w1_scan', title: 'Gather structural context & recent checkpoints', role: 'researcher', weight: 1, deps: [] },
      { id: 'w2_impl', title: 'Execute scoped implementation batch', role: 'builder', weight: 3, deps: ['w1_prd', 'w1_scan'], zoneSlice: 0 },
      { id: 'w3_qa', title: 'Cross-check acceptance criteria & edge cases', role: 'reviewer', weight: 2, deps: ['w2_impl'] },
      { id: 'w3_docs', title: 'Log progress & checkpoint ledger', role: 'documenter', weight: 1, deps: ['w2_impl'] },
      { id: 'w4_gate', title: 'Run test suite & gate next PRD wave', role: 'verifier', weight: 2, deps: ['w3_qa', 'w3_docs'], useBuildVerify: true },
    ],
  },
];

function inferVerifyCommand(buildSystems) {
  const list = Array.isArray(buildSystems) ? buildSystems : [];
  for (const sys of list) {
    if (sys && sys.type === 'npm' && Array.isArray(sys.scripts)) {
      if (sys.scripts.includes('lint') && sys.scripts.includes('test')) return 'npm run lint && npm test';
      if (sys.scripts.includes('test')) return 'npm test';
    }
    if (sys && sys.type === 'cmake') return 'ctest --test-dir build --output-on-failure';
    if (sys && sys.type === 'cargo') return 'cargo test';
    if (sys && sys.type === 'go') return 'go test ./...';
    if (sys && sys.type === 'python') return 'pytest';
  }
  return 'npm test';
}

function selectBlueprint(blueprintId, goalText) {
  const req = String(blueprintId || '').trim().toLowerCase();
  if (req && req !== 'auto') {
    const teamMatch = ORCHESTRATION_BLUEPRINTS.find((b) => b.id === req);
    if (teamMatch) return { source: 'hhr2-blueprint', blueprint: teamMatch };
    if (presetsModule && typeof presetsModule.findPreset === 'function') {
      const legacy = presetsModule.findPreset(req);
      if (legacy) {
        return {
          source: 'workflow-preset',
          blueprint: convertLegacyPreset(legacy),
        };
      }
    }
  }

  const goalLower = String(goalText || '').toLowerCase();
  let best = ORCHESTRATION_BLUEPRINTS[0];
  let bestScore = -1;
  for (const bp of ORCHESTRATION_BLUEPRINTS) {
    let score = 0;
    for (const kw of bp.keywords) {
      if (new RegExp(`\\b${kw}\\b`, 'i').test(goalLower)) score += kw === bp.id ? 3 : 2;
    }
    if (score > bestScore) {
      bestScore = score;
      best = bp;
    }
  }
  return { source: bestScore > 0 ? 'auto-matched' : 'default', blueprint: best };
}

function roleForKind(kind, toolHint) {
  const k = String(kind || '').toLowerCase();
  const h = String(toolHint || '').toLowerCase();
  if (k === 'verify' || h === 'run_command') return 'verifier';
  if (k === 'review') return 'reviewer';
  if (k === 'research' || /read|search|find|list|refs|inspect/.test(h)) return 'researcher';
  return 'builder';
}

function convertLegacyPreset(preset) {
  const rawSteps = Array.isArray(preset.steps) ? preset.steps : [];
  const steps = rawSteps.map((s, idx) => ({
    id: String(s.id || `step_${idx + 1}`),
    title: String(s.title || `Step ${idx + 1}`),
    role: roleForKind(s.kind, s.toolHint),
    weight: 1,
    deps: idx === 0 ? [] : [String(rawSteps[idx - 1].id || `step_${idx}`)],
    useBuildVerify: idx === rawSteps.length - 1,
  }));
  return {
    id: preset.id,
    label: preset.label,
    summary: preset.summary,
    keywords: preset.keywords || [],
    steps,
  };
}

function buildBlueprintTasks({ blueprint, goal, hotspotFiles = [], buildSystems = [] }) {
  const verifyCmd = inferVerifyCommand(buildSystems);
  const topFiles = hotspotFiles.slice(0, 6);

  return blueprint.steps.map((step) => {
    const role = ORCHESTRATOR_ROLES[step.role] || ORCHESTRATOR_ROLES.builder;
    let files = [];
    if (typeof step.zoneSlice === 'number' && topFiles.length) {
      files = topFiles.filter((_, idx) => idx % 2 === step.zoneSlice % 2).slice(0, 3);
      if (!files.length) files = [topFiles[step.zoneSlice % topFiles.length]];
    } else if (role.id === 'coordinator' || role.id === 'researcher') {
      files = topFiles.slice(0, 3);
    }

    const goalLine = goal ? `Goal: ${goal}\n` : '';
    const scopeLine = files.length ? `Owned scope: ${files.join(', ')}\n` : '';
    const instructions = `${goalLine}[Role: ${role.label}] ${role.description}\n${scopeLine}Task: ${step.title}`;

    return {
      id: step.id,
      title: step.title,
      role: role.id,
      roleBadge: role.badge,
      roleLabel: role.label,
      readOnly: Boolean(role.readOnly),
      kind: role.taskKind,
      weight: step.weight || 1,
      deps: Array.isArray(step.deps) ? step.deps.slice() : [],
      files,
      verify: step.useBuildVerify ? verifyCmd : null,
      instructions,
    };
  });
}

module.exports = {
  ORCHESTRATOR_ROLES,
  ORCHESTRATION_BLUEPRINTS,
  inferVerifyCommand,
  selectBlueprint,
  buildBlueprintTasks,
};
