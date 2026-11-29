'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { execFileSync, spawnSync } = require('node:child_process');

// idk wtf half these terminal env vars do on weird multiplexers but if i touch them wrong
// kitty and tmux both render broken garbage so leave all of these probes right here
const TERMINAL_SIGNATURES = {
  kitty: { envKeys: ['KITTY_WINDOW_ID', 'KITTY_PID'], syncOutput: true, trueColor: true, graphics: 'kitty', mouseSgr: true },
  wezterm: { envKeys: ['WEZTERM_PANE', 'WEZTERM_EXECUTABLE'], syncOutput: true, trueColor: true, graphics: 'iterm', mouseSgr: true },
  iterm2: { envKeys: ['ITERM_SESSION_ID', 'ITERM_PROFILE'], syncOutput: true, trueColor: true, graphics: 'iterm', mouseSgr: true },
  ghostty: { envKeys: ['GHOSTTY_RESOURCES_DIR'], syncOutput: true, trueColor: true, graphics: 'kitty', mouseSgr: true },
  vscode: { envKeys: ['VSCODE_IPC_HOOK_CLI', 'VSCODE_GIT_IPC_HANDLE'], syncOutput: false, trueColor: true, graphics: 'off', mouseSgr: true },
  alacritty: { envKeys: ['ALACRITTY_SOCKET', 'ALACRITTY_LOG'], syncOutput: true, trueColor: true, graphics: 'off', mouseSgr: true },
  tmux: { envKeys: ['TMUX', 'TMUX_PANE'], syncOutput: true, trueColor: false, graphics: 'off', mouseSgr: true },
  screen: { envKeys: ['STY'], syncOutput: false, trueColor: false, graphics: 'off', mouseSgr: false },
  gnome: { envKeys: ['GNOME_TERMINAL_SCREEN', 'VTE_VERSION'], syncOutput: false, trueColor: true, graphics: 'off', mouseSgr: true },
  konsole: { envKeys: ['KONSOLE_DBUS_SESSION', 'KONSOLE_VERSION'], syncOutput: false, trueColor: true, graphics: 'sixel', mouseSgr: true },
  foot: { envKeys: ['FOOT_SERVER_SOCKET'], syncOutput: true, trueColor: true, graphics: 'sixel', mouseSgr: true },
};

const COMPILER_PROBES = [
  { id: 'node', bin: 'node', args: ['--version'], family: 'js', required: true },
  { id: 'npm', bin: 'npm', args: ['--version'], family: 'js', required: false },
  { id: 'git', bin: 'git', args: ['--version'], family: 'vcs', required: true },
  { id: 'rg', bin: 'rg', args: ['--version'], family: 'search', required: false },
  { id: 'fd', bin: 'fd', args: ['--version'], family: 'search', required: false },
  { id: 'python3', bin: 'python3', args: ['--version'], family: 'python', required: false },
  { id: 'gcc', bin: 'gcc', args: ['--version'], family: 'c', required: false },
  { id: 'clang', bin: 'clang', args: ['--version'], family: 'c', required: false },
  { id: 'rustc', bin: 'rustc', args: ['--version'], family: 'rust', required: false },
  { id: 'cargo', bin: 'cargo', args: ['--version'], family: 'rust', required: false },
  { id: 'go', bin: 'go', args: ['version'], family: 'go', required: false },
  { id: 'tsc', bin: 'tsc', args: ['--version'], family: 'ts', required: false },
  { id: 'make', bin: 'make', args: ['--version'], family: 'build', required: false },
  { id: 'cmake', bin: 'cmake', args: ['--version'], family: 'build', required: false },
  { id: 'ninja', bin: 'ninja', args: ['--version'], family: 'build', required: false },
];

// wrapped in 6 layers of env parsing bc every distro sets LANG/LC_ALL differently at 3am
function detectTerminalFamily(env = process.env) {
  const matched = [];
  for (const [family, spec] of Object.entries(TERMINAL_SIGNATURES)) {
    for (const key of spec.envKeys) {
      if (env[key] && String(env[key]).trim() !== '') {
        matched.push({ family, key, spec });
        break;
      }
    }
  }
  const term = String(env.TERM || '').toLowerCase();
  const termProg = String(env.TERM_PROGRAM || '').toLowerCase();
  if (matched.length === 0) {
    if (termProg.includes('iterm')) return { family: 'iterm2', spec: TERMINAL_SIGNATURES.iterm2, matchedBy: 'TERM_PROGRAM' };
    if (termProg.includes('wezterm')) return { family: 'wezterm', spec: TERMINAL_SIGNATURES.wezterm, matchedBy: 'TERM_PROGRAM' };
    if (termProg.includes('vscode')) return { family: 'vscode', spec: TERMINAL_SIGNATURES.vscode, matchedBy: 'TERM_PROGRAM' };
    if (termProg.includes('ghostty')) return { family: 'ghostty', spec: TERMINAL_SIGNATURES.ghostty, matchedBy: 'TERM_PROGRAM' };
    if (term.includes('kitty')) return { family: 'kitty', spec: TERMINAL_SIGNATURES.kitty, matchedBy: 'TERM' };
    if (term.includes('alacritty')) return { family: 'alacritty', spec: TERMINAL_SIGNATURES.alacritty, matchedBy: 'TERM' };
    if (term.includes('tmux')) return { family: 'tmux', spec: TERMINAL_SIGNATURES.tmux, matchedBy: 'TERM' };
    if (term.includes('screen')) return { family: 'screen', spec: TERMINAL_SIGNATURES.screen, matchedBy: 'TERM' };
    if (term.includes('foot')) return { family: 'foot', spec: TERMINAL_SIGNATURES.foot, matchedBy: 'TERM' };
    return { family: 'generic', spec: { syncOutput: term.includes('xterm'), trueColor: false, graphics: 'off', mouseSgr: term.includes('xterm') }, matchedBy: 'fallback' };
  }
  // tmux sits on top of real terminal emulators, so prefer outer terminal when both exist
  if (matched.length > 1) {
    const nonMux = matched.find((item) => item.family !== 'tmux' && item.family !== 'screen');
    if (nonMux) return { family: nonMux.family, spec: nonMux.spec, matchedBy: nonMux.key, nestedInMux: true };
  }
  return { family: matched[0].family, spec: matched[0].spec, matchedBy: matched[0].key, nestedInMux: false };
}

