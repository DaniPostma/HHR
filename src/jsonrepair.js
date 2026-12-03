'use strict';

// jsonrepair.js (v2.5.1): tolerant parse for model-produced tool arguments.
// Free/small models routinely emit almost-JSON: code fences, trailing commas,
// single-quoted strings, Python literals, comments, or output cut off mid-way.
// parseLoose(text) returns { ok, value, repaired[] } and never throws. It only
// accepts a JSON object result, and any repair is reported so callers can show
// it. Strict JSON always takes the fast path untouched.

function stripFences(text) {
  const m = text.match(/^\s*```(?:json|javascript|js)?\s*\n?([\s\S]*?)\n?```\s*$/i);
  return m ? { text: m[1], did: true } : { text, did: false };
}

// Trim trailing prose after the root `{...}` object closes cleanly.
function trimTrailingProse(text) {
  let depth = 0;
  let inStr = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inStr) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'") { inStr = ch; continue; }
    if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end === -1) return { text, did: false };
      i = end + 1;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        const rest = text.slice(i + 1);
        if (rest.trim()) return { text: text.slice(0, i + 1), did: true };
        return { text, did: false };
      }
    }
  }
  return { text, did: false };
}

function stripComments(text) {
  let out = '';
  let did = false;
  let inStr = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inStr) {
      out += ch;
      if (ch === '\\') { out += text[i + 1] || ''; i += 1; } else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'") { inStr = ch; out += ch; continue; }
    if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
      did = true; i -= 1; continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 1;
      did = true; continue;
    }
    out += ch;
  }
  return { text: out, did };
}

