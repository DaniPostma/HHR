'use strict';

// persistent episodic coding memory + negative-constraint blacklist + personal style fingerprint
// keeps hhr from repeating the exact same dumb hallucinations across sessions and repos
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

// default global brain path inside ~/.hhr
function defaultBrainFile() {
  return path.join(os.homedir(), '.hhr', 'brain.json');
}

// sloppy fast keyword tokenizer for fuzzy error/symptom matching
function tokenizeKeywords(text) {
  return String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9_./:-]+/)
    .filter((tok) => tok.length >= 2);
}

// deterministic sha1 id so duplicate fixes merge instead of spamming disk
function stableId(prefix, seed) {
  const hash = crypto.createHash('sha1').update(String(seed || '')).digest('hex').slice(0, 12);
  return `${prefix}-${hash}`;
}

// persistent cross-project episodic memory + failure blacklist
class EpisodicBrain {
  // initialize empty memory arrays until load() runs
  constructor(dbPath = defaultBrainFile()) {
    this.dbPath = dbPath;
    this.episodes = [];
    this.negatives = [];
    this.styleProfiles = {};
    this.postMortems = [];
    this.loaded = false;
  }

  // load persisted brain json without crashing if corrupted or missing
  load() {
    if (!this.dbPath || !fs.existsSync(this.dbPath)) {
      this.loaded = true;
      return false;
    }
    try {
      // parse persisted arrays safely
      const parsed = JSON.parse(fs.readFileSync(this.dbPath, 'utf8'));
      this.episodes = Array.isArray(parsed.episodes) ? parsed.episodes : [];
      this.negatives = Array.isArray(parsed.negatives) ? parsed.negatives : [];
      this.styleProfiles = parsed.styleProfiles && typeof parsed.styleProfiles === 'object' ? parsed.styleProfiles : {};
      this.postMortems = Array.isArray(parsed.postMortems) ? parsed.postMortems : [];
      this.loaded = true;
      return true;
    } catch (_) {
      // swallow broken json so startup never dies on corrupt ~/.hhr/brain.json
      this.loaded = true;
      return false;
    }
  }

  // atomic tmp+rename save so concurrent workers never leave half-written brain.json
  save() {
    if (!this.dbPath) return false;
    try {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
      // cap arrays at 500 entries so brain.json stays sub-millisecond to parse
      const payload = {
        version: 1,
        updatedAt: new Date().toISOString(),
        episodes: this.episodes.slice(-500),
        negatives: this.negatives.slice(-500),
        // keep style profiles and latest 300 post-mortems
        styleProfiles: this.styleProfiles,
        postMortems: this.postMortems.slice(-300),
      };
      const tmp = `${this.dbPath}.tmp.${process.pid}`;
      // write temp file then atomic rename so readers never observe half-flushed JSON
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8');
      fs.renameSync(tmp, this.dbPath);
      return true;
    } catch (_) {
      return false;
    }
  }

  // save a solved bug/fix pair or bump hit count if we solved it before
  recordEpisode(entry = {}) {
    const symptom = String(entry.symptom || '').trim();
    const fix = String(entry.fix || '').trim();
    if (!symptom || !fix) return null;
    const id = stableId('ep', `${symptom}:${fix}`);
    // deduplicate identical symptom+fix pairs
    const existing = this.episodes.find((e) => e.id === id);
    if (existing) {
      existing.hits = (existing.hits || 1) + 1;
      existing.lastUsedAt = Date.now();
      return existing;
    }
    // create fresh episode entry
    const record = {
      id,
      project: String(entry.project || ''),
      language: String(entry.language || 'js'),
      symptom, // failure signature
      fix,
      command: String(entry.command || ''),
      tags: Array.isArray(entry.tags) ? entry.tags : tokenizeKeywords(`${symptom} ${fix}`).slice(0, 12),
      hits: 1, // incremented on future recalls
      createdAt: Date.now(),
      lastUsedAt: Date.now(),
    };
    this.episodes.push(record);
    return record;
  }

  // recall top matching fixes for a failure symptom
  recallEpisodes(query, limit = 5) {
    const qTokens = new Set(tokenizeKeywords(query));
    if (qTokens.size === 0) return [];
    const scored = [];
    // score every episode by keyword overlap plus log(hits) boost
    for (const ep of this.episodes) {
      const epTokens = new Set([...(ep.tags || []), ...tokenizeKeywords(ep.symptom)]);
      let overlap = 0;
      for (const qt of qTokens) {
        if (epTokens.has(qt)) overlap++;
      }
      // boost proven multi-hit fixes over one-off accidents
      if (overlap > 0) {
        const boost = Math.min(3, Math.log2((ep.hits || 1) + 1));
        scored.push({ score: overlap + boost, episode: ep });
      }
    }
    // highest match score first
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
  }

  // blacklist a hallucinated API, broken CLI flag, or cursed import permanently
  blacklistFailure(entry = {}) {
    const pattern = String(entry.pattern || '').trim();
    const reason = String(entry.reason || '').trim();
    if (!pattern) return null;
    const id = stableId('neg', pattern);
    // bump count if already blacklisted
    const existing = this.negatives.find((n) => n.id === id);
    if (existing) {
      existing.occurrences = (existing.occurrences || 1) + 1;
      existing.lastSeenAt = Date.now();
      return existing;
    }
    // append new negative constraint
    const item = {
      id,
      kind: String(entry.kind || 'api-hallucination'),
      pattern,
      reason: reason || 'Previously failed verification', // why it failed
      replacement: String(entry.replacement || ''),
      occurrences: 1,
      createdAt: Date.now(),
      lastSeenAt: Date.now(),
    };
    // persist in active blacklist
    this.negatives.push(item);
    return item;
  }

  // scan candidate generated code against blacklisted failure patterns
  checkAgainstBlacklist(candidateText) {
    const raw = String(candidateText || '');
    const violations = [];
    for (const item of this.negatives) {
      if (item.pattern && raw.includes(item.pattern)) {
        // pack full violation metadata for auto-repair prompt
        violations.push({
          id: item.id,
          kind: item.kind,
          pattern: item.pattern,
          reason: item.reason,
          replacement: item.replacement, // optional hint for instant swap
        });
      }
    }
    return violations;
  }

