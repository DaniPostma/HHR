'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT_MARKERS = ['package.json', 'pyproject.toml', 'requirements.txt', 'Cargo.toml', 'go.mod', '.git'];
const DIR_ENTRY_CANDIDATES = [
  'index.html', 'src/App.tsx', 'src/App.jsx', 'src/App.vue', 'src/index.ts', 'src/index.js',
  'src/main.py', 'app.py', 'main.py', 'server.js', 'index.js', 'index.ts', 'main.go', 'src/main.rs',
];

const EXT_LANG = {
  '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
  '.jsx': 'react-js', '.ts': 'typescript', '.tsx': 'react-ts',
  '.py': 'python', '.html': 'html', '.htm': 'html',
  '.vue': 'vue', '.svelte': 'svelte',
  '.cpp': 'cpp', '.cc': 'cpp', '.c': 'c', '.hpp': 'cpp', '.h': 'c',
  '.rs': 'rust', '.go': 'go', '.sh': 'bash', '.rb': 'ruby', '.php': 'php',
};

const GUI_LANGUAGES = new Set(['html', 'react-js', 'react-ts', 'vue', 'svelte']);

function readPreview(filePath, maxBytes = 12288) {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.allocUnsafe(maxBytes);
      const bytes = fs.readSync(fd, buf, 0, maxBytes, 0);
      return buf.subarray(0, bytes).toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return '';
  }
}

function readJsonSafe(filePath) {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return null; }
}

