'use strict';

// zero-dep hybrid BM25F + camelCase symbol + 3-gram fuzzy + proximity code search engine
// DO NOT rename tokenize or searchBM25 exports or tests/run-tests.js blows up immediately
const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'have',
  'are', 'was', 'were', 'will', 'can', 'not', 'but', 'use', 'used', 'using',
]);

// strict contract helper kept clean and deterministic for tests + BM25 index
function tokenize(text) {
  return String(text || '').toLowerCase().split(/[^a-z0-9_]+/).filter(Boolean);
}

// splits camelCase, PascalCase, snake_case, and dot/slash identifiers into searchable subtokens
// raw loop instead of flaky lookbehind regexes so old/quirky runtimes behave identically
function tokenizeIdentifierParts(text) {
  const src = String(text == null ? '' : text);
  if (!src) return [];
  const out = [];
  const seen = new Set();
  const pushTok = (raw) => {
    if (!raw) return;
    const low = raw.toLowerCase();
    if (!low) return;
    if (!seen.has(low)) {
      seen.add(low);
      out.push(low);
    }
  };

  // first collect coarse alphanumeric chunks so full symbol names stay boostable
  let wordStart = -1;
  for (let i = 0; i <= src.length; i++) {
    const code = i < src.length ? src.charCodeAt(i) : 0;
    const isAlnum = (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
    if (isAlnum && wordStart === -1) {
      wordStart = i;
    } else if (!isAlnum && wordStart !== -1) {
      const coarse = src.slice(wordStart, i);
      pushTok(coarse);
      // carve camelCase & underscore sub-words out of the coarse identifier
      let partStart = 0;
      for (let j = 1; j < coarse.length; j++) {
        const prev = coarse.charCodeAt(j - 1);
        const cur = coarse.charCodeAt(j);
        const next = j + 1 < coarse.length ? coarse.charCodeAt(j + 1) : 0;
        const curIsUpper = cur >= 65 && cur <= 90;
        const prevIsLower = prev >= 97 && prev <= 122;
        const prevIsDigit = prev >= 48 && prev <= 57;
        const curIsDigit = cur >= 48 && cur <= 57;
        const nextIsLower = next >= 97 && next <= 122;
        if (cur === 95) {
          pushTok(coarse.slice(partStart, j));
          partStart = j + 1;
        } else if ((curIsUpper && (prevIsLower || prevIsDigit)) || (curIsUpper && nextIsLower && prev >= 65 && prev <= 90)) {
          pushTok(coarse.slice(partStart, j));
          partStart = j;
        } else if (curIsDigit !== prevIsDigit && cur !== 95 && prev !== 95) {
          pushTok(coarse.slice(partStart, j));
          partStart = j;
        }
      }
      if (partStart < coarse.length) pushTok(coarse.slice(partStart));
      wordStart = -1;
    }
  }
  return out;
}

// preserves ordered token stream with character offsets for proximity & snippet extraction
function tokenizeWithPositions(text) {
  const src = String(text == null ? '' : text);
  const tokens = [];
  if (!src) return tokens;
  let start = -1;
  let position = 0;
  for (let i = 0; i <= src.length; i++) {
    const code = i < src.length ? src.charCodeAt(i) : 0;
    const isWord = (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
    if (isWord && start === -1) {
      start = i;
    } else if (!isWord && start !== -1) {
      const raw = src.slice(start, i);
      tokens.push({ term: raw.toLowerCase(), raw, pos: position, start, end: i });
      position += 1;
      start = -1;
    }
  }
  return tokens;
}

// builds padded character 3-grams for ultra-fast typo candidate pruning before edit-distance math
function extractTrigrams(term) {
  const clean = String(term || '').toLowerCase().trim();
  if (!clean) return [];
  const padded = `^${clean}$`;
  const grams = [];
  const seen = new Set();
  if (padded.length < 3) {
    grams.push(padded);
    return grams;
  }
  for (let i = 0; i <= padded.length - 3; i++) {
    const g = padded.slice(i, i + 3);
    if (!seen.has(g)) {
      seen.add(g);
      grams.push(g);
    }
  }
  return grams;
}

// Damerau-Levenshtein with early cutoff when edit distance blows past maxDist (catches transpositions like "pritn")
function boundedEditDistance(a, b, maxDist = 2) {
  const s1 = String(a || '');
  const s2 = String(b || '');
  const len1 = s1.length;
  const len2 = s2.length;
  if (s1 === s2) return 0;
  const limit = Math.max(0, Math.floor(Number(maxDist) || 0));
  if (Math.abs(len1 - len2) > limit) return limit + 1;
  if (!len1) return len2;
  if (!len2) return len1;

  // allocate explicit 2D matrix bc rolling 1D breaks adjacent swaps cleanly
  const dp = new Array(len1 + 1);
  for (let i = 0; i <= len1; i++) {
    dp[i] = new Array(len2 + 1).fill(0);
    dp[i][0] = i;
  }
  for (let j = 0; j <= len2; j++) dp[0][j] = j;

  for (let i = 1; i <= len1; i++) {
    let rowMin = limit + 1;
    const c1 = s1.charCodeAt(i - 1);
    for (let j = 1; j <= len2; j++) {
      const c2 = s2.charCodeAt(j - 1);
      const cost = c1 === c2 ? 0 : 1;
      let val = dp[i - 1][j] + 1;
      const ins = dp[i][j - 1] + 1;
      const sub = dp[i - 1][j - 1] + cost;
      if (ins < val) val = ins;
      if (sub < val) val = sub;
      // adjacent character transposition costs 1 instead of 2
      if (i > 1 && j > 1 && c1 === s2.charCodeAt(j - 2) && s1.charCodeAt(i - 2) === c2) {
        const trans = dp[i - 2][j - 2] + cost;
        if (trans < val) val = trans;
      }
      dp[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > limit) return limit + 1;
  }
  return dp[len1][len2];
}

// scores camelCase abbreviation queries like "rTP" -> "renderTranscriptPanel" or "btf" -> "buildToolFooter"
function scoreSubsequence(query, target) {
  const q = String(query || '');
  const t = String(target || '');
  if (!q || !t || q.length > t.length) return 0;
  const qLow = q.toLowerCase();
  const tLow = t.toLowerCase();
  if (tLow === qLow) return q === t ? 12 : 10;
  if (tLow.startsWith(qLow)) return 6 + Math.min(3, q.length / Math.max(1, t.length));

  let qi = 0;
  let score = 0;
  let consecutive = 0;
  let lastMatch = -2;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (tLow[ti] === qLow[qi]) {
      // boundary boost for camelCase humps, underscores, slashes, dots
      const prev = ti > 0 ? t[ti - 1] : '';
      const ch = t[ti];
      const isBoundary = ti === 0 || prev === '_' || prev === '-' || prev === '/' || prev === '.' || (ch >= 'A' && ch <= 'Z' && prev >= 'a' && prev <= 'z');
      if (ti === lastMatch + 1) {
        consecutive += 1;
        score += 1.5 + Math.min(2, consecutive * 0.4);
      } else {
        consecutive = 0;
        score += isBoundary ? 2.2 : 0.6;
      }
      if (q[qi] === ch) score += 0.3;
      lastMatch = ti;
      qi += 1;
    }
  }
  if (qi < q.length) return 0;
  // penalize overly sparse matches scattered across massive filenames
  const span = Math.max(1, lastMatch + 1);
  return (score * (q.length / span)) / Math.max(1, Math.log2(t.length + 2));
}

// manual query parser supporting "quoted phrases", -negations, ext:.js, path:src/ui, sym:foo, lang:js
function parseStructuredQuery(rawQuery) {
  const src = String(rawQuery == null ? '' : rawQuery).trim();
  const res = {
    raw: src,
    terms: [],
    phrases: [],
    excludes: [],
    filters: { ext: [], path: [], lang: [], sym: [] },
  };
  if (!src) return res;

  let i = 0;
  while (i < src.length) {
    while (i < src.length && /\s/.test(src[i])) i += 1;
    if (i >= src.length) break;

    if (src[i] === '"') {
      let end = i + 1;
      while (end < src.length && src[end] !== '"') end += 1;
      const phrase = src.slice(i + 1, end).trim();
      if (phrase) res.phrases.push(phrase.toLowerCase());
      i = end + 1;
      continue;
    }

    let tokenEnd = i;
    while (tokenEnd < src.length && !/\s/.test(src[tokenEnd])) tokenEnd += 1;
    const tok = src.slice(i, tokenEnd);
    i = tokenEnd;

    if (tok.startsWith('-') && tok.length > 1) {
      const neg = tok.slice(1).toLowerCase();
      if (neg) res.excludes.push(neg);
      continue;
    }
    const colon = tok.indexOf(':');
    if (colon > 0 && colon < tok.length - 1) {
      const prefix = tok.slice(0, colon).toLowerCase();
      const val = tok.slice(colon + 1).toLowerCase();
      if (prefix === 'ext' || prefix === 'extension') {
        res.filters.ext.push(val.startsWith('.') ? val : `.${val}`);
        continue;
      }
      if (prefix === 'path' || prefix === 'dir' || prefix === 'in') {
        res.filters.path.push(val);
        continue;
      }
      if (prefix === 'lang' || prefix === 'language') {
        res.filters.lang.push(val);
        continue;
      }
      if (prefix === 'sym' || prefix === 'symbol') {
        res.filters.sym.push(val);
        res.terms.push(val);
        continue;
      }
    }
    res.terms.push(tok.toLowerCase());
  }
  return res;
}

// preserves original searchBM25 signature & ranking while hardening malformed inputs against NaN/crashes
function searchBM25(docs, query, k1 = 1.5, b = 0.75) {
  const safeDocs = Array.isArray(docs) ? docs : [];
  const qTokens = tokenize(query);
  if (!qTokens.length || !safeDocs.length) return [];
  const safeK1 = Number.isFinite(Number(k1)) && Number(k1) >= 0 ? Number(k1) : 1.5;
  const safeB = Number.isFinite(Number(b)) ? Math.max(0, Math.min(1, Number(b))) : 0.75;
  const N = safeDocs.length;
  const docTokens = new Array(N);
  let totalLen = 0;
  for (let i = 0; i < N; i++) {
    const doc = safeDocs[i];
    const body = doc && typeof doc === 'object' ? (doc.text || doc.body || '') : String(doc || '');
    const toks = tokenize(body);
    docTokens[i] = toks;
    totalLen += toks.length;
  }
  const avgdl = totalLen / N || 1;

  const uniqueQ = Array.from(new Set(qTokens));
  const df = new Map();
  for (let qi = 0; qi < uniqueQ.length; qi++) {
    const qt = uniqueQ[qi];
    let count = 0;
    for (let di = 0; di < N; di++) {
      const dt = docTokens[di];
      for (let ti = 0; ti < dt.length; ti++) {
        if (dt[ti] === qt) { count += 1; break; }
      }
    }
    df.set(qt, count);
  }

  const scored = [];
  for (let idx = 0; idx < N; idx++) {
    const doc = safeDocs[idx];
    const dt = docTokens[idx];
    const dl = dt.length || 1;
    // build single-pass frequency map instead of O(Q*L) inner .filter loops
    const tfMap = new Map();
    for (let ti = 0; ti < dt.length; ti++) {
      const term = dt[ti];
      tfMap.set(term, (tfMap.get(term) || 0) + 1);
    }
    let score = 0;
    for (let qi = 0; qi < qTokens.length; qi++) {
      const qt = qTokens[qi];
      const f = tfMap.get(qt) || 0;
      if (!f) continue;
      const nq = df.get(qt) || 0;
      const idf = Math.log(1 + (N - nq + 0.5) / (nq + 0.5));
      score += idf * ((f * (safeK1 + 1)) / (f + safeK1 * (1 - safeB + safeB * (dl / avgdl))));
    }
    if (score > 0) {
      scored.push({ id: doc && doc.id !== undefined ? doc.id : idx, score });
    }
  }
  scored.sort((a, bItem) => bItem.score - a.score);
  return scored;
}

// stateful multi-field hybrid index: inverted postings + 3-gram fuzzy bucket + camelCase + proximity + snippets
class HybridCorpusIndex {
  constructor(options = {}) {
    this.k1 = Number.isFinite(Number(options.k1)) && Number(options.k1) >= 0 ? Number(options.k1) : 1.5;
    this.b = Number.isFinite(Number(options.b)) ? Math.max(0, Math.min(1, Number(options.b))) : 0.75;
    this.fieldWeights = {
      path: 3.0,
      symbols: 2.6,
      comments: 0.85,
      body: 1.0,
      ...(options.fieldWeights && typeof options.fieldWeights === 'object' ? options.fieldWeights : {}),
    };
    this.docs = new Map();
    this.postings = new Map(); // term -> Map(docId -> { tf, fields: {path,symbols,body}, positions: [] })
    this.trigrams = new Map(); // 3gram -> Set(vocabTerm)
    this.vocab = new Set();
    this.avgFieldLen = { path: 1, symbols: 1, body: 1 };
    this.totalIndexedChars = 0;
  }

  addDocument(doc) {
    if (!doc || typeof doc !== 'object') return false;
    const id = String(doc.id != null ? doc.id : doc.path || '');
    if (!id) return false;
    if (this.docs.has(id)) this.removeDocument(id);

    const filePath = String(doc.path || id);
    const body = String(doc.text || doc.body || '');
    const ext = pathExtLower(filePath);
    const symbolsList = Array.isArray(doc.symbols) && doc.symbols.length
      ? doc.symbols.map((s) => String(s || ''))
      : extractQuickSymbolNames(body);

    const pathTokens = tokenizeIdentifierParts(filePath);
    const symbolTokens = tokenizeIdentifierParts(symbolsList.join(' '));
    const bodyTokenObjs = tokenizeWithPositions(body);
    const bodySubTokens = tokenizeIdentifierParts(body);

    const record = {
      id,
      path: filePath,
      ext,
      lang: String(doc.lang || inferLangFromExt(ext)),
      text: body,
      symbols: symbolsList,
      pathLen: pathTokens.length || 1,
      symbolLen: symbolTokens.length || 1,
      bodyLen: bodyTokenObjs.length || 1,
      charLen: body.length,
    };
    this.docs.set(id, record);
    this.totalIndexedChars += body.length;

    const addTermPosting = (term, fieldName, pos = -1) => {
      if (!term) return;
      if (!this.vocab.has(term)) {
        this.vocab.add(term);
        const grams = extractTrigrams(term);
        for (let g = 0; g < grams.length; g++) {
          let set = this.trigrams.get(grams[g]);
          if (!set) { set = new Set(); this.trigrams.set(grams[g], set); }
          set.add(term);
        }
      }
      let docMap = this.postings.get(term);
      if (!docMap) {
        docMap = new Map();
        this.postings.set(term, docMap);
      }
      let entry = docMap.get(id);
      if (!entry) {
        entry = { path: 0, symbols: 0, body: 0, positions: [] };
        docMap.set(id, entry);
      }
      entry[fieldName] += 1;
      if (pos >= 0 && entry.positions.length < 128) entry.positions.push(pos);
    };

    for (let i = 0; i < pathTokens.length; i++) addTermPosting(pathTokens[i], 'path');
    for (let i = 0; i < symbolTokens.length; i++) addTermPosting(symbolTokens[i], 'symbols');
    for (let i = 0; i < bodyTokenObjs.length; i++) addTermPosting(bodyTokenObjs[i].term, 'body', bodyTokenObjs[i].pos);
    for (let i = 0; i < bodySubTokens.length; i++) {
      // record split camelCase subtokens with smaller tf contribution when distinct from raw tokens
      addTermPosting(bodySubTokens[i], 'body');
    }

    this._recomputeAverages();
    return true;
  }

  removeDocument(docId) {
    const id = String(docId || '');
    const old = this.docs.get(id);
    if (!old) return false;
    this.docs.delete(id);
    this.totalIndexedChars = Math.max(0, this.totalIndexedChars - (old.charLen || 0));
    for (const [term, docMap] of this.postings.entries()) {
      if (docMap.delete(id) && docMap.size === 0) {
        this.postings.delete(term);
        this.vocab.delete(term);
        const grams = extractTrigrams(term);
        for (let g = 0; g < grams.length; g += 1) {
          const bucket = this.trigrams.get(grams[g]);
          if (bucket) {
            bucket.delete(term);
            if (bucket.size === 0) this.trigrams.delete(grams[g]);
          }
        }
      }
    }
    this._recomputeAverages();
    return true;
  }

  bulkIndex(docs) {
    const list = Array.isArray(docs) ? docs : [];
    let count = 0;
    for (let i = 0; i < list.length; i++) {
      if (this.addDocument(list[i])) count += 1;
    }
    return count;
  }

  _recomputeAverages() {
    const n = this.docs.size;
    if (!n) {
      this.avgFieldLen = { path: 1, symbols: 1, body: 1 };
      return;
    }
    let sumPath = 0;
    let sumSym = 0;
    let sumBody = 0;
    for (const d of this.docs.values()) {
      sumPath += d.pathLen;
      sumSym += d.symbolLen;
      sumBody += d.bodyLen;
    }
    this.avgFieldLen = {
      path: sumPath / n || 1,
      symbols: sumSym / n || 1,
      body: sumBody / n || 1,
    };
  }

  // fast 3-gram candidate prune -> exact bounded Damerau-Levenshtein fuzzy recovery
  suggestFuzzy(rawTerm, options = {}) {
    const query = String(rawTerm || '').toLowerCase().trim();
    if (!query) return [];
    const maxDist = Math.max(1, Math.min(3, Math.floor(Number(options.maxDist) || (query.length <= 4 ? 1 : 2))));
    const limit = Math.max(1, Math.min(25, Math.floor(Number(options.limit) || 8)));
    const qGrams = extractTrigrams(query);
    const candidateHits = new Map();

    for (let i = 0; i < qGrams.length; i++) {
      const bucket = this.trigrams.get(qGrams[i]);
      if (!bucket) continue;
      for (const term of bucket) {
        candidateHits.set(term, (candidateHits.get(term) || 0) + 1);
      }
    }

    const minShared = Math.max(1, Math.floor(qGrams.length * 0.25));
    const scored = [];
    for (const [term, shared] of candidateHits.entries()) {
      if (shared < minShared && Math.abs(term.length - query.length) > 1) continue;
      const dist = boundedEditDistance(query, term, maxDist);
      if (dist <= maxDist) {
        const df = (this.postings.get(term) && this.postings.get(term).size) || 1;
        scored.push({
          term,
          distance: dist,
          sharedTrigrams: shared,
          docFreq: df,
          score: (maxDist + 1 - dist) * 10 + shared * 0.5 + Math.log1p(df),
        });
      }
    }
    scored.sort((a, b) => (a.distance - b.distance) || (b.score - a.score));
    return scored.slice(0, limit);
  }

  search(rawQuery, options = {}) {
    const parsed = parseStructuredQuery(rawQuery);
    const limit = Math.max(1, Math.min(100, Math.floor(Number(options.limit) || 20)));
    const allowFuzzy = options.fuzzy !== false;
    const N = this.docs.size;
    if (!N) return [];

    // pre-filter candidate docs using structured path/ext/lang/negation qualifiers
    const eligible = [];
    for (const doc of this.docs.values()) {
      if (parsed.filters.ext.length && !parsed.filters.ext.includes(doc.ext)) continue;
      if (parsed.filters.lang.length && !parsed.filters.lang.includes(doc.lang)) continue;
      if (parsed.filters.path.length && !parsed.filters.path.some((p) => doc.path.toLowerCase().includes(p))) continue;
      const bodyLow = doc.text.toLowerCase();
      if (parsed.excludes.length && parsed.excludes.some((ex) => doc.path.toLowerCase().includes(ex) || bodyLow.includes(ex))) continue;
      if (parsed.phrases.length && !parsed.phrases.every((ph) => bodyLow.includes(ph))) continue;
      eligible.push(doc);
    }
    if (!eligible.length) return [];

    // expand query terms with camelCase parts and optional fuzzy fallback when exact postings miss
    const expandedTerms = [];
    for (let i = 0; i < parsed.terms.length; i++) {
      const t = parsed.terms[i];
      expandedTerms.push({ term: t, groupIdx: i, weight: STOPWORDS.has(t) ? 0.35 : 1.0, exact: true });
      const parts = tokenizeIdentifierParts(t);
      for (let p = 0; p < parts.length; p++) {
        if (parts[p] !== t) expandedTerms.push({ term: parts[p], groupIdx: i, weight: 0.65, exact: false });
      }
      if (allowFuzzy && (!this.postings.has(t) || this.postings.get(t).size === 0)) {
        const fuzzyMatches = this.suggestFuzzy(t, { limit: 3 });
        for (let f = 0; f < fuzzyMatches.length; f++) {
          expandedTerms.push({ term: fuzzyMatches[f].term, groupIdx: i, weight: 0.45 / (fuzzyMatches[f].distance + 1), exact: false, fuzzyFrom: t });
        }
      }
    }

    const results = [];
    for (let di = 0; di < eligible.length; di++) {
      const doc = eligible[di];
      let totalScore = 0;
      const matchedTerms = [];
      const matchedGroups = new Set();
      const clusterEntries = [];

      for (let qi = 0; qi < expandedTerms.length; qi++) {
        const qt = expandedTerms[qi];
        const postingMap = this.postings.get(qt.term);
        const posting = postingMap ? postingMap.get(doc.id) : null;
        if (!posting) continue;
        const df = postingMap.size || 1;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));

        // BM25F multi-field normalized term weight across path, symbols, and body
        const pseudoTf =
          this.fieldWeights.path * (posting.path / (1 - this.b + this.b * (doc.pathLen / this.avgFieldLen.path))) +
          this.fieldWeights.symbols * (posting.symbols / (1 - this.b + this.b * (doc.symbolLen / this.avgFieldLen.symbols))) +
          this.fieldWeights.body * (posting.body / (1 - this.b + this.b * (doc.bodyLen / this.avgFieldLen.body)));

        const fieldScore = idf * ((pseudoTf * (this.k1 + 1)) / (pseudoTf + this.k1));
        totalScore += fieldScore * qt.weight;
        matchedTerms.push(qt.term);
        matchedGroups.add(qt.groupIdx);
        for (let p = 0; p < posting.positions.length && p < 16; p++) {
          clusterEntries.push({ pos: posting.positions[p], groupIdx: qt.groupIdx });
        }
      }

      // subsequence abbreviation boost against path & exported symbol names (e.g. "lspm" -> LspMultiplexer)
      if (parsed.terms.length === 1) {
        const qSingle = parsed.terms[0];
        const pathSub = scoreSubsequence(qSingle, doc.path);
        if (pathSub > 0) totalScore += pathSub * 0.9;
        for (let si = 0; si < doc.symbols.length; si++) {
          const symSub = scoreSubsequence(qSingle, doc.symbols[si]);
          if (symSub > 0) totalScore += symSub * 1.1;
        }
      }

      // reward documents where >= 2 distinct query terms appear tightly clustered near each other
      if (matchedGroups.size >= 2 && clusterEntries.length >= 2) {
        clusterEntries.sort((a, b) => a.pos - b.pos);
        let minSpan = Infinity;
        for (let i = 1; i < clusterEntries.length; i++) {
          if (clusterEntries[i].groupIdx === clusterEntries[i - 1].groupIdx) continue;
          const gap = clusterEntries[i].pos - clusterEntries[i - 1].pos;
          if (gap > 0 && gap < minSpan) minSpan = gap;
        }
        if (minSpan < 16) totalScore += (16 - minSpan) * 0.22;
      }

      // filter-only queries (e.g. "ext:.js path:src/ui") still match eligible files cleanly
      if (parsed.terms.length === 0 && parsed.phrases.length === 0) {
        totalScore += 1;
      } else if (parsed.phrases.length > 0) {
        totalScore += parsed.phrases.length * 4;
      }

      if (totalScore > 0) {
        results.push({
          id: doc.id,
          path: doc.path,
          score: Number(totalScore.toFixed(4)),
          matchedTerms: Array.from(new Set(matchedTerms)),
          snippet: extractBestSnippet(doc.text, parsed.terms.concat(parsed.phrases)),
        });
      }
    }

    results.sort((a, b) => b.score - a.score);
    return results.slice(0, limit);
  }

  stats() {
    return {
      documents: this.docs.size,
      vocabTerms: this.vocab.size,
      trigrams: this.trigrams.size,
      indexedChars: this.totalIndexedChars,
    };
  }
}

