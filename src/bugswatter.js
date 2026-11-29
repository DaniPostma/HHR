'use strict';

// bugswatter.js — HHR 2.2.1 codebase/folder bug scanner, fuzzy directory
// resolver (with ambiguity detection), smoke-test runner, and BUGSWATTER.md
// master-prompt generator with date-stamped human-readable fix comments
// (e.g. N20Y2026 = Nov 20, 2026, O13Y2027 = Oct 13, 2027).

const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const MONTH_LETTERS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.vercel', 'coverage', '__pycache__', 'target', '.tmp-s9']);
const SOURCE_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.go', '.rs', '.sh']);

// Format e.g. Nov 20, 2026 -> N20Y2026; Oct 13, 2027 -> O13Y2027.
function formatBugStamp(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const monthLetter = MONTH_LETTERS[d.getMonth()] || 'X';
  const day = d.getDate();
  const year = d.getFullYear();
  return `${monthLetter}${day}Y${year}`;
}

function levenshtein(a, b) {
  const s = String(a || '');
  const t = String(b || '');
  const m = s.length;
  const n = t.length;
  if (!m) return n;
  if (!n) return m;
  const dp = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i += 1) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const tmp = dp[j];
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = tmp;
    }
  }
  return dp[n];
}

function listWorkspaceDirs(rootDir, maxDepth = 4, maxDirs = 300) {
  const dirs = [];
  const queue = [{ abs: rootDir, rel: '', depth: 0 }];
  while (queue.length && dirs.length < maxDirs) {
    const cur = queue.shift();
    if (cur.depth >= maxDepth) continue;
    let entries;
    try { entries = fs.readdirSync(cur.abs, { withFileTypes: true }); } catch (_) { continue; }
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      if (ent.name.startsWith('.') || SKIP_DIRS.has(ent.name)) continue;
      const abs = path.join(cur.abs, ent.name);
      const rel = cur.rel ? `${cur.rel}/${ent.name}` : ent.name;
      dirs.push({ abs, rel, name: ent.name.toLowerCase(), relLower: rel.toLowerCase() });
      queue.push({ abs, rel, depth: cur.depth + 1 });
      if (dirs.length >= maxDirs) break;
    }
  }
  return dirs;
}