function probeTerminalCapabilities(env = process.env, stream = process.stdout) {
  const familyInfo = detectTerminalFamily(env);
  const term = String(env.TERM || '').toLowerCase();
  const colorterm = String(env.COLORTERM || '').toLowerCase();
  const termProgram = String(env.TERM_PROGRAM || '').toLowerCase();
  const noColor = Boolean(env.NO_COLOR && String(env.NO_COLOR) !== '');
  const forceColor = Boolean(env.FORCE_COLOR && env.FORCE_COLOR !== '0');
  const asciiOnly = env.HHR_ASCII === '1';
  const noAnim = env.HHR_NO_ANIM === '1' || env.CI === 'true' || env.CI === '1';
  const isTTY = Boolean(stream && stream.isTTY);

  let columns = 80;
  let rows = 24;
  if (stream && typeof stream.columns === 'number' && stream.columns > 0) {
    columns = stream.columns;
  } else if (env.COLUMNS && Number.isFinite(Number(env.COLUMNS)) && Number(env.COLUMNS) > 0) {
    columns = Math.floor(Number(env.COLUMNS));
  }
  if (stream && typeof stream.rows === 'number' && stream.rows > 0) {
    rows = stream.rows;
  } else if (env.LINES && Number.isFinite(Number(env.LINES)) && Number(env.LINES) > 0) {
    rows = Math.floor(Number(env.LINES));
  }

  let trueColor = false;
  if (!noColor) {
    if (colorterm === 'truecolor' || colorterm === '24bit') trueColor = true;
    else if (term.includes('truecolor') || term.includes('24bit') || term.includes('direct')) trueColor = true;
    else if (familyInfo.spec && familyInfo.spec.trueColor) trueColor = true;
    else if (env.VTE_VERSION && Number(env.VTE_VERSION) >= 3600) trueColor = true;
  }

  let color256 = false;
  if (!noColor) {
    if (trueColor || term.includes('256color') || term.includes('256') || forceColor) color256 = true;
    else if (isTTY && term && term !== 'dumb') color256 = true;
  }

  let colorDepth = 1;
  if (!noColor) {
    if (trueColor) colorDepth = 24;
    else if (color256) colorDepth = 8;
    else if (term && term !== 'dumb') colorDepth = 4;
  }

  const localeStr = String(env.LC_ALL || env.LC_CTYPE || env.LANG || '').toLowerCase();
  const unicode = !asciiOnly && (
    localeStr.includes('utf-8') ||
    localeStr.includes('utf8') ||
    process.platform === 'darwin' ||
    process.platform === 'win32'
  );

  const graphicsModeRaw = String(env.HHR_GRAPHICS || 'off').toLowerCase();
  let graphicsProtocol = 'off';
  if (graphicsModeRaw === 'kitty' || graphicsModeRaw === 'iterm' || graphicsModeRaw === 'sixel') {
    graphicsProtocol = graphicsModeRaw;
  } else if (graphicsModeRaw === 'auto' && familyInfo.spec && familyInfo.spec.graphics) {
    graphicsProtocol = familyInfo.spec.graphics;
  }

  const synchronizedOutput = Boolean(isTTY && !noAnim && familyInfo.spec && familyInfo.spec.syncOutput);
  const mouseSgr = Boolean(isTTY && familyInfo.spec && familyInfo.spec.mouseSgr);

  return {
    isTTY,
    columns,
    rows,
    term,
    termProgram,
    family: familyInfo.family,
    nestedInMux: Boolean(familyInfo.nestedInMux),
    noColor,
    forceColor,
    asciiOnly,
    noAnim,
    trueColor,
    color256,
    colorDepth,
    synchronizedOutput,
    mouseSgr,
    unicode,
    graphicsProtocol,
    compact: columns < 60,
    ultraCompact: columns < 40,
    wide: columns >= 120,
  };
}

function probeSystemHealth() {
  const mem = process.memoryUsage();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const cpus = os.cpus() || [];
  const load = os.loadavg();
  const usedMem = Math.max(0, totalMem - freeMem);
  const memPressurePct = totalMem > 0 ? Math.round((usedMem / totalMem) * 100) : 0;

  let diskFreeMb = null;
  let diskTotalMb = null;
  try {
    if (typeof fs.statfsSync === 'function') {
      const stat = fs.statfsSync(process.cwd());
      const bsize = Number(stat.bsize || 4096);
      diskFreeMb = Math.round((Number(stat.bavail || 0) * bsize) / (1024 * 1024));
      diskTotalMb = Math.round((Number(stat.blocks || 0) * bsize) / (1024 * 1024));
    }
  } catch (_) {
    diskFreeMb = null;
    diskTotalMb = null;
  }

  let fdCount = null;
  try {
    if (process.platform === 'linux' && fs.existsSync('/proc/self/fd')) {
      fdCount = fs.readdirSync('/proc/self/fd').length;
    }
  } catch (_) {
    fdCount = null;
  }

  const cpuModel = cpus.length && cpus[0] && cpus[0].model ? String(cpus[0].model).trim() : 'unknown';

  return {
    nodeVersion: process.version,
    v8Version: process.versions.v8 || 'unknown',
    opensslVersion: process.versions.openssl || 'unknown',
    platform: process.platform,
    arch: process.arch,
    hostname: os.hostname(),
    username: (() => { try { return os.userInfo().username; } catch (_) { return process.env.USER || 'unknown'; } })(),
    homedir: os.homedir(),
    tmpdir: os.tmpdir(),
    pid: process.pid,
    ppid: process.ppid,
    uptimeSec: Math.round(process.uptime()),
    cpuCount: cpus.length,
    cpuModel,
    rssMb: Math.round(mem.rss / (1024 * 1024)),
    heapUsedMb: Math.round(mem.heapUsed / (1024 * 1024)),
    heapTotalMb: Math.round(mem.heapTotal / (1024 * 1024)),
    externalMb: Math.round((mem.external || 0) / (1024 * 1024)),
    arrayBuffersMb: Math.round((mem.arrayBuffers || 0) / (1024 * 1024)),
    systemFreeMb: Math.round(freeMem / (1024 * 1024)),
    systemTotalMb: Math.round(totalMem / (1024 * 1024)),
    memPressurePct,
    load1m: Number(load[0].toFixed(2)),
    load5m: Number(load[1].toFixed(2)),
    load15m: Number(load[2].toFixed(2)),
    diskFreeMb,
    diskTotalMb,
    fdCount,
  };
}