function pathExtLower(filePath) {
  const s = String(filePath || '');
  const slash = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  const dot = s.lastIndexOf('.');
  return dot > slash ? s.slice(dot).toLowerCase() : '';
}

function inferLangFromExt(ext) {
  if (ext === '.js' || ext === '.cjs' || ext === '.mjs' || ext === '.jsx') return 'javascript';
  if (ext === '.ts' || ext === '.tsx') return 'typescript';
  if (ext === '.py') return 'python';
  if (ext === '.rs') return 'rust';
  if (ext === '.go') return 'go';
  if (ext === '.md') return 'markdown';
  if (ext === '.json') return 'json';
  return 'text';
}

// scans file body lines quickly to surface top declared symbol names without needing a full AST parser
function extractQuickSymbolNames(text) {
  const out = [];
  const seen = new Set();
  const lines = String(text || '').split(/\r?\n/);
  for (let i = 0; i < lines.length && out.length < 120; i++) {
    const line = lines[i];
    const m = line.match(/^\s*(?:export\s+)?(?:async\s+)?(?:function|class|def|fn|func|const|let)\s+([A-Za-z_$][A-Za-z0-9_$]*)/);
    if (m && m[1] && !seen.has(m[1])) {
      seen.add(m[1]);
      out.push(m[1]);
    }
  }
  return out;
}