  // log failed patch/hallucination post-mortem for offline tuning
  recordPostMortem(entry = {}) {
    const item = {
      id: stableId('pm', `${Date.now()}:${entry.summary || ''}`),
      ts: Date.now(),
      phase: String(entry.phase || 'unknown'),
      summary: String(entry.summary || 'unspecified failure'),
      file: String(entry.file || ''), // offending path if known
      error: String(entry.error || ''),
      wastedTokens: Math.max(0, Number(entry.wastedTokens) || 0),
      recovered: Boolean(entry.recovered),
    };
    this.postMortems.push(item);
    return item;
  }

  // fingerprint repo formatting conventions so hhr mirrors user style instead of fighting it
  analyzeProjectStyle(rootDir) {
    const srcDir = path.join(rootDir, 'src');
    const scanRoot = fs.existsSync(srcDir) ? srcDir : rootDir;
    let singleQuotes = 0;
    let doubleQuotes = 0;
    // style counters across sampled files
    let semicolons = 0;
    let noSemicolons = 0;
    let twoSpace = 0;
    let fourSpace = 0;
    let tabIndent = 0;
    let filesSampled = 0;

    // sample up to 40 JS files to detect dominant indent/quote/semi style
    const walk = (dir) => {
      if (filesSampled >= 40) return;
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
      for (const entry of entries) {
        if (filesSampled >= 40) return;
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        // build full path before checking file/dir type
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.js')) {
          filesSampled++;
          // check first 200 lines per sampled file
          const lines = fs.readFileSync(full, 'utf8').split('\n').slice(0, 200);
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('//')) continue;
            // detect indent style
            if (/^  \S/.test(line)) twoSpace++;
            else if (/^    \S/.test(line)) fourSpace++;
            else if (/^\t\S/.test(line)) tabIndent++;
            // detect semicolon preference
            if (trimmed.endsWith(';')) semicolons++;
            else if (!trimmed.endsWith('{') && !trimmed.endsWith('}') && !trimmed.endsWith(',')) noSemicolons++;
            // count single vs double quotes
            for (let i = 0; i < line.length; i++) {
              if (line[i] === "'") singleQuotes++;
              else if (line[i] === '"') doubleQuotes++;
            }
          }
        }
      }
    };
    walk(scanRoot);

    // pick winning style profile
    const indent = tabIndent > twoSpace && tabIndent > fourSpace ? 'tabs' : (fourSpace > twoSpace ? '4-spaces' : '2-spaces');
    const profile = {
      rootDir,
      filesSampled,
      indent, // winning indent convention
      quotes: singleQuotes >= doubleQuotes ? 'single' : 'double',
      semicolons: semicolons >= noSemicolons,
      analyzedAt: Date.now(),
    };
    // cache profile keyed by repo root
    this.styleProfiles[rootDir] = profile;
    return profile;
  }

  // compact stats for status/brain CLI
  stats() {
    // summarize counts across all 4 memory tables
    return {
      dbPath: this.dbPath,
      episodes: this.episodes.length,
      negatives: this.negatives.length,
      styleProfiles: Object.keys(this.styleProfiles).length,
      postMortems: this.postMortems.length,
    };
  }
}

// extract reusable coding skill templates automatically from solved multi-step transcripts
function extractSkillFromSolvedRun(runData = {}) {
  const title = String(runData.title || '').trim();
  const steps = Array.isArray(runData.steps) ? runData.steps : [];
  if (!title || steps.length === 0) return null;

  // collect unique shell commands and modified files from solved steps
  const commands = [];
  const filesTouched = new Set();
  for (const step of steps) {
    if (step && step.command) commands.push(String(step.command).trim());
    if (step && step.file) filesTouched.add(String(step.file).trim());
  }

  // slugify title for deterministic skill filename
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  return {
    id: stableId('skill', title),
    slug: slug || 'extracted-skill',
    title, // original human description
    stepCount: steps.length,
    commands: Array.from(new Set(commands)),
    filesTouched: Array.from(filesTouched), // unique file paths
    createdAt: Date.now(),
  };
}

// turn recorded post-mortems into deterministic regression test cases for verify/grounding
function generateRegressionCasesFromPostMortems(postMortems = []) {
  const cases = [];
  for (const pm of postMortems) {
    if (!pm || !pm.error) continue;
    // build compact regression spec from failed error string
    cases.push({
      id: `reg-${pm.id}`,
      phase: pm.phase || 'unknown',
      targetFile: pm.file || '',
      triggerError: pm.error, // raw error trigger
      assertion: `Must not emit ${pm.error.slice(0, 80)}`,
      createdAt: pm.ts || Date.now(),
    });
  }
  // return compiled regression cases
  return cases;
}

// score candidate episodic memories using keyword overlap, project match, and recency decay
function rankMatchingFixesByConfidence(episodes = [], query = '', currentProject = '') {
  const qTokens = new Set(tokenizeKeywords(query));
  if (qTokens.size === 0) return [];
  const now = Date.now();
  const ranked = [];

  // walk every stored episode computing overlap + project boost + time decay
  for (const ep of episodes) {
    const epTokens = new Set([...(ep.tags || []), ...tokenizeKeywords(ep.symptom), ...tokenizeKeywords(ep.fix)]);
    let overlap = 0;
    for (const qt of qTokens) {
      if (epTokens.has(qt)) overlap++;
    }
    if (overlap === 0) continue;

    // boost exact project matches and recently proven fixes
    const projectBonus = currentProject && ep.project === currentProject ? 2.5 : 0;
    const ageDays = Math.max(0, (now - (ep.lastUsedAt || ep.createdAt || now)) / 86400000);
    const recencyFactor = 1 / (1 + ageDays * 0.05);
    const hitBonus = Math.min(3, Math.log2((ep.hits || 1) + 1));
    const confidence = Number(((overlap * recencyFactor) + projectBonus + hitBonus).toFixed(3));
    ranked.push({ confidence, episode: ep });
  }

  // highest confidence fix on top
  ranked.sort((a, b) => b.confidence - a.confidence);
  return ranked;
}

// local offline documentation / man-page / RFC cache so lookups happen in <2ms
class LocalDocsCache {
  constructor(cacheDir = path.join(os.homedir(), '.hhr', 'docs-cache')) {
    this.cacheDir = cacheDir;
    this.mem = new Map();
  }

