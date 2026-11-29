'use strict';

// 12 structured workflow presets + goal-to-preset matcher + prompt compiler for HHR v3.2.0
// keep step IDs short & stable so checkpoint recovery + VM bytecode stays deterministic
const PRESETS = [
  {
    id: 'bugfix',
    aliases: ['fix', 'debug', 'repair'],
    label: 'Bugfix',
    category: 'Engineering',
    summary: 'Investigate -> Reproduce -> Fix -> Verify',
    estimatedRounds: 6,
    keywords: ['fix', 'bug', 'broken', 'crash', 'error', 'fail', 'glitch', 'spam', 'wrong', 'freeze', 'hang'],
    steps: [
      { id: 'investigate', title: 'Investigate symptom & locate call sites', toolHint: 'search_files', kind: 'research' },
      { id: 'diagnose', title: 'Inspect root cause & failure path', toolHint: 'read_file', kind: 'research' },
      { id: 'fix', title: 'Implement minimal surgical fix', toolHint: 'edit_file', kind: 'build' },
      { id: 'verify', title: 'Run tests, lint & regression check', toolHint: 'run_command', kind: 'verify' },
    ],
  },
  {
    id: 'feature',
    aliases: ['feat', 'build', 'implement', 'add'],
    label: 'Feature',
    category: 'Engineering',
    summary: 'Explore -> Design -> Implement -> Test -> Verify',
    estimatedRounds: 8,
    keywords: ['add', 'build', 'create', 'feature', 'implement', 'modal', 'overlay', 'support', 'new'],
    steps: [
      { id: 'explore', title: 'Explore codebase structure & conventions', toolHint: 'find_files', kind: 'research' },
      { id: 'design', title: 'Inspect target modules & contracts', toolHint: 'read_file', kind: 'research' },
      { id: 'implement', title: 'Implement feature cleanly across wired entrypoints', toolHint: 'edit_file', kind: 'build' },
      { id: 'tests', title: 'Add focused regression & unit coverage', toolHint: 'edit_file', kind: 'build' },
      { id: 'verify', title: 'Run full test suite, lint & CLI checks', toolHint: 'run_command', kind: 'verify' },
    ],
  },
  {
    id: 'refactor',
    aliases: ['split', 'modularize'],
    label: 'Refactor',
    category: 'Architecture',
    summary: 'Map usages -> Inspect -> Extract -> Verify',
    estimatedRounds: 7,
    keywords: ['refactor', 'cleanup', 'clean', 'split', 'extract', 'simplify', 'modular', 'decouple'],
    steps: [
      { id: 'map', title: 'Map all call sites & exported contracts', toolHint: 'symbol_refs', kind: 'research' },
      { id: 'inspect', title: 'Inspect edge-case guards & tests', toolHint: 'read_file', kind: 'research' },
      { id: 'refactor', title: 'Refactor into focused non-duplicated helpers', toolHint: 'edit_file', kind: 'build' },
      { id: 'verify', title: 'Verify zero regressions with tests & lint', toolHint: 'run_command', kind: 'verify' },
    ],
  },
  {
    id: 'review',
    aliases: ['audit', 'check', 'inspect'],
    label: 'Review',
    category: 'Quality',
    summary: 'Inspect diff -> Audit logic -> Run checks -> Report',
    estimatedRounds: 5,
    keywords: ['review', 'audit', 'diff', 'inspect', 'bugs', 'regressions'],
    steps: [
      { id: 'diff', title: 'Inspect git diff & modified files', toolHint: 'run_command', kind: 'research' },
      { id: 'audit', title: 'Audit changed paths for edge cases & races', toolHint: 'read_file', kind: 'review' },
      { id: 'checks', title: 'Run project lint & test suites', toolHint: 'run_command', kind: 'verify' },
      { id: 'report', title: 'Summarize concrete findings with file:line citations', toolHint: '', kind: 'review' },
    ],
  },
  {
    id: 'security-audit',
    aliases: ['sec', 'security', 'vuln', 'hardening'],
    label: 'Security Audit',
    category: 'Quality',
    summary: 'Scan secrets/env -> Inspect boundaries -> Verify -> Harden',
    estimatedRounds: 6,
    keywords: ['security', 'vuln', 'injection', 'xss', 'csrf', 'auth', 'secret', 'token', 'sandbox', 'escape'],
    steps: [
      { id: 'env_scan', title: 'Audit env usage, exposed secrets & dependencies', toolHint: 'inspect_env', kind: 'research' },
      { id: 'boundary', title: 'Inspect shell, path & network trust boundaries', toolHint: 'search_files', kind: 'review' },
      { id: 'harden', title: 'Patch unsafe inputs or leak vectors if requested', toolHint: 'edit_file', kind: 'build' },
      { id: 'verify', title: 'Verify security invariants & regression suite', toolHint: 'run_command', kind: 'verify' },
    ],
  },
  {
    id: 'perf-profile',
    aliases: ['perf', 'speed', 'optimize', 'lag'],
    label: 'Perf Profile',
    category: 'Performance',
    summary: 'Measure hotspots -> Trace allocs/I/O -> Optimize -> Benchmark',
    estimatedRounds: 6,
    keywords: ['perf', 'performance', 'slow', 'lag', 'fps', 'memory', 'optimize', 'fast', 'flicker', 'timeout'],
    steps: [
      { id: 'hotspots', title: 'Scan code complexity & heavy render/I/O loops', toolHint: 'analyze_complexity', kind: 'research' },
      { id: 'trace', title: 'Inspect critical path & cache/batch behavior', toolHint: 'read_file', kind: 'research' },
      { id: 'optimize', title: 'Eliminate redundant allocations or blocking sync I/O', toolHint: 'edit_file', kind: 'build' },
      { id: 'bench', title: 'Benchmark before/after & verify tests pass', toolHint: 'run_command', kind: 'verify' },
    ],
  },
  {
    id: 'migration',
    aliases: ['migrate', 'upgrade', 'port'],
    label: 'Migration',
    category: 'Architecture',
    summary: 'Inventory deps -> Map breaking diffs -> Port -> Verify',
    estimatedRounds: 9,
    keywords: ['migrate', 'migration', 'upgrade', 'port', 'bump', 'convert', 'rewrite'],
    steps: [
      { id: 'deps', title: 'Inventory dependency manifests & version targets', toolHint: 'inspect_deps', kind: 'research' },
      { id: 'xref', title: 'Trace every consumer of deprecated APIs', toolHint: 'symbol_refs', kind: 'research' },
      { id: 'port', title: 'Migrate modules cleanly preserving backward compatibility', toolHint: 'edit_file', kind: 'build' },
      { id: 'verify', title: 'Run full test matrix & smoke checks', toolHint: 'run_command', kind: 'verify' },
    ],
  },
  {
    id: 'test-hardening',
    aliases: ['test', 'tests', 'coverage', 'smoke'],
    label: 'Test Hardening',
    category: 'Quality',
    summary: 'Map gaps -> Write edge tests -> Run matrix -> Confirm clean',
    estimatedRounds: 6,
    keywords: ['test', 'tests', 'coverage', 'assert', 'spec', 'unit', 'integration', 'flaky'],
    steps: [
      { id: 'gaps', title: 'Identify untested modules & error paths', toolHint: 'find_files', kind: 'research' },
      { id: 'read_target', title: 'Inspect function contracts & edge cases', toolHint: 'read_file', kind: 'research' },
      { id: 'write_tests', title: 'Add deterministic unit & edge-case tests', toolHint: 'edit_file', kind: 'build' },
      { id: 'run_tests', title: 'Run full suite repeatedly to confirm zero flakiness', toolHint: 'run_command', kind: 'verify' },
    ],
  },
  {
    id: 'hotfix',
    aliases: ['urgent', 'patch', 'emergency'],
    label: 'Hotfix',
    category: 'Engineering',
    summary: 'Locate crash -> Minimal patch -> Smoke test',
    estimatedRounds: 4,
    keywords: ['hotfix', 'urgent', 'broken', 'outage', 'prod', 'syntaxerror', 'typeerror'],
    steps: [
      { id: 'locate', title: 'Locate exact failing line from stack trace or grep', toolHint: 'search_files', kind: 'research' },
      { id: 'patch', title: 'Apply minimal non-invasive fix', toolHint: 'edit_file', kind: 'build' },
      { id: 'smoke', title: 'Verify syntax, tests & CLI entrypoint immediately', toolHint: 'run_command', kind: 'verify' },
    ],
  },
  {
    id: 'release-prep',
    aliases: ['release', 'ship', 'publish'],
    label: 'Release Prep',
    category: 'Operations',
    summary: 'Lint/Audit -> Version/Manifest -> Smoke -> Summary',
    estimatedRounds: 5,
    keywords: ['release', 'ship', 'deploy', 'publish', 'changelog', 'version', 'tag'],
    steps: [
      { id: 'audit_deps', title: 'Check dependencies, ports & clean git status', toolHint: 'inspect_deps', kind: 'research' },
      { id: 'sync_ver', title: 'Update version strings, patchnotes & manifest hashes', toolHint: 'run_command', kind: 'build' },
      { id: 'verify_all', title: 'Run full lint, tests, smoke & CLI help check', toolHint: 'run_command', kind: 'verify' },
      { id: 'summary', title: 'Summarize release readiness & commit state', toolHint: '', kind: 'review' },
    ],
  },
  {
    id: 'docs-sync',
    aliases: ['docs', 'readme', 'guide'],
    label: 'Docs Sync',
    category: 'Quality',
    summary: 'Inspect code APIs -> Update docs -> Verify links/examples',
    estimatedRounds: 4,
    keywords: ['docs', 'doc', 'readme', 'markdown', 'comment', 'guide', 'help'],
    steps: [
      { id: 'inspect_api', title: 'Verify real exported flags, commands & signatures', toolHint: 'read_file', kind: 'research' },
      { id: 'edit_docs', title: 'Update documentation & examples accurately', toolHint: 'edit_file', kind: 'build' },
      { id: 'verify_docs', title: 'Confirm documented commands/paths exist on disk', toolHint: 'run_command', kind: 'verify' },
    ],
  },
  {
    id: 'cleanup',
    aliases: ['prune', 'deadcode', 'tidy'],
    label: 'Dead-Code Cleanup',
    category: 'Architecture',
    summary: 'Find orphans -> Verify zero refs -> Prune -> Verify tests',
    estimatedRounds: 5,
    keywords: ['dead', 'unused', 'orphan', 'stale', 'prune', 'remove', 'delete'],
    steps: [
      { id: 'xref_scan', title: 'Check cross-file references before deleting anything', toolHint: 'symbol_refs', kind: 'research' },
      { id: 'prune', title: 'Remove verified dead exports/files safely', toolHint: 'edit_file', kind: 'build' },
      { id: 'verify', title: 'Run lint & full test suite to prove zero breakage', toolHint: 'run_command', kind: 'verify' },
    ],
  },
];