// picks highest-density matching line window from text for instant human-readable search previews
function extractBestSnippet(text, queryTerms, maxLines = 3) {
  const lines = String(text || '').split(/\r?\n/);
  const needles = Array.isArray(queryTerms) ? queryTerms.map((t) => String(t || '').toLowerCase()).filter(Boolean) : [];
  if (!lines.length || !needles.length) return { line: 1, preview: (lines[0] || '').trim().slice(0, 140) };
  let bestIdx = 0;
  let bestHits = -1;
  for (let i = 0; i < lines.length; i++) {
    const low = lines[i].toLowerCase();
    let hits = 0;
    for (let k = 0; k < needles.length; k++) {
      if (low.includes(needles[k])) hits += 1;
    }
    if (hits > bestHits) {
      bestHits = hits;
      bestIdx = i;
    }
  }
  const start = Math.max(0, bestIdx);
  const slice = lines.slice(start, start + Math.max(1, maxLines)).map((l) => l.trimEnd()).join(' ↵ ');
  return { line: bestIdx + 1, preview: slice.slice(0, 180) };
}

// dev shorthand synonym table so queries like "auth" still bubble up login/token/oauth files cleanly
const CODE_SYNONYM_GROUPS = [
  ['auth', 'login', 'oauth', 'token', 'session', 'credential', 'apikey'],
  ['cfg', 'config', 'settings', 'prefs', 'preferences', 'options', 'env'],
  ['err', 'error', 'exception', 'fail', 'failure', 'crash', 'panic'],
  ['msg', 'message', 'chat', 'prompt', 'transcript', 'turn'],
  ['ui', 'view', 'render', 'panel', 'modal', 'overlay', 'sidebar', 'widget'],
  ['db', 'store', 'storage', 'cache', 'persist', 'checkpoint', 'snapshot'],
  ['cmd', 'command', 'exec', 'spawn', 'shell', 'bash', 'cli'],
  ['wf', 'workflow', 'task', 'plan', 'graph', 'dag', 'orchestrator'],
  ['test', 'tests', 'spec', 'assert', 'verify', 'lint', 'check'],
  ['perf', 'latency', 'fast', 'throttle', 'debounce', 'coalesce', 'batch'],
];