  // sanitize topic string into safe filename under docs-cache/
  keyToPath(topic) {
    const safe = String(topic || '').toLowerCase().replace(/[^a-z0-9_.-]+/g, '_').slice(0, 80);
    return path.join(this.cacheDir, `${safe || 'topic'}.json`);
  }

  // hit RAM map first, fall back to disk JSON
  get(topic) {
    if (this.mem.has(topic)) return this.mem.get(topic);
    const file = this.keyToPath(topic);
    if (!fs.existsSync(file)) return null;
    // parse disk cache safely without crashing on corrupt file
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      this.mem.set(topic, parsed);
      return parsed;
    } catch (_) {
      // treat unreadable cache file as miss
      return null;
    }
  }

  // persist cached doc snippet to RAM and disk
  put(topic, content, source = 'local') {
    const entry = { topic: String(topic), source, cachedAt: Date.now(), content: String(content || '') };
    this.mem.set(topic, entry);
    try {
      fs.mkdirSync(this.cacheDir, { recursive: true });
      fs.writeFileSync(this.keyToPath(topic), JSON.stringify(entry) + '\n', 'utf8');
    } catch (_) {}
    return entry;
  }

  // search cached docs across RAM and disk without hitting network
  searchLocal(query, limit = 10) {
    const q = String(query || '').toLowerCase();
    if (!q) return [];
    const hits = [];
    // check hot RAM entries first
    for (const [topic, entry] of this.mem.entries()) {
      if (topic.toLowerCase().includes(q) || entry.content.toLowerCase().includes(q)) {
        hits.push({ topic, source: entry.source, preview: entry.content.slice(0, 140) });
        if (hits.length >= limit) return hits;
      }
    }
    // scan cold disk cache files if limit not reached
    if (fs.existsSync(this.cacheDir)) {
      for (const file of fs.readdirSync(this.cacheDir)) {
        if (!file.endsWith('.json')) continue;
        const topic = file.slice(0, -5);
        if (this.mem.has(topic)) continue;
        // hydrate cold entry from disk and test substring match
        const entry = this.get(topic);
        if (entry && (entry.topic.toLowerCase().includes(q) || entry.content.toLowerCase().includes(q))) {
          hits.push({ topic, source: entry.source, preview: entry.content.slice(0, 140) });
          if (hits.length >= limit) return hits;
        }
      }
    }
    // return combined RAM + disk hits
    return hits;
  }
}

// track prompt variant win-rates so hhr picks sharper prompts offline
class PromptOutcomeTuner {
  constructor() {
    this.variants = new Map();
  }

  // accumulate pass rate, hallucinations, and write/read efficiency for a prompt variant
  recordOutcome(variantId, stats = {}) {
    if (!this.variants.has(variantId)) {
      this.variants.set(variantId, { id: variantId, runs: 0, firstTryPasses: 0, hallucinations: 0, totalTokensRead: 0, totalLinesWritten: 0 });
    }
    const v = this.variants.get(variantId);
    v.runs++;
    if (stats.firstTryPass) v.firstTryPasses++;
    // tally hallucination penalty and token efficiency
    v.hallucinations += Math.max(0, Number(stats.hallucinations) || 0);
    v.totalTokensRead += Math.max(0, Number(stats.tokensRead) || 0);
    v.totalLinesWritten += Math.max(0, Number(stats.linesWritten) || 0);
    return v;
  }

  // score and rank prompt variants — zero hallucinations + high write-to-read wins
  rankVariants() {
    const out = [];
    for (const v of this.variants.values()) {
      const passRate = v.runs > 0 ? v.firstTryPasses / v.runs : 0;
      const writeReadRatio = v.totalTokensRead > 0 ? v.totalLinesWritten / v.totalTokensRead : v.totalLinesWritten;
      const hallucinationPenalty = v.runs > 0 ? v.hallucinations / v.runs : 0;
      const score = (passRate * 100) + (writeReadRatio * 10) - (hallucinationPenalty * 50);
      // push ranked variant stats
      out.push({
        id: v.id,
        runs: v.runs,
        passRate: Number((passRate * 100).toFixed(1)), // percentage pass rate
        writeReadRatio: Number(writeReadRatio.toFixed(3)),
        hallucinations: v.hallucinations,
        score: Number(score.toFixed(2)),
      });
    }
    // sort highest composite score first
    out.sort((a, b) => b.score - a.score);
    return out;
  }
}

// dump brain summary as readable markdown report
function exportBrainMarkdown(brain) {
  const st = brain.stats();
  // format markdown header and aggregate counters
  const lines = [
    '# HHR Episodic Brain Summary',
    '',
    `- **Episodes:** ${st.episodes}`,
    `- **Blacklisted Failure Patterns:** ${st.negatives}`, // negative constraints count
    `- **Project Style Profiles:** ${st.styleProfiles}`,
    `- **Post-Mortems:** ${st.postMortems}`,
    '',
  ];
  // list top learned fixes
  if (brain.episodes.length > 0) {
    lines.push('## Top Learned Fixes');
    for (const ep of brain.episodes.slice(0, 15)) {
      lines.push(`- **${ep.symptom}** -> ${ep.fix} (hits: ${ep.hits})`);
    }
    lines.push('');
  }
  // list active negative constraints
  if (brain.negatives.length > 0) {
    lines.push('## Negative-Constraint Blacklist');
    for (const neg of brain.negatives.slice(0, 15)) {
      lines.push(`- \`${neg.pattern}\`: ${neg.reason}`);
    }
  }
  return lines.join('\n');
}

// merge external brain JSON without duplicating existing episode or blacklist ids
function mergeBrainSnapshots(targetBrain, externalPayload = {}) {
  let addedEpisodes = 0;
  let addedNegatives = 0;
  // deduplicate episodes by sha1 id
  for (const ep of Array.isArray(externalPayload.episodes) ? externalPayload.episodes : []) {
    if (!targetBrain.episodes.some((e) => e.id === ep.id)) {
      targetBrain.episodes.push(ep);
      addedEpisodes++;
    }
  }
  // deduplicate negative constraints by sha1 id
  for (const neg of Array.isArray(externalPayload.negatives) ? externalPayload.negatives : []) {
    if (!targetBrain.negatives.some((n) => n.id === neg.id)) {
      targetBrain.negatives.push(neg);
      addedNegatives++;
    }
  }
  return { addedEpisodes, addedNegatives };
}

