const fs = require('fs');
const path = require('path');
const os = require('os');

let builtinSkillsModule = null;
try { builtinSkillsModule = require('./builtin-skills'); } catch (_) { builtinSkillsModule = null; }

const MAX_SKILL_BYTES = 128 * 1024;
// Skills are indexed from a small leading window of each SKILL.md. Full file
// reads happen only when a skill body is actually used, or when the
// frontmatter block crosses the window edge (exactness fallback below).
const HEADER_BYTES = 16 * 1024;
const FRONTMATTER_RE = /^---\s*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const SKILL_DIRS = [
  ['.agents', 'skills'],
  ['.claude', 'skills'],
  ['.opencode', 'skills'],
];

// Index cache, one bucket per project/home pair. Entries are kept fresh by
// stat-stamp validation (size + nanosecond mtime + inode), so repeated
// listings (keystroke suggestions, skills view, /skills) cost only readdirs
// and lstats; file contents stay deferred until first use.
const indexCache = new Map();

function roots(cwd, home) {
  const project = path.resolve(cwd || process.cwd());
  const userHome = path.resolve(home || os.homedir());
  const result = [];
  for (const base of [project, userHome]) {
    for (const parts of SKILL_DIRS) result.push(path.join(base, ...parts));
  }
  return result;
}

function safeName(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 128 &&
    name !== '.' && name !== '..' && !name.includes('/') && !name.includes('\\') &&
    !name.includes('\0') && !path.isAbsolute(name);
}

function frontmatterOf(text) {
  const match = text.match(FRONTMATTER_RE);
  if (!match) return null;
  const fields = Object.create(null);
  for (const line of match[1].split(/\r?\n/)) {
    const field = line.match(/^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/);
    if (field) fields[field[1].toLowerCase()] = field[2].trim().replace(/^(?:"([\s\S]*)"|'([\s\S]*)')$/, (_, a, b) => a === undefined ? b : a);
  }
  return { match, fields };
}

function readHead(file, size) {
  const length = Math.min(size, HEADER_BYTES);
  const buffer = Buffer.allocUnsafe(length);
  const fd = fs.openSync(file, 'r');
  try {
    const read = fs.readSync(fd, buffer, 0, length, 0);
    return { text: buffer.toString('utf8', 0, read), whole: read >= size };
  } finally {
    try { fs.closeSync(fd); } catch (_) {}
  }
}

function headerOf(file, stat) {
  try {
    let { text, whole } = readHead(file, stat.size);
    let parsed = frontmatterOf(text);
    // A partial window can cut the block short; anything touching the window
    // edge (or missing entirely) falls back to a whole-file parse so the
    // result stays byte-for-byte identical to reading the full file.
    if (!whole && (!parsed || parsed.match[0].length >= text.length)) {
      parsed = frontmatterOf(fs.readFileSync(file, 'utf8'));
    }
    if (!parsed) return null;
    const skillName = parsed.fields.name;
    const description = parsed.fields.description;
    if (!skillName || !description || /[\r\n\0]/.test(skillName)) return null;
    return { name: skillName, description };
  } catch (_) {
    return null;
  }
}

function entryOf(header, file, directory) {
  let loaded = false;
  let content;
  const entry = { name: header.name, description: header.description, path: file, directory };
  Object.defineProperty(entry, 'content', {
    enumerable: true,
    get() {
      if (!loaded) {
        try { content = fs.readFileSync(file, 'utf8'); } catch (_) { content = null; }
        loaded = true;
      }
      return content;
    },
  });
  return entry;
}

function parseSkill(file, name) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_SKILL_BYTES) return null;
    const header = headerOf(file, stat);
    if (!header) return null;
    return entryOf(header, file, name);
  } catch (_) {
    return null;
  }
}

function findInRoot(root, name) {
  if (!safeName(name)) return null;
  const resolvedRoot = path.resolve(root);
  const file = path.resolve(resolvedRoot, name, 'SKILL.md');
  const prefix = resolvedRoot + path.sep;
  if (!file.startsWith(prefix)) return null;
  // A direct `$skill-name` lookup must not follow a skill-directory symlink
  // outside the configured project or user skill root. Directory listings
  // already skip symlink entries; apply the same boundary to direct lookup.
  try {
    const realRoot = fs.realpathSync(resolvedRoot);
    const realFile = fs.realpathSync(file);
    if (!realFile.startsWith(realRoot + path.sep)) return null;
  } catch (_) {
    return null;
  }
  return parseSkill(file, name);
}