// build fast O(1) lookup from any keyword to its related siblings
const SYNONYM_MAP = new Map();
for (let g = 0; g < CODE_SYNONYM_GROUPS.length; g++) {
  const group = CODE_SYNONYM_GROUPS[g];
  for (let i = 0; i < group.length; i++) {
    const key = group[i];
    const peers = [];
    for (let j = 0; j < group.length; j++) {
      if (i !== j) peers.push(group[j]);
    }
    SYNONYM_MAP.set(key, peers);
  }
}

// expands query keywords with bounded coding synonyms so fuzzy intent queries still find matching modules
function expandQuerySynonyms(term) {
  const low = String(term || '').toLowerCase().trim();
  if (!low) return [];
  return SYNONYM_MAP.get(low) || [];
}

// stateful disk-backed workspace scanner with mtime tracking + incremental reindex + zero external deps
class WorkspaceHybridSearcher {
  constructor(rootDir = process.cwd(), options = {}) {
    this.fs = require('node:fs');
    this.path = require('node:path');
    this.rootDir = String(rootDir || process.cwd());
    this.maxFileBytes = Math.max(4096, Math.floor(Number(options.maxFileBytes) || 262144));
    this.maxFiles = Math.max(10, Math.floor(Number(options.maxFiles) || 2500));
    this.skipDirs = new Set([
      'node_modules', '.git', 'dist', 'build', '.next', '.vercel',
      'coverage', '__pycache__', 'target', '.cache', '.turbo',
    ]);
    this.index = new HybridCorpusIndex(options);
    this.mtimes = new Map();
    this.lastScanAt = 0;
  }