// prune stale zero-hit episodes older than maxAgeDays so brain.json stays lean
function pruneStaleBrainEntries(brain, maxAgeDays = 90) {
  const cutoff = Date.now() - Math.max(1, Number(maxAgeDays) || 90) * 86400000;
  const beforeEp = brain.episodes.length;
  // keep high-hit episodes forever, drop single-hit ancient ones
  brain.episodes = brain.episodes.filter((ep) => (ep.hits || 1) > 1 || (ep.lastUsedAt || ep.createdAt || 0) >= cutoff);
  const removedEpisodes = beforeEp - brain.episodes.length;
  return { removedEpisodes, remainingEpisodes: brain.episodes.length };
}

// inject top relevant brain hints + negative warnings into a terse prompt block
function buildTerseMemoryContextBlock(brain, taskPrompt, projectDir = '') {
  const recalled = rankMatchingFixesByConfidence(brain.episodes, taskPrompt, projectDir).slice(0, 3);
  const blockLines = [];
  if (recalled.length > 0) {
    blockLines.push('[KNOWN FIXES]');
    for (const r of recalled) blockLines.push(`- ${r.episode.symptom} => ${r.episode.fix}`);
  }
  // attach top 5 high-occurrence negative constraints relevant to project
  const topNegs = brain.negatives.slice().sort((a, b) => (b.occurrences || 1) - (a.occurrences || 1)).slice(0, 5);
  if (topNegs.length > 0) {
    blockLines.push('[AVOID]');
    for (const n of topNegs) blockLines.push(`- ${n.pattern}: ${n.reason}`);
  }
  return blockLines.join('\n');
}

// generate a short style-adherence hint from analyzed project conventions
function formatStyleConstraintHint(profile) {
  if (!profile) return '';
  const semi = profile.semicolons ? 'semicolons' : 'no-semicolons';
  return `Style: indent=${profile.indent}, quotes=${profile.quotes}, ${semi} (${profile.filesSampled} files sampled)`;
}

module.exports = {
  defaultBrainFile,
  tokenizeKeywords,
  stableId,
  EpisodicBrain, // cross-project episodic store
  extractSkillFromSolvedRun,
  generateRegressionCasesFromPostMortems,
  rankMatchingFixesByConfidence,
  LocalDocsCache, // offline <2ms docs cache
  PromptOutcomeTuner,
  exportBrainMarkdown,
  mergeBrainSnapshots,
  pruneStaleBrainEntries, // stale entry GC
  buildTerseMemoryContextBlock,
  formatStyleConstraintHint,
};

// classify stderr/panic failures into deterministic repair buckets so router skips guessing
function classifyCommandFailure(stderrText, exitCode = 1) {
  const err = String(stderrText || '');
  const lower = err.toLowerCase();
  // check missing module / import errors first
  if (/cannot find module|module_not_found|no module named/i.test(err)) {
    return { category: 'missing-module', severity: 'high', retryable: false, exitCode };
  }
  // check syntax / parse blowups
  if (/syntaxerror|unexpected token|parseerror|indentationerror/i.test(err)) {
    return { category: 'syntax-error', severity: 'high', retryable: false, exitCode };
  }
  // check type / undefined property crashes
  if (/typeerror|cannot read propert|is not a function|referenceerror/i.test(err)) {
    return { category: 'runtime-type-error', severity: 'high', retryable: false, exitCode };
  }
  // check transient network / rate-limit / socket timeouts
  if (/etimedout|econnreset|econnrefused|429|rate limit|socket hang up/i.test(lower)) {
    return { category: 'transient-network', severity: 'medium', retryable: true, exitCode };
  }
  // check permission / lockfile collisions
  if (/eacces|eperm|index\.lock|ebusy/i.test(lower)) {
    return { category: 'fs-lock-or-perm', severity: 'medium', retryable: true, exitCode };
  }
  // check test assertion failures
  if (/assertionerror|expected .* to equal|test failed|err_assertion/i.test(lower)) {
    return { category: 'test-failure', severity: 'medium', retryable: false, exitCode };
  }
  // fallback unknown bucket
  return { category: 'unknown', severity: 'low', retryable: false, exitCode };
}

// inverted keyword index for sub-millisecond cross-repo memory lookups without linear scans
class CrossRepoPatternIndex {
  constructor() {
    this.tokenToIds = new Map();
    this.docs = new Map();
  }

  // insert or overwrite an episode/pattern document in the inverted index
  upsert(docId, text, meta = {}) {
    this.remove(docId);
    const tokens = Array.from(new Set(tokenizeKeywords(text)));
    this.docs.set(docId, { id: docId, text, tokens, meta });
    // register posting list entry per unique token
    for (const tok of tokens) {
      if (!this.tokenToIds.has(tok)) this.tokenToIds.set(tok, new Set());
      this.tokenToIds.get(tok).add(docId);
    }
    return tokens.length;
  }

  // delete document and clean up empty posting sets
  remove(docId) {
    const prev = this.docs.get(docId);
    if (!prev) return false;
    // unlink docId from every token posting list
    for (const tok of prev.tokens) {
      const bucket = this.tokenToIds.get(tok);
      if (!bucket) continue;
      bucket.delete(docId);
      if (bucket.size === 0) this.tokenToIds.delete(tok);
    }
    this.docs.delete(docId);
    return true;
  }

  // query inverted index returning docs sorted by matched token count
  query(queryText, limit = 10) {
    const qTokens = Array.from(new Set(tokenizeKeywords(queryText)));
    if (qTokens.length === 0) return [];
    const counts = new Map();
    // accumulate posting-list hits across query tokens
    for (const tok of qTokens) {
      const bucket = this.tokenToIds.get(tok);
      if (!bucket) continue;
      for (const id of bucket) counts.set(id, (counts.get(id) || 0) + 1);
    }
    // sort by overlap ratio descending
    const results = [];
    for (const [id, hitCount] of counts.entries()) {
      const doc = this.docs.get(id);
      if (!doc) continue;
      results.push({ id, score: Number((hitCount / qTokens.length).toFixed(3)), hitCount, meta: doc.meta, text: doc.text });
    }
    // return highest scoring inverted index hits
    results.sort((a, b) => b.score - a.score || b.hitCount - a.hitCount);
    return results.slice(0, limit);
  }
}