function scanSkill(root, realRoot, name) {
  if (!safeName(name)) return null;
  if (realRoot === null) return null;
  const resolvedRoot = path.resolve(root);
  const file = path.resolve(resolvedRoot, name, 'SKILL.md');
  const prefix = resolvedRoot + path.sep;
  if (!file.startsWith(prefix)) return null;
  try {
    const realFile = fs.realpathSync(file);
    if (!realFile.startsWith(realRoot + path.sep)) return null;
  } catch (_) {
    return null;
  }
  return parseSkill(file, name);
}

function fileStamp(file) {
  try {
    const stat = fs.lstatSync(file, { bigint: true });
    return `${stat.size}:${stat.mtimeNs}:${stat.ino}`;
  } catch (_) {
    return null;
  }
}

function listSkills({ cwd, home, includeBuiltin = true } = {}) {
  const project = path.resolve(cwd || process.cwd());
  const userHome = path.resolve(home || os.homedir());
  const cache = indexCache.get(`${project}\0${userHome}`) || new Map();
  const found = new Map();
  for (const root of roots(project, userHome)) {
    let entries;
    try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch (_) { continue; }
    let realRoot = null;
    try { realRoot = fs.realpathSync(root); } catch (_) { realRoot = null; }
    for (const entry of entries) {
      if (!entry.isDirectory() || !safeName(entry.name)) continue;
      const file = path.resolve(root, entry.name, 'SKILL.md');
      const stamp = fileStamp(file);
      const cached = stamp !== null ? cache.get(file) : null;
      let skill = cached && cached.stamp === stamp ? cached.entry : null;
      if (!skill) {
        skill = scanSkill(root, realRoot, entry.name);
        if (skill && stamp !== null) cache.set(file, { stamp, entry: skill });
        else cache.delete(file);
      }
      if (skill && !found.has(skill.name)) found.set(skill.name, skill);
    }
  }
  indexCache.set(`${project}\0${userHome}`, cache);
  if (includeBuiltin && builtinSkillsModule && typeof builtinSkillsModule.listBuiltinSkills === 'function') {
    for (const b of builtinSkillsModule.listBuiltinSkills()) {
      if (b && b.name && !found.has(b.name)) {
        found.set(b.name, b);
      }
    }
  }
  return Array.from(found.values()).sort((a, b) => a.name.localeCompare(b.name));
}

function getSkill(name, { cwd, home } = {}) {
  if (typeof name !== 'string' || !name.trim() || name.length > 256) return null;
  const resolved = (skill) => {
    // Force the deferred body read so callers always receive string content
    // (or no skill at all), matching the previous eager-parse contract.
    return skill && typeof skill.content === 'string' ? skill : null;
  };
  // First honor a direct directory lookup, then allow callers to use the
  // canonical frontmatter name returned by listSkills().
  if (safeName(name)) {
    for (const root of roots(cwd, home)) {
      const skill = resolved(findInRoot(root, name));
      if (skill) return skill;
    }
  }
  for (const skill of listSkills({ cwd, home, includeBuiltin: false })) {
    if (skill.name === name) return resolved(skill);
  }
  if (builtinSkillsModule && typeof builtinSkillsModule.getBuiltinSkill === 'function') {
    const builtin = builtinSkillsModule.getBuiltinSkill(name);
    if (builtin && typeof builtin.content === 'string') return builtin;
  }
  return null;
}

function exportBuiltinSkill(name = 'all', cwd = process.cwd()) {
  if (!builtinSkillsModule || typeof builtinSkillsModule.listBuiltinSkills !== 'function') {
    return { ok: false, exported: [], error: 'Built-in skills module is unavailable.' };
  }
  const cleanName = String(name || 'all').trim();
  const targets = cleanName.toLowerCase() === 'all'
    ? builtinSkillsModule.listBuiltinSkills()
    : [builtinSkillsModule.getBuiltinSkill(cleanName)].filter(Boolean);
  if (!targets.length) {
    return { ok: false, exported: [], error: `Unknown built-in skill "${cleanName}".` };
  }
  const baseRoot = path.resolve(cwd || process.cwd(), '.agents', 'skills');
  const exported = [];
  for (const skill of targets) {
    if (!safeName(skill.name)) continue;
    const dir = path.join(baseRoot, skill.name);
    const dest = path.join(dir, 'SKILL.md');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(dest, skill.content, 'utf8');
    exported.push(dest);
  }
  return { ok: true, exported, dir: baseRoot };
}

module.exports = { listSkills, getSkill, exportBuiltinSkill };