  // walks target directory iteratively with explicit stack (no stack-overflow on deep trees)
  refresh(force = false) {
    const now = Date.now();
    if (!force && this.lastScanAt > 0 && now - this.lastScanAt < 2500 && this.index.docs.size > 0) {
      return { scanned: 0, indexed: 0, removed: 0, cached: true };
    }
    const seenIds = new Set();
    const stack = [this.rootDir];
    let scanned = 0;
    let indexed = 0;

    while (stack.length && scanned < this.maxFiles) {
      const dir = stack.pop();
      let entries = [];
      try {
        entries = this.fs.readdirSync(dir, { withFileTypes: true });
      } catch (_) {
        continue;
      }
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        if (!entry || entry.isSymbolicLink()) continue;
        const name = String(entry.name || '');
        if (!name || name === '.' || name === '..') continue;
        if (entry.isDirectory()) {
          if (this.skipDirs.has(name.toLowerCase())) continue;
          stack.push(this.path.join(dir, name));
          continue;
        }
        if (!entry.isFile()) continue;
        const fullPath = this.path.join(dir, name);
        const relPath = this.path.relative(this.rootDir, fullPath).replace(/\\/g, '/');
        const ext = pathExtLower(name);
        if (ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.gif' || ext === '.woff2' || ext === '.wasm' || ext === '.zip') {
          continue;
        }
        scanned += 1;
        seenIds.add(relPath);
        let st = null;
        try { st = this.fs.statSync(fullPath); } catch (_) { continue; }
        if (!st || st.size > this.maxFileBytes) continue;
        const mtimeStamp = `${Math.floor(Number(st.mtimeMs) || 0)}:${st.size}`;
        if (!force && this.mtimes.get(relPath) === mtimeStamp && this.index.docs.has(relPath)) continue;

        let buf = null;
        try { buf = this.fs.readFileSync(fullPath); } catch (_) { continue; }
        if (!buf || buf.includes(0)) continue;
        const text = buf.toString('utf8');
        this.index.addDocument({ id: relPath, path: relPath, text });
        this.mtimes.set(relPath, mtimeStamp);
        indexed += 1;
        if (scanned >= this.maxFiles) break;
      }
    }