// extract durable lessons from a sequence of failed -> fixed tool runs in a session
function extractLessonsFromTurnTranscript(turns = []) {
  const lessons = [];
  let pendingFailure = null;
  // walk turns pairing consecutive failure -> green recovery transitions
  for (let i = 0; i < turns.length; i++) {
    const t = turns[i] || {};
    if (t.ok === false && t.error) {
      pendingFailure = t;
      continue;
    }
    // when a passing turn immediately follows a failure, record the fix!
    if (t.ok === true && pendingFailure) {
      lessons.push({
        symptom: String(pendingFailure.error).slice(0, 200),
        fix: String(t.summary || t.command || 'Applied edit').slice(0, 200),
        command: String(t.command || ''), // failing command if applicable
        file: String(t.file || pendingFailure.file || ''),
        recoveredInSteps: i - (turns.indexOf(pendingFailure)),
      });
      pendingFailure = null;
    }
  }
  return lessons;
}

// compact duplicate / near-duplicate episodes and normalize tags in place
function compactBrainEntries(brain) {
  const merged = new Map();
  let collapsed = 0;
  // fold entries that share identical normalized symptom+fix keys
  for (const ep of brain.episodes) {
    const key = `${String(ep.symptom || '').trim().toLowerCase()}::${String(ep.fix || '').trim().toLowerCase()}`;
    if (merged.has(key)) {
      const keep = merged.get(key);
      keep.hits = (keep.hits || 1) + (ep.hits || 1);
      keep.lastUsedAt = Math.max(keep.lastUsedAt || 0, ep.lastUsedAt || 0);
      collapsed++;
    } else {
      // keep first occurrence as canonical record
      merged.set(key, { ...ep });
    }
  }
  // sort compacted episodes by hit count descending
  brain.episodes = Array.from(merged.values()).sort((a, b) => (b.hits || 1) - (a.hits || 1));
  return { collapsed, remaining: brain.episodes.length };
}

// auto-harvest negative constraints from repeated post-mortem errors
function harvestNegativesFromPostMortems(brain, minRepeats = 2) {
  const freq = new Map();
  // count recurring exact error strings across post-mortems
  for (const pm of brain.postMortems) {
    const err = String(pm && pm.error || '').trim();
    if (!err) continue;
    freq.set(err, (freq.get(err) || 0) + 1);
  }
  // promote errors crossing threshold into permanent negative constraints
  const promoted = [];
  for (const [err, count] of freq.entries()) {
    if (count < minRepeats) continue;
    // register permanent pattern in negative constraint blacklist
    const item = brain.blacklistFailure({
      kind: 'recurring-postmortem',
      pattern: err.slice(0, 120),
      reason: `Seen ${count} times in post-mortem logs`,
    });
    if (item) promoted.push(item);
  }
  return promoted;
}

// build a compact semantic tag list from code diff + error message
function buildSemanticTags(codeText, errorText = '') {
  const counts = new Map();
  const combined = `${String(errorText || '')}\n${String(codeText || '')}`;
  const stopWords = new Set(['const', 'let', 'var', 'function', 'return', 'true', 'false', 'null', 'undefined', 'this', 'else', 'for', 'while', 'if']);
  // count non-stopword identifier frequency
  for (const tok of tokenizeKeywords(combined)) {
    if (tok.length < 3 || stopWords.has(tok)) continue;
    counts.set(tok, (counts.get(tok) || 0) + 1);
  }
  // return top 16 highest-frequency semantic tags
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 16)
    .map(([tok]) => tok);
}

