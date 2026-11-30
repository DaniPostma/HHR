#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const repoRoot = path.resolve(__dirname, '..');
const localMods = path.join(repoRoot, 'node_modules');
const fallbackMods = path.join(os.homedir(), '.local', 'lib', 'hhr-ai', 'node_modules');
if (!fs.existsSync(path.join(localMods, 'chalk')) && fs.existsSync(fallbackMods)) {
  process.env.NODE_PATH = process.env.NODE_PATH ? `${process.env.NODE_PATH}${path.delimiter}${fallbackMods}` : fallbackMods;
  Module._initPaths();
}

const { dispatchCli } = require('../src/cli/router');

const args = process.argv.slice(2);

if (!dispatchCli(args, repoRoot)) {
  const mod = require('../src/index.js');
  const start = (mod && (mod.start || (mod.default && mod.default.start))) || (typeof mod === 'function' ? mod : null);
  if (typeof start === 'function') {
    start();
  } else if (typeof mod.main === 'function') {
    mod.main();
  } else if (typeof mod.default === 'function') {
    mod.default();
  } else {
    console.error('hhr: no start function exported by src/index.js');
    process.exit(1);
  }
}