    // prune deleted files from inverted index so ghost hits never linger after refactors
    let removed = 0;
    for (const docId of Array.from(this.mtimes.keys())) {
      if (!seenIds.has(docId)) {
        this.index.removeDocument(docId);
        this.mtimes.delete(docId);
        removed += 1;
      }
    }
    this.lastScanAt = Date.now();
    return { scanned, indexed, removed, cached: false };
  }

  search(rawQuery, options = {}) {
    this.refresh(Boolean(options.forceRefresh));
    const direct = this.index.search(rawQuery, options);
    if (direct.length > 0 || options.synonyms === false) return direct;

    // fallback: expand bare query words with engineering synonyms while preserving structured filters
    const parsed = parseStructuredQuery(rawQuery);
    if (!parsed.terms.length) return direct;
    const altTerms = [];
    for (let i = 0; i < parsed.terms.length; i++) {
      const syns = expandQuerySynonyms(parsed.terms[i]);
      for (let s = 0; s < syns.length; s++) altTerms.push(syns[s]);
    }
    if (!altTerms.length) return direct;
    const filterParts = [
      ...parsed.filters.ext.map((e) => `ext:${e}`),
      ...parsed.filters.path.map((p) => `path:${p}`),
      ...parsed.filters.lang.map((l) => `lang:${l}`),
      ...parsed.excludes.map((ex) => `-${ex}`),
    ];
    const altQuery = [...filterParts, ...altTerms.slice(0, 6)].join(' ');
    const expandedHits = this.index.search(altQuery, options);
    return expandedHits.map((h) => ({ ...h, viaSynonym: true, score: Number((h.score * 0.6).toFixed(4)) }));
  }

  // serialize compact index summary for persistence or telemetry inspection
  exportManifest() {
    const files = [];
    for (const [id, doc] of this.index.docs.entries()) {
      files.push({ id, path: doc.path, lang: doc.lang, chars: doc.charLen, symbols: doc.symbols.slice(0, 12), mtime: this.mtimes.get(id) || 0 });
    }
    return {
      rootDir: this.rootDir,
      lastScanAt: this.lastScanAt,
      stats: this.index.stats(),
      files,
    };
  }
}

