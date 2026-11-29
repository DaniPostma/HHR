'use strict';

const DEVTOOLS_CATALOG = [
  { id: 'ports', module: './port-inspector', description: 'Inspect local listening TCP sockets & ports' },
  { id: 'deps', module: './dep-audit', description: 'Audit dependency manifests, circular & undeclared imports' },
  { id: 'security', module: './security-scanner', description: 'Scan source for secrets, high-entropy strings & sinks' },
  { id: 'diff-risk', module: './diff-risk', description: 'Score blast radius on uncommitted git changes' },
  { id: 'complexity', module: './complexity-radar', description: 'Cyclomatic complexity & function length hotspots' },
  { id: 'smells', module: './code-smells', description: 'Maintainability & anti-pattern scanner' },
  { id: 'ast', module: './ast-queries', description: 'Function unit extraction & module call-graph hubs' },
  { id: 'xref', module: './symbol-xref', description: 'Cross-file symbol reference finder' },
  { id: 'todos', module: './todo-tracker', description: 'Workspace TODO / FIXME / HACK annotation tracker' },
  { id: 'budget', module: './bundle-budget', description: 'Directory/extension size & large-file budget analyzer' },
  { id: 'licenses', module: './license-audit', description: 'Package & dependency SPDX license auditor' },
  { id: 'dead-exports', module: './dead-exports', description: 'Externally unreferenced module.exports detector' },
];

function listDevtools() {
  return DEVTOOLS_CATALOG.map((d) => ({ ...d }));
}

function loadDevtool(id) {
  const entry = DEVTOOLS_CATALOG.find((d) => d.id === id);
  if (!entry) return null;
  try { return require(entry.module); } catch { return null; }
}

module.exports = { DEVTOOLS_CATALOG, listDevtools, loadDevtool };