// parse git commit log lines (format: hash|subject) to pre-seed brain with past fix patterns
function warmupBrainFromGitSubjects(brain, logLines = [], projectDir = '') {
  let added = 0;
  const fixRe = /^(?:fix|bugfix|hotfix|repair|patch)\b[:(\s]*(.+)$/i;
  // extract past fix commits into searchable episodes
  for (const line of logLines) {
    const parts = String(line || '').split('|');
    const subject = (parts[1] || parts[0] || '').trim();
    const m = fixRe.exec(subject);
    if (!m) continue;
    // store git commit fix subject as reusable episode
    const ep = brain.recordEpisode({
      project: projectDir,
      symptom: m[1].trim(), // extracted bug phrase
      fix: subject,
      tags: tokenizeKeywords(subject).slice(0, 10),
    });
    if (ep) added++;
  }
  // return warmup totals
  return { added, totalEpisodes: brain.episodes.length };
}

// track tool-call latency + error rates per tool name so sluggish tools get flagged
class ToolReliabilityTracker {
  constructor() {
    this.metrics = new Map();
  }

  // record one tool invocation outcome and duration
  record(toolName, ok, durationMs = 0) {
    if (!this.metrics.has(toolName)) {
      this.metrics.set(toolName, { name: toolName, calls: 0, failures: 0, totalMs: 0, maxMs: 0 });
    }
    const m = this.metrics.get(toolName);
    // update call counters and worst-case latency
    m.calls++;
    if (!ok) m.failures++;
    const ms = Math.max(0, Number(durationMs) || 0);
    m.totalMs += ms;
    if (ms > m.maxMs) m.maxMs = ms;
    return m;
  }

  // compute sorted reliability summary table
  report() {
    const rows = [];
    // compute per-tool success rate and average duration
    for (const m of this.metrics.values()) {
      const successRate = m.calls > 0 ? Number((((m.calls - m.failures) / m.calls) * 100).toFixed(1)) : 100;
      const avgMs = m.calls > 0 ? Math.round(m.totalMs / m.calls) : 0;
      rows.push({ name: m.name, calls: m.calls, failures: m.failures, successRate, avgMs, maxMs: m.maxMs });
    }
    rows.sort((a, b) => b.calls - a.calls);
    return rows;
  }
}

// validate candidate shell command against known cursed failure traps before firing
function preflightCheckShellCommand(brain, commandStr) {
  const cmd = String(commandStr || '').trim();
  if (!cmd) return { ok: false, reason: 'empty-command', warnings: [] };
  const blacklistHits = brain.checkAgainstBlacklist(cmd);
  const warnings = [];
  // warn if running destructive root rm -rf without target safety
  if (/\brm\s+-rf\s+\/(?:\s|$)/.test(cmd)) {
    warnings.push({ kind: 'destructive-root-rm', message: 'Refusing accidental root rm -rf /' });
  }
  return {
    ok: blacklistHits.length === 0 && warnings.length === 0,
    blacklistHits,
    warnings,
  };
}

// build a portable JSON export bundle of brain + docs cache entries
function buildPortableKnowledgeBundle(brain, docsCache = null) {
  const bundle = {
    version: 1,
    exportedAt: new Date().toISOString(),
    episodes: brain.episodes.slice(),
    negatives: brain.negatives.slice(),
    styleProfiles: { ...brain.styleProfiles },
    docs: [],
  };
  // bundle hot in-memory docs snippets if provided
  if (docsCache && docsCache.mem) {
    for (const entry of docsCache.mem.values()) bundle.docs.push(entry);
  }
  return bundle;
}

// export every brain, classifier, index, and tracker symbol cleanly
// export every brain, classifier, index, and tracker symbol cleanly
module.exports.classifyCommandFailure = classifyCommandFailure;
module.exports.CrossRepoPatternIndex = CrossRepoPatternIndex;
module.exports.extractLessonsFromTurnTranscript = extractLessonsFromTurnTranscript;
module.exports.compactBrainEntries = compactBrainEntries;
// compaction and harvesting helpers
module.exports.harvestNegativesFromPostMortems = harvestNegativesFromPostMortems;
module.exports.buildSemanticTags = buildSemanticTags;
module.exports.warmupBrainFromGitSubjects = warmupBrainFromGitSubjects;
module.exports.ToolReliabilityTracker = ToolReliabilityTracker;
module.exports.preflightCheckShellCommand = preflightCheckShellCommand;
module.exports.buildPortableKnowledgeBundle = buildPortableKnowledgeBundle;

// track recurring error -> successful patch pairs across multiple runs with decay weights
class ErrorToFixMatrix {
  constructor() {
    this.rows = new Map();
  }

  // record one error signature -> patch outcome pair
  observe(errorSig, patchSummary, succeeded) {
    const key = String(errorSig || '').trim().slice(0, 140);
    if (!key) return null;
    if (!this.rows.has(key)) this.rows.set(key, new Map());
    const patches = this.rows.get(key);
    const pKey = String(patchSummary || '').trim().slice(0, 140);
    // initialize or update hit/fail counters for this fix candidate
    if (!patches.has(pKey)) patches.set(pKey, { patch: pKey, wins: 0, losses: 0, lastAt: 0 });
    const entry = patches.get(pKey);
    if (succeeded) entry.wins++;
    else entry.losses++;
    entry.lastAt = Date.now();
    return entry;
  }

  // pick highest empirical win-rate fix for a matching error signature
  bestFixFor(errorSig) {
    const key = String(errorSig || '').trim().slice(0, 140);
    const patches = this.rows.get(key);
    if (!patches) return null;
    let best = null;
    let bestScore = -Infinity;
    // score wins minus losses with laplace smoothing
    for (const entry of patches.values()) {
      const score = (entry.wins + 1) / (entry.wins + entry.losses + 2);
      // track winning candidate
      if (score > bestScore) {
        bestScore = score;
        best = { ...entry, confidence: Number(score.toFixed(3)) };
      }
    }
    return best;
  }
}

// build a unified search query expander so "enoent" also matches "missing file" / "no such file"
const ERROR_SYNONYM_GROUPS = [
  ['enoent', 'missing', 'not found', 'no such file', 'cannot find module'],
  ['eacces', 'eperm', 'permission denied', 'readonly'],
  ['syntaxerror', 'unexpected token', 'unclosed', 'parse error'],
  ['timeout', 'etimedout', 'stalled', 'hung', 'econnreset'],
  ['oom', 'out of memory', 'heap', 'allocation failed'],
];

// expand raw query tokens using error synonym table
function expandErrorQueryTokens(queryText) {
  const base = tokenizeKeywords(queryText);
  const expanded = new Set(base);
  const lower = String(queryText || '').toLowerCase();
  // inject sibling error terms whenever any group member hits
  for (const group of ERROR_SYNONYM_GROUPS) {
    if (group.some((term) => lower.includes(term))) {
      for (const term of group) {
        for (const tok of tokenizeKeywords(term)) expanded.add(tok);
      }
    }
  }
  return Array.from(expanded);
}

// serialize episodic brain + error matrix into compact NDJSON lines for fast append/load
function exportBrainAsNdjson(brain) {
  const lines = [];
  for (const ep of brain.episodes) {
    lines.push(JSON.stringify({ kind: 'episode', data: ep }));
  }
  // append negative constraints
  for (const neg of brain.negatives) {
    lines.push(JSON.stringify({ kind: 'negative', data: neg }));
  }
  // append post-mortem rows
  for (const pm of brain.postMortems) {
    lines.push(JSON.stringify({ kind: 'postmortem', data: pm }));
  }
  return lines.join('\n') + (lines.length ? '\n' : '');
}

// hydrate an EpisodicBrain directly from NDJSON backup lines skipping corrupt rows
function importBrainFromNdjson(ndjsonText, targetBrain = new EpisodicBrain(null)) {
  let loaded = 0;
  let skipped = 0;
  // parse line by line so one mangled backup row doesn't kill restore
  for (const line of String(ndjsonText || '').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const row = JSON.parse(trimmed);
      // dispatch row by kind into targetBrain buckets
      if (row.kind === 'episode' && row.data) { targetBrain.episodes.push(row.data); loaded++; }
      else if (row.kind === 'negative' && row.data) { targetBrain.negatives.push(row.data); loaded++; }
      else if (row.kind === 'postmortem' && row.data) { targetBrain.postMortems.push(row.data); loaded++; }
      else skipped++;
    } catch (_) {
      // swallow mangled NDJSON row
      skipped++;
    }
  }
  return { loaded, skipped, brain: targetBrain };
}

