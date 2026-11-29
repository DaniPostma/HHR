'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next', '.venv', 'venv', '__pycache__']);
const SCAN_EXTS = new Set(['.js', '.cjs', '.mjs', '.jsx', '.ts', '.tsx', '.py', '.sh', '.json', '.yml', '.yaml', '.env']);

const SECURITY_RULES = [
  {
    id: 'hardcoded-private-key',
    severity: 'CRITICAL',
    weight: 35,
    re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/,
    advice: 'Remove private key blocks from source; load from a restricted runtime secret path.',
  },
  {
    id: 'hardcoded-provider-secret',
    severity: 'HIGH',
    weight: 28,
    re: /\b(?:sk_live_[0-9A-Za-z]{16,}|ghp_[0-9A-Za-z]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[0-9A-Za-z-]{16,})\b/,
    advice: 'Revoke and move API credential into an environment variable.',
  },
  {
    id: 'dynamic-code-exec',
    severity: 'HIGH',
    weight: 22,
    re: /\b(?:eval|new\s+Function)\s*\(/,
    advice: 'Replace eval/new Function with explicit parsing or static dispatch.',
  },
  {
    id: 'shell-interpolation',
    severity: 'HIGH',
    weight: 20,
    re: /\b(?:exec|execSync)\s*\(\s*`[^`]*\$\{/,
    advice: 'Use execFile/spawn with an argument array instead of template-interpolated shell strings.',
  },
  {
    id: 'prototype-pollution',
    severity: 'MEDIUM',
    weight: 14,
    re: /(?:\[["']__proto__["']\]|\.__proto__\b|constructor\.prototype)/,
    advice: 'Guard dynamic object key merges against __proto__, constructor, and prototype.',
  },
  {
    id: 'unsafe-dom-sink',
    severity: 'MEDIUM',
    weight: 14,
    re: /\b(?:innerHTML|outerHTML|dangerouslySetInnerHTML)\s*[=:]/,
    advice: 'Sanitize HTML or switch to textContent / safe DOM node creation.',
  },
  {
    id: 'insecure-tls',
    severity: 'HIGH',
    weight: 22,
    re: /NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0|rejectUnauthorized\s*:\s*false/,
    advice: 'Do not disable TLS certificate validation in production code.',
  },
  {
    id: 'world-writable-mode',
    severity: 'MEDIUM',
    weight: 12,
    re: /\b(?:chmodSync?\s*\([^,]+,\s*0o?777|chmod\s+777)\b/,
    advice: 'Restrict mode bits (e.g. 0o600 or 0o755) instead of world-writable 777.',
  },
];

/**
 * Calculate Shannon entropy (bits per char) for candidate secret detection without storing secrets.
 * @param {string} str
 * @returns {number}
 */
function shannonEntropy(str) {
  const s = String(str || '');
  if (!s.length) return 0;
  const counts = new Map();
  for (let i = 0; i < s.length; i += 1) {
    counts.set(s[i], (counts.get(s[i]) || 0) + 1);
  }
  let entropy = 0;
  for (const c of counts.values()) {
    const p = c / s.length;
    entropy -= p * Math.log2(p);
  }
  return Number(entropy.toFixed(3));
}

/**
 * Scan source text for static security vulnerabilities while masking any credential literals.
 * @param {string} relPath
 * @param {string} content
 * @returns {Array<object>}
 */
function scanTextForSecurityIssues(relPath, content) {
  const lines = String(content || '').split(/\r?\n/);
  const findings = [];

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) continue;

    for (const rule of SECURITY_RULES) {
      if (rule.re.test(trimmed)) {
        findings.push({
          file: relPath,
          line: i + 1,
          rule: rule.id,
          severity: rule.severity,
          weight: rule.weight,
          advice: rule.advice,
          // Never expose raw secrets in findings
          redactedPreview: trimmed.replace(/(?:sk_live_|ghp_|AKIA|xox[baprs]-)[A-Za-z0-9_-]{6,}/g, '<REDACTED_KEY>').slice(0, 100),
        });
      }
    }

    // Check high-entropy assignments on API/SECRET/TOKEN identifiers
    const assignM = /\b([A-Z_]*(?:SECRET|TOKEN|API_KEY|PRIVATE_KEY|PASSWORD)[A-Z0-9_]*)\s*[:=]\s*['"]([A-Za-z0-9+/=_-]{24,})['"]/.exec(trimmed);
    if (assignM) {
      const ent = shannonEntropy(assignM[2]);
      if (ent >= 3.8 && !/example|placeholder|dummy|changeme|your_/i.test(assignM[2])) {
        findings.push({
          file: relPath,
          line: i + 1,
          rule: 'high-entropy-secret-assignment',
          severity: 'HIGH',
          weight: 24,
          advice: `Move ${assignM[1]} (entropy=${ent}) out of source code into secure env config.`,
          redactedPreview: `${assignM[1]} = "*** (${assignM[2].length} chars, H=${ent})"`,
        });
      }
    }
  }
  return findings;
}

/**
 * Scan workspace directory or file for security issues.
 * @param {{cwd?: string, path?: string, maxFindings?: number}} [options]
 * @returns {object}
 */
function scanWorkspaceSecurity(options = {}) {
  const base = path.resolve(options.cwd || process.cwd());
  const target = options.path ? path.resolve(base, options.path) : base;
  const maxFindings = Math.min(Math.max(Number(options.maxFindings) || 50, 5), 200);

  const files = [];
  const queue = [target];
  while (queue.length > 0 && files.length < 700) {
    const cur = queue.shift();
    let entries;
    try {
      const st = fs.statSync(cur);
      if (st.isFile()) {
        files.push(cur);
        continue;
      }
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (SKIP_DIRS.has(e.name)) continue;
      const full = path.join(cur, e.name);
      if (e.isDirectory()) queue.push(full);
      else if (e.isFile() && (SCAN_EXTS.has(path.extname(e.name).toLowerCase()) || e.name.startsWith('.env'))) {
        files.push(full);
      }
    }
  }

  const findings = [];
  const counts = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
  let totalWeight = 0;

  for (const full of files) {
    const rel = path.relative(base, full).replace(/\\/g, '/') || path.basename(full);
    // Avoid self-matching security regex rules inside scanner & test fixtures when scanning whole repo
    if (rel.endsWith('security-scanner.js') || rel.endsWith('diff-risk.js')) continue;
    let raw;
    try {
      const st = fs.statSync(full);
      if (st.size > 512 * 1024) continue;
      raw = fs.readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    const hits = scanTextForSecurityIssues(rel, raw);
    for (const h of hits) {
      counts[h.severity] = (counts[h.severity] || 0) + 1;
      totalWeight += h.weight;
      findings.push(h);
    }
  }

  const sevRank = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
  findings.sort((a, b) => (sevRank[b.severity] || 0) - (sevRank[a.severity] || 0) || a.file.localeCompare(b.file));
  const riskScore = Math.min(100, totalWeight);

  return {
    ok: true,
    filesScanned: files.length,
    riskScore,
    counts,
    totalFindings: findings.length,
    findings: findings.slice(0, maxFindings),
  };
}

function formatSecurityReport(report) {
  if (!report || !report.ok) return 'Security Scanner failed.';
  const c = report.counts;
  const lines = [
    `Security Audit — risk=${report.riskScore}/100 · ${report.totalFindings} finding(s) across ${report.filesScanned} file(s) [CRITICAL=${c.CRITICAL}, HIGH=${c.HIGH}, MEDIUM=${c.MEDIUM}]`,
  ];
  if (report.findings.length === 0) {
    lines.push('  ✓ No high-risk security anti-patterns or exposed secrets detected.');
    return lines.join('\n');
  }
  lines.push('');
  for (const f of report.findings.slice(0, 25)) {
    lines.push(`  • [${f.severity}] ${f.file}:${f.line} (${f.rule}) — ${f.advice}`);
  }
  return lines.join('\n');
}

module.exports = {
  shannonEntropy,
  scanTextForSecurityIssues,
  scanWorkspaceSecurity,
  formatSecurityReport,
};