// single-call convenience ranker for tools.js / search_files fallback when literal grep returns 0 hits
function rankCandidateFiles(query, fileEntries, limit = 12) {
  const idx = new HybridCorpusIndex();
  const list = Array.isArray(fileEntries) ? fileEntries : [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item || typeof item !== 'object') continue;
    idx.addDocument({ id: item.id || item.path || String(i), path: item.path || item.id || String(i), text: item.text || '' });
  }
  return idx.search(query, { limit: Math.max(1, Math.min(50, Number(limit) || 12)), fuzzy: true });
}

// builds overlapping context-line clusters around hits cleanly (used by tools.js & /find)
function buildContextClusters(rawText, queryTerms, options = {}) {
  const text = String(rawText == null ? '' : rawText);
  const lines = text.split(/\r?\n/);
  const needles = Array.isArray(queryTerms) ? queryTerms.map((t) => String(t || '').toLowerCase()).filter(Boolean) : [];
  if (!lines.length || !needles.length) return [];
  const radius = Math.max(0, Math.min(8, Math.floor(Number(options.contextLines) || 1)));
  const maxClusters = Math.max(1, Math.min(30, Math.floor(Number(options.maxClusters) || 6)));
  const hitRows = [];

  for (let i = 0; i < lines.length; i++) {
    const low = lines[i].toLowerCase();
    let matchesHere = false;
    for (let n = 0; n < needles.length; n++) {
      if (low.includes(needles[n])) { matchesHere = true; break; }
    }
    if (matchesHere) hitRows.push(i);
  }
  if (!hitRows.length) return [];

  // merge overlapping [hit - radius, hit + radius] line windows deterministically
  const clusters = [];
  for (let hi = 0; hi < hitRows.length; hi++) {
    const row = hitRows[hi];
    const winStart = Math.max(0, row - radius);
    const winEnd = Math.min(lines.length - 1, row + radius);
    const prev = clusters[clusters.length - 1];
    if (prev && winStart <= prev.end + 1) {
      prev.end = Math.max(prev.end, winEnd);
      prev.hits.push(row + 1);
    } else {
      if (clusters.length >= maxClusters) break;
      clusters.push({ start: winStart, end: winEnd, hits: [row + 1] });
    }
  }

  return clusters.map((c) => ({
    startLine: c.start + 1,
    endLine: c.end + 1,
    hitLines: c.hits,
    lines: lines.slice(c.start, c.end + 1).map((textLine, idx) => ({
      line: c.start + idx + 1,
      text: textLine,
      isHit: c.hits.includes(c.start + idx + 1),
    })),
  }));
}

// explains exactly why a document scored for debugging search rankings
function explainQueryMatch(doc, rawQuery) {
  const parsed = parseStructuredQuery(rawQuery);
  const filePath = String((doc && (doc.path || doc.id)) || '');
  const text = String((doc && (doc.text || doc.body)) || '');
  const pathParts = tokenizeIdentifierParts(filePath);
  const symNames = Array.isArray(doc && doc.symbols) && doc.symbols.length ? doc.symbols : extractQuickSymbolNames(text);
  const symParts = tokenizeIdentifierParts(symNames.join(' '));
  const bodyParts = tokenizeIdentifierParts(text);
  const breakdown = [];

  for (let i = 0; i < parsed.terms.length; i++) {
    const q = parsed.terms[i];
    const inPath = pathParts.includes(q);
    const inSymbols = symParts.includes(q);
    let bodyHits = 0;
    for (let b = 0; b < bodyParts.length; b++) {
      if (bodyParts[b] === q) bodyHits += 1;
    }
    const subScore = scoreSubsequence(q, filePath);
    breakdown.push({
      term: q,
      inPath,
      inSymbols,
      bodyHits,
      subsequenceScore: Number(subScore.toFixed(3)),
      synonyms: expandQuerySynonyms(q).slice(0, 4),
    });
  }
  return {
    id: doc && doc.id != null ? doc.id : filePath,
    path: filePath,
    parsed,
    breakdown,
    clusters: buildContextClusters(text, parsed.terms.concat(parsed.phrases), { contextLines: 1, maxClusters: 3 }),
  };
}

