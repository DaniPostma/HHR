'use strict';

// A3 verify.js — project verification runner (Atlas execution engine).
//
// Heuristically detects test / lint / typecheck / build commands for the
// project rooted at `cwd` (package.json scripts, Makefile targets, common
// config files) and runs them via child_process.execFile with a cwd, a
// hard timeout kill and an 8KB output tail clip. Zero deps, CommonJS.
//
// Contract (SPEC-161 §verify.js):
//   createVerifier(cwd, { timeoutMs = 120000 }) -> {
//     detect() -> { tests, lint, typecheck, build } command entries (heuristic),
//     run(kind) -> { kind, command, exitCode, passed, durationMs, output },
//     runAll() -> results[],
//     anyFailed(results)
//   }

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const DEFAULT_TIMEOUT_MS = 120000;
const OUTPUT_CLIP_BYTES = 8 * 1024;
const MAX_BUFFER_BYTES = 16 * 1024 * 1024;

// Cheap-to-fail first: lint -> typecheck -> build -> tests.
const KIND_ORDER = ['lint', 'typecheck', 'build', 'tests'];

// package.json script names probed per kind, in order.
const SCRIPT_NAMES = {
  lint: ['lint', 'lint:check', 'eslint'],
  typecheck: ['typecheck', 'type-check', 'types', 'tsc', 'check'],
  build: ['build', 'compile'],
  tests: ['test'],
};

// Makefile targets probed per kind (first match wins).
const MAKE_TARGETS = {
  lint: ['lint'],
  typecheck: ['typecheck', 'check'],
  build: ['build'],
  tests: ['test', 'check', 'ci'],
};

// Standalone linters/typecheckers detected by their config files. `--no-install`
// keeps npx from silently downloading anything (zero surprises).
const CONFIG_DETECTIONS = [
  {
    kind: 'lint',
    files: ['eslint.config.js', 'eslint.config.mjs', 'eslint.config.cjs',
      '.eslintrc.js', '.eslintrc.cjs', '.eslintrc.json', '.eslintrc.yml',
      '.eslintrc.yaml', '.eslintrc'],
    command: 'npx',
    args: ['--no-install', 'eslint', '.'],
  },
  {
    kind: 'lint',
    files: ['biome.json', 'biome.jsonc'],
    command: 'npx',
    args: ['--no-install', 'biome', 'check', '.'],
  },
  {
    kind: 'typecheck',
    files: ['tsconfig.json'],
    command: 'npx',
    args: ['--no-install', 'tsc', '--noEmit'],
  },
];

// Python fallbacks for non-node projects (pyproject.toml / pytest.ini).
const PY_DETECTIONS = [
  {
    kind: 'lint',
    marker: 'tool.ruff',
    command: 'python3',
    args: ['-m', 'ruff', 'check', '.'],
  },
  {
    kind: 'tests',
    marker: 'tool.pytest',
    files: ['pytest.ini'],
    command: 'python3',
    args: ['-m', 'pytest', '-q'],
  },
];

function fileExists(dir, name) {
  try {
    return fs.statSync(path.join(dir, name)).isFile();
  } catch (_err) {
    return false;
  }
}

function readText(dir, name) {
  try {
    return fs.readFileSync(path.join(dir, name), 'utf8');
  } catch (_err) {
    return null;
  }
}

// Windows npm/npx live behind .cmd shims; execFile needs the resolved binary.
function bin(name) {
  return process.platform === 'win32' ? `${name}.cmd` : name;
}

function entry(command, args, source) {
  return { command, args, source };
}

// Placeholder scripts like `echo "no tests yet" && exit 0` always succeed and
// would mask real verification gaps — skip them instead of reporting a run.
function isPlaceholderScript(script) {
  return /^echo\b/.test(script) || (/echo/.test(script) && /exit\s+0/.test(script));
}

// A missing command is not a failure: nothing to verify means nothing failed.
function skippedResult(kind) {
  return {
    kind,
    command: null,
    exitCode: null,
    passed: true,
    skipped: true,
    durationMs: 0,
    output: '',
  };
}

// Keep only the last `limit` bytes, verbatim. A cut through a UTF-8 codepoint
// degrades to U+FFFD; trailing chars are trimmed so byte length stays honest.
function clipTail(text, limit) {
  const str = typeof text === 'string' ? text : '';
  if (!str) return '';
  const buf = Buffer.from(str, 'utf8');
  if (buf.length <= limit) return str;
  let out = buf.subarray(buf.length - limit).toString('utf8');
  while (out.length > 0 && Buffer.byteLength(out, 'utf8') > limit) {
    out = out.slice(1);
  }
  return out;
}

function normalizeKind(kind) {
  if (kind === 'test') return 'tests';
  return KIND_ORDER.includes(kind) || kind === 'tests' ? kind : null;
}

function detectMakeTargets(dir, text) {
  const targets = new Set();
  for (const line of text.split('\n')) {
    const match = /^[A-Za-z0-9_][A-Za-z0-9_.-]*\s*:/.exec(line);
    if (match) targets.add(match[0].slice(0, match[0].length - 1).trim());
  }
  const found = {};
  for (const kind of KIND_ORDER) {
    const target = MAKE_TARGETS[kind].find((name) => targets.has(name));
    if (target) found[kind] = entry('make', [target], 'Makefile target');
  }
  return found;
}

