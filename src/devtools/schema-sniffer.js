'use strict';

const fs = require('node:fs');
const path = require('node:path');

function typeOfValue(val) {
  if (val === null) return 'null';
  if (Array.isArray(val)) return 'array';
  if (typeof val === 'number') return Number.isInteger(val) ? 'integer' : 'number';
  return typeof val;
}

/**
 * Recursively infer structural JSON schema stats from an array/single sample value.
 * @param {any} value
 * @param {number} [maxDepth=5]
 * @returns {object}
 */
function inferSchemaNode(value, maxDepth = 5) {
  const t = typeOfValue(value);
  if (maxDepth <= 0) return { types: [t], count: 1 };

  if (t === 'array') {
    const itemTypes = new Set();
    const mergedProps = {};
    for (const item of value.slice(0, 200)) {
      const sub = inferSchemaNode(item, maxDepth - 1);
      for (const st of sub.types || []) itemTypes.add(st);
      if (sub.properties) {
        for (const [k, v] of Object.entries(sub.properties)) {
          mergedProps[k] = mergeNodes(mergedProps[k], v);
        }
      }
    }
    const res = { types: ['array'], count: 1, itemTypes: [...itemTypes], minLen: value.length, maxLen: value.length };
    if (Object.keys(mergedProps).length > 0) res.itemProperties = mergedProps;
    return res;
  }

  if (t === 'object') {
    const props = {};
    for (const [k, v] of Object.entries(value)) {
      props[k] = inferSchemaNode(v, maxDepth - 1);
    }
    return { types: ['object'], count: 1, properties: props };
  }

  return { types: [t], count: 1 };
}

function mergeNodes(a, b) {
  if (!a) return b;
  if (!b) return a;
  const types = [...new Set([...(a.types || []), ...(b.types || [])])];
  const merged = { types, count: (a.count || 0) + (b.count || 0) };
  if (a.properties || b.properties) {
    merged.properties = {};
    const keys = new Set([
      ...Object.keys(a.properties || {}),
      ...Object.keys(b.properties || {}),
    ]);
    for (const k of keys) {
      merged.properties[k] = mergeNodes(a.properties && a.properties[k], b.properties && b.properties[k]);
    }
  }
  if (a.itemTypes || b.itemTypes) {
    merged.itemTypes = [...new Set([...(a.itemTypes || []), ...(b.itemTypes || [])])];
  }
  return merged;
}

/**
 * Inspect a JSON, JSONL, or CSV file and infer field types, nullability, and record counts.
 * @param {string} filePath
 * @param {{cwd?: string, maxDepth?: number}} [options]
 * @returns {object}
 */
function inspectDataSchema(filePath, options = {}) {
  const base = path.resolve(options.cwd || process.cwd());
  const full = path.resolve(base, String(filePath || ''));
  if (!filePath || !fs.existsSync(full)) {
    return { ok: false, file: filePath, error: `Data file not found: ${filePath}` };
  }
  let raw;
  try {
    const st = fs.statSync(full);
    if (!st.isFile()) return { ok: false, file: filePath, error: 'Target is not a file' };
    raw = fs.readFileSync(full, 'utf8');
  } catch (err) {
    return { ok: false, file: filePath, error: err.message };
  }

  const trimmed = raw.trim();
  const rel = path.relative(base, full) || path.basename(full);

  // Try whole JSON first
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      const rootNode = inferSchemaNode(parsed, options.maxDepth || 5);
      return {
        ok: true,
        file: rel,
        format: 'json',
        records: Array.isArray(parsed) ? parsed.length : 1,
        schema: rootNode,
      };
    } catch {}
  }

  // Try JSONL
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length > 0 && lines[0].trim().startsWith('{')) {
    let acc = null;
    let validRows = 0;
    for (const l of lines.slice(0, 500)) {
      try {
        const obj = JSON.parse(l);
        acc = mergeNodes(acc, inferSchemaNode(obj, options.maxDepth || 5));
        validRows += 1;
      } catch {}
    }
    if (validRows > 0) {
      return {
        ok: true,
        file: rel,
        format: 'jsonl',
        records: validRows,
        schema: acc,
      };
    }
  }

  // Fallback CSV / TSV header + column inference
  if (lines.length >= 1) {
    const sep = lines[0].includes('\t') ? '\t' : ',';
    const headers = lines[0].split(sep).map((h) => h.trim().replace(/^"|"$/g, ''));
    const props = {};
    for (const h of headers) props[h] = { types: [], count: 0 };
    for (const row of lines.slice(1, 300)) {
      const cols = row.split(sep);
      headers.forEach((h, idx) => {
        const val = (cols[idx] || '').trim();
        const type = !val ? 'null' : /^-?\d+$/.test(val) ? 'integer' : /^-?\d+\.\d+$/.test(val) ? 'number' : /^(true|false)$/i.test(val) ? 'boolean' : 'string';
        if (!props[h].types.includes(type)) props[h].types.push(type);
        props[h].count += 1;
      });
    }
    return {
      ok: true,
      file: rel,
      format: sep === '\t' ? 'tsv' : 'csv',
      records: Math.max(0, lines.length - 1),
      schema: { types: ['object'], properties: props },
    };
  }

  return { ok: false, file: rel, error: 'Empty or unrecognized structured file format' };
}

function renderNodeLines(node, prefix, out, depth = 0) {
  if (!node || depth > 3) return;
  const props = node.properties || node.itemProperties;
  if (!props) return;
  for (const [key, child] of Object.entries(props).slice(0, 25)) {
    const types = (child.types || ['any']).join('|');
    const extra = child.itemTypes ? `<${child.itemTypes.join('|')}>` : '';
    out.push(`${prefix}${key}: ${types}${extra} (${child.count || 0})`);
    if (child.properties || child.itemProperties) {
      renderNodeLines(child, `${prefix}  `, out, depth + 1);
    }
  }
}

/**
 * Format an inspectDataSchema() report.
 * @param {object} report
 * @returns {string}
 */
function formatSchemaReport(report) {
  if (!report.ok) return `Schema Sniffer Error: ${report.error}`;
  const lines = [
    `Schema Sniffer — ${report.file} [${report.format.toUpperCase()}, ${report.records} record(s), root=${(report.schema.types || []).join('|')}]`,
  ];
  renderNodeLines(report.schema, '  • ', lines, 0);
  return lines.join('\n');
}

module.exports = {
  inferSchemaNode,
  mergeNodes,
  inspectDataSchema,
  formatSchemaReport,
};
