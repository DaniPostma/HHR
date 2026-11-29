'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SENSITIVE_KEY_RE = /(?:KEY|TOKEN|SECRET|PASS(?:WORD)?|AUTH|COOKIE|CREDENTIAL|PRIVATE|DSN|API|BEARER)/i;

const DEFAULT_TOOL_BINARIES = [
  'node',
  'npm',
  'git',
  'python3',
  'pip3',
  'rg',
  'gh',
  'docker',
];

/**
 * Mask a value while preserving only whether it is set and safe non-secret length hints.
 * Sensitive keys NEVER expose even a prefix/suffix of characters.
 * @param {string} key
 * @param {string} value
 * @returns {string}
 */
function maskEnvValue(key, value) {
  const val = String(value == null ? '' : value);
  if (!val) return '(empty)';
  if (SENSITIVE_KEY_RE.test(key) || val.length > 24) {
    return `*** (set, ${val.length} chars)`;
  }
  if (/^(?:true|false|0|1|development|production|test|info|debug|warn|error)$/i.test(val)) {
    return val;
  }
  return `*** (${val.length} chars)`;
}

/**
 * Parse a .env file into key names and masked summaries (raw secret values are discarded).
 * @param {string} raw
 * @returns {Array<{key: string, empty: boolean, masked: string}>}
 */
function parseEnvKeys(raw) {
  const entries = [];
  for (const line of String(raw || '').split(/\r?\n/)) {
    const clean = line.trim();
    if (!clean || clean.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(clean);
    if (!m) continue;
    const key = m[1];
    let val = m[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    entries.push({
      key,
      empty: val.length === 0,
      masked: maskEnvValue(key, val),
    });
  }
  return entries;
}

/**
 * Find process.env.<VAR> references in workspace source files.
 * @param {string} root
 * @returns {string[]}
 */
function findReferencedProcessEnvKeys(root) {
  const found = new Set();
  const skip = new Set(['node_modules', '.git', 'dist', 'build', 'coverage']);
  const queue = [root];
  let scanned = 0;

  while (queue.length > 0 && scanned < 400) {
    const dir = queue.shift();
    let items;
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const item of items) {
      if (skip.has(item.name)) continue;
      const full = path.join(dir, item.name);
      if (item.isDirectory()) {
        queue.push(full);
      } else if (item.isFile() && /\.(?:[cm]?js|jsx|tsx?|py)$/.test(item.name)) {
        scanned += 1;
        try {
          const text = fs.readFileSync(full, 'utf8');
          const re = /process\.env\.([A-Z][A-Z0-9_]{1,64})|os\.environ(?:\.get)?\s*[\[(]\s*['"]([A-Z][A-Z0-9_]{1,64})['"]/g;
          let m;
          while ((m = re.exec(text)) !== null) {
            found.add(m[1] || m[2]);
          }
        } catch {}
      }
    }
  }
  return [...found].sort();
}

/**
 * Probe whether a binary exists on PATH and optionally capture its --version first line.
 * @param {string} bin
 * @returns {{name: string, present: boolean, path: string, version: string}}
 */
function checkBinary(bin) {
  try {
    const resolved = execFileSync('which', [bin], {
      encoding: 'utf8',
      timeout: 1000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim().split(/\r?\n/)[0];
    let version = '';
    try {
      version = execFileSync(bin, ['--version'], {
        encoding: 'utf8',
        timeout: 1200,
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim().split(/\r?\n/)[0].slice(0, 80);
    } catch {}
    return { name: bin, present: Boolean(resolved), path: resolved, version };
  } catch {
    return { name: bin, present: false, path: '', version: '' };
  }
}

/**
 * Audit workspace .env* files, referenced env keys, runtime info, and toolchain binaries.
 * Never returns raw values of sensitive environment variables.
 * @param {{cwd?: string, binaries?: string[]}} [options]
 * @returns {object}
 */
function auditEnvAndToolchain(options = {}) {
  const root = path.resolve(options.cwd || process.cwd());
  const binariesList = Array.isArray(options.binaries) && options.binaries.length
    ? options.binaries
    : DEFAULT_TOOL_BINARIES;

  const envFiles = [];
  const allDefinedKeys = new Set(Object.keys(process.env));
  const exampleKeys = new Set();

  let topEntries = [];
  try {
    topEntries = fs.readdirSync(root);
  } catch {}

  for (const name of topEntries.filter((n) => n === '.env' || n.startsWith('.env.')).sort()) {
    const full = path.join(root, name);
    try {
      if (!fs.statSync(full).isFile()) continue;
      const parsed = parseEnvKeys(fs.readFileSync(full, 'utf8'));
      for (const entry of parsed) {
        if (name.includes('example') || name.includes('sample') || name.includes('template')) {
          exampleKeys.add(entry.key);
        } else if (!entry.empty) {
          allDefinedKeys.add(entry.key);
        }
      }
      envFiles.push({ file: name, keys: parsed });
    } catch {}
  }

  const referencedKeys = findReferencedProcessEnvKeys(root);
  const codeStatus = referencedKeys.map((key) => ({
    key,
    inProcessEnv: Object.prototype.hasOwnProperty.call(process.env, key) && String(process.env[key]).length > 0,
    inDotEnv: allDefinedKeys.has(key),
    inExample: exampleKeys.has(key),
    masked: Object.prototype.hasOwnProperty.call(process.env, key)
      ? maskEnvValue(key, process.env[key])
      : '(unset)',
  }));

  const missingFromExample = [...exampleKeys].filter((k) => !allDefinedKeys.has(k));
  const binaries = binariesList.map(checkBinary);

  return {
    ok: true,
    root,
    runtime: {
      node: process.version,
      platform: `${process.platform}/${process.arch}`,
      cwd: root,
      noNetwork: process.env.HHR_NO_NETWORK === '1',
    },
    envFiles,
    referencedKeys: codeStatus,
    missingFromExample,
    binaries,
  };
}

/**
 * Format an auditEnvAndToolchain() report.
 * @param {object} report
 * @returns {string}
 */
function formatEnvReport(report) {
  const lines = [
    `Env & Toolchain Doctor — Node ${report.runtime.node} (${report.runtime.platform})${report.runtime.noNetwork ? ' [HHR_NO_NETWORK=1]' : ''}`,
    '',
    'Toolchain:',
  ];
  for (const b of report.binaries) {
    lines.push(`  • ${b.name.padEnd(10)} ${b.present ? `✓ ${b.version || b.path}` : '✗ missing'}`);
  }
  lines.push('');
  lines.push(`.env Files (${report.envFiles.length}):`);
  if (report.envFiles.length === 0) {
    lines.push('  (none in workspace root)');
  } else {
    for (const ef of report.envFiles) {
      lines.push(`  • ${ef.file}: ${ef.keys.length} key(s)`);
      for (const k of ef.keys.slice(0, 15)) {
        lines.push(`      ${k.key} = ${k.masked}`);
      }
    }
  }
  if (report.missingFromExample.length > 0) {
    lines.push('');
    lines.push(`Missing keys listed in .env.example: ${report.missingFromExample.join(', ')}`);
  }
  if (report.referencedKeys.length > 0) {
    lines.push('');
    lines.push(`Env keys referenced in code (${report.referencedKeys.length}):`);
    for (const item of report.referencedKeys.slice(0, 25)) {
      lines.push(`  • ${item.key.padEnd(28)} ${item.masked}`);
    }
  }
  return lines.join('\n');
}

module.exports = {
  maskEnvValue,
  parseEnvKeys,
  findReferencedProcessEnvKeys,
  auditEnvAndToolchain,
  formatEnvReport,
};