function findPreset(name) {
  const key = String(name || '').trim().toLowerCase();
  if (!key) return null;
  return PRESETS.find((p) => p.id === key)
    || PRESETS.find((p) => Array.isArray(p.aliases) && p.aliases.includes(key))
    || null;
}

// scores user goal prose against preset keyword lists so `/workflow auto <goal>` picks the right playbook
function suggestPresetForGoal(goalText) {
  const s = String(goalText || '').toLowerCase();
  if (!s.trim()) return { preset: PRESETS[1], score: 0, reason: 'default feature playbook' };
  let best = PRESETS[1];
  let bestScore = -1;
  let matchedWords = [];

  for (let i = 0; i < PRESETS.length; i++) {
    const p = PRESETS[i];
    let score = 0;
    const hits = [];
    for (let k = 0; k < p.keywords.length; k++) {
      const kw = p.keywords[k];
      if (new RegExp(`\\b${kw}\\b`, 'i').test(s)) {
        score += kw === p.id ? 3 : 2;
        hits.push(kw);
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = p;
      matchedWords = hits;
    }
  }
  return {
    preset: best,
    score: Math.max(0, bestScore),
    matchedWords,
    reason: matchedWords.length ? `matched: ${matchedWords.join(', ')}` : 'default feature playbook',
  };
}

function buildWorkflowPlanFromPreset(presetName, goal) {
  const cleanName = String(presetName || '').trim().toLowerCase();
  let preset = null;
  let autoReason = '';
  if (cleanName === 'auto' || !cleanName) {
    const pick = suggestPresetForGoal(goal);
    preset = pick.preset;
    autoReason = pick.reason;
  } else {
    preset = findPreset(cleanName);
  }
  if (!preset) return null;

  const cleanGoal = String(goal || '').trim();
  const title = cleanGoal ? `${preset.label}: ${cleanGoal.slice(0, 56)}` : `${preset.label} workflow`;
  const steps = preset.steps.map((s) => ({
    id: s.id,
    title: s.title,
    toolHint: s.toolHint,
    kind: s.kind,
    status: 'pending',
  }));
  const stepLines = steps.map((s, idx) => `${idx + 1}. ${s.title}${s.toolHint ? ` (${s.toolHint})` : ''}`);
  const goalBlock = cleanGoal || `Perform a disciplined ${preset.label.toLowerCase()} pass on the current project.`;
  const prompt = [
    `Execute this ${preset.label} workflow step by step:`,
    ...stepLines,
    '',
    `Goal: ${goalBlock}`,
    'Complete each phase in order, verify concrete tool/test outputs before finishing, and report results concisely.',
  ].join('\n');

  return {
    preset: preset.id,
    label: preset.label,
    category: preset.category,
    title,
    summary: preset.summary,
    estimatedRounds: preset.estimatedRounds,
    autoReason,
    steps,
    prompt,
  };
}

function formatPresetCatalog() {
  const lines = ['Workflow presets (run `/workflow <preset> <goal>` or `/workflow auto <goal>`):', ''];
  for (let i = 0; i < PRESETS.length; i++) {
    const p = PRESETS[i];
    const aliases = p.aliases && p.aliases.length ? ` (${p.aliases.join(', ')})` : '';
    lines.push(`- ${p.id}${aliases} [${p.category} · ${p.steps.length} steps] — ${p.summary}`);
  }
  return lines.join('\n');
}

module.exports = {
  PRESETS,
  findPreset,
  suggestPresetForGoal,
  buildWorkflowPlanFromPreset,
  formatPresetCatalog,
};
