#!/usr/bin/env node
'use strict';

const path = require('node:path');
const { dispatchCli } = require('../src/cli/router');

const args = process.argv.slice(2);
const repoRoot = path.resolve(__dirname, '..');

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
