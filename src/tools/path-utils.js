'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function resolvePath(target, base = process.cwd()) {
  let raw = String(target || '.');
  if (!path.isAbsolute(raw)) {
    const baseName = path.basename(path.resolve(base));
    const trimmed = raw.replace(/^\.[\\/]+/, '').replace(/[\\/]+$/, '');
    if (
      baseName
      && (trimmed === baseName || trimmed.startsWith(`${baseName}/`) || trimmed.startsWith(`${baseName}\\`))
      && !fs.existsSync(path.join(base, baseName))
    ) {
      raw = trimmed === baseName ? '.' : trimmed.slice(baseName.length + 1);
    }
  }
  const absolute = path.resolve(base, raw);
  let cursor = absolute;
  const tail = [];
  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    tail.unshift(path.basename(cursor));
    cursor = parent;
  }
  const realAncestor = fs.realpathSync(cursor);
  return path.join(realAncestor, ...tail);
}

function statFingerprint(stat) {
  return [stat.dev, stat.ino, stat.mode, stat.size, stat.mtimeNs || stat.mtimeMs, stat.ctimeNs || stat.ctimeMs].join(':');
}

function directoryIdentity(stat) {
  return `${stat.dev}:${stat.ino}:${stat.mode}`;
}

async function fileFingerprint(target) {
  const before = fs.statSync(target, { bigint: true });
  if (!before.isFile()) throw new Error(`Not a file: ${target}`);
  const hash = crypto.createHash('sha256');
  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(target);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.once('error', reject);
    stream.once('end', resolve);
  });
  const after = fs.statSync(target, { bigint: true });
  if (statFingerprint(before) !== statFingerprint(after)) throw new Error(`File changed while preparing approval: ${target}`);
  return `${statFingerprint(after)}:${hash.digest('hex')}`;
}

function readTextFile(target) {
  const buffer = fs.readFileSync(target);
  if (buffer.includes(0)) throw new Error(`Cannot process a binary file as UTF-8 text: ${target}`);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch (_) {
    throw new Error(`File is not valid UTF-8 text: ${target}`);
  }
}

module.exports = {
  resolvePath,
  statFingerprint,
  directoryIdentity,
  fileFingerprint,
  readTextFile,
};
