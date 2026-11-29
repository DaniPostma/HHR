'use strict';

// evidence.js (A2) — completion evidence ledger for the Atlas loop.
// See SPEC-161 §evidence.js: the agent cannot claim "done" without recorded
// file changes + passing verifications + a final reconciliation against the
// original request (message(1).txt §10, evidence-based completion).
// Pure module: zero deps, CommonJS, no timers, no IO.

const MAX_CHANGES = 500;
const MAX_VERIFICATIONS = 500;
const MAX_OBSERVATIONS = 500;
const MAX_REQUEST_TEXT = 16 * 1024;
const MAX_PATH = 1024;
const MAX_TEXT = 8 * 1024;
const MAX_COMMAND = 1024;

function cleanString(value, limit) {
  if (typeof value !== 'string') return '';
  return value.replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '')
    .slice(0, limit);
}

function cleanInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function pushCapped(list, item, cap) {
  list.push(item);
  if (list.length > cap) list.splice(0, list.length - cap);
}

function createEvidence(request) {
  const state = {
    request: cleanString(typeof request === 'string' ? request
      : request && typeof request === 'object' ? (request.request || request.task || request.text || '') : '', MAX_REQUEST_TEXT),
    fileChanges: [],
    verifications: [],
    observations: []
  };

  function addFileChange(change) {
    if (!change || typeof change !== 'object') return null;
    const path = cleanString(change.path, MAX_PATH);
    if (!path) return null;
    const record = {
      path,
      before: cleanString(change.before, MAX_TEXT),
      after: cleanString(change.after, MAX_TEXT),
      diff: cleanString(change.diff, MAX_TEXT),
      at: Date.now()
    };
    pushCapped(state.fileChanges, record, MAX_CHANGES);
    return record;
  }

  function addVerification(verification) {
    if (!verification || typeof verification !== 'object') return null;
    const command = cleanString(verification.command, MAX_COMMAND);
    const record = {
      command,
      exitCode: cleanInt(verification.exitCode, null),
      passed: verification.passed === true,
      durationMs: cleanInt(verification.durationMs, null),
      outputClipped: cleanString(verification.outputClipped, MAX_TEXT),
      at: Date.now()
    };
    pushCapped(state.verifications, record, MAX_VERIFICATIONS);
    return record;
  }

  function addObservation(text) {
    const clean = cleanString(typeof text === 'string' ? text
      : text && typeof text === 'object' ? (text.text || text.note || '') : '', MAX_TEXT);
    if (!clean) return null;
    const record = { text: clean, at: Date.now() };
    pushCapped(state.observations, record, MAX_OBSERVATIONS);
    return record;
  }

  function uniquePaths() {
    const seen = new Set();
    for (const change of state.fileChanges) seen.add(change.path);
    return seen;
  }

  function heuristicGaps() {
    const gaps = [];
    const paths = uniquePaths();
    if (paths.size === 0) gaps.push('no file changes recorded');
    if (state.verifications.length === 0) {
      gaps.push('no verification recorded');
    } else {
      for (const v of state.verifications) {
        if (!v.passed) {
          gaps.push('verification failed: ' + (v.command || '(unknown command)') +
            (typeof v.exitCode === 'number' ? ' (exit ' + v.exitCode + ')' : ''));
        }
      }
    }
    return gaps;
  }

  function reconcile(checkFn) {
    if (typeof checkFn === 'function') {
      const verdict = checkFn(snapshot());
      if (verdict === true) return { addressed: true, gaps: [] };
      if (verdict === false) {
        const fallback = heuristicGaps();
        return { addressed: false, gaps: fallback.length ? fallback : ['reconcile check reported the request was not addressed'] };
      }
      if (verdict && typeof verdict === 'object') {
        const addressed = verdict.addressed === true;
        let gaps = Array.isArray(verdict.gaps)
          ? verdict.gaps.map((g) => cleanString(typeof g === 'string' ? g : (g && g.text) || '', MAX_TEXT)).filter(Boolean)
          : [];
        if (!addressed && gaps.length === 0) gaps = heuristicGaps();
        return { addressed, gaps };
      }
      // non-verdict return: fall through to the heuristic
    }
    const gaps = heuristicGaps();
    return { addressed: gaps.length === 0, gaps };
  }

  function summary() {
    let passed = 0;
    let failed = 0;
    for (const v of state.verifications) {
      if (v.passed) passed += 1; else failed += 1;
    }
    return {
      filesChanged: uniquePaths().size,
      verificationsPassed: passed,
      verificationsFailed: failed,
      observations: state.observations.length
    };
  }

  function snapshot() {
    return {
      request: state.request,
      fileChanges: state.fileChanges.slice(),
      verifications: state.verifications.slice(),
      observations: state.observations.slice()
    };
  }

  function toJson() {
    return snapshot();
  }

  function load(json) {
    let data = json;
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch (_) { return false; }
    }
    if (!data || typeof data !== 'object') return false;
    state.request = cleanString(data.request || '', MAX_REQUEST_TEXT);
    state.fileChanges = [];
    state.verifications = [];
    state.observations = [];
    if (Array.isArray(data.fileChanges)) {
      for (const change of data.fileChanges) {
        const record = addFileChange(change);
        if (record && typeof change.at === 'number') record.at = change.at;
      }
    }
    if (Array.isArray(data.verifications)) {
      for (const verification of data.verifications) {
        const record = addVerification(verification);
        if (record && typeof verification.at === 'number') record.at = verification.at;
      }
    }
    if (Array.isArray(data.observations)) {
      for (const observation of data.observations) {
        const record = addObservation(observation && typeof observation === 'object' ? observation : { text: observation });
        if (record && typeof observation.at === 'number') record.at = observation.at;
      }
    }
    return true;
  }

  return { addFileChange, addVerification, addObservation, reconcile, summary, toJson, load };
}

module.exports = { createEvidence };