// Resolve a user-supplied folder path or folder name (with typo tolerance and
// ambiguity refusal when 2+ folders have nearly identical names).
// Returns { ok: true, dir, rel, correctedFrom? } or { ok: false, reason, candidates? }.
function resolveTargetDir(cwd, rawTarget = '') {
  const clean = String(rawTarget || '').trim().replace(/^["']|["']$/g, '').replace(/\/+$/, '');
  if (!clean || clean === '.' || clean === './') {
    return { ok: true, dir: cwd, rel: '.' };
  }

  // 1. Direct exact path match (relative or absolute)
  const direct = path.resolve(cwd, clean);
  if (fs.existsSync(direct)) {
    try {
      if (fs.statSync(direct).isDirectory()) {
        const rel = path.relative(cwd, direct) || '.';
        return { ok: true, dir: direct, rel };
      }
      return { ok: false, reason: `"${clean}" is a file, not a directory. Pass a folder path or folder name.` };
    } catch (_) {}
  }

  // 2. Search workspace folders by exact basename/relpath, then fuzzy match
  const dirs = listWorkspaceDirs(cwd);
  const needle = clean.toLowerCase();

  const exactRel = dirs.filter((d) => d.relLower === needle);
  if (exactRel.length === 1) return { ok: true, dir: exactRel[0].abs, rel: exactRel[0].rel };

  const exactName = dirs.filter((d) => d.name === needle);
  if (exactName.length === 1) return { ok: true, dir: exactName[0].abs, rel: exactName[0].rel };
  if (exactName.length > 1) {
    return {
      ok: false,
      reason: `Multiple folders are named "${clean}": ${exactName.map((d) => d.rel).join(', ')}. Pass the exact path.`,
      candidates: exactName.map((d) => d.rel),
    };
  }

  // 3. Fuzzy / typo matching against folder basename and relative path
  const maxDist = Math.max(1, Math.min(3, Math.floor(needle.length * 0.4) + 1));
  const scored = [];
  for (const d of dirs) {
    const targetStr = needle.includes('/') ? d.relLower : d.name;
    const dist = levenshtein(needle, targetStr);
    const prefixBonus = targetStr.startsWith(needle) ? 0.5 : 0;
    const effectiveDist = dist - prefixBonus;
    if (dist <= maxDist || (needle.length >= 3 && targetStr.includes(needle))) {
      scored.push({ dir: d, dist, effectiveDist });
    }
  }

  if (!scored.length) {
    return { ok: false, reason: `No folder matching "${clean}" found in ${cwd}.` };
  }

  scored.sort((a, b) => a.effectiveDist - b.effectiveDist || a.dir.rel.length - b.dir.rel.length);
  const best = scored[0];
  // Refuse to guess if 2+ folders are almost identical (within 1 edit of the best match)
  const nearTies = scored.filter((item) => item.dir.abs !== best.dir.abs && Math.abs(item.effectiveDist - best.effectiveDist) <= 1.0);
  if (nearTies.length > 0 && best.dist > 0) {
    const options = [best.dir.rel, ...nearTies.slice(0, 4).map((x) => x.dir.rel)];
    return {
      ok: false,
      reason: `Ambiguous folder "${clean}" — found multiple close matches: ${options.join(', ')}. Specify the exact folder name.`,
      candidates: options,
    };
  }

  return {
    ok: true,
    dir: best.dir.abs,
    rel: best.dir.rel,
    correctedFrom: clean,
  };
}

function walkFiles(dir, maxFiles = 300) {
  const out = [];
  const stack = [dir];
  while (stack.length && out.length < maxFiles) {
    const cur = stack.pop();
    let entries;
    try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch (_) { continue; }
    for (const ent of entries) {
      if (out.length >= maxFiles) break;
      if (ent.name.startsWith('.') && ent.name !== '.hhr') continue;
      if (SKIP_DIRS.has(ent.name)) continue;
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        stack.push(full);
      } else if (ent.isFile() && SOURCE_EXTS.has(path.extname(ent.name).toLowerCase())) {
        out.push(full);
      }
    }
  }
  return out;
}

function runShellCheck(label, cmd, args, cwd, timeoutMs = 20000) {
  const started = Date.now();
  try {
    const res = spawnSync(cmd, args, {
      cwd,
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 512 * 1024,
      env: { ...process.env, CI: '1' },
    });
    const output = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
    return {
      label,
      command: [cmd, ...args].join(' '),
      ok: res.status === 0,
      exitCode: res.status == null ? -1 : res.status,
      durationMs: Date.now() - started,
      output: output.slice(0, 1800),
    };
  } catch (err) {
    return {
      label,
      command: [cmd, ...args].join(' '),
      ok: false,
      exitCode: -1,
      durationMs: Date.now() - started,
      output: String((err && err.message) || err || 'Command failed').slice(0, 800),
    };
  }
}

function detectAndRunChecks(targetDir, workspaceRoot = targetDir) {
  const checks = [];
  const checkPkg = (dir, prefix = '') => {
    const pkgFile = path.join(dir, 'package.json');
    if (!fs.existsSync(pkgFile)) return;
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
      const scripts = (pkg && pkg.scripts) || {};
      if (scripts.lint) checks.push(runShellCheck(`${prefix}lint`, 'npm', ['run', 'lint'], dir));
      if (scripts.typecheck) checks.push(runShellCheck(`${prefix}typecheck`, 'npm', ['run', 'typecheck'], dir));
      if (scripts.test && !/no tests yet/i.test(String(scripts.test))) {
        checks.push(runShellCheck(`${prefix}test`, 'npm', ['test'], dir));
      }
    } catch (_) {}
  };

  checkPkg(targetDir, '');
  if (path.resolve(targetDir) === path.resolve(workspaceRoot)) {
    const tuiDir = path.join(workspaceRoot, 'tui');
    if (fs.existsSync(tuiDir)) checkPkg(tuiDir, 'tui:');
  }

  for (const rel of ['tui-smoke.sh', 'smoke.sh', 'tui/tui-smoke.sh']) {
    const abs = path.join(targetDir, rel);
    if (fs.existsSync(abs)) {
      checks.push(runShellCheck(`smoke (${rel})`, 'bash', [abs], targetDir, 30000));
      break;
    }
  }

  const jsFiles = walkFiles(targetDir, 120).filter((f) => /\.(js|cjs|mjs)$/.test(f));
  if (jsFiles.length) {
    const failed = [];
    for (const f of jsFiles) {
      const res = spawnSync('node', ['--check', f], { cwd: targetDir, encoding: 'utf8', timeout: 3000 });
      if (res.status !== 0) failed.push(`${path.relative(targetDir, f)}: ${(res.stderr || '').trim()}`);
    }
    checks.push({
      label: `syntax (${jsFiles.length} JS files)`,
      command: `node --check (${jsFiles.length} JS files)`,
      ok: failed.length === 0,
      exitCode: failed.length === 0 ? 0 : 1,
      durationMs: 0,
      output: failed.length ? failed.join('\n').slice(0, 1500) : 'All checked files parsed cleanly.',
    });
  }

  return checks;
}