// deduplicates & blends rankings across multiple search result lists via Reciprocal Rank Fusion (RRF)
function fuseRankedLists(lists, k = 60, limit = 20) {
  const safeLists = Array.isArray(lists) ? lists : [];
  const rrfK = Math.max(1, Math.floor(Number(k) || 60));
  const scores = new Map();
  const meta = new Map();

  for (let li = 0; li < safeLists.length; li++) {
    const list = Array.isArray(safeLists[li]) ? safeLists[li] : [];
    for (let rank = 0; rank < list.length; rank++) {
      const item = list[rank];
      if (!item || item.id == null) continue;
      const id = String(item.id);
      const contrib = 1 / (rrfK + rank + 1);
      scores.set(id, (scores.get(id) || 0) + contrib);
      if (!meta.has(id)) meta.set(id, item);
    }
  }

  const out = [];
  for (const [id, rrfScore] of scores.entries()) {
    const base = meta.get(id);
    out.push({ ...base, id, rrfScore: Number(rrfScore.toFixed(6)) });
  }
  out.sort((a, b) => b.rrfScore - a.rrfScore);
  return out.slice(0, Math.max(1, Math.floor(Number(limit) || 20)));
}

// runs single-file BM25 + fuzzy + cluster extraction for fast targeted lookup inside open buffers
function searchSingleFileHybrid(filePath, rawText, query, limit = 6) {
  const doc = { id: String(filePath || 'buffer'), path: String(filePath || 'buffer'), text: String(rawText == null ? '' : rawText) };
  const idx = new HybridCorpusIndex();
  idx.addDocument(doc);
  const hits = idx.search(query, { limit: Math.max(1, Math.floor(Number(limit) || 6)), fuzzy: true });
  if (hits.length > 0) return hits;
  const parsed = parseStructuredQuery(query);
  const terms = parsed.terms.concat(parsed.phrases);
  const clusters = buildContextClusters(doc.text, terms, { contextLines: 1, maxClusters: limit });
  return clusters.map((c) => ({
    id: doc.id,
    path: doc.path,
    score: c.hitLines.length,
    matchedTerms: terms,
    snippet: { line: c.startLine, preview: c.lines.map((l) => l.text.trim()).join(' | ').slice(0, 160) },
  }));
}

// formats ranked hybrid results cleanly for tools.js fallback suggestions without blowing context caps
function formatHybridHits(hits, maxItems = 6) {
  const safe = Array.isArray(hits) ? hits : [];
  const cap = Math.max(1, Math.min(20, Math.floor(Number(maxItems) || 6)));
  const lines = [];
  for (let i = 0; i < safe.length && i < cap; i++) {
    const h = safe[i];
    if (!h) continue;
    const tag = h.viaSynonym ? ' [synonym]' : '';
    const lineInfo = h.snippet && h.snippet.line ? `:${h.snippet.line}` : '';
    const prev = h.snippet && h.snippet.preview ? ` — ${h.snippet.preview.slice(0, 100)}` : '';
    lines.push(`- ${h.path || h.id}${lineInfo} (score ${h.score}${tag})${prev}`);
  }
  return lines;
}

// quick workspace diagnostic probe proving index + fuzzy + synonym + snippet + RRF paths all work cleanly
function runHybridSearchSelfCheck() {
  const idx = new HybridCorpusIndex();
  idx.bulkIndex([
    { id: 'src/auth.js', path: 'src/auth.js', text: 'function verifySessionToken(tok) { return tok.length > 8; }' },
    { id: 'src/render.js', path: 'src/render.js', text: 'function renderTranscriptPanel(rows) { return rows.join("\\n"); }' },
  ]);
  const typoHits = idx.search('verifySesionTokn');
  const subHits = idx.search('rTP');
  const synHits = expandQuerySynonyms('auth');
  const fused = fuseRankedLists([typoHits, subHits], 60, 5);
  const single = searchSingleFileHybrid('src/auth.js', 'function verifySessionToken(tok) { return tok.length > 8; }', 'verifySessionToken');
  return {
    ok: typoHits.length > 0 && typoHits[0].id === 'src/auth.js' && subHits.length > 0 && subHits[0].id === 'src/render.js' && synHits.includes('token') && fused.length >= 2 && single.length > 0,
    typoTop: typoHits[0] ? typoHits[0].id : null,
    subTop: subHits[0] ? subHits[0].id : null,
    stats: idx.stats(),
  };
}

module.exports = {
  tokenize,
  tokenizeIdentifierParts,
  tokenizeWithPositions,
  extractTrigrams,
  boundedEditDistance,
  scoreSubsequence,
  parseStructuredQuery,
  searchBM25,
  HybridCorpusIndex,
  WorkspaceHybridSearcher,
  CODE_SYNONYM_GROUPS,
  expandQuerySynonyms,
  rankCandidateFiles,
  searchSingleFileHybrid,
  formatHybridHits,
  buildContextClusters,
  explainQueryMatch,
  fuseRankedLists,
  runHybridSearchSelfCheck,
  extractQuickSymbolNames,
  extractBestSnippet,
};
