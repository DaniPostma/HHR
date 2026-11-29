'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Evaluates built-in or custom verification gates between workflow stages.
 */
class WorkflowGateRunner {
  constructor(options = {}) {
    this.cwd = path.resolve(options.cwd || process.cwd());
    this.gates = new Map();
    this._registerBuiltins();
    if (options.customGates && typeof options.customGates === 'object') {
      for (const [name, fn] of Object.entries(options.customGates)) {
        if (typeof fn === 'function') this.gates.set(name, fn);
      }
    }
  }

  _registerBuiltins() {
    this.gates.set('files-exist', async (ctx = {}) => {
      const list = Array.isArray(ctx.files) ? ctx.files : [];
      const missing = list.filter((f) => !fs.existsSync(path.resolve(this.cwd, String(f))));
      return {
        ok: missing.length === 0,
        detail: missing.length === 0 ? `Verified ${list.length} required file(s)` : `Missing: ${missing.join(', ')}`,
      };
    });

    this.gates.set('no-conflict-markers', async (ctx = {}) => {
      const files = Array.isArray(ctx.files) ? ctx.files : [];
      const hits = [];
      for (const f of files) {
        const full = path.resolve(this.cwd, String(f));
        try {
          const text = fs.readFileSync(full, 'utf8');
          if (/^<{7}\s|^={7}$|^>{7}\s/m.test(text)) hits.push(f);
        } catch {}
      }
      return {
        ok: hits.length === 0,
        detail: hits.length === 0 ? 'Zero merge conflict markers found' : `Conflict markers in: ${hits.join(', ')}`,
      };
    });

    this.gates.set('json-valid', async (ctx = {}) => {
      const files = Array.isArray(ctx.files) ? ctx.files : ['package.json'];
      const invalid = [];
      for (const f of files) {
        const full = path.resolve(this.cwd, String(f));
        try {
          JSON.parse(fs.readFileSync(full, 'utf8'));
        } catch (err) {
          invalid.push(`${f}: ${err.message}`);
        }
      }
      return {
        ok: invalid.length === 0,
        detail: invalid.length === 0 ? `Valid JSON (${files.join(', ')})` : invalid.join('; '),
      };
    });
  }

  registerGate(name, fn) {
    if (!name || typeof fn !== 'function') throw new Error('Gate requires name and async/sync predicate function');
    this.gates.set(String(name), fn);
  }

  async evaluate(gateNames = [], context = {}) {
    const names = Array.isArray(gateNames) ? gateNames : [gateNames];
    const results = [];
    for (const rawName of names) {
      const name = String(rawName || '').trim();
      if (!name) continue;
      const fn = this.gates.get(name);
      if (!fn) {
        results.push({ gate: name, ok: false, detail: `Unknown gate "${name}"` });
        continue;
      }
      try {
        const outcome = await fn(context);
        results.push({
          gate: name,
          ok: Boolean(outcome && outcome.ok),
          detail: outcome && outcome.detail ? String(outcome.detail) : '',
        });
      } catch (err) {
        results.push({ gate: name, ok: false, detail: err && err.message ? err.message : String(err) });
      }
    }
    return {
      ok: results.every((r) => r.ok),
      results,
    };
  }
}

/**
 * Create a deterministic SHA-256 receipt summarizing a completed workflow step.
 * @param {object} step
 * @param {object} [meta]
 * @returns {object}
 */
function createStepReceipt(step, meta = {}) {
  const payload = {
    stepId: String((step && step.id) || ''),
    status: String((step && step.status) || 'unknown'),
    attempts: Number((step && step.attempts) || 0),
    durationMs: Number((step && step.durationMs) || 0),
    gatesPassed: Boolean(meta.gatesPassed !== false),
    ts: Number(meta.ts || Date.now()),
  };
  const digest = crypto.createHash('sha256').update(JSON.stringify({
    stepId: payload.stepId,
    status: payload.status,
    attempts: payload.attempts,
    gatesPassed: payload.gatesPassed,
  })).digest('hex').slice(0, 16);

  return { ...payload, digest };
}

module.exports = {
  WorkflowGateRunner,
  createStepReceipt,
};
