'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  'dist',
  'build',
  'coverage',
  '.venv',
  'venv',
  '__pycache__',
  'target',
]);

const JS_EXTENSIONS = ['.js', '.cjs', '.mjs', '.jsx', '.ts', '.tsx', '.json'];

/**
 * Collect source files recursively while skipping vendor/build directories.
 * @param {string} rootDir
 * @param {{maxFiles?: number}} [opts]
 * @returns {string[]}
 */
function walkSourceFiles(rootDir, opts = {}) {
  const maxFiles = opts.maxFiles || 800;
  const results = [];
  const queue = [rootDir];

  while (queue.length > 0 && results.length < maxFiles) {
    const current = queue.shift();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (results.length >= maxFiles) break;
      if (entry.name.startsWith('.git') || SKIP_DIRS.has(entry.name)) continue;
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        queue.push(fullPath);
      } else if (entry.isFile() && /\.(?:[cm]?js|jsx|tsx?)$/i.test(entry.name)) {
        results.push(fullPath);
      }
    }
  }
  return results;
}

/**
 * Extract relative JS/TS import specifiers from a source file.
 * @param {string} code
 * @returns {string[]}
 */
function extractRelativeImports(code) {
  const specs = new Set();
  const patterns = [
    /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bimport\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    /\bexport\s+[^'"]*?\s+from\s+['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(code)) !== null) {
      const spec = m[1];
      if (spec.startsWith('./') || spec.startsWith('../')) {
        specs.add(spec);
      }
    }
  }
  return [...specs];
}

/**
 * Extract bare package names referenced via require()/import in JS files.
 * @param {string} code
 * @returns {string[]}
 */
function extractPackageImports(code) {
  const pkgs = new Set();
  const re = /(?:require\s*\(\s*|\bfrom\s+|\bimport\s+)['"]([^'"./][^'"]*)['"]/g;
  let m;
  while ((m = re.exec(code)) !== null) {
    const raw = m[1];
    if (raw.startsWith('node:')) continue;
    const pkgName = raw.startsWith('@')
      ? raw.split('/').slice(0, 2).join('/')
      : raw.split('/')[0];
    pkgs.add(pkgName);
  }
  return [...pkgs];
}

/**
 * Resolve a relative specifier from fromFile to an existing file on disk.
 * @param {string} fromFile
 * @param {string} spec
 * @returns {string|null}
 */
function resolveLocalModule(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec);
  const candidates = [base];
  for (const ext of JS_EXTENSIONS) candidates.push(base + ext);
  for (const ext of JS_EXTENSIONS) candidates.push(path.join(base, `index${ext}`));
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {}
  }
  return null;
}

/**
 * Detect strongly-connected cycles (Tarjan/DFS) in a directed module adjacency graph.
 * @param {Map<string, string[]>} graph
 * @returns {string[][]}
 */
function detectCycles(graph) {
  const cycles = [];
  const state = new Map(); // 0=unvisited, 1=visiting, 2=done
  const stack = [];
  const seenSig = new Set();

  function dfs(node) {
    state.set(node, 1);
    stack.push(node);
    const neighbors = graph.get(node) || [];
    for (const next of neighbors) {
      const st = state.get(next) || 0;
      if (st === 1) {
        const idx = stack.indexOf(next);
        if (idx !== -1) {
          const cycle = stack.slice(idx).concat(next);
          const sig = cycle.slice(0, -1).slice().sort().join('|');
          if (!seenSig.has(sig)) {
            seenSig.add(sig);
            cycles.push(cycle);
          }
        }
      } else if (st === 0 && graph.has(next)) {
        dfs(next);
      }
    }
    stack.pop();
    state.set(node, 2);
  }

  for (const node of graph.keys()) {
    if ((state.get(node) || 0) === 0) dfs(node);
    if (cycles.length >= 25) break;
  }
  return cycles;
}

/**
 * Parse Python requirements.txt lines.
 * @param {string} raw
 * @returns {Array<{name: string, spec: string}>}
 */
