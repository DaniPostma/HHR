'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const FRONTMATTER_RE = /^---\s*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const PROMPT_EXTS = new Set(['.md', '.txt']);
const MAX_PROMPT_BYTES = 128 * 1024;
const PACKAGE_GUI_PROMPTS_DIR = path.resolve(__dirname, '..', '..', 'gui', 'sys_prompts');

function parsePromptFile(rawText, filename) {
  const raw = String(rawText == null ? '' : rawText);
  let name = filename.replace(/\.(md|txt)$/i, '');
  let description = '';
  let body = raw.trim();

  const fm = FRONTMATTER_RE.exec(raw);
  if (fm) {
    body = raw.slice(fm[0].length).trim();
    for (const line of fm[1].split(/\r?\n/)) {
      const m = /^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/.exec(line);
      if (!m) continue;
      const key = m[1].toLowerCase();
      const val = m[2].trim().replace(/^(?:"([\s\S]*)"|'([\s\S]*)')$/, (_, a, b) => (a === undefined ? b : a));
      if (key === 'name' && val) name = val;
      if (key === 'description' && val) description = val;
    }
  } else {
    const firstHeading = /^#\s+(.+)$/m.exec(body);
    if (firstHeading && firstHeading[1].trim()) {
      name = firstHeading[1].trim();
    }
  }

  if (!description && body) {
    const firstLine = body.split(/\r?\n/).find((l) => l.trim() && !l.trim().startsWith('#')) || '';
    description = firstLine.trim().slice(0, 120);
  }

  return { name, description, body };
}

function resolveSysPromptDirs({ cwd = '' } = {}) {
  const seen = new Set();
  const dirs = [];
  const pushDir = (d) => {
    if (!d) return;
    const abs = path.resolve(d);
    if (seen.has(abs)) return;
    seen.add(abs);
    dirs.push(abs);
  };

  if (cwd) {
    const absCwd = path.resolve(cwd);
    const localGuiDir = path.join(absCwd, 'gui');
    if (fs.existsSync(localGuiDir)) {
      pushDir(path.join(localGuiDir, 'sys_prompts'));
    }
  }
  pushDir(PACKAGE_GUI_PROMPTS_DIR);
  const homePrompts = path.join(os.homedir(), '.hhr', 'sys_prompts');
  if (fs.existsSync(homePrompts)) {
    pushDir(homePrompts);
  }

  const primaryDir = dirs[0] || PACKAGE_GUI_PROMPTS_DIR;
  return { dirs, primaryDir };
}

function sanitizePromptFilename(filename) {
  const base = path.basename(String(filename || '').trim()).replace(/[^A-Za-z0-9._-]+/g, '-');
  if (!base || base === '.' || base === '..') return '';
  if (/\.(md|txt)$/i.test(base)) return base;
  return `${base}.md`;
}

function isIgnoredPromptEntry(name) {
  const lower = String(name || '').toLowerCase();
  if (!lower || lower.startsWith('.')) return true;
  if (lower === 'readme.md' || lower === 'readme.txt') return true;
  return !PROMPT_EXTS.has(path.extname(lower));
}

function listSystemPrompts({ cwd = '' } = {}) {
  const { dirs, primaryDir } = resolveSysPromptDirs({ cwd });
  try { fs.mkdirSync(primaryDir, { recursive: true }); } catch (_) {}

  const byId = new Map();
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isFile() || isIgnoredPromptEntry(ent.name)) continue;
      if (byId.has(ent.name)) continue;
      const full = path.join(dir, ent.name);
      try {
        const st = fs.statSync(full);
        if (!st.isFile() || st.size > MAX_PROMPT_BYTES) continue;
        const raw = fs.readFileSync(full, 'utf8');
        const parsed = parsePromptFile(raw, ent.name);
        byId.set(ent.name, {
          id: ent.name,
          name: parsed.name,
          description: parsed.description || (ent.name === 'default.md' ? 'Default HHR instructions' : ''),
          file: full,
          dir,
          chars: parsed.body.length,
          isDefault: ent.name === 'default.md',
          preview: parsed.body.slice(0, 240),
        });
      } catch (_) {}
    }
  }

  const prompts = Array.from(byId.values()).sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return {
    ok: true,
    primaryDir,
    dirs,
    prompts,
  };
}

function readSystemPrompt(idOrName, { cwd = '' } = {}) {
  const key = String(idOrName || '').trim() || 'default.md';
  const listing = listSystemPrompts({ cwd });
  const match = listing.prompts.find((p) => p.id === key || p.id === `${key}.md` || p.name.toLowerCase() === key.toLowerCase());
  if (!match) {
    return { ok: false, error: `System prompt "${key}" not found.` };
  }
  try {
    const raw = fs.readFileSync(match.file, 'utf8');
    const parsed = parsePromptFile(raw, match.id);
    return {
      ok: true,
      id: match.id,
      name: parsed.name,
      description: parsed.description,
      content: parsed.body,
      raw,
      file: match.file,
      isDefault: match.isDefault,
    };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
}

function saveSystemPrompt({ filename, content, cwd = '' } = {}) {
  const safeName = sanitizePromptFilename(filename);
  if (!safeName || safeName === 'readme.md') {
    return { ok: false, error: 'Invalid prompt filename (use alphanumeric .md or .txt).' };
  }
  const text = String(content == null ? '' : content);
  if (Buffer.byteLength(text, 'utf8') > MAX_PROMPT_BYTES) {
    return { ok: false, error: 'Prompt file exceeds 128 KiB limit.' };
  }

  const { primaryDir } = resolveSysPromptDirs({ cwd });
  try {
    fs.mkdirSync(primaryDir, { recursive: true });
    const target = path.join(primaryDir, safeName);
    fs.writeFileSync(target, text, 'utf8');
    const read = readSystemPrompt(safeName, { cwd });
    return { ok: true, id: safeName, file: target, prompt: read.ok ? read : null };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
}

function deleteSystemPrompt(id, { cwd = '' } = {}) {
  const safeName = sanitizePromptFilename(id);
  if (!safeName || safeName === 'default.md') {
    return { ok: false, error: 'Cannot delete default system prompt.' };
  }
  const { dirs } = resolveSysPromptDirs({ cwd });
  let removed = false;
  for (const dir of dirs) {
    const target = path.join(dir, safeName);
    if (fs.existsSync(target)) {
      try {
        fs.unlinkSync(target);
        removed = true;
      } catch (_) {}
    }
  }
  return removed ? { ok: true, id: safeName } : { ok: false, error: `Prompt "${safeName}" not found.` };
}

module.exports = {
  PACKAGE_GUI_PROMPTS_DIR,
  resolveSysPromptDirs,
  sanitizePromptFilename,
  parsePromptFile,
  listSystemPrompts,
  readSystemPrompt,
  saveSystemPrompt,
  deleteSystemPrompt,
};