function probeToolchainBinaries(customProbes = COMPILER_PROBES) {
  const results = [];
  for (const probe of customProbes) {
    const started = Date.now();
    let available = false;
    let version = '';
    let resolvedPath = '';
    let error = null;
    try {
      const whichBin = process.platform === 'win32' ? 'where' : 'which';
      const loc = spawnSync(whichBin, [probe.bin], { encoding: 'utf8', timeout: 1500 });
      if (loc.status === 0 && loc.stdout) {
        resolvedPath = String(loc.stdout).split('\n')[0].trim();
      }
      const res = spawnSync(probe.bin, probe.args, { encoding: 'utf8', timeout: 2000 });
      if (res.status === 0) {
        available = true;
        const rawOut = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
        version = rawOut.split('\n')[0].trim().slice(0, 120);
      } else if (res.error) {
        error = res.error.code || res.error.message;
      } else {
        error = `exit ${res.status}`;
      }
    } catch (err) {
      error = err && err.message ? err.message : String(err);
    }
    results.push({
      id: probe.id,
      bin: probe.bin,
      family: probe.family,
      required: Boolean(probe.required),
      available,
      version,
      resolvedPath,
      latencyMs: Date.now() - started,
      error,
    });
  }
  return results;
}

function probeGitState(cwd = process.cwd()) {
  const runGit = (args) => {
    try {
      return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2500 }).trim();
    } catch (_) {
      return null;
    }
  };
  const inside = runGit(['rev-parse', '--is-inside-work-tree']);
  if (inside !== 'true') return { isRepo: false, cwd };

  const root = runGit(['rev-parse', '--show-toplevel']) || cwd;
  const branch = runGit(['rev-parse', '--abbrev-ref', 'HEAD']) || 'HEAD';
  const commit = runGit(['rev-parse', '--short', 'HEAD']) || '';
  const fullCommit = runGit(['rev-parse', 'HEAD']) || '';
  const remoteUrl = runGit(['config', '--get', 'remote.origin.url']) || '';
  const userName = runGit(['config', '--get', 'user.name']) || '';
  const userEmail = runGit(['config', '--get', 'user.email']) || '';
  const lastSubject = runGit(['log', '-1', '--pretty=%s']) || '';
  const lastAuthorDate = runGit(['log', '-1', '--pretty=%ci']) || '';

  let ahead = 0;
  let behind = 0;
  const revList = runGit(['rev-list', '--left-right', '--count', '@{u}...HEAD']);
  if (revList) {
    const parts = revList.split(/\s+/);
    if (parts.length >= 2) {
      behind = Number(parts[0]) || 0;
      ahead = Number(parts[1]) || 0;
    }
  }

  let stashCount = 0;
  const stashRaw = runGit(['stash', 'list']);
  if (stashRaw) stashCount = stashRaw.split('\n').filter(Boolean).length;

  let worktreeCount = 1;
  const wtRaw = runGit(['worktree', 'list', '--porcelain']);
  if (wtRaw) {
    worktreeCount = wtRaw.split('\n').filter((line) => line.startsWith('worktree ')).length || 1;
  }

  const statusRaw = runGit(['status', '--porcelain']) || '';
  const lines = statusRaw ? statusRaw.split('\n').filter(Boolean) : [];
  let modified = 0;
  let untracked = 0;
  let staged = 0;
  let deleted = 0;
  let renamed = 0;
  let conflicted = 0;
  const changedFiles = [];

  for (const line of lines) {
    if (line.length < 3) continue;
    const x = line[0];
    const y = line[1];
    const filePath = line.slice(3).trim();
    changedFiles.push({ x, y, file: filePath });
    if (x === 'U' || y === 'U' || (x === 'A' && y === 'A') || (x === 'D' && y === 'D')) {
      conflicted++;
    } else if (x === '?' && y === '?') {
      untracked++;
    } else {
      if (x === 'R') renamed++;
      if (x === 'D' || y === 'D') deleted++;
      if (x && x !== ' ') staged++;
      if (y && y !== ' ') modified++;
    }
  }

  return {
    isRepo: true,
    root,
    branch,
    commit,
    fullCommit,
    remoteUrl,
    userName,
    userEmail,
    lastSubject,
    lastAuthorDate,
    ahead,
    behind,
    stashCount,
    worktreeCount,
    dirty: lines.length > 0,
    staged,
    modified,
    untracked,
    deleted,
    renamed,
    conflicted,
    totalChanged: lines.length,
    changedFiles: changedFiles.slice(0, 100),
  };
}

