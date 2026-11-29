'use strict';

const fs = require('node:fs');
const path = require('node:path');

const PERMISSIVE = new Set(['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD', 'Unlicense', 'CC0-1.0', 'BlueOak-1.0.0']);
const COPYLEFT = new Set(['GPL-2.0', 'GPL-3.0', 'GPL-3.0-only', 'GPL-3.0-or-later', 'AGPL-3.0', 'AGPL-3.0-only', 'LGPL-2.1', 'LGPL-3.0']);

function readJsonSafe(filePath) {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return null; }
}

function normalizeLicense(pkg) {
  if (!pkg || typeof pkg !== 'object') return 'UNKNOWN';
  if (typeof pkg.license === 'string' && pkg.license.trim()) return pkg.license.trim();
  if (pkg.license && typeof pkg.license.type === 'string') return pkg.license.type.trim();
  if (Array.isArray(pkg.licenses) && pkg.licenses[0] && pkg.licenses[0].type) return String(pkg.licenses[0].type);
  return 'UNLICENSED';
}

function auditLicenses(options = {}) {
  const root = path.resolve(options.cwd || process.cwd());
  const rootPkg = readJsonSafe(path.join(root, 'package.json'));
  const nodeModules = path.join(root, 'node_modules');
  const packages = [];
  const counts = {};

  if (rootPkg) {
    const lic = normalizeLicense(rootPkg);
    packages.push({ name: rootPkg.name || path.basename(root), version: rootPkg.version || '0.0.0', license: lic, root: true });
    counts[lic] = (counts[lic] || 0) + 1;
  }

  if (fs.existsSync(nodeModules)) {
    const inspectPkgDir = (dir) => {
      const pkg = readJsonSafe(path.join(dir, 'package.json'));
      if (!pkg || !pkg.name) return;
      const lic = normalizeLicense(pkg);
      counts[lic] = (counts[lic] || 0) + 1;
      packages.push({
        name: pkg.name,
        version: pkg.version || '0.0.0',
        license: lic,
        category: PERMISSIVE.has(lic) ? 'permissive' : COPYLEFT.has(lic) ? 'copyleft' : 'review',
      });
    };
    let entries = [];
    try { entries = fs.readdirSync(nodeModules, { withFileTypes: true }); } catch {}
    for (const ent of entries) {
      if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
      if (ent.name.startsWith('@')) {
        let scoped = [];
        try { scoped = fs.readdirSync(path.join(nodeModules, ent.name), { withFileTypes: true }); } catch {}
        for (const s of scoped) if (s.isDirectory()) inspectPkgDir(path.join(nodeModules, ent.name, s.name));
      } else {
        inspectPkgDir(path.join(nodeModules, ent.name));
      }
    }
  }

  const flagged = packages.filter((p) => !p.root && p.category !== 'permissive');
  return { ok: true, root, totalPackages: packages.length, counts, flagged, packages: packages.slice(0, 120) };
}

function formatLicenseReport(report) {
  const r = report || {};
  const lines = [
    `License Audit — ${r.root || '.'}`,
    `Scanned ${r.totalPackages || 0} package(s): ` + Object.entries(r.counts || {}).map(([k, v]) => `${k}=${v}`).join(', '),
  ];
  if (r.flagged && r.flagged.length) {
    lines.push('', `Non-permissive / Review (${r.flagged.length}):`);
    for (const p of r.flagged.slice(0, 20)) lines.push(`  • ${p.name}@${p.version} [${p.license}]`);
  } else {
    lines.push('All inspected dependencies use standard permissive licenses.');
  }
  return lines.join('\n');
}

module.exports = { auditLicenses, formatLicenseReport };
