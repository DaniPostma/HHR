'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function findStudioBinary(repoRoot) {
  const candidates = [
    path.join(repoRoot, 'build', 'hhr-studio'),
    path.join(repoRoot, 'build', 'Release', 'hhr-studio'),
    path.join(repoRoot, 'src', 'studio', 'hhr-studio'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function buildStudioBinary(repoRoot) {
  const buildDir = path.join(repoRoot, 'build');
  const hasNinja = spawnSync('which', ['ninja'], { stdio: 'ignore' }).status === 0;
  const configureArgs = ['-S', repoRoot, '-B', buildDir, '-DCMAKE_BUILD_TYPE=Release'];
  if (hasNinja) configureArgs.push('-G', 'Ninja');

  const cfg = spawnSync('cmake', configureArgs, { stdio: 'inherit' });
  if (cfg.error || cfg.status !== 0) {
    throw new Error(`cmake configure failed (exit ${cfg.status ?? 'error'})`);
  }

  const build = spawnSync('cmake', ['--build', buildDir, '--target', 'hhr-studio', '-j'], {
    stdio: 'inherit',
  });
  if (build.error || build.status !== 0) {
    throw new Error(`cmake build failed (exit ${build.status ?? 'error'})`);
  }

  const bin = findStudioBinary(repoRoot);
  if (!bin) {
    throw new Error('hhr-studio binary missing after cmake build');
  }
  return bin;
}

function normalizeStudioArgs(rawArgs) {
  const cleaned = [];
  for (let i = 0; i < rawArgs.length; i += 1) {
    const a = rawArgs[i];
    if (a === 'studio' || a === '--studio') continue;
    if (a.startsWith('--studio=')) {
      const val = a.slice(9).trim();
      if (val) cleaned.push(val);
      continue;
    }
    cleaned.push(a);
  }
  return cleaned;
}

function runStudioLaunch(args, repoRoot = path.resolve(__dirname, '..', '..')) {
  let binPath = findStudioBinary(repoRoot);
  if (!binPath || args.includes('--rebuild-studio')) {
    binPath = buildStudioBinary(repoRoot);
  }

  const forwardArgs = normalizeStudioArgs(args).filter((a) => a !== '--rebuild-studio');
  const res = spawnSync(binPath, forwardArgs, { stdio: 'inherit' });
  if (res.error) {
    console.error(`hhr-studio: failed to execute ${binPath}: ${res.error.message}`);
    process.exit(1);
  }
  process.exit(typeof res.status === 'number' ? res.status : 0);
}

module.exports = {
  runStudioLaunch,
  findStudioBinary,
  buildStudioBinary,
  normalizeStudioArgs,
};