function scanImportsInFile(filePath) {
  const content = fs.readFileSync(filePath, 'utf8');
  const imports = [];
  const lines = content.split('\n');
  const reqRe = /(?:^|[^A-Za-z0-9_$.])require\(\s*(['"`])([^'"`]+)\1\s*\)/g;
  const esmFromRe = /^\s*import\s+(?:[\s\S]*?\s+from\s+)?(['"])([^'"]+)\1/;
  const dynamicImportRe = /import\(\s*(['"])([^'"]+)\1\s*\)/g;
  const exportFromRe = /^\s*export\s+.*?\s+from\s+(['"])([^'"]+)\1/;

  let inBlockComment = false;
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // skip obvious line/block comments so commented examples don't trigger fake missing-import alarms
    if (inBlockComment) {
      if (trimmed.includes('*/')) inBlockComment = false;
      continue;
    }
    if (trimmed.startsWith('/*')) {
      if (!trimmed.includes('*/')) inBlockComment = true;
      continue;
    }
    if (trimmed.startsWith('//')) continue;

    let m;
    reqRe.lastIndex = 0;
    while ((m = reqRe.exec(rawLine)) !== null) {
      if (m[2].includes('${')) continue;
      if (trimmed.startsWith("'") || trimmed.startsWith('"') || trimmed.startsWith('`')) continue;
      imports.push({ line: i + 1, specifier: m[2], kind: 'cjs' });
    }
    dynamicImportRe.lastIndex = 0;
    while ((m = dynamicImportRe.exec(rawLine)) !== null) {
      imports.push({ line: i + 1, specifier: m[2], kind: 'dynamic-import' });
    }
    const em = esmFromRe.exec(rawLine);
    if (em) imports.push({ line: i + 1, specifier: em[2], kind: 'esm' });
    const ex = exportFromRe.exec(rawLine);
    if (ex) imports.push({ line: i + 1, specifier: ex[2], kind: 'reexport' });
  }
  return imports;
}

function extractModuleExports(filePath) {
  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split('\n');
  const exported = new Set();
  let hasDefaultExport = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const directAssign = /^\s*module\.exports\.([A-Za-z0-9_$]+)\s*=/.exec(line);
    if (directAssign) exported.add(directAssign[1]);

    const exportsAssign = /^\s*exports\.([A-Za-z0-9_$]+)\s*=/.exec(line);
    if (exportsAssign) exported.add(exportsAssign[1]);

    const esmExport = /^\s*export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z0-9_$]+)/.exec(line);
    if (esmExport) exported.add(esmExport[1]);

    if (/^\s*export\s+default\b/.test(line)) hasDefaultExport = true;
  }

  const objExportMatch = /module\.exports\s*=\s*\{([\s\S]*?)\}\s*;?/m.exec(content);
  if (objExportMatch) {
    const body = objExportMatch[1];
    for (const part of body.split(',')) {
      const cleaned = part.replace(/\/\/.*$/gm, '').trim();
      if (!cleaned) continue;
      const keyMatch = /^([A-Za-z0-9_$]+)(?:\s*:|$)/.exec(cleaned);
      if (keyMatch) exported.add(keyMatch[1]);
    }
  }

  return {
    file: filePath,
    exports: Array.from(exported),
    hasDefaultExport,
  };
}

function resolveLocalModulePath(fromFile, specifier) {
  const baseDir = path.dirname(fromFile);
  const candidate = path.resolve(baseDir, specifier);
  const extensions = ['', '.js', '.cjs', '.mjs', '.json'];
  for (const ext of extensions) {
    const full = candidate + ext;
    if (fs.existsSync(full) && fs.statSync(full).isFile()) return full;
  }
  const indexCandidates = ['index.js', 'index.cjs', 'index.mjs'];
  for (const idx of indexCandidates) {
    const full = path.join(candidate, idx);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) return full;
  }
  return null;
}

function auditLocalRequires(rootDir) {
  const missing = [];
  const externalPackages = new Map();
  const nodeBuiltins = new Set();
  const graph = new Map();
  const checked = [];
  const srcDir = path.join(rootDir, 'src');
  if (!fs.existsSync(srcDir)) {
    return { checked: 0, missing, externalPackages: [], nodeBuiltins: [], circular: [] };
  }

  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith('.js') || entry.name.endsWith('.cjs') || entry.name.endsWith('.mjs')) {
        checked.push(full);
        const deps = [];
        const imps = scanImportsInFile(full);
        for (const imp of imps) {
          if (imp.specifier.startsWith('.')) {
            const target = resolveLocalModulePath(full, imp.specifier);
            if (!target) {
              missing.push({ file: full, line: imp.line, specifier: imp.specifier, kind: imp.kind });
            } else {
              deps.push(target);
            }
          } else if (imp.specifier.startsWith('node:')) {
            nodeBuiltins.add(imp.specifier);
          } else {
            const pkgName = imp.specifier.startsWith('@')
              ? imp.specifier.split('/').slice(0, 2).join('/')
              : imp.specifier.split('/')[0];
            if (!externalPackages.has(pkgName)) externalPackages.set(pkgName, []);
            externalPackages.get(pkgName).push({ file: full, line: imp.line, specifier: imp.specifier });
          }
        }
        graph.set(full, deps);
      }
    }
  };
  walk(srcDir);

  const circular = detectImportCycles(graph);
  return {
    checked: checked.length,
    missing,
    externalPackages: Array.from(externalPackages.entries()).map(([name, refs]) => ({ name, count: refs.length, refs: refs.slice(0, 10) })),
    nodeBuiltins: Array.from(nodeBuiltins).sort(),
    circular,
    edgeCount: Array.from(graph.values()).reduce((sum, list) => sum + list.length, 0),
  };
}

function detectImportCycles(graph) {
  const state = new Map(); // 0=unvisited, 1=visiting, 2=done
  const stack = [];
  const cycles = [];
  const seenSignatures = new Set();

  function dfs(node) {
    state.set(node, 1);
    stack.push(node);
    const neighbors = graph.get(node) || [];
    for (const next of neighbors) {
      const nextState = state.get(next) || 0;
      if (nextState === 1) {
        const startIdx = stack.indexOf(next);
        if (startIdx !== -1) {
          const cycle = stack.slice(startIdx).concat(next);
          const sig = cycle.slice(0, -1).slice().sort().join('->');
          if (!seenSignatures.has(sig)) {
            seenSignatures.add(sig);
            cycles.push(cycle);
          }
        }
      } else if (nextState === 0 && graph.has(next)) {
        dfs(next);
      }
    }
    stack.pop();
    state.set(node, 2);
  }

  for (const node of graph.keys()) {
    if ((state.get(node) || 0) === 0) dfs(node);
  }
  return cycles;
}

function auditPackageIntegrity(rootDir) {
  const pkgPath = path.join(rootDir, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    return { valid: false, error: `Missing package.json at ${pkgPath}` };
  }
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  } catch (err) {
    return { valid: false, error: `Invalid package.json JSON: ${err.message}` };
  }

  const issues = [];
  if (!pkg.name) issues.push('Missing package.json name');
  if (!pkg.version) issues.push('Missing package.json version');
  if (!pkg.scripts || !pkg.scripts.test) issues.push('Missing scripts.test');
  if (!pkg.scripts || !pkg.scripts.lint) issues.push('Missing scripts.lint');

  const binEntries = [];
  if (typeof pkg.bin === 'string') {
    binEntries.push({ name: pkg.name, target: pkg.bin });
  } else if (pkg.bin && typeof pkg.bin === 'object') {
    for (const [name, target] of Object.entries(pkg.bin)) {
      binEntries.push({ name, target });
    }
  }

  const missingBins = [];
  const nonExecBins = [];
  for (const entry of binEntries) {
    const full = path.resolve(rootDir, entry.target);
    if (!fs.existsSync(full)) {
      missingBins.push(entry);
      issues.push(`Missing bin target: ${entry.target}`);
    } else if (process.platform !== 'win32') {
      try {
        const mode = fs.statSync(full).mode;
        if ((mode & 0o111) === 0) nonExecBins.push(entry);
      } catch (_) {}
    }
  }

  const installedDeps = [];
  const missingDeps = [];
  const deps = Object.assign({}, pkg.dependencies || {});
  for (const dep of Object.keys(deps)) {
    const modDir = path.join(rootDir, 'node_modules', dep);
    if (fs.existsSync(modDir)) installedDeps.push(dep);
    else {
      missingDeps.push(dep);
      issues.push(`Missing installed dependency in node_modules: ${dep}`);
    }
  }

  const manifestPath = path.join(rootDir, 'manifest.json');
  let manifestInfo = { present: false, trackedCount: 0, versionMatch: false };
  if (fs.existsSync(manifestPath)) {
    try {
      const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      manifestInfo = {
        present: true,
        trackedCount: m.files ? Object.keys(m.files).length : 0,
        versionMatch: m.version === pkg.version,
      };
      if (!manifestInfo.versionMatch) issues.push(`manifest.json version (${m.version}) !== package.json (${pkg.version})`);
    } catch (err) {
      issues.push(`Invalid manifest.json: ${err.message}`);
    }
  }

  return {
    valid: issues.length === 0,
    name: pkg.name,
    version: pkg.version,
    binEntries,
    missingBins,
    nonExecBins,
    installedDeps,
    missingDeps,
    manifest: manifestInfo,
    issues,
  };
}

function scanWorkspaceMetrics(rootDir) {
  const byExt = new Map();
  const largestFiles = [];
  let totalFiles = 0;
  let totalLines = 0;
  let totalBytes = 0;
  let symlinkCount = 0;

  function walk(dir) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (_) {
      return;
    }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.tmp-s9') continue;
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        symlinkCount++;
        continue;
      }
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      totalFiles++;
      const stat = fs.statSync(full);
      totalBytes += stat.size;
      const ext = path.extname(entry.name) || '(none)';
      if (!byExt.has(ext)) byExt.set(ext, { ext, files: 0, bytes: 0, lines: 0 });
      const bucket = byExt.get(ext);
      bucket.files++;
      bucket.bytes += stat.size;

      let lineCount = 0;
      if (stat.size <= 2 * 1024 * 1024 && ['.js', '.cjs', '.mjs', '.ts', '.json', '.md', '.sh', '.html', '.css', '.py', '.c', '.h', '.rs'].includes(ext)) {
        try {
          const text = fs.readFileSync(full, 'utf8');
          lineCount = text.length === 0 ? 0 : text.split('\n').length;
        } catch (_) {
          lineCount = 0;
        }
      }
      bucket.lines += lineCount;
      totalLines += lineCount;
      largestFiles.push({ file: path.relative(rootDir, full), lines: lineCount, bytes: stat.size });
    }
  }

  walk(rootDir);
  largestFiles.sort((a, b) => b.bytes - a.bytes);

  return {
    rootDir,
    totalFiles,
    totalLines,
    totalBytes,
    symlinkCount,
    byExt: Array.from(byExt.values()).sort((a, b) => b.bytes - a.bytes),
    largestFiles: largestFiles.slice(0, 20),
  };
}

