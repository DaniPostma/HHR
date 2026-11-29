'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function runGitSync(args, cwd) {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

/**
 * Evaluate workspace release readiness (version parity, manifest match, worktree state, tests)
 * and generate structured changelog entries from recent commits.
 * @param {{cwd?: string, targetVersion?: string}} [options]
 * @returns {object}
 */
function checkReleaseReadiness(options = {}) {
  const cwd = path.resolve(options.cwd || process.cwd());
  const checks = [];

  let pkg = null;
  const pkgPath = path.join(cwd, 'package.json');
  try {
    pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    checks.push({ id: 'package.json', ok: Boolean(pkg.version), detail: `${pkg.name}@${pkg.version}` });
  } catch (err) {
    checks.push({ id: 'package.json', ok: false, detail: `Unreadable: ${err.message}` });
  }

  const pkgVer = (pkg && pkg.version) || '0.0.0';
  const expectedVer = options.targetVersion ? String(options.targetVersion).trim() : pkgVer;
  if (pkg && options.targetVersion) {
    checks.push({
      id: 'version-target',
      ok: pkg.version === expectedVer,
      detail: pkg.version === expectedVer ? `Matches ${expectedVer}` : `package.json=${pkg.version} vs expected=${expectedVer}`,
    });
  }

  const manPath = path.join(cwd, 'manifest.json');
  if (fs.existsSync(manPath)) {
    try {
      const man = JSON.parse(fs.readFileSync(manPath, 'utf8'));
      const trackedCount = man.files && typeof man.files === 'object' ? Object.keys(man.files).length : 0;
      const verMatch = man.version === pkgVer;
      checks.push({
        id: 'manifest.json',
        ok: verMatch && trackedCount > 0,
        detail: `version=${man.version} (${verMatch ? 'matches' : 'mismatch'}), ${trackedCount} hashed files`,
      });
    } catch (err) {
      checks.push({ id: 'manifest.json', ok: false, detail: err.message });
    }
  } else {
    checks.push({ id: 'manifest.json', ok: false, detail: 'manifest.json missing' });
  }

  const dirty = runGitSync(['status', '--porcelain'], cwd);
  const dirtyLines = dirty ? dirty.split(/\r?\n/).filter(Boolean) : [];
  checks.push({
    id: 'git-clean',
    ok: dirtyLines.length === 0,
    detail: dirtyLines.length === 0 ? 'Clean working tree' : `${dirtyLines.length} uncommitted file(s)`,
  });

  const lastTag = runGitSync(['describe', '--tags', '--abbrev=0'], cwd);
  const range = lastTag ? `${lastTag}..HEAD` : '-n 15';
  const logArgs = lastTag
    ? ['log', range, '--oneline']
    : ['log', '-n', '15', '--oneline'];
  const rawLog = runGitSync(logArgs, cwd);
  const commits = rawLog ? rawLog.split(/\r?\n/).filter(Boolean) : [];

  const testEntryExists = fs.existsSync(path.join(cwd, 'tests', 'run-tests.js'));
  checks.push({
    id: 'tests-present',
    ok: testEntryExists,
    detail: testEntryExists ? 'tests/run-tests.js present' : 'Missing test suite entry',
  });

  const passedCount = checks.filter((c) => c.ok).length;
  return {
    ok: passedCount === checks.length,
    version: expectedVer,
    lastTag: lastTag || '(none)',
    passedCount,
    totalChecks: checks.length,
    checks,
    commits: commits.slice(0, 20),
    changelogMarkdown: buildChangelogMarkdown(expectedVer, lastTag, commits),
  };
}

function buildChangelogMarkdown(version, sinceTag, commits) {
  const lines = [
    `## Release v${version}${sinceTag ? ` (since ${sinceTag})` : ''}`,
    '',
  ];
  if (!commits || commits.length === 0) {
    lines.push('- Maintenance & release verification.');
  } else {
    for (const c of commits.slice(0, 20)) lines.push(`- ${c}`);
  }
  return lines.join('\n');
}

function formatReleaseReport(rep) {
  const lines = [
    `Release Readiness v${rep.version} — ${rep.passedCount}/${rep.totalChecks} checks passed (${rep.ok ? 'READY' : 'ATTENTION NEEDED'})`,
    '',
  ];
  for (const c of rep.checks) {
    lines.push(`  ${c.ok ? '✓' : '✗'} ${c.id.padEnd(16)} ${c.detail}`);
  }
  if (rep.commits && rep.commits.length > 0) {
    lines.push('');
    lines.push(rep.changelogMarkdown);
  }
  return lines.join('\n');
}

module.exports = {
  checkReleaseReadiness,
  buildChangelogMarkdown,
  formatReleaseReport,
};
