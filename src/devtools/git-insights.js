'use strict';

const { execFile } = require('node:child_process');
const path = require('node:path');

function runGit(args, cwd, timeoutMs = 4000) {
  return new Promise((resolve) => {
    execFile(
      'git',
      args,
      { cwd: cwd || process.cwd(), timeout: timeoutMs, maxBuffer: 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          resolve({ ok: false, error: (stderr || err.message || 'git failed').trim(), stdout: '' });
          return;
        }
        resolve({ ok: true, stdout: String(stdout || '') });
      },
    );
  });
}

/**
 * Parse git log `--numstat` + commit separator lines into churn & contributor stats.
 * @param {string} raw
 * @returns {{commits: number, contributors: Array<object>, hotFiles: Array<object>, recentCommits: Array<object>}}
 */
function parseGitLogStats(raw) {
  const contributors = new Map();
  const files = new Map();
  const recentCommits = [];
  let current = null;
  let commitCount = 0;

  for (const line of String(raw || '').split(/\r?\n/)) {
    if (line.startsWith('@@COMMIT@@')) {
      const parts = line.slice('@@COMMIT@@'.length).split('\t');
      const [hash = '', author = 'unknown', date = '', subject = ''] = parts;
      commitCount += 1;
      current = { hash: hash.slice(0, 8), author, date, subject, filesChanged: 0, insertions: 0, deletions: 0 };
      if (recentCommits.length < 15) recentCommits.push(current);

      const authEntry = contributors.get(author) || { author, commits: 0, insertions: 0, deletions: 0 };
      authEntry.commits += 1;
      contributors.set(author, authEntry);
      continue;
    }

    const statMatch = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line);
    if (statMatch && current) {
      const add = statMatch[1] === '-' ? 0 : Number(statMatch[1]);
      const del = statMatch[2] === '-' ? 0 : Number(statMatch[2]);
      const file = statMatch[3];
      current.filesChanged += 1;
      current.insertions += add;
      current.deletions += del;

      const auth = contributors.get(current.author);
      if (auth) {
        auth.insertions += add;
        auth.deletions += del;
      }

      const prev = files.get(file) || { file, commits: 0, churn: 0, insertions: 0, deletions: 0 };
      prev.commits += 1;
      prev.insertions += add;
      prev.deletions += del;
      prev.churn += add + del;
      files.set(file, prev);
    }
  }

  const hotFiles = [...files.values()].sort((a, b) => b.commits - a.commits || b.churn - a.churn);
  const authorList = [...contributors.values()].sort((a, b) => b.commits - a.commits || b.insertions - a.insertions);
  return { commits: commitCount, contributors: authorList, hotFiles, recentCommits };
}

/**
 * Collect git commit velocity, file churn hotspots, authors, and worktree status.
 * @param {{cwd?: string, maxCommits?: number, sinceDays?: number}} [options]
 * @returns {Promise<object>}
 */
async function analyzeGitInsights(options = {}) {
  const cwd = path.resolve(options.cwd || process.cwd());
  const maxCommits = Math.min(Math.max(Number(options.maxCommits) || 80, 5), 500);
  const args = [
    'log',
    `-n`,
    String(maxCommits),
    '--numstat',
    '--date=short',
    '--pretty=format:@@COMMIT@@%H%x09%an%x09%ad%x09%s',
  ];
  if (Number(options.sinceDays) > 0) {
    args.push(`--since=${Math.floor(Number(options.sinceDays))} days ago`);
  }

  const [logRes, branchRes, statusRes] = await Promise.all([
    runGit(args, cwd),
    runGit(['rev-parse', '--abbrev-ref', 'HEAD'], cwd),
    runGit(['status', '--porcelain'], cwd),
  ]);

  if (!logRes.ok) {
    return { ok: false, cwd, error: logRes.error || 'Not a git repository' };
  }

  const parsed = parseGitLogStats(logRes.stdout);
  const dirtyLines = statusRes.ok
    ? statusRes.stdout.split(/\r?\n/).filter((l) => l.trim().length > 0)
    : [];

  return {
    ok: true,
    cwd,
    branch: branchRes.ok ? branchRes.stdout.trim() : 'detached',
    dirtyCount: dirtyLines.length,
    commitsAnalyzed: parsed.commits,
    contributors: parsed.contributors.slice(0, 12),
    hotFiles: parsed.hotFiles.slice(0, 20),
    recentCommits: parsed.recentCommits.slice(0, 10),
  };
}

/**
 * Format an analyzeGitInsights() report into concise readable text.
 * @param {object} report
 * @returns {string}
 */
function formatGitInsightsReport(report) {
  if (!report.ok) return `Git Insights Error: ${report.error}`;
  const lines = [
    `Git Insights — branch \`${report.branch}\` · ${report.commitsAnalyzed} commit(s) analyzed · ${report.dirtyCount} uncommitted path(s)`,
  ];
  if (report.hotFiles.length > 0) {
    lines.push('');
    lines.push('High-Churn Files:');
    for (const f of report.hotFiles.slice(0, 12)) {
      lines.push(`  • ${f.file.padEnd(36)} ${String(f.commits).padStart(3)} commits  (+${f.insertions}/-${f.deletions})`);
    }
  }
  if (report.contributors.length > 0) {
    lines.push('');
    lines.push('Contributors:');
    for (const c of report.contributors.slice(0, 8)) {
      lines.push(`  • ${c.author.padEnd(22)} ${c.commits} commits (+${c.insertions}/-${c.deletions})`);
    }
  }
  if (report.recentCommits.length > 0) {
    lines.push('');
    lines.push('Recent Commits:');
    for (const rc of report.recentCommits.slice(0, 8)) {
      lines.push(`  • ${rc.hash} ${rc.date}  ${rc.subject}`);
    }
  }
  return lines.join('\n');
}

module.exports = {
  parseGitLogStats,
  analyzeGitInsights,
  formatGitInsightsReport,
};