function findProjectRoot(startDir) {
  let cur = path.resolve(startDir);
  for (let depth = 0; depth < 6; depth += 1) {
    if (ROOT_MARKERS.some((marker) => fs.existsSync(path.join(cur, marker)))) {
      return cur;
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return path.resolve(startDir);
}

function detectFrameworks(content, pkg) {
  const frameworks = new Set();
  const deps = pkg ? { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) } : {};
  const checkDep = (name, label) => { if (Object.prototype.hasOwnProperty.call(deps, name)) frameworks.add(label); };
  checkDep('react', 'react');
  checkDep('next', 'nextjs');
  checkDep('vue', 'vue');
  checkDep('svelte', 'svelte');
  checkDep('express', 'express');
  checkDep('fastify', 'fastify');
  checkDep('ink', 'ink-tui');
  checkDep('blessed', 'blessed-tui');
  checkDep('electron', 'electron');

  const src = String(content || '');
  if (/<!doctype\s+html|<html\b|<body\b/i.test(src)) frameworks.add('html-dom');
  if (/\btkinter\b|\bcustomtkinter\b/i.test(src)) frameworks.add('tkinter');
  if (/\bPyQt[56]\b|\bPySide6\b|\bgi\.repository\b|\bGtk\b/i.test(src)) frameworks.add('desktop-gui');
  if (/\bfastapi\b|\bFastAPI\(/.test(src)) frameworks.add('fastapi');
  if (/\bflask\b|\bFlask\(/.test(src)) frameworks.add('flask');
  if (/\bexpress\(\)/.test(src)) frameworks.add('express');
  if (/\breadline\b|\bcommander\b|\byargs\b|\bargparse\b|\bclick\b|\btyper\b/.test(src)) frameworks.add('cli');
  if (/\bgtk\/gtk\.h\b|\bwebkit\b/i.test(src)) frameworks.add('gtk');
  return [...frameworks];
}

function pickRepresentativeFiles(targetDir) {
  const found = [];
  for (const rel of DIR_ENTRY_CANDIDATES) {
    const full = path.join(targetDir, rel);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) found.push(rel);
  }
  if (found.length > 0) return found.slice(0, 6);
  try {
    return fs.readdirSync(targetDir, { withFileTypes: true })
      .filter((ent) => ent.isFile() && !ent.name.startsWith('.'))
      .map((ent) => ent.name)
      .slice(0, 6);
  } catch {
    return [];
  }
}

function resolveSurfaceTag(explicitTag, language, frameworks) {
  const norm = String(explicitTag || 'auto').trim().toLowerCase();
  if (norm === 'tui' || norm === 'gui') return norm;
  if (GUI_LANGUAGES.has(language)) return 'gui';
  if (frameworks.some((f) => ['html-dom', 'react', 'nextjs', 'vue', 'svelte', 'tkinter', 'desktop-gui', 'electron', 'gtk'].includes(f))) {
    return 'gui';
  }
  return 'tui';
}

function inspectTargetForAi(targetPath, options = {}) {
  const raw = String(targetPath || '').trim();
  if (!raw) throw new Error('Target file or directory path is required.');
  const resolvedTarget = path.resolve(process.cwd(), raw);
  if (!fs.existsSync(resolvedTarget)) {
    throw new Error(`Target path does not exist: ${resolvedTarget}`);
  }
  const stat = fs.statSync(resolvedTarget);
  const isDirectory = stat.isDirectory();
  const baseDir = isDirectory ? resolvedTarget : path.dirname(resolvedTarget);
  const projectRoot = findProjectRoot(baseDir);
  const relativeTarget = path.relative(projectRoot, resolvedTarget) || '.';
  const pkg = readJsonSafe(path.join(projectRoot, 'package.json'));

  const candidateFiles = isDirectory ? pickRepresentativeFiles(resolvedTarget) : [relativeTarget];
  const primaryFileRel = isDirectory && candidateFiles.length > 0
    ? path.relative(projectRoot, path.join(resolvedTarget, candidateFiles[0]))
    : relativeTarget;
  const primaryFileAbs = path.resolve(projectRoot, primaryFileRel);
  const primaryExt = fs.existsSync(primaryFileAbs) && fs.statSync(primaryFileAbs).isFile()
    ? path.extname(primaryFileAbs).toLowerCase()
    : '';
  const preview = fs.existsSync(primaryFileAbs) && fs.statSync(primaryFileAbs).isFile()
    ? readPreview(primaryFileAbs)
    : '';

  const language = EXT_LANG[primaryExt] || (pkg ? 'javascript' : 'unknown');
  const frameworks = detectFrameworks(preview, pkg);
  const surface = resolveSurfaceTag(options.tag, language, frameworks);

  return {
    targetPath: resolvedTarget,
    relativeTarget,
    primaryFile: primaryFileRel,
    projectRoot,
    isDirectory,
    candidateFiles,
    language,
    frameworks,
    surface,
    explicitTag: options.tag && options.tag !== 'auto' ? options.tag : null,
    hasPackageJson: Boolean(pkg),
    packageName: pkg && pkg.name ? String(pkg.name) : null,
  };
}

function surfaceInstructions(surface) {
  if (surface === 'gui') {
    return [
      'Integration Surface: GUI (--add-ai-gui)',
      '- Build a clean, responsive interactive GUI chatbot widget/drawer/panel tailored to this project\'s UI stack:',
      '  * HTML/Web: toggleable floating chat button + slide-up/side panel with message history, prompt input, send button, loading state, and scoped styles matching the page.',
      '  * React/Vue/Svelte: clean standalone `<AiChatWidget />` component rendered unobtrusively with keyboard submit (`Enter`) and clear history state.',
      '  * Python Tkinter/PySide/GTK: toggleable chat drawer/frame appended cleanly without breaking existing layout.',
      '  * Backend/CLI file when `--add-ai-gui` is requested: wire a minimal self-contained local web/HTML chat UI or endpoint if none exists.',
    ].join('\n');
  }
  return [
    'Integration Surface: TUI (--add-ai-tui)',
    '- Build a crisp interactive terminal / TUI chatbot loop tailored to this project\'s language & CLI:',
    '  * Node.js/TS: `node:readline/promises` REPL loop (`--chat` flag or callable `startAiChat()` / command), clear user/assistant turns, `exit`/`/clear` handling, ANSI polish.',
    '  * Python: clean interactive terminal chat prompt loop with conversation history (`exit`/`/clear`), preserving existing main functionality.',
    '  * Web/HTML/API file when `--add-ai-tui` is requested: expose a callable `askAi()` helper + companion CLI runner script so terminal users can chat directly.',
  ].join('\n');
}

function buildAddAiPrompt(analysis) {
  const stackLine = [
    `Target: ${analysis.relativeTarget} (${analysis.isDirectory ? 'directory' : 'file'})`,
    `Language: ${analysis.language}`,
    `Frameworks detected: ${analysis.frameworks.length ? analysis.frameworks.join(', ') : 'none/stdlib'}`,
    analysis.packageName ? `Package: ${analysis.packageName}` : null,
    analysis.candidateFiles.length > 1 ? `Key files: ${analysis.candidateFiles.join(', ')}` : null,
  ].filter(Boolean).join('\n');

  return [
    'Quick AI Chatbot Integration Task:',
    '',
    stackLine,
    '',
    surfaceInstructions(analysis.surface),
    '',
    'Requirements:',
    '1. First inspect the target file (and package.json/config if present) to match code style, module format (CommonJS/ESM/TypeScript/Python/etc.), and existing UX.',
    '2. Keep dependencies minimal/zero: prefer built-in `fetch` / stdlib `urllib.request` talking to OpenAI-compatible chat completions (`AI_BASE_URL` or `OPENAI_BASE_URL` default `https://api.openai.com/v1`, `AI_API_KEY` or `OPENAI_API_KEY`, `AI_MODEL` default `gpt-4o-mini`). Include clear graceful handling when no API key is configured.',
    '3. Keep multi-turn message history (bounded) and never break existing exports, CLI flags, routes, or behavior of the target.',
    '4. If adding a helper module keeps things cleaner alongside wiring the target file, keep it small and cohesive.',
    '5. Run an appropriate syntax/build check or quick smoke test via `run_command` after editing (e.g. `node --check`, `python3 -m py_compile`, or existing tests) before finishing.',
    '6. Summarize the exact files changed and how to run or configure the integrated AI chatbot.',
  ].join('\n');
}

module.exports = {
  findProjectRoot,
  detectFrameworks,
  resolveSurfaceTag,
  inspectTargetForAi,
  buildAddAiPrompt,
};
