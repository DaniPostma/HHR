#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');

const root = path.join(__dirname, '..');
const files = execSync('git ls-files', { cwd: root, encoding: 'utf8' })
  .split('\n')
  .map((s) => s.trim())
  .filter((s) => s && s !== 'manifest.json');

const hashes = {};
for (const rel of files) {
  const full = path.join(root, rel);
  if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) continue;
  const buf = fs.readFileSync(full);
  hashes[rel] = crypto.createHash('sha256').update(buf).digest('hex');
}

const manifest = {
  version: require(path.join(root, 'package.json')).version,
  generatedAt: new Date().toISOString(),
  files: hashes,
};

fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log(`Updated manifest.json (${Object.keys(hashes).length} files)`);