// Walk the text once: normalize single-quoted strings, quote bare keys, map
// Python/JS literals, drop trailing commas, escape raw newlines & control chars
// inside strings, recover truncated values/escapes, and close open brackets.
function normalize(text) {
  const notes = new Set();
  let out = '';
  const stack = [];
  const stringStarts = []; // track exact start offsets in `out` for safe key rollback
  let i = 0;
  const n = text.length;
  const lastSignificant = () => {
    for (let k = out.length - 1; k >= 0; k -= 1) if (!/\s/.test(out[k])) return k;
    return -1;
  };
  while (i < n) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      if (quote === "'") notes.add('single-quoted strings');
      const startInOut = out.length;
      let body = '';
      i += 1;
      let closed = false;
      while (i < n) {
        const c = text[i];
        if (c === '\\') {
          const next = text[i + 1];
          if (next === undefined) {
            notes.add('dangling escape');
            i += 1;
            break;
          }
          if (next === "'") {
            body += "'";
            i += 2;
            continue;
          }
          if (next === 'u') {
            const hex = text.slice(i + 2, i + 6);
            if (/^[0-9a-fA-F]{4}$/.test(hex)) {
              body += `\\u${hex}`;
              i += 6;
            } else if (i + 6 >= n) {
              // Truncated \uXXXX escape at EOF
              notes.add('truncated unicode escape');
              i = n;
              break;
            } else {
              body += '\\\\u';
              i += 2;
            }
            continue;
          }
          if ('"\\/bfnrt'.includes(next)) body += c + next;
          else body += `\\\\${next}`;
          i += 2;
          continue;
        }
        if (c === quote) { closed = true; i += 1; break; }
        if (c === '\n') { body += '\\n'; notes.add('raw newline in string'); i += 1; continue; }
        if (c === '\r') { i += 1; continue; }
        if (c === '\t') { body += '\\t'; i += 1; continue; }
        if (c.charCodeAt(0) < 0x20) {
          body += `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`;
          notes.add('control character in string');
          i += 1;
          continue;
        }
        if (c === '"' && quote === "'") { body += '\\"'; i += 1; continue; }
        body += c;
        i += 1;
      }
      if (!closed) notes.add('unterminated string');
      out += `"${body}"`;
      stringStarts.push({ start: startInOut, end: out.length - 1 });
      continue;
    }
    if (ch === '{' || ch === '[') { stack.push(ch === '{' ? '}' : ']'); out += ch; i += 1; continue; }
    if (ch === '}' || ch === ']') {
      const at = lastSignificant();
      if (at >= 0 && out[at] === ',') { out = out.slice(0, at) + out.slice(at + 1); notes.add('trailing comma'); }
      if (stack.length && stack[stack.length - 1] === ch) stack.pop();
      out += ch; i += 1; continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i;
      while (j < n && /[A-Za-z0-9_$.-]/.test(text[j])) j += 1;
      const word = text.slice(i, j);
      let k = j;
      while (k < n && /\s/.test(text[k])) k += 1;
      if (text[k] === ':') { out += `"${word}"`; notes.add('unquoted keys'); i = j; continue; }
      if (word === 'True') { out += 'true'; notes.add('python literals'); }
      else if (word === 'False') { out += 'false'; notes.add('python literals'); }
      else if (word === 'None' || word === 'undefined' || word === 'NaN' || word === 'Infinity') {
        out += 'null';
        notes.add('python literals');
      } else if (j === n && ('true'.startsWith(word) || 'false'.startsWith(word) || 'null'.startsWith(word))) {
        const completed = 'true'.startsWith(word) ? 'true' : 'false'.startsWith(word) ? 'false' : 'null';
        out += completed;
        notes.add('truncated literal');
      } else {
        out += word;
      }
      i = j; continue;
    }
    out += ch;
    i += 1;
  }
  // Truncation: drop incomplete numeric tokens, dangling comma/colon (plus key), then close open structures.
  if (stack.length) {
    notes.add('truncated JSON');
    out = out.replace(/(-?\d+(?:\.\d+)?[eE][+-]?|-?\d+\.|-)$/, (m) => {
      if (m === '-') return '0';
      if (m.endsWith('.')) return `${m}0`;
      return m.replace(/[eE][+-]?$/, '');
    });
    let at = lastSignificant();
    while (at >= 0 && (out[at] === ',' || out[at] === ':')) {
      if (out[at] === ':') {
        out = out.slice(0, at);
        const keyEnd = lastSignificant();
        if (keyEnd >= 0 && out[keyEnd] === '"') {
          const span = stringStarts.slice().reverse().find((s) => s.end === keyEnd);
          const keyStart = span ? span.start : out.lastIndexOf('"', keyEnd - 1);
          out = out.slice(0, Math.max(0, keyStart));
        }
      } else out = out.slice(0, at);
      at = lastSignificant();
    }
    while (stack.length) out += stack.pop();
    out = out.replace(/,(\s*[}\]])/g, '$1');
  }
  return { text: out, notes: [...notes] };
}

function parseLoose(input) {
  const raw = String(input == null ? '' : input);
  try {
    const value = JSON.parse(raw);
    return { ok: value && typeof value === 'object' && !Array.isArray(value), value, repaired: [] };
  } catch (_) { /* fall through to repair */ }

  const repaired = [];
  const fenced = stripFences(raw.trim());
  if (fenced.did) repaired.push('code fence');
  let text = fenced.text;
  const firstBrace = text.indexOf('{');
  if (firstBrace > 0) { text = text.slice(firstBrace); repaired.push('leading prose'); }
  const trimmedTail = trimTrailingProse(text);
  if (trimmedTail.did) { text = trimmedTail.text; repaired.push('trailing prose'); }
  const commentless = stripComments(text);
  if (commentless.did) repaired.push('comments');
  const norm = normalize(commentless.text);
  repaired.push(...norm.notes);
  try {
    const value = JSON.parse(norm.text);
    if (value && typeof value === 'object' && !Array.isArray(value)) return { ok: true, value, repaired };
  } catch (_) { /* give up */ }
  return { ok: false, value: null, repaired };
}

module.exports = { parseLoose };
