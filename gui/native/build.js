#!/usr/bin/env node
'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const nativeDir = __dirname;
const outNode = path.join(nativeDir, 'hhr_native_gui.node');

function listCppSources() {
  return fs
    .readdirSync(nativeDir)
    .filter((f) => f.endsWith('.cpp'))
    .sort()
    .map((f) => path.join(nativeDir, f));
}

function listAllHeaders() {
  return fs
    .readdirSync(nativeDir)
    .filter((f) => f.endsWith('.hpp') || f.endsWith('.h'))
    .map((f) => path.join(nativeDir, f));
}

function needsRebuild() {
  if (!fs.existsSync(outNode)) return true;
  try {
    const outMtime = fs.statSync(outNode).mtimeMs;
    const inputs = [...listCppSources(), ...listAllHeaders()];
    return inputs.some((f) => fs.statSync(f).mtimeMs > outMtime);
  } catch {
    return true;
  }
}

function buildNativeAddon(options = {}) {
  const force = Boolean(options.force);
  if (!force && !needsRebuild()) {
    return { ok: true, cached: true, path: outNode };
  }
  const compiler = process.env.CXX || 'g++';
  const sources = listCppSources();
  execFileSync(
    compiler,
    ['-std=c++17', '-shared', '-fPIC', '-O2', '-pipe', '-Wall', '-Wextra', ...sources, '-o', outNode, '-ldl', '-pthread'],
    { stdio: options.quiet ? 'ignore' : 'inherit', timeout: 90000 },
  );
  return { ok: true, cached: false, path: outNode, sources: sources.map((s) => path.basename(s)) };
}

if (require.main === module) {
  const force = process.argv.includes('--force');
  try {
    const res = buildNativeAddon({ force, quiet: false });
    console.log(JSON.stringify(res));
  } catch (err) {
    console.error(`build-native-gui failed: ${(err && err.message) || err}`);
    process.exit(1);
  }
}

module.exports = {
  outNode,
  listCppSources,
  needsRebuild,
  buildNativeAddon,
};
