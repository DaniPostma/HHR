'use strict';

const { execFile } = require('node:child_process');
const path = require('node:path');

const RISK_PATTERNS = [
  { id: 'dynamic-eval', weight: 25, re: /\b(?:eval|new\s+Function)\s*\(/, label: 'Dynamic code execution (eval / Function)' },
  { id: 'shell-exec', weight: 15, re: /\b(?:execSync|exec\s*\(|child_process)/, label: 'Shell / child_process execution added' },
  { id: 'destructive-fs', weight: 20, re: /\b(?:rmSync|unlinkSync|rmdirSync|rm\s+-rf)\b/, label: 'Destructive filesystem deletion call' },
  { id: 'test-skip', weight: 15, re: /\b(?:it|test|describe)\.(?:skip|only)\b/, label: 'Skipped or focused (.skip/.only) test' },
  { id: 'secret-literal', weight: 30, re: /(?:sk_live_|ghp_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]+PRIVATE KEY-----)/, label: 'Potential hardcoded secret / key material' },
  { id: 'todo-fixme', weight: 5, re: /\b(?:FIXME|XXX|HACK)\b/, label: 'Added FIXME/XXX/HACK marker' },
];

function getWorkingDiff(cwd, baseRef) {
  return new Promise((resolve) => {
    const args = baseRef ? ['diff', '--no-ext-diff', baseRef] : ['diff', 'HEAD', '--no-ext-diff'];
    execFile('git', args, { cwd, timeout: 4000, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        // Fallback when HEAD doesn't exist yet (fresh repo) -> plain git diff
        execFile('git', ['diff', '--no-ext-diff'], { cwd, timeout: 4000, maxBuffer: 2 * 1024 * 1024 }, (err2, out2) => {
          if (err2) resolve({ ok: false, error: (stderr || err.message || 'git diff failed').trim(), diff: '' });
          else resolve({ ok: true, diff: String(out2 || '') });
        });
        return;
      }
      resolve({ ok: true, diff: String(stdout || '') });
    });
  });
}

/**
 * Analyze a unified git diff string for blast radius, risk score (0-100), and review findings.
 * @param {string} diffText
 * @returns {object}
 */
function scoreUnifiedDiff(diffText) {
  const lines = String(diffText || '').split(/\r?\n/);
  let currentFile = '(unknown)';
  let added = 0;
  let deleted = 0;
  const files = new Map();
  const findings = [];

  for (const line of lines) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice(6).trim();
      if (!files.has(currentFile)) files.set(currentFile, { file: currentFile, added: 0, deleted: 0 });
      continue;
    }
    if (line.startsWith('+++ ') || line.startsWith('--- ') || line.startsWith('diff --git')) continue;

    if (line.startsWith('+')) {
      added += 1;
      const body = line.slice(1);
      const entry = files.get(currentFile) || { file: currentFile, added: 0, deleted: 0 };
      entry.added += 1;
      files.set(currentFile, entry);

      for (const pat of RISK_PATTERNS) {
        if (pat.re.test(body)) {
          findings.push({
            file: currentFile,
            rule: pat.id,
            weight: pat.weight,
            label: pat.label,
            snippet: body.trim().slice(0, 100),
          });
        }
      }
    } else if (line.startsWith('-')) {
      deleted += 1;
      const entry = files.get(currentFile) || { file: currentFile, added: 0, deleted: 0 };
      entry.deleted += 1;
      files.set(currentFile, entry);
    }
  }

  let score = 0;
  const fileCount = files.size;
  score += Math.min(25, fileCount * 3);
  score += Math.min(20, Math.floor((added + deleted) / 60));
  if (deleted > added * 2 && deleted > 50) score += 10;
  for (const f of findings) score += f.weight;
  score = Math.min(100, score);

  const level = score >= 65 ? 'HIGH' : score >= 30 ? 'MEDIUM' : 'LOW';
  return {
    ok: true,
    riskScore: score,
    riskLevel: level,
    filesTouched: fileCount,
    linesAdded: added,
    linesDeleted: deleted,
    files: [...files.values()].sort((a, b) => (b.added + b.deleted) - (a.added + a.deleted)),
    findings: findings.slice(0, 30),
  };
}

/**
 * Assess risk of current workspace git diff (or against baseRef).
 * @param {{cwd?: string, base?: string, diffText?: string}} [options]
 * @returns {Promise<object>}
 */
async function assessDiffRisk(options = {}) {
  if (typeof options.diffText === 'string') {
    return scoreUnifiedDiff(options.diffText);
  }
  const cwd = path.resolve(options.cwd || process.cwd());
  const raw = await getWorkingDiff(cwd, options.base);
  if (!raw.ok) return { ok: false, error: raw.error };
  return scoreUnifiedDiff(raw.diff);
}

/**
 * Format an assessDiffRisk() report.
 * @param {object} report
 * @returns {string}
 */
function formatDiffRiskReport(report) {
  if (!report.ok) return `Diff Risk Error: ${report.error}`;
  if (report.filesTouched === 0 && report.linesAdded === 0 && report.linesDeleted === 0) {
    return 'Diff Risk: LOW (0/100) — clean diff (no tracked changes).';
  }
  const lines = [
    `Diff Risk: ${report.riskLevel} (${report.riskScore}/100) — ${report.filesTouched} file(s), +${report.linesAdded}/-${report.linesDeleted}`,
  ];
  if (report.findings.length > 0) {
    lines.push('');
    lines.push(`Risk Flags (${report.findings.length}):`);
    for (const f of report.findings) {
      lines.push(`  • [${f.rule}] ${f.file}: ${f.label}`);
    }
  }
  if (report.files.length > 0) {
    lines.push('');
    lines.push('Largest File Deltas:');
    for (const fl of report.files.slice(0, 10)) {
      lines.push(`  • ${fl.file.padEnd(36)} +${fl.added}/-${fl.deleted}`);
    }
  }
  return lines.join('\n');
}

module.exports = {
  scoreUnifiedDiff,
  assessDiffRisk,
  formatDiffRiskReport,
};