// score how well a candidate code block matches a project's fingerprinted style profile
function scoreCodeAgainstStyleProfile(codeText, profile) {
  if (!profile) return { score: 100, mismatches: [] };
  const lines = String(codeText || '').split('\n');
  const mismatches = [];
  let checked = 0;
  // inspect indentation and semicolon conformance line by line
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('//')) continue;
    checked++;
    // check indent style mismatch against repo fingerprint
    if (profile.indent === '2-spaces' && /^\t/.test(raw)) {
      mismatches.push({ line: i + 1, reason: 'tab-indent-mismatch' });
    } else if (profile.indent === 'tabs' && /^  \S/.test(raw)) {
      mismatches.push({ line: i + 1, reason: 'space-indent-mismatch' });
    }
  }
  // compute 0..100 conformance score
  const penalty = Math.min(100, mismatches.length * 10);
  return { score: Math.max(0, 100 - penalty), checked, mismatches };
}

// track cross-file bug hotspots using recorded post-mortems so hhr verifies gnarly files harder
function rankBugHotspotsFromPostMortems(brain, limit = 10) {
  const counts = new Map();
  // tally failures + wasted tokens per file path
  for (const pm of brain.postMortems) {
    const file = String(pm && pm.file || '').trim();
    if (!file) continue;
    if (!counts.has(file)) counts.set(file, { file, failures: 0, wastedTokens: 0, lastError: '' });
    const row = counts.get(file);
    // accumulate failure counts and token cost
    row.failures++;
    row.wastedTokens += Number(pm.wastedTokens) || 0;
    row.lastError = pm.error || pm.summary || '';
  }
  // sort worst bug-magnet files to top
  return Array.from(counts.values())
    .sort((a, b) => b.failures - a.failures || b.wastedTokens - a.wastedTokens)
    .slice(0, limit);
}

// auto-generate terse negative-constraint prompt reminders from blacklisted patterns
function renderNegativeGuardBlock(brain, candidateFiles = []) {
  const fileHints = candidateFiles.map((f) => path.basename(String(f || ''))).filter(Boolean);
  const relevant = [];
  for (const neg of brain.negatives) {
    const pat = String(neg.pattern || '');
    const hit = fileHints.length === 0 || fileHints.some((fh) => pat.includes(fh) || String(neg.reason || '').includes(fh));
    if (hit) relevant.push(neg);
  }
  // return top 8 guardrails formatted for minimal token overhead
  return relevant
    .slice(0, 8)
    .map((n) => `DO NOT USE "${n.pattern}" (${n.reason}${n.replacement ? `; use ${n.replacement}` : ''})`)
    .join('\n');
}

// run full brain maintenance cycle: compact dupes, harvest post-mortem negatives, prune ancient 1-offs
function runBrainMaintenance(brain, options = {}) {
  const compacted = compactBrainEntries(brain);
  const harvested = harvestNegativesFromPostMortems(brain, options.minRepeats || 2);
  const pruned = pruneStaleBrainEntries(brain, options.maxAgeDays || 90);
  const saved = brain.dbPath ? brain.save() : false;
  // return full maintenance telemetry
  return {
    compacted,
    harvestedCount: harvested.length,
    pruned, // removed stale entries
    saved,
    stats: brain.stats(),
  };
}

// export matrix, NDJSON, and maintenance helpers
module.exports.ErrorToFixMatrix = ErrorToFixMatrix;
module.exports.ERROR_SYNONYM_GROUPS = ERROR_SYNONYM_GROUPS;
module.exports.expandErrorQueryTokens = expandErrorQueryTokens;
module.exports.exportBrainAsNdjson = exportBrainAsNdjson;
module.exports.importBrainFromNdjson = importBrainFromNdjson;
module.exports.scoreCodeAgainstStyleProfile = scoreCodeAgainstStyleProfile;
module.exports.rankBugHotspotsFromPostMortems = rankBugHotspotsFromPostMortems;
module.exports.renderNegativeGuardBlock = renderNegativeGuardBlock;
module.exports.runBrainMaintenance = runBrainMaintenance;

// store per-language compiler/test command memories so hhr never guesses build scripts twice
class BuildCommandMemory {
  constructor() {
    this.commandsByRepo = new Map();
  }

  // save verified passing build/test command for a workspace root
  remember(repoRoot, kind, commandStr, durationMs = 0) {
    const root = String(repoRoot || '').trim();
    if (!root || !commandStr) return null;
    if (!this.commandsByRepo.has(root)) this.commandsByRepo.set(root, {});
    const entry = { cmd: String(commandStr).trim(), durationMs: Number(durationMs) || 0, verifiedAt: Date.now() };
    this.commandsByRepo.get(root)[String(kind || 'test')] = entry;
    return entry;
  }

  // fetch cached verified command for a workspace + kind ('test' | 'lint' | 'build')
  recall(repoRoot, kind = 'test') {
    const rec = this.commandsByRepo.get(String(repoRoot || '').trim());
    return rec ? (rec[kind] || null) : null;
  }

  // export serializable repo command table
  toJSON() {
    const out = {};
    for (const [k, v] of this.commandsByRepo.entries()) out[k] = v;
    return out;
  }
}

// score context snippets so only high-signal memory fragments enter the model prompt
function pruneContextMemoriesToBudget(candidates = [], maxTokens = 400) {
  const selected = [];
  let used = 0;
  // greedily pack highest-scoring items under ~4 chars/token estimate
  const sorted = candidates.slice().sort((a, b) => (b.score || 0) - (a.score || 0));
  for (const item of sorted) {
    const txt = String(item.text || '');
    const estTokens = Math.ceil(txt.length / 4);
    // skip snippet if it overflows token cap
    if (used + estTokens > maxTokens) continue;
    selected.push(item);
    used += estTokens;
  }
  return { selected, estimatedTokens: used, budget: maxTokens };
}