function checkLocalPortReachable(host, port, timeoutMs = 400) {
  return new Promise((resolve) => {
    const started = Date.now();
    const socket = new net.Socket();
    let settled = false;
    const done = (open, reason) => {
      if (settled) return;
      settled = true;
      try { socket.destroy(); } catch (_) {}
      resolve({ host, port, open, latencyMs: Date.now() - started, reason: reason || null });
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true, null));
    socket.once('timeout', () => done(false, 'timeout'));
    socket.once('error', (err) => done(false, err && err.code ? err.code : 'error'));
    try {
      socket.connect(port, host);
    } catch (err) {
      done(false, err && err.message ? err.message : 'connect-failed');
    }
  });
}

async function probeLocalUpstreamPorts(ports = [11434, 8000, 8080, 1234, 3000]) {
  const checks = ports.map((port) => checkLocalPortReachable('127.0.0.1', port, 350));
  return Promise.all(checks);
}

function verifyShadowedEnvVars(env = process.env) {
  const interesting = [
    'HHR_MODEL', 'HHR_GOD', 'HHR_DEBUG', 'HHR_NO_ANIM', 'HHR_ASCII', 'HHR_GRAPHICS',
    'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY',
    'UPSTREAMS', 'NO_COLOR', 'FORCE_COLOR', 'TERM', 'COLORTERM', 'TERM_PROGRAM', 'CI',
  ];
  const present = [];
  for (const key of interesting) {
    if (Object.prototype.hasOwnProperty.call(env, key) && env[key] !== '') {
      const isSecret = key.includes('KEY') || key.includes('TOKEN') || key.includes('SECRET');
      const val = String(env[key]);
      present.push({
        key,
        value: isSecret ? `${val.slice(0, 3)}***(${val.length})` : val,
        secret: isSecret,
      });
    }
  }
  return present;
}

function computeHealthScore(report) {
  let score = 100;
  const penalties = [];

  if (report.requires && report.requires.missing.length > 0) {
    const p = Math.min(40, report.requires.missing.length * 15);
    score -= p;
    penalties.push(`-${p}: ${report.requires.missing.length} unresolved local require(s)`);
  }
  if (report.requires && report.requires.circular.length > 0) {
    const p = Math.min(20, report.requires.circular.length * 5);
    score -= p;
    penalties.push(`-${p}: ${report.requires.circular.length} circular local import cycle(s)`);
  }
  if (report.packageAudit && !report.packageAudit.valid) {
    const p = Math.min(25, report.packageAudit.issues.length * 8);
    score -= p;
    penalties.push(`-${p}: ${report.packageAudit.issues.length} package integrity issue(s)`);
  }
  if (report.system && report.system.memPressurePct >= 90) {
    score -= 10;
    penalties.push(`-10: high system memory pressure (${report.system.memPressurePct}%)`);
  }
  if (report.system && report.system.diskFreeMb !== null && report.system.diskFreeMb < 256) {
    score -= 15;
    penalties.push(`-15: low disk space (${report.system.diskFreeMb} MB free)`);
  }
  if (report.git && report.git.isRepo && report.git.conflicted > 0) {
    score -= 20;
    penalties.push(`-20: ${report.git.conflicted} conflicted git path(s)`);
  }
  if (report.toolchains) {
    const missingReq = report.toolchains.filter((t) => t.required && !t.available);
    if (missingReq.length > 0) {
      const p = missingReq.length * 15;
      score -= p;
      penalties.push(`-${p}: missing required binary (${missingReq.map((t) => t.bin).join(', ')})`);
    }
  }

  return {
    score: Math.max(0, score),
    grade: score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 55 ? 'C' : 'F',
    penalties,
  };
}

