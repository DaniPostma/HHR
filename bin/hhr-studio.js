#!/usr/bin/env node
'use strict';

const path = require('node:path');
const { runStudioLaunch } = require('../src/cli/launch-studio');

const repoRoot = path.resolve(__dirname, '..');
runStudioLaunch(process.argv.slice(2), repoRoot);