// detect repeating tool-loop stalls where the agent executes identical failing commands
function detectRepeatedCommandLoop(recentCalls = [], threshold = 3) {
  const counts = new Map();
  for (const call of recentCalls) {
    if (!call || call.ok) continue;
    const key = `${String(call.tool || '')}:${String(call.argsHash || call.command || '')}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  // return any stuck failing call hitting threshold repeats
  const stuck = [];
  for (const [key, count] of counts.entries()) {
    if (count >= threshold) stuck.push({ signature: key, repeats: count });
  }
  return { stalled: stuck.length > 0, stuck };
}

// generate a structured JSON diff report between two EpisodicBrain snapshots
function diffBrainSnapshots(beforeBrain, afterBrain) {
  const beforeEpIds = new Set((beforeBrain.episodes || []).map((e) => e.id));
  const beforeNegIds = new Set((beforeBrain.negatives || []).map((n) => n.id));
  // collect newly learned episodes and blacklists
  const addedEpisodes = (afterBrain.episodes || []).filter((e) => !beforeEpIds.has(e.id));
  const addedNegatives = (afterBrain.negatives || []).filter((n) => !beforeNegIds.has(n.id));
  return {
    addedEpisodesCount: addedEpisodes.length,
    addedNegativesCount: addedNegatives.length,
    addedEpisodes,
    addedNegatives,
  };
}

// build compact CLI health summary string for `~/.hhr/brain.json`
function formatBrainStatusLine(brain) {
  const st = brain.stats();
  return `Brain: ${st.episodes} episodes | ${st.negatives} blacklisted | ${st.styleProfiles} style profiles | ${st.postMortems} post-mortems`;
}

module.exports.BuildCommandMemory = BuildCommandMemory;
module.exports.pruneContextMemoriesToBudget = pruneContextMemoriesToBudget;
module.exports.detectRepeatedCommandLoop = detectRepeatedCommandLoop;
module.exports.diffBrainSnapshots = diffBrainSnapshots;
module.exports.formatBrainStatusLine = formatBrainStatusLine;

// verify every episode, negative constraint, and post-mortem in brain has valid fields
function verifyBrainIntegrity(brain) {
  const issues = [];
  // check episodes have non-empty ids, symptoms, and fixes
  for (let i = 0; i < brain.episodes.length; i++) {
    const ep = brain.episodes[i];
    if (!ep || !ep.id || !ep.symptom || !ep.fix) {
      issues.push({ table: 'episodes', index: i, reason: 'missing-required-fields' });
    }
  }
  // check negative constraints have non-empty patterns
  for (let i = 0; i < brain.negatives.length; i++) {
    const neg = brain.negatives[i];
    if (!neg || !neg.id || !neg.pattern) {
      issues.push({ table: 'negatives', index: i, reason: 'missing-pattern' });
    }
  }
  // return overall integrity verdict
  return { ok: issues.length === 0, issueCount: issues.length, issues };
}

// group recorded post-mortems by failure phase and tally wasted tokens per phase
function summarizePostMortemsByPhase(brain) {
  const byPhase = new Map();
  for (const pm of brain.postMortems) {
    const phase = String(pm && pm.phase || 'unknown');
    if (!byPhase.has(phase)) byPhase.set(phase, { phase, count: 0, recovered: 0, wastedTokens: 0 });
    // update aggregate counters for this phase
    const bucket = byPhase.get(phase);
    bucket.count++;
    if (pm.recovered) bucket.recovered++;
    bucket.wastedTokens += Number(pm.wastedTokens) || 0;
  }
  // sort worst token-wasting phases to top
  return Array.from(byPhase.values()).sort((a, b) => b.wastedTokens - a.wastedTokens || b.count - a.count);
}

// rank cross-repo error patterns that appear across multiple distinct projects
function rankCrossProjectPatterns(brain, minProjects = 2) {
  const bySymptom = new Map();
  for (const ep of brain.episodes) {
    const key = String(ep && ep.symptom || '').trim().toLowerCase();
    if (!key) continue;
    if (!bySymptom.has(key)) bySymptom.set(key, { symptom: ep.symptom, projects: new Set(), totalHits: 0, fixes: [] });
    // attach project origin and fix text
    const bucket = bySymptom.get(key);
    if (ep.project) bucket.projects.add(ep.project);
    bucket.totalHits += Number(ep.hits) || 1;
    bucket.fixes.push(ep.fix);
  }
  // filter patterns observed across >= minProjects repositories
  const shared = [];
  for (const row of bySymptom.values()) {
    if (row.projects.size >= minProjects) {
      shared.push({ symptom: row.symptom, projectCount: row.projects.size, totalHits: row.totalHits, fixes: row.fixes });
    }
  }
  shared.sort((a, b) => b.projectCount - a.projectCount || b.totalHits - a.totalHits);
  return shared;
}

// export integrity, post-mortem summary, and cross-project rankers
module.exports.verifyBrainIntegrity = verifyBrainIntegrity;
module.exports.summarizePostMortemsByPhase = summarizePostMortemsByPhase;
module.exports.rankCrossProjectPatterns = rankCrossProjectPatterns;

// rank negative constraints by annoyance frequency so worst traps sit right at top of prompt
function rankTopNegativeTraps(brain, limit = 10) {
  return brain.negatives
    .slice()
    .sort((a, b) => (b.occurrences || 1) - (a.occurrences || 1) || (b.lastSeenAt || 0) - (a.lastSeenAt || 0))
    .slice(0, Math.max(1, Number(limit) || 10));
}

// match a stack trace file+error directly against known episodic fixes in one shot
function suggestFixForStackTrace(brain, stderrText, projectDir = '') {
  const errText = String(stderrText || '').trim();
  if (!errText) return { matched: false, suggestions: [] };
  // expand error synonyms before querying episodic fixes
  const expandedQuery = expandErrorQueryTokens(errText).join(' ');
  const matches = rankMatchingFixesByConfidence(brain.episodes, expandedQuery, projectDir).slice(0, 5);
  return {
    matched: matches.length > 0,
    classification: classifyCommandFailure(errText, 1),
    suggestions: matches.map((m) => ({
      confidence: m.confidence,
      symptom: m.episode.symptom,
      fix: m.episode.fix,
      command: m.episode.command,
    })),
  };
}

// reset volatile counters while keeping verified long-term episodes and blacklists intact
function resetTransientBrainStats(brain) {
  const clearedPostMortems = brain.postMortems.length;
  brain.postMortems = [];
  return { clearedPostMortems, preservedEpisodes: brain.episodes.length, preservedNegatives: brain.negatives.length };
}

module.exports.rankTopNegativeTraps = rankTopNegativeTraps;
module.exports.suggestFixForStackTrace = suggestFixForStackTrace;
module.exports.resetTransientBrainStats = resetTransientBrainStats;