function parseRequirementsTxt(raw) {
  const deps = [];
  for (const line of String(raw || '').split(/\r?\n/)) {
    const clean = line.replace(/#.*$/, '').trim();
    if (!clean || clean.startsWith('-')) continue;
    const match = /^([A-Za-z0-9_.\-]+)(.*)$/.exec(clean);
    if (match) deps.push({ name: match[1], spec: match[2].trim() || '*' });
  }
  return deps;
}

/**
 * Audit manifests (Node, Python, Rust, Go) and internal JS/TS import graph.
 * @param {{cwd?: string, checkGraph?: boolean}} [options]
 * @returns {object}
 */
function auditWorkspaceDeps(options = {}) {
  const root = path.resolve(options.cwd || process.cwd());
  const checkGraph = options.checkGraph !== false;

  const manifests = [];
  const warnings = [];
  const declaredNodeDeps = new Set();

  // Node package.json + lockfile
  const pkgPath = path.join(root, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const deps = Object.entries(pkg.dependencies || {});
      const devDeps = Object.entries(pkg.devDependencies || {});
      for (const [name] of [...deps, ...devDeps]) declaredNodeDeps.add(name);
      const hasLock = fs.existsSync(path.join(root, 'package-lock.json'))
        || fs.existsSync(path.join(root, 'yarn.lock'))
        || fs.existsSync(path.join(root, 'pnpm-lock.yaml'));
      manifests.push({
        ecosystem: 'node',
        file: 'package.json',
        name: pkg.name || path.basename(root),
        version: pkg.version || '0.0.0',
        dependencies: deps.map(([name, spec]) => ({ name, spec })),
        devDependencies: devDeps.map(([name, spec]) => ({ name, spec })),
        lockfilePresent: hasLock,
      });
      if ((deps.length + devDeps.length) > 0 && !hasLock) {
        warnings.push('package.json defines dependencies but no lockfile was found');
      }
      if (!pkg.engines || !pkg.engines.node) {
        warnings.push('package.json has no engines.node field');
      }
    } catch (err) {
      warnings.push(`Failed to parse package.json: ${err.message}`);
    }
  }

  // Python requirements.txt / pyproject.toml
  const reqPath = path.join(root, 'requirements.txt');
  if (fs.existsSync(reqPath)) {
    try {
      const deps = parseRequirementsTxt(fs.readFileSync(reqPath, 'utf8'));
      manifests.push({ ecosystem: 'python', file: 'requirements.txt', dependencies: deps });
    } catch (err) {
      warnings.push(`Failed to read requirements.txt: ${err.message}`);
    }
  }
  const pyprojectPath = path.join(root, 'pyproject.toml');
  if (fs.existsSync(pyprojectPath)) {
    manifests.push({ ecosystem: 'python', file: 'pyproject.toml', dependencies: [] });
  }
  if (fs.existsSync(path.join(root, 'Cargo.toml'))) {
    manifests.push({ ecosystem: 'rust', file: 'Cargo.toml', dependencies: [] });
  }
  if (fs.existsSync(path.join(root, 'go.mod'))) {
    manifests.push({ ecosystem: 'go', file: 'go.mod', dependencies: [] });
  }

  const graphReport = {
    filesScanned: 0,
    internalEdges: 0,
    missingImports: [],
    circularDependencies: [],
    undeclaredPackages: [],
  };

  if (checkGraph) {
    const files = walkSourceFiles(root);
    graphReport.filesScanned = files.length;
    const adj = new Map();
    const builtins = new Set(require('node:module').builtinModules);

    for (const file of files) {
      const relFrom = path.relative(root, file).replace(/\\/g, '/');
      let code;
      try {
        code = fs.readFileSync(file, 'utf8');
      } catch {
        continue;
      }

      const relSpecs = extractRelativeImports(code);
      const targets = [];
      for (const spec of relSpecs) {
        const resolved = resolveLocalModule(file, spec);
        if (!resolved) {
          graphReport.missingImports.push({ file: relFrom, specifier: spec });
        } else {
          const relTo = path.relative(root, resolved).replace(/\\/g, '/');
          targets.push(relTo);
          graphReport.internalEdges += 1;
        }
      }
      adj.set(relFrom, targets);

      if (declaredNodeDeps.size > 0) {
        for (const pkgName of extractPackageImports(code)) {
          if (builtins.has(pkgName) || declaredNodeDeps.has(pkgName)) continue;
          graphReport.undeclaredPackages.push({ file: relFrom, package: pkgName });
        }
      }
    }

    graphReport.circularDependencies = detectCycles(adj);
    if (graphReport.missingImports.length > 0) {
      warnings.push(`${graphReport.missingImports.length} unresolved relative import(s)`);
    }
    if (graphReport.circularDependencies.length > 0) {
      warnings.push(`${graphReport.circularDependencies.length} circular module dependency cycle(s)`);
    }
  }

  return {
    ok: true,
    root,
    manifests,
    graph: graphReport,
    warnings,
  };
}

/**
 * Format an auditWorkspaceDeps() report.
 * @param {object} report
 * @returns {string}
 */
function formatDepsReport(report) {
  const lines = [`Dependency & Graph Audit — ${report.root}`];
  if (report.manifests.length === 0) {
    lines.push('  No package manifests detected.');
  } else {
    for (const m of report.manifests) {
      if (m.ecosystem === 'node') {
        lines.push(`  • ${m.file} (${m.name}@${m.version}): ${m.dependencies.length} deps, ${m.devDependencies.length} devDeps, lockfile=${m.lockfilePresent ? 'yes' : 'no'}`);
      } else {
        lines.push(`  • ${m.file} (${m.ecosystem}): ${m.dependencies.length} listed deps`);
      }
    }
  }

  const g = report.graph;
  lines.push('');
  lines.push(`Module Graph: ${g.filesScanned} file(s), ${g.internalEdges} internal edge(s)`);
  if (g.missingImports.length > 0) {
    lines.push(`  Missing relative imports (${g.missingImports.length}):`);
    for (const item of g.missingImports.slice(0, 15)) {
      lines.push(`    - ${item.file} -> ${item.specifier}`);
    }
  }
  if (g.circularDependencies.length > 0) {
    lines.push(`  Circular dependencies (${g.circularDependencies.length}):`);
    for (const cycle of g.circularDependencies.slice(0, 10)) {
      lines.push(`    - ${cycle.join(' -> ')}`);
    }
  }
  if (g.undeclaredPackages.length > 0) {
    lines.push(`  Undeclared external imports (${g.undeclaredPackages.length}):`);
    for (const u of g.undeclaredPackages.slice(0, 12)) {
      lines.push(`    - ${u.file}: ${u.package}`);
    }
  }
  if (report.warnings.length > 0) {
    lines.push('');
    lines.push('Warnings:');
    for (const w of report.warnings) lines.push(`  ! ${w}`);
  }
  return lines.join('\n');
}

module.exports = {
  walkSourceFiles,
  extractRelativeImports,
  extractPackageImports,
  detectCycles,
  auditWorkspaceDeps,
  formatDepsReport,
};