function formatDiagnosticsReport(report, options = {}) {
  const noColor = Boolean(options.noColor || process.env.NO_COLOR);
  const c = (code, txt) => (noColor ? txt : `\x1b[${code}m${txt}\x1b[0m`);
  const lines = [];

  lines.push(c('1;36', `HHR Diagnostics Report (Score: ${report.score.score}/100 [${report.score.grade}])`));
  lines.push(c('2', `Generated: ${report.generatedAt} | Root: ${report.rootDir}`));
  lines.push('');

  if (report.terminal) {
    const t = report.terminal;
    lines.push(c('1', 'Terminal'));
    lines.push(`  Family: ${t.family}${t.nestedInMux ? ' (inside mux)' : ''} | Size: ${t.columns}x${t.rows} | TTY: ${t.isTTY}`);
    lines.push(`  Color: ${t.colorDepth}-bit (trueColor=${t.trueColor}) | SyncOut: ${t.synchronizedOutput} | Unicode: ${t.unicode}`);
    lines.push('');
  }

  if (report.system) {
    const s = report.system;
    lines.push(c('1', 'System & Runtime'));
    lines.push(`  Node: ${s.nodeVersion} (V8 ${s.v8Version}) | OS: ${s.platform}/${s.arch} | CPUs: ${s.cpuCount}`);
    lines.push(`  Process RSS: ${s.rssMb} MB (heap ${s.heapUsedMb}/${s.heapTotalMb} MB) | Load: ${s.load1m}, ${s.load5m}, ${s.load15m}`);
    lines.push(`  Host RAM: ${s.systemFreeMb}/${s.systemTotalMb} MB free (${s.memPressurePct}% used) | Disk free: ${s.diskFreeMb ?? '?'} MB`);
    lines.push('');
  }

  if (report.git) {
    lines.push(c('1', 'Git Workspace'));
    if (!report.git.isRepo) {
      lines.push('  Not a git repository.');
    } else {
      lines.push(`  Branch: ${report.git.branch} @ ${report.git.commit} (+${report.git.ahead}/-${report.git.behind})`);
      lines.push(`  Changes: ${report.git.totalChanged} (staged=${report.git.staged}, mod=${report.git.modified}, untracked=${report.git.untracked})`);
      lines.push(`  Stashes: ${report.git.stashCount} | Worktrees: ${report.git.worktreeCount}`);
    }
    lines.push('');
  }

  if (report.requires) {
    lines.push(c('1', 'Module Dependency Graph'));
    lines.push(`  Files checked: ${report.requires.checked} | Local edges: ${report.requires.edgeCount}`);
    lines.push(`  Missing local requires: ${report.requires.missing.length} | Cycles: ${report.requires.circular.length}`);
    for (const m of report.requires.missing.slice(0, 10)) {
      lines.push(c('31', `    MISSING: ${m.file}:${m.line} -> ${m.specifier}`));
    }
    lines.push('');
  }

  if (report.packageAudit) {
    lines.push(c('1', 'Package & Manifest Integrity'));
    lines.push(`  Package: ${report.packageAudit.name}@${report.packageAudit.version} | Valid: ${report.packageAudit.valid}`);
    if (report.packageAudit.manifest) {
      lines.push(`  Manifest: present=${report.packageAudit.manifest.present}, tracked=${report.packageAudit.manifest.trackedCount}, versionMatch=${report.packageAudit.manifest.versionMatch}`);
    }
    for (const iss of report.packageAudit.issues) {
      lines.push(c('33', `    ISSUE: ${iss}`));
    }
    lines.push('');
  }

  if (report.toolchains) {
    const avail = report.toolchains.filter((t) => t.available);
    const missing = report.toolchains.filter((t) => !t.available);
    lines.push(c('1', 'Toolchains'));
    lines.push(`  Available (${avail.length}): ${avail.map((t) => t.id).join(', ') || '(none)'}`);
    lines.push(`  Missing (${missing.length}): ${missing.map((t) => t.id).join(', ') || '(none)'}`);
    lines.push('');
  }

  if (report.score && report.score.penalties.length > 0) {
    lines.push(c('1;33', 'Penalties'));
    for (const p of report.score.penalties) lines.push(`  ${p}`);
  }

  return lines.join('\n');
}

function runFullDiagnostics(rootDir = process.cwd(), options = {}) {
  const report = {
    generatedAt: new Date().toISOString(),
    rootDir,
    terminal: probeTerminalCapabilities(),
    system: probeSystemHealth(),
    git: probeGitState(rootDir),
    requires: auditLocalRequires(rootDir),
    packageAudit: auditPackageIntegrity(rootDir),
    workspace: options.skipWorkspaceScan ? null : scanWorkspaceMetrics(rootDir),
    toolchains: options.skipToolchains ? null : probeToolchainBinaries(),
    env: verifyShadowedEnvVars(),
  };
  report.score = computeHealthScore(report);
  return report;
}

module.exports = {
  TERMINAL_SIGNATURES,
  COMPILER_PROBES,
  detectTerminalFamily,
  probeTerminalCapabilities,
  probeSystemHealth,
  probeGitState,
  probeToolchainBinaries,
  scanImportsInFile,
  extractModuleExports,
  resolveLocalModulePath,
  auditLocalRequires,
  detectImportCycles,
  auditPackageIntegrity,
  scanWorkspaceMetrics,
  checkLocalPortReachable,
  probeLocalUpstreamPorts,
  verifyShadowedEnvVars,
  computeHealthScore,
  formatDiagnosticsReport,
  runFullDiagnostics,
};