function createVerifier(cwd, options) {
  const root = path.resolve(cwd || '.');
  const requestedTimeout = options && typeof options === 'object'
    ? Number(options.timeoutMs) : NaN;
  const timeoutMs = Number.isFinite(requestedTimeout) && requestedTimeout > 0
    ? requestedTimeout
    : DEFAULT_TIMEOUT_MS;

  // Heuristic detection: package.json scripts first, then Makefile targets,
  // then common config files. First match per kind wins. Reads are cheap and
  // stateless — each detect() reflects the current tree.
  function detect() {
    const found = {};
    for (const kind of KIND_ORDER) found[kind] = null;

    const pkgText = readText(root, 'package.json');
    let pkg = null;
    if (pkgText) {
      try {
        const scripts = JSON.parse(pkgText).scripts;
        if (scripts && typeof scripts === 'object') {
          for (const kind of KIND_ORDER) {
            const name = SCRIPT_NAMES[kind]
              .find((key) => typeof scripts[key] === 'string' && scripts[key].trim()
                && !isPlaceholderScript(scripts[key]));
            if (name) found[kind] = entry(bin('npm'), ['run', name], `package.json script "${name}"`);
          }
        }
      } catch (_err) {
        // Unparseable package.json — fall through to Makefile/configs.
      }
    }

    // Makefile targets fill only the kinds package.json didn't cover.
    const makeText = readText(root, 'Makefile');
    if (makeText) {
      const fromMake = detectMakeTargets(root, makeText);
      for (const kind of KIND_ORDER) {
        if (!found[kind] && fromMake[kind]) found[kind] = fromMake[kind];
      }
    }

    // Config-based fallbacks only fill kinds that nothing else claimed.
    for (const rule of CONFIG_DETECTIONS) {
      if (found[rule.kind]) continue;
      if (rule.files.some((name) => fileExists(root, name))) {
        found[rule.kind] = entry(bin(rule.command), rule.args, `config ${rule.files[0]}`);
      }
    }

    if (!found.tests || !found.lint) {
      const pyproject = readText(root, 'pyproject.toml') || '';
      const setupCfg = readText(root, 'setup.cfg') || '';
      const pyHints = pyproject + setupCfg;
      for (const rule of PY_DETECTIONS) {
        if (found[rule.kind]) continue;
        const hasIni = rule.files && rule.files.some((name) => fileExists(root, name));
        if (hasIni || (rule.marker && pyHints.includes(`[${rule.marker}`))) {
          found[rule.kind] = entry(rule.command, rule.args, 'python project config');
        }
      }
    }

    return found;
  }

  function runCommand(commandEntry) {
    const startedAt = Date.now();
    return new Promise((resolve) => {
      execFile(commandEntry.command, commandEntry.args, {
        cwd: root,
        timeout: timeoutMs,
        killSignal: 'SIGTERM',
        windowsHide: true,
        maxBuffer: MAX_BUFFER_BYTES,
        encoding: 'utf8',
      }, (err, stdout, stderr) => {
        const durationMs = Date.now() - startedAt;
        const timedOut = Boolean(err && err.killed && err.signal);
        let output = [stdout, stderr].filter((part) => typeof part === 'string' && part)
          .join('\n');
        let exitCode = null;
        if (err) {
          if (typeof err.code === 'number') exitCode = err.code;
          // Spawn failures (ENOENT etc.) never produce command output — keep
          // the reason visible in the clipped tail instead of failing silently.
          if (typeof err.code !== 'number' && !timedOut) {
            output = output ? `${output}\n${err.message}` : err.message;
          }
        } else {
          exitCode = 0;
        }
        resolve({
          kind: commandEntry.kind,
          command: [commandEntry.command].concat(commandEntry.args).join(' '),
          exitCode,
          passed: exitCode === 0,
          timedOut,
          durationMs,
          output: clipTail(output, OUTPUT_CLIP_BYTES),
          source: commandEntry.source,
        });
      });
    });
  }

  // run('tests') -> result; also accepts an explicit override command
  // (e.g. a taskgraph task's verify.command) via run(kind, { command, args }).
  async function run(kind, override) {
    const resolved = normalizeKind(kind);
    if (!resolved && !(override && typeof override.command === 'string')) {
      return {
        kind: String(kind),
        command: null,
        exitCode: null,
        passed: false,
        durationMs: 0,
        output: `unknown verify kind "${kind}"`,
      };
    }
    let commandEntry;
    if (override && typeof override.command === 'string') {
      commandEntry = entry(override.command,
        Array.isArray(override.args) ? override.args : [],
        'explicit command');
      commandEntry.kind = resolved || String(kind);
    } else {
      const detected = override && override.detected ? override.detected : detect();
      commandEntry = detected[resolved];
    }
    if (!commandEntry) return skippedResult(resolved || String(kind));
    return runCommand(commandEntry);
  }

  async function runAll() {
    const detected = detect();
    const results = [];
    for (const kind of KIND_ORDER) {
      if (detected[kind]) results.push(await run(kind, { detected }));
    }
    return results;
  }

  function anyFailed(results) {
    if (!Array.isArray(results)) return true;
    return results.some((result) => !result || result.passed !== true);
  }

  return { detect, run, runAll, anyFailed };
}

module.exports = { createVerifier };