const SEVERITY_RANK = { high: 0, medium: 1, low: 2 };

function scanHotspots(targetDir) {
  const files = walkFiles(targetDir, 250);
  const hotspots = [];
  const push = (file, line, severity, kind, detail) => {
    if (hotspots.length >= 80) return;
    hotspots.push({ file: path.relative(targetDir, file) || path.basename(file), line, severity, kind, detail });
  };

  for (const file of files) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (_) { continue; }
    if (text.length > 256 * 1024) continue;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const trimmed = line.trim();
      const num = i + 1;
      if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*')) {
        if (/\b(?:TODO|FIXME|BUG|HACK|XXX)\b/.test(line)) {
          push(file, num, 'low', 'marker', trimmed.slice(0, 120));
        }
        continue;
      }
      if (/\bif\s*\(\s*[a-zA-Z_$][\w$]*\s*=\s*[^=]/.test(line) && !/=>/.test(line)) {
        push(file, num, 'high', 'assign-in-if', 'Possible accidental assignment (=) inside if() condition.');
      }
      if (/\.repeat\s*\(\s*[^0-9\s)]/.test(line) && !/Math\.max\s*\(\s*0/.test(line)) {
        push(file, num, 'high', 'unsafe-repeat', '.repeat(n) without Math.max(0, n) guard can throw RangeError.');
      }
      if (/\b(?:exec|execSync)\s*\(\s*`[^`]*\$\{/.test(line)) {
        push(file, num, 'high', 'unsafe-shell-interp', 'Shell exec with template interpolation; prefer execFile/spawnSync args array.');
      }
      if (/JSON\.parse\s*\(/.test(line) && !/try\s*\{/.test(lines.slice(Math.max(0, i - 4), i + 1).join(' '))) {
        push(file, num, 'medium', 'unguarded-json', 'JSON.parse without nearby try/catch.');
      }
      if (/\.then\s*\(/.test(line) && !/\.catch\s*\(/.test(lines.slice(i, Math.min(lines.length, i + 4)).join(' '))) {
        push(file, num, 'medium', 'unhandled-then', 'Promise .then() without nearby .catch() error handler.');
      }
      if (/catch\s*(?:\([^)]*\))?\s*\{\s*\}/.test(line)) {
        push(file, num, 'medium', 'empty-catch', 'Silent empty catch block — verify errors are not swallowed.');
      }
    }
  }

  hotspots.sort((a, b) => (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9));

  let gitDirty = [];
  try {
    const out = execFileSync('git', ['status', '--porcelain'], { cwd: targetDir, encoding: 'utf8', timeout: 2500 }).trim();
    if (out) gitDirty = out.split(/\r?\n/).slice(0, 20);
  } catch (_) {}

  return { scannedFiles: files.length, hotspots, gitDirty };
}

function buildBugswatterReport({ cwd = process.cwd(), targetDir = cwd, targetRel = '.', correctedFrom = '', focus = '', stamp = formatBugStamp(), checks = null, scan = null } = {}) {
  const resolvedChecks = Array.isArray(checks) ? checks : detectAndRunChecks(targetDir, cwd);
  const resolvedScan = scan || scanHotspots(targetDir);
  const failedChecks = resolvedChecks.filter((c) => !c.ok);

  const lines = [
    `# Bugswatter Report (${stamp})`,
    '',
    `- **Target Directory**: \`${targetDir}\` (${targetRel === '.' ? 'workspace root' : targetRel})`,
    correctedFrom ? `- **Resolved Typo**: \`${correctedFrom}\` → \`${targetRel}\`` : null,
    `- **Date Stamp**: \`${stamp}\` (Month-initial + Day + \`Y\` + Year, e.g. \`N20Y2026\` = Nov 20, 2026, \`O13Y2027\` = Oct 13, 2027)`,
    `- **Files Scanned**: ${resolvedScan.scannedFiles}`,
    focus ? `- **Focus**: ${focus}` : null,
    '',
    '## Smoke Tests & Checks',
    '',
  ].filter((x) => x !== null);

  if (!resolvedChecks.length) {
    lines.push('- No automated test/lint/smoke scripts detected.');
  } else {
    for (const c of resolvedChecks) {
      lines.push(`- ${c.ok ? 'PASS' : 'FAIL'} **${c.label}** (\`${c.command}\`, exit ${c.exitCode}, ${c.durationMs}ms)`);
      if (!c.ok && c.output) {
        lines.push('  ```');
        lines.push(...c.output.split(/\r?\n/).slice(0, 20).map((l) => `  ${l}`));
        lines.push('  ```');
      }
    }
  }

  lines.push('', '## Bug Hotspots (Prioritized by Severity)', '');
  if (!resolvedScan.hotspots.length) {
    lines.push('- No static hotspots flagged.');
  } else {
    for (const h of resolvedScan.hotspots.slice(0, 35)) {
      lines.push(`- [${h.severity.toUpperCase()}] \`${h.file}:${h.line}\` (${h.kind}) — ${h.detail}`);
    }
    if (resolvedScan.hotspots.length > 35) {
      lines.push(`- … and ${resolvedScan.hotspots.length - 35} more`);
    }
  }

  lines.push(
    '',
    '## Human-Readable Fix Comment Standard',
    '',
    'Every bug fix applied from this sweep must include a concise comment explaining **what broke** and **what changed**, tagged with the date stamp:',
    '',
    '```js',
    `// fixed ${stamp} because <root cause that caused the bug/crash>; now <clean fix>`,
    '```',
    '',
    '## Master Fix Prompt',
    '',
    `1. Scope all inspection and fixes to \`${targetRel === '.' ? 'the workspace' : targetRel}\`.`,
    '2. Fix failing smoke tests/syntax errors first, then HIGH and MEDIUM severity hotspots.',
    `3. Add a brief human-readable comment using the \`${stamp}\` stamp on each fixed line/block.`,
    '4. Re-run the smoke tests and lint/test suite to prove every fix passes.',
    ''
  );

  return {
    stamp,
    targetDir,
    targetRel,
    correctedFrom,
    checks: resolvedChecks,
    failedCount: failedChecks.length,
    scan: resolvedScan,
    markdown: lines.join('\n'),
  };
}

function writeBugswatterFile(targetDir, markdown) {
  const target = path.join(targetDir, 'BUGSWATTER.md');
  fs.writeFileSync(target, markdown, 'utf8');
  return target;
}

function buildBugswatterAgentPrompt(report, reportPath, focus = '') {
  const scope = report.targetRel && report.targetRel !== '.' ? `folder "${report.targetRel}" (${report.targetDir})` : `workspace (${report.targetDir})`;
  return [
    `Run a thorough Bugswatter sweep on ${scope} (stamp ${report.stamp}).`,
    focus ? `Extra focus: ${focus}.` : '',
    `A pre-scan and smoke-test report has been written to ${reportPath} (${report.checks.length} check(s) run, ${report.failedCount} failed, ${report.scan.hotspots.length} hotspot(s) across ${report.scan.scannedFiles} files).`,
    `Read ${reportPath}, fix failing checks and real bugs starting with HIGH severity items in ${scope}, and add a short human-readable comment right above/on each fix in this exact style:`,
    `  // fixed ${report.stamp} because <what broke or crashed>; now <what the clean fix does>`,
    `(Note: ${report.stamp} means Month-letter + Day + Y + Year, e.g. N20Y2026 for Nov 20, 2026, O13Y2027 for Oct 13, 2027.)`,
    'Do NOT add noisy comments to untouched lines. After fixing, re-run all checks/smoke tests, update BUGSWATTER.md with what was fixed and verified, and summarize the changes.',
  ].filter(Boolean).join('\n');
}

function filterWorkspaceDirs(cwd, query = '') {
  const dirs = listWorkspaceDirs(cwd, 4, 200);
  const all = [{ abs: cwd, rel: '.', name: '.', relLower: '.' }, ...dirs];
  const needle = String(query || '').trim().toLowerCase().replace(/\/+$/, '');
  if (!needle) return all;
  const maxDist = Math.max(1, Math.min(3, Math.floor(needle.length * 0.4) + 1));
  const scored = [];
  for (const d of all) {
    if (d.relLower === needle || d.name === needle) {
      scored.push({ d, score: -10 });
      continue;
    }
    if (d.name.startsWith(needle) || d.relLower.startsWith(needle)) {
      scored.push({ d, score: -5 + d.rel.length * 0.01 });
      continue;
    }
    if (d.relLower.includes(needle)) {
      scored.push({ d, score: -2 + d.rel.length * 0.01 });
      continue;
    }
    const dist = levenshtein(needle, needle.includes('/') ? d.relLower : d.name);
    if (dist <= maxDist) {
      scored.push({ d, score: dist + d.rel.length * 0.01 });
    }
  }
  scored.sort((a, b) => a.score - b.score);
  return scored.map((item) => item.d);
}

let lastBugswatterLayout = { rows: [], windowStart: 0 };
function getBugswatterLayout() { return lastBugswatterLayout; }

function renderBugswatterView({ width, height, dirs = [], selection = 0, query = '', step = 'folder', chosenDir = null, focusText = '', reportOnly = false, stamp = formatBugStamp() } = {}) {
  const theme = (() => { try { return require('./theme'); } catch (_) { return null; } })();
  const sb = (() => { try { return require('./sidebar'); } catch (_) { return null; } })();
  const fit = sb && sb.fit ? sb.fit : (v, w) => String(v || '').slice(0, w).padEnd(w);
  const visLen = sb && sb.visibleLength ? sb.visibleLength : (v) => String(v || '').length;
  const p = (name) => (theme && theme.colors && typeof theme.colors[name] === 'function' ? theme.colors[name] : (t) => String(t));
  const bold = theme && typeof theme.bold === 'function' ? theme.bold : (t) => String(t);
  const selPaint = theme && typeof theme.selected === 'function' ? theme.selected : p('accent');
  const panelPaint = p('panel');
  const border = p('border');
  const accent = p('accent');
  const dim = p('dim');
  const fg = p('fg');
  const ok = p('ok');

  const w = Math.max(28, Math.floor(Number(width) || 80));
  const h = Math.max(14, Math.floor(Number(height) || 24));
  const panelWidth = Math.min(78, w - 2);
  const inner = Math.max(18, panelWidth - 4);
  const pad = ' '.repeat(Math.max(0, Math.floor((w - panelWidth) / 2)));
  const lines = [];
  const add = (line) => lines.push(pad + line);
  const rule = (l, r) => border(l + '─'.repeat(Math.max(0, panelWidth - 2)) + r);
  const box = (text, selected = false) => {
    const body = ` ${fit(text, inner)} `;
    return border('│') + (selected ? selPaint(body) : panelPaint(body)) + border('│');
  };

  add(rule('╭', '╮'));
  const title = bold(accent(`BUGSWATTER · ${stamp}`));
  const modeTag = reportOnly ? dim('mode: report only') : ok('mode: scan + fix');
  const gap = Math.max(1, inner - visLen(title) - visLen(modeTag));
  add(box(`${title}${' '.repeat(gap)}${modeTag}`));
  add(rule('├', '┤'));

  if (step === 'focus') {
    const targetLabel = chosenDir && chosenDir.rel !== '.' ? chosenDir.rel : '. (workspace root)';
    add(box(`${ok('✓')} ${dim('Target folder:')} ${bold(fg(targetLabel))}`));
    add(box(''));
    add(box(`${accent('›')} ${bold(fg('What should Bugswatter focus on? (optional)'))}`));
    add(box(dim('  Leave empty to scan & fix everything, or type a note:')));
    add(box(`  ${accent('▏')}${fg(focusText)}${accent('▌')}`, true));
    add(box(''));
    add(rule('├', '┤'));
    add(box(dim('↵ run bugswatter · Tab toggle report-only · Esc back to folders')));
    add(rule('╰', '╯'));
    lastBugswatterLayout = { rows: [], windowStart: 0 };
    return lines;
  }

  const searchLine = query
    ? `${accent('⌕')} ${dim('Folder:')} ${fg(query)}${dim(`  ·  ${dirs.length} match${dirs.length === 1 ? '' : 'es'}`)}`
    : `${accent('⌕')} ${dim('Type folder name (typo-tolerant) or scroll:')}`;
  add(box(searchLine));
  add(rule('├', '┤'));

  const listBudget = Math.max(4, Math.min(dirs.length || 1, h - 13, 10));
  const sel = Math.max(0, Math.min(Math.max(0, dirs.length - 1), selection));
  const start = dirs.length > listBudget
    ? Math.min(Math.max(0, sel - Math.floor(listBudget / 2)), dirs.length - listBudget)
    : 0;
  const layoutRows = [];
  if (!dirs.length) {
    add(box(dim(`No folder matches "${query}". Backspace to edit.`)));
  } else {
    dirs.slice(start, start + listBudget).forEach((d, offset) => {
      const idx = start + offset;
      const selected = idx === sel;
      const label = d.rel === '.' ? '.  (whole workspace)' : `${d.rel}/`;
      const rowText = `${selected ? accent('› ') : '  '}${selected ? bold(fg(label)) : fg(label)}`;
      layoutRows.push({ lineIndex: lines.length, rowIndex: idx });
      add(box(rowText, selected));
    });
  }
  lastBugswatterLayout = { rows: layoutRows, windowStart: start };
  if (dirs.length > listBudget) {
    add(box(dim(`${start > 0 ? '↑' : ' '} ${start + 1}–${Math.min(dirs.length, start + listBudget)} of ${dirs.length} ${start + listBudget < dirs.length ? '↓' : ' '}`)));
  }

  add(rule('├', '┤'));
  add(box(dim('↑↓/wheel scroll · ↵/click pick folder · Tab toggle report-only · Esc close')));
  add(rule('╰', '╯'));
  return lines;
}

function parseStackTrace(stderr) {
  const frames = [];
  const lines = String(stderr || '').split('\n');
  const re = /(?:at\s+.*?\(?|File\s+"|-->\s+)([^\s:()"]+):(\d+)(?::(\d+))?/;
  for (const line of lines) {
    const m = re.exec(line);
    if (m) {
      frames.push({ file: m[1], line: Number(m[2]), col: m[3] ? Number(m[3]) : 1, raw: line.trim() });
    }
  }
  return frames;
}

module.exports = {
  formatBugStamp,
  listWorkspaceDirs,
  filterWorkspaceDirs,
  resolveTargetDir,
  detectAndRunChecks,
  scanHotspots,
  buildBugswatterReport,
  writeBugswatterFile,
  buildBugswatterAgentPrompt,
  renderBugswatterView,
  getBugswatterLayout,
  parseStackTrace,
};