function checkNodeRuntimeCompatibility(minMajor = 18) {
  const raw = String(process.version || 'v0.0.0').replace(/^v/, '');
  const parts = raw.split('.').map((n) => Number(n) || 0);
  const major = parts[0] || 0;
  const minor = parts[1] || 0;
  const patch = parts[2] || 0;
  const supported = major >= minMajor;
  const features = {
    nodePrefixImports: major >= 16,
    fetchGlobal: typeof globalThis.fetch === 'function',
    hrtimeBigint: typeof process.hrtime.bigint === 'function',
    structuredClone: typeof globalThis.structuredClone === 'function',
    statfsSync: typeof fs.statfsSync === 'function',
    abortController: typeof globalThis.AbortController === 'function',
  };
  return {
    version: process.version,
    major,
    minor,
    patch,
    minMajor,
    supported,
    features,
    allCoreFeaturesPresent: Object.values(features).every(Boolean),
  };
}

function auditGitHooksAndIgnore(rootDir) {
  const gitignorePath = path.join(rootDir, '.gitignore');
  const hooksDir = path.join(rootDir, '.git', 'hooks');
  const ignoreRules = [];
  if (fs.existsSync(gitignorePath)) {
    const raw = fs.readFileSync(gitignorePath, 'utf8');
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      ignoreRules.push(trimmed);
    }
  }
  const activeHooks = [];
  if (fs.existsSync(hooksDir)) {
    for (const name of fs.readdirSync(hooksDir)) {
      if (name.endsWith('.sample')) continue;
      const full = path.join(hooksDir, name);
      try {
        const st = fs.statSync(full);
        if (st.isFile() && (st.mode & 0o111) !== 0) activeHooks.push(name);
      } catch (_) {}
    }
  }
  return {
    hasGitignore: fs.existsSync(gitignorePath),
    ignoreRuleCount: ignoreRules.length,
    ignoresNodeModules: ignoreRules.some((r) => r.includes('node_modules')),
    activeHooks,
  };
}

function diagnoseUpstreamConfig(env = process.env) {
  const raw = String(env.UPSTREAMS || '').trim();
  if (!raw) return { configured: false, endpoints: [], errors: [] };
  const endpoints = [];
  const errors = [];
  for (const chunk of raw.split(/[;,]+/)) {
    const item = chunk.trim();
    if (!item) continue;
    const eqIdx = item.indexOf('=');
    let prefix = 'local';
    let urlStr = item;
    if (eqIdx > 0 && !item.slice(0, eqIdx).includes('://')) {
      prefix = item.slice(0, eqIdx).trim();
      urlStr = item.slice(eqIdx + 1).trim();
    }
    try {
      const parsed = new URL(urlStr);
      endpoints.push({
        prefix,
        protocol: parsed.protocol,
        host: parsed.hostname,
        port: parsed.port ? Number(parsed.port) : (parsed.protocol === 'https:' ? 443 : 80),
        pathname: parsed.pathname,
        origin: parsed.origin,
      });
    } catch (err) {
      errors.push({ raw: item, error: err && err.message ? err.message : 'invalid URL' });
    }
  }
  return { configured: true, endpoints, errors };
}

function inspectTuiOverlayReadiness(rootDir) {
  const expectedFiles = [
    'src/index.js',
    'src/app.js',
    'src/ansi.js',
    'src/palette.js',
    'src/view-taskgraph.js',
    'src/view-evidence.js',
    'src/view-timeline.js',
    'src/view-rollback.js',
    'src/ui/loader.js',
    'src/compositor.js',
    'src/indexer.js',
    'src/hybrid-search.js',
    'src/lsp-mux.js',
    'src/bytecode-vm.js',
  ];
  const present = [];
  const missing = [];
  for (const rel of expectedFiles) {
    const full = path.join(rootDir, rel);
    if (fs.existsSync(full)) {
      const stat = fs.statSync(full);
      present.push({ file: rel, bytes: stat.size });
    } else {
      missing.push(rel);
    }
  }
  return {
    ready: missing.length === 0,
    presentCount: present.length,
    missingCount: missing.length,
    present,
    missing,
  };
}

function compareBaselineDiagnostics(prevReport, nextReport) {
  const diffs = [];
  if (!prevReport || !nextReport) return { compared: false, diffs };
  if (prevReport.score && nextReport.score && prevReport.score.score !== nextReport.score.score) {
    diffs.push({ metric: 'score', prev: prevReport.score.score, next: nextReport.score.score });
  }
  if (prevReport.requires && nextReport.requires) {
    if (prevReport.requires.missing.length !== nextReport.requires.missing.length) {
      diffs.push({ metric: 'missingRequires', prev: prevReport.requires.missing.length, next: nextReport.requires.missing.length });
    }
    if (prevReport.requires.circular.length !== nextReport.requires.circular.length) {
      diffs.push({ metric: 'circularRequires', prev: prevReport.requires.circular.length, next: nextReport.requires.circular.length });
    }
  }
  if (prevReport.workspace && nextReport.workspace) {
    if (prevReport.workspace.totalLines !== nextReport.workspace.totalLines) {
      diffs.push({ metric: 'totalLines', prev: prevReport.workspace.totalLines, next: nextReport.workspace.totalLines });
    }
    if (prevReport.workspace.totalFiles !== nextReport.workspace.totalFiles) {
      diffs.push({ metric: 'totalFiles', prev: prevReport.workspace.totalFiles, next: nextReport.workspace.totalFiles });
    }
  }
  return { compared: true, diffs };
}

