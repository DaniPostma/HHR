'use strict';

// A16 — 1.5.3 "Foundry" — HHR Explain ("why was this change made?").
// Zero deps, CommonJS, pure module (no timers, no I/O of its own).
//
// createExplainer(evidence, gateway) -> {
//   explainLastChange(opts?) -> Promise<{
//     why,                        // composed (or model-polished) explanation text
//     affects: [files],           // affected files: last change first, then the rest
//     verifiedHow,                // how the change was verified (commands + results)
//     change,                     // {path, added, removed} of the last change, or null
//     source,                     // 'composed' | 'model' — which text won
//     rendered(width) -> lines[]  // plain terminal lines, no colors, no emojis
//   }>
// }
//
// Composes from evidence records (A2 evidence.js contract): the last file
// change (addFileChange {path, before, after, diff?}), the verification runs
// (addVerification {command, exitCode, passed, durationMs, ...}) recorded for
// it, and the task/instruction that caused the change. The instruction comes
// from explainLastChange({task|instruction|goal}), else an evidence-level
// request/instruction/goal field, else the taskgraph snapshot inside the
// evidence state. When a gateway with `ask` is available, exactly ONE guarded
// model call may polish the why text; ANY failure — no gateway, throw, empty
// or garbage text — falls back to the composed text. Free-tier honesty: the
// polish call is optional and never required; composed text always exists and
// works offline. No timers here: request timeouts are the gateway's own.
//
// Never throws: null/odd evidence, unknown record shapes, and gateway failures
// all resolve to an honest composed explanation. Unknown evidence shapes are
// probed defensively (toJson(), plain record, bare list of records).

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function firstString(obj, keys) {
  if (!isRecord(obj)) return '';
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function firstArray(obj, keys) {
  if (!isRecord(obj)) return null;
  for (const key of keys) {
    const value = obj[key];
    if (Array.isArray(value)) return value;
  }
  return null;
}

function emptyState() {
  return { changes: [], verifications: [], observations: [], tasks: [], request: '' };
}

function stateFromRecord(record) {
  const state = emptyState();
  state.changes = firstArray(record, ['fileChanges', 'changes', 'files', 'edits']) || [];
  state.verifications = firstArray(record, ['verifications', 'checks', 'verifies']) || [];
  state.observations = firstArray(record, ['observations', 'notes']) || [];
  state.tasks = firstArray(record, ['tasks', 'taskgraph', 'graph']) || [];
  state.request = firstString(record, ['request', 'instruction', 'goal', 'task', 'prompt']);
  return state;
}

function stateFromList(list) {
  const state = emptyState();
  for (const item of list) {
    if (typeof item === 'string' && item.trim()) {
      state.observations.push(item.trim());
    } else if (isRecord(item)) {
      if (firstString(item, ['command', 'cmd']) || item.exitCode !== undefined || typeof item.passed === 'boolean') {
        state.verifications.push(item);
      } else {
        state.changes.push(item);
      }
    }
  }
  return state;
}

function extractState(evidence) {
  try {
    if (evidence && typeof evidence.toJson === 'function') {
      const json = evidence.toJson();
      if (isRecord(json)) return stateFromRecord(json);
    }
    if (isRecord(evidence)) return stateFromRecord(evidence);
    if (Array.isArray(evidence)) return stateFromList(evidence);
  } catch (_) {
    // fall through to empty
  }
  return emptyState();
}

function changePath(change) {
  return firstString(change, ['path', 'file', 'filename', 'target']) || '(unknown path)';
}

function countLines(text) {
  return String(text).split('\n').length;
}

// Added/removed counts. A unified diff string is authoritative when present;
// otherwise a multiset line comparison of before/after gives an honest,
// order-insensitive approximation (moved lines cancel out).
function diffStats(change) {
  const diff = typeof change.diff === 'string' && change.diff ? change.diff : '';
  if (diff) {
    let added = 0;
    let removed = 0;
    for (const line of diff.split('\n')) {
      if (line.startsWith('+++') || line.startsWith('---')) continue;
      if (line.startsWith('+')) added += 1;
      else if (line.startsWith('-')) removed += 1;
    }
    return { added, removed };
  }
  const hasBefore = typeof change.before === 'string';
  const hasAfter = typeof change.after === 'string';
  if (!hasBefore && !hasAfter) return null;
  const tally = (text) => {
    const map = new Map();
    for (const line of String(text).split('\n')) map.set(line, (map.get(line) || 0) + 1);
    return map;
  };
  const before = tally(hasBefore ? change.before : '');
  const after = tally(hasAfter ? change.after : '');
  let added = 0;
  let removed = 0;
  for (const [line, n] of after) {
    const b = before.get(line) || 0;
    if (n > b) added += n - b;
  }
  for (const [line, n] of before) {
    const a = after.get(line) || 0;
    if (n > a) removed += n - a;
  }
  return { added, removed };
}

function recordTs(record) {
  const raw = record && (record.at || record.ts || record.time || record.timestamp);
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// Verifications for the last change: prefer runs recorded at/after the change
// timestamp when both exist; otherwise the most recent runs. Newest first,
// capped at 3 for a readable summary.
function pickVerifications(state, change) {
  const all = (state.verifications || []).filter(isRecord);
  if (!all.length) return [];
  const changeTs = change ? recordTs(change) : null;
  if (changeTs) {
    const after = all.filter((v) => {
      const ts = recordTs(v);
      return ts !== null && ts >= changeTs;
    });
    if (after.length) return after.slice(-3).reverse();
  }
  return all.slice(-3).reverse();
}

function formatVerification(v) {
  const cmd = firstString(v, ['command', 'cmd', 'label']) || '(unnamed check)';
  const passed = typeof v.passed === 'boolean' ? v.passed : Number(v.exitCode) === 0;
  const parts = [];
  if (v.exitCode !== undefined && v.exitCode !== null) parts.push('exit ' + v.exitCode);
  parts.push(passed ? 'passed' : 'FAILED');
  const ms = Number(v.durationMs);
  if (Number.isFinite(ms) && ms > 0) parts.push(Math.round(ms) + 'ms');
  return cmd + ' (' + parts.join(', ') + ')';
}

function verifiedHowText(verifications) {
  if (!verifications.length) return 'No verification was run for this change.';
  return verifications.map(formatVerification).join('; ');
}

// The task/instruction that caused the change, by priority:
// explicit opts -> evidence-level request -> last taskgraph task description.
function taskText(state, opts) {
  const from = opts && isRecord(opts) ? opts : {};
  const direct = firstString(from, ['task', 'instruction', 'goal']);
  if (direct) return direct;
  if (state.request) return state.request;
  const tasks = state.tasks || [];
  for (let i = tasks.length - 1; i >= 0; i--) {
    const t = tasks[i];
    const text = isRecord(t) ? firstString(t, ['description', 'title', 'instruction', 'label', 'prompt', 'text', 'goal']) : '';
    if (text) return text;
  }
  return '';
}

// Affected files, last change first, deduplicated in order.
function affectsList(state, change) {
  const out = [];
  const seen = new Set();
  const push = (p) => {
    if (p && !seen.has(p)) {
      seen.add(p);
      out.push(p);
    }
  };
  if (change) push(changePath(change));
  const changes = state.changes || [];
  for (let i = changes.length - 1; i >= 0; i--) push(changePath(changes[i]));
  return out;
}

function lastMeaningfulObservation(observations) {
  const list = (observations || []).filter((o) => typeof o === 'string' && o.trim());
  return list.length ? list[list.length - 1].trim() : '';
}

function statsText(stats) {
  return stats ? ' (+' + stats.added + '/-' + stats.removed + ' lines)' : '';
}

// Honest composed why. When no instruction was recorded, say so plainly
// instead of inventing a motive.
function composeWhy(task, change, stats, observations) {
  if (!change) return 'No file changes are recorded in the current evidence yet.';
  const target = changePath(change) + statsText(stats);
  if (task) return 'Edited ' + target + ' to fulfill the task: "' + task + '".';
  const obs = lastMeaningfulObservation(observations);
  if (obs) {
    return (
      'Edited ' + target + '. No task or instruction was recorded with this change; ' +
      'last recorded observation: "' + obs + '".'
    );
  }
  return 'Edited ' + target + '. No task or instruction was recorded with this change.';
}

function cleanModelText(text) {
  let out = String(text).trim();
  out = out.replace(/^explanation\s*:\s*/i, '');
  out = out.replace(/^["'`]+/, '').replace(/["'`]+$/, '');
  out = out.replace(/\n{3,}/g, '\n\n').trim();
  if (out.length > 600) {
    const cut = out.slice(0, 600);
    const space = cut.lastIndexOf(' ');
    out = (space > 300 ? cut.slice(0, space) : cut).trim() + '...';
  }
  return out;
}

// The single guarded model call. Resolves null on anything unusable.
async function polishWhy(gateway, facts) {
  try {
    const ask = gateway && typeof gateway.ask === 'function' ? gateway.ask : null;
    if (!ask) return null;
    const lines = [
      'You are HHR Explain, part of the HHR terminal coding agent.',
      'A file change was just applied and verified. In 1-3 plain sentences, explain WHY this change was made,',
      'for the developer who requested the task. Use only the facts below. No emojis. No markdown. No speculation.',
      '',
    ];
    if (facts.task) lines.push('Task/instruction: ' + facts.task);
    if (facts.change) {
      lines.push('File: ' + facts.change.path + statsText(facts.stats));
    }
    if (facts.verifiedHow) lines.push('Verification: ' + facts.verifiedHow);
    const obs = lastMeaningfulObservation(facts.observations);
    if (obs) lines.push('Recorded observation: ' + obs);
    lines.push('');
    lines.push('Draft explanation (you may polish it): ' + facts.composed);
    lines.push('');
    lines.push('Return only the explanation sentences.');
    const res = await ask({ prompt: lines.join('\n') });
    const text = res && typeof res.text === 'string' ? res.text : '';
    return text.trim() ? cleanModelText(text) : null;
  } catch (_) {
    return null;
  }
}

function clipText(text, width) {
  const w = Math.max(4, Math.floor(width));
  const t = String(text);
  if (t.length <= w) return t;
  return t.slice(0, Math.max(1, w - 3)) + '...';
}

function wrapText(text, width) {
  const w = Math.max(8, Math.floor(width));
  const out = [];
  for (const paragraph of String(text).split('\n')) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (!words.length) {
      out.push('');
      continue;
    }
    let line = '';
    for (const word of words) {
      if (!line.length) {
        line = word;
      } else if (line.length + 1 + word.length <= w) {
        line += ' ' + word;
      } else {
        out.push(line);
        line = word.length > w ? clipText(word, w) : word;
      }
    }
    if (line.length) out.push(line);
  }
  return out.length ? out : [''];
}

function renderExplanation(snap, width) {
  try {
    const w = Math.max(20, Math.min(400, Math.floor(Number(width) || 80)));
    const lines = [];
    lines.push(clipText('HHR Explain -- last change', w));
    if (snap.change && snap.change.path) {
      lines.push(clipText('  change: ' + snap.change.path + statsText(snap.stats), w));
    }
    lines.push('  why:');
    for (const l of wrapText(snap.why, w - 4)) lines.push(clipText('    ' + l, w));
    if (snap.affects.length) {
      lines.push('  affects:');
      const cap = 8;
      for (const p of snap.affects.slice(0, cap)) lines.push(clipText('    - ' + p, w));
      if (snap.affects.length > cap) {
        lines.push(clipText('    - ... and ' + (snap.affects.length - cap) + ' more file(s)', w));
      }
    }
    lines.push('  verified how:');
    for (const l of wrapText(snap.verifiedHow, w - 4)) lines.push(clipText('    ' + l, w));
    lines.push(
      clipText('  source: ' + (snap.source === 'model' ? 'model-polished via gateway' : 'composed from evidence records'), w)
    );
    return lines;
  } catch (_) {
    return ['HHR Explain -- last change', '  (render failed; see why/affects/verifiedHow fields)'];
  }
}

function createExplainer(evidence, gateway) {
  return {
    // Returns a Promise (the optional gateway polish is async). Awaiting is
    // always safe; composition itself is synchronous and never depends on
    // the model. opts: {task|instruction|goal, polish=false skips the call,
    // model passes through to gateway.ask}.
    async explainLastChange(opts) {
      const state = extractState(evidence);
      try {
        const changes = state.changes || [];
        const change = changes.length ? changes[changes.length - 1] : null;
        const stats = change ? diffStats(change) : null;
        const affects = affectsList(state, change);
        const verifications = pickVerifications(state, change);
        const verifiedHow = verifiedHowText(verifications);
        const task = taskText(state, opts);
        const composed = composeWhy(task, change, stats, state.observations);

        let why = composed;
        let source = 'composed';
        const options = isRecord(opts) ? opts : {};
        if (options.polish !== false) {
          const polished = await polishWhy(gateway, {
            task,
            change: change ? { path: changePath(change) } : null,
            stats,
            verifiedHow,
            observations: state.observations,
            composed,
          });
          if (polished) {
            why = polished;
            source = 'model';
          }
        }

        const snap = {
          why,
          affects,
          verifiedHow,
          change: change ? { path: changePath(change), added: stats ? stats.added : null, removed: stats ? stats.removed : null } : null,
          stats,
          source,
        };
        return {
          why,
          affects,
          verifiedHow,
          change: snap.change,
          source,
          rendered(width) {
            return renderExplanation(snap, width);
          },
        };
      } catch (_) {
        const snap = {
          why: 'No file changes are recorded in the current evidence yet.',
          affects: [],
          verifiedHow: 'No verification was run for this change.',
          change: null,
          stats: null,
          source: 'composed',
        };
        return {
          why: snap.why,
          affects: snap.affects,
          verifiedHow: snap.verifiedHow,
          change: null,
          source: 'composed',
          rendered(width) {
            return renderExplanation(snap, width);
          },
        };
      }
    },
  };
}

module.exports = { createExplainer };