function renderDiagnosticsMarkdown(report) {
  const lines = [];
  lines.push(`# HHR Diagnostics Report`);
  lines.push(``);
  lines.push(`- **Generated:** ${report.generatedAt}`);
  lines.push(`- **Root:** \`${report.rootDir}\``);
  lines.push(`- **Health Score:** ${report.score.score}/100 (${report.score.grade})`);
  lines.push(``);
  if (report.terminal) {
    lines.push(`## Terminal`);
    lines.push(`- Family: \`${report.terminal.family}\` (${report.terminal.columns}x${report.terminal.rows}, colorDepth=${report.terminal.colorDepth})`);
    lines.push(``);
  }
  if (report.requires) {
    lines.push(`## Dependency Graph`);
    lines.push(`- Checked: ${report.requires.checked} files, ${report.requires.edgeCount} edges`);
    lines.push(`- Missing: ${report.requires.missing.length}, Circular: ${report.requires.circular.length}`);
    lines.push(``);
  }
  if (report.workspace) {
    lines.push(`## Workspace`);
    lines.push(`- Files: ${report.workspace.totalFiles}, Lines: ${report.workspace.totalLines}, Bytes: ${report.workspace.totalBytes}`);
    lines.push(``);
  }
  return lines.join('\n');
}

function runQuickHealthCheck(rootDir = process.cwd()) {
  const nodeCheck = checkNodeRuntimeCompatibility(18);
  const terminal = probeTerminalCapabilities();
  const git = probeGitState(rootDir);
  const requires = auditLocalRequires(rootDir);
  const pkg = auditPackageIntegrity(rootDir);
  const overlays = inspectTuiOverlayReadiness(rootDir);
  const upstreams = diagnoseUpstreamConfig();
  const hooks = auditGitHooksAndIgnore(rootDir);
  const report = {
    generatedAt: new Date().toISOString(),
    rootDir,
    nodeCheck,
    terminal,
    git,
    requires,
    packageAudit: pkg,
    overlays,
    upstreams,
    hooks,
  };
  report.score = computeHealthScore(report);
  return report;
}

module.exports.checkNodeRuntimeCompatibility = checkNodeRuntimeCompatibility;
module.exports.auditGitHooksAndIgnore = auditGitHooksAndIgnore;
module.exports.diagnoseUpstreamConfig = diagnoseUpstreamConfig;
module.exports.inspectTuiOverlayReadiness = inspectTuiOverlayReadiness;
module.exports.compareBaselineDiagnostics = compareBaselineDiagnostics;
module.exports.renderDiagnosticsMarkdown = renderDiagnosticsMarkdown;
module.exports.runQuickHealthCheck = runQuickHealthCheck;

function auditFilePermissionsAndShebangs(rootDir) {
  const issues = [];
  const binDir = path.join(rootDir, 'bin');
  const scriptsDir = path.join(rootDir, 'scripts');
  const dirs = [binDir, scriptsDir];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (!entry.name.endsWith('.js') && !entry.name.endsWith('.sh')) continue;
      const full = path.join(dir, entry.name);
      try {
        const firstLine = fs.readFileSync(full, 'utf8').split('\n')[0] || '';
        if (!firstLine.startsWith('#!')) {
          issues.push({ file: full, issue: 'missing-shebang' });
        }
        if (process.platform !== 'win32') {
          const mode = fs.statSync(full).mode;
          if ((mode & 0o100) === 0) {
            issues.push({ file: full, issue: 'not-executable-by-owner' });
          }
        }
      } catch (err) {
        issues.push({ file: full, issue: err.message });
      }
    }
  }
  return { checkedDirs: dirs.filter((d) => fs.existsSync(d)).length, issues };
}

function summarizeDependencyFootprint(rootDir) {
  const lockPath = path.join(rootDir, 'package-lock.json');
  if (!fs.existsSync(lockPath)) {
    return { hasLockfile: false, totalLockedPackages: 0, devPackages: 0, prodPackages: 0 };
  }
  try {
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    const packages = lock.packages || {};
    let devPackages = 0;
    let prodPackages = 0;
    for (const [pkgPath, meta] of Object.entries(packages)) {
      if (!pkgPath) continue;
      if (meta && meta.dev) devPackages++;
      else prodPackages++;
    }
    return {
      hasLockfile: true,
      lockfileVersion: lock.lockfileVersion || null,
      totalLockedPackages: Math.max(0, Object.keys(packages).length - 1),
      devPackages,
      prodPackages,
    };
  } catch (err) {
    return { hasLockfile: true, parseError: err.message };
  }
}

function inspectSessionStorageDir(hhrHome = path.join(os.homedir(), '.hhr')) {
  const result = { hhrHome, exists: fs.existsSync(hhrHome), files: [], totalBytes: 0 };
  if (!result.exists) return result;
  try {
    for (const entry of fs.readdirSync(hhrHome, { withFileTypes: true })) {
      const full = path.join(hhrHome, entry.name);
      if (entry.isFile()) {
        const stat = fs.statSync(full);
        result.totalBytes += stat.size;
        result.files.push({ name: entry.name, bytes: stat.size, mtimeMs: stat.mtimeMs });
      } else if (entry.isDirectory()) {
        result.files.push({ name: entry.name + '/', directory: true });
      }
    }
  } catch (err) {
    result.error = err.message;
  }
  return result;
}

function validateJsonConfigsInDir(rootDir) {
  const checked = [];
  const invalid = [];
  const targets = ['package.json', 'manifest.json', 'tsconfig.json', 'vercel.json'];
  for (const rel of targets) {
    const full = path.join(rootDir, rel);
    if (!fs.existsSync(full)) continue;
    checked.push(rel);
    try {
      JSON.parse(fs.readFileSync(full, 'utf8'));
    } catch (err) {
      invalid.push({ file: rel, error: err.message });
    }
  }
  return { checked, invalid, ok: invalid.length === 0 };
}

function buildDoctorPayload(rootDir = process.cwd()) {
  const full = runFullDiagnostics(rootDir, { skipWorkspaceScan: false, skipToolchains: false });
  const permAudit = auditFilePermissionsAndShebangs(rootDir);
  const lockInfo = summarizeDependencyFootprint(rootDir);
  const storage = inspectSessionStorageDir();
  const jsonConfigs = validateJsonConfigsInDir(rootDir);
  return {
    ...full,
    permissions: permAudit,
    lockfile: lockInfo,
    storage,
    jsonConfigs,
  };
}

module.exports.auditFilePermissionsAndShebangs = auditFilePermissionsAndShebangs;
module.exports.summarizeDependencyFootprint = summarizeDependencyFootprint;
module.exports.inspectSessionStorageDir = inspectSessionStorageDir;
module.exports.validateJsonConfigsInDir = validateJsonConfigsInDir;
module.exports.buildDoctorPayload = buildDoctorPayload;
