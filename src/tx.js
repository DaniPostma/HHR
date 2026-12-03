'use strict';

// tx.js (A5) — transactional file edits for the Atlas loop.
// See SPEC-161 §tx.js: every destructive write/edit/apply_patch runs inside a
// transaction. Original bytes are snapshotted to backups before mutation, the
// journal records the ops, commit finalizes, rollback restores originals
// byte-exact. Failure at any point -> rollback restores. Every destructive op
// is approval-gated and rollback-able, never silently retried (SPEC-153).
// Pure module: zero deps, CommonJS, no timers.

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const TX_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const MAX_OPS = 1000;

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function fail(message) {
  throw new Error('tx: ' + message);
}

// Sanitized absolute path; rejects empty / non-string input.
function toAbs(filePath) {
  if (typeof filePath !== 'string' || filePath.trim() === '') fail('filePath required');
  return path.resolve(filePath);
}

// Atomic write: temp file in the target directory (same filesystem), rename.
function writeAtomic(targetPath, data, mode = null) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, '.' + path.basename(targetPath) + '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.tmp');
  try {
    fs.writeFileSync(tmp, data, mode != null ? { mode } : undefined);
    if (mode != null) {
      try { fs.chmodSync(tmp, mode); } catch (_) {}
    }
    fs.renameSync(tmp, targetPath);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch (_) { /* best effort */ }
    throw err;
  }
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_) {
    return null;
  }
}

function validTxId(txId) {
  if (typeof txId !== 'string' || !TX_ID_RE.test(txId)) fail('invalid txId (use [A-Za-z0-9._-], no path separators)');
  return txId;
}

function createTx(dataDir) {
  if (typeof dataDir !== 'string' || dataDir.trim() === '') fail('dataDir required');
  const root = path.resolve(dataDir);
  const journalDir = path.join(os.homedir(), '.hhr', 'tx');
  const backupRoot = path.join(root, 'backups');
  const idempotencyFile = path.join(journalDir, 'idempotency-keys.json');

  function journalFile(txId) {
    return path.join(journalDir, validTxId(txId) + '.json');
  }

  function loadJournal(txId) {
    return readJson(journalFile(txId));
  }

  function saveJournal(txId, journal) {
    writeAtomic(journalFile(txId), Buffer.from(JSON.stringify(journal, null, 2) + '\n', 'utf8'));
  }

  function requireOpen(txId, action) {
    const journal = loadJournal(txId);
    if (!journal) fail('unknown transaction ' + txId + ' (begin() first)');
    if (journal.status !== 'open') fail('transaction ' + txId + ' already ' + journal.status + ', cannot ' + action);
    return journal;
  }

  // Snapshot-safe unique backup name: per-tx subdirectory, index + basename.
  function backupPathFor(txId, journal, basename) {
    const sub = path.join(backupRoot, validTxId(txId));
    fs.mkdirSync(sub, { recursive: true });
    return path.join(sub, String(journal.ops.length).padStart(4, '0') + '-' + path.basename(basename).replace(/[^\w.-]/g, '_'));
  }

  function begin(txId) {
    validTxId(txId);
    fs.mkdirSync(journalDir, { recursive: true });
    fs.mkdirSync(backupRoot, { recursive: true });
    const existing = loadJournal(txId);
    if (existing) {
      if (existing.status === 'open') return existing; // idempotent re-begin
      fail('transaction ' + txId + ' already ' + existing.status + ', use a fresh txId');
    }
    const journal = { txId, createdAt: Date.now(), status: 'open', ops: [] };
    saveJournal(txId, journal);
    return journal;
  }

  // Snapshot original bytes of filePath into backups + journal. Optionally
  // accept the intended new content; when provided, commit() applies it
  // atomically. When omitted, the caller applies the write itself and
  // commit() records the resulting hash.
  function stage(txId, filePath, nextContent) {
    const journal = requireOpen(txId, 'stage');
    if (journal.ops.length >= MAX_OPS) fail('transaction ' + txId + ' op limit reached');
    const abs = toAbs(filePath);
    if (journal.ops.some((op) => op.path === abs)) fail('path already staged in ' + txId + ': ' + abs);
    let existed = false;
    let before = null;
    let mode = null;
    let stat = null;
    try {
      stat = fs.statSync(abs);
      existed = true;
    } catch (err) {
      if (!err || err.code !== 'ENOENT') fail('cannot inspect ' + abs + ': ' + (err && err.message ? err.message : err));
      existed = false; // creation op — nothing to back up
    }
    if (existed) {
      if (!stat.isFile()) fail('cannot stage non-file target: ' + abs);
      mode = stat.mode & 0o777;
      before = fs.readFileSync(abs);
    }
    const op = {
      path: abs,
      beforeHash: existed ? sha256(before) : null,
      after: null,
      backupPath: existed ? backupPathFor(txId, journal, abs) : null,
      created: !existed,
      mode,
      stagedAt: Date.now(),
    };
    if (existed) writeAtomic(op.backupPath, before);
    if (nextContent !== undefined && nextContent !== null) {
      const next = Buffer.isBuffer(nextContent) ? nextContent : Buffer.from(String(nextContent), 'utf8');
      op.nextPath = op.backupPath ? op.backupPath + '.next' : backupPathFor(txId, journal, abs) + '.next';
      writeAtomic(op.nextPath, next);
    }
    journal.ops.push(op);
    saveJournal(txId, journal);
    return { path: op.path, beforeHash: op.beforeHash, backupPath: op.backupPath, created: op.created };
  }

  // A staged op is "missing" when it can no longer be applied or restored.
  function verifyStaged(txId) {
    const journal = loadJournal(txId);
    if (!journal) fail('unknown transaction ' + txId);
    const missing = [];
    for (const op of journal.ops) {
      if (op.backupPath && !fs.existsSync(op.backupPath)) missing.push(op.path);
      else if (op.nextPath && !fs.existsSync(op.nextPath)) missing.push(op.path);
      else if (!op.created && !fs.existsSync(op.path)) missing.push(op.path);
    }
    return missing;
  }

  // Finalize: apply staged content (when stage() received it), record after
  // hashes. Idempotent for an already-committed transaction.
  function commit(txId) {
    validTxId(txId);
    const journal = loadJournal(txId);
    if (!journal) fail('unknown transaction ' + txId + ' (begin() first)');
    if (journal.status === 'committed') return journal;
    if (journal.status !== 'open') fail('transaction ' + txId + ' is ' + journal.status + ', cannot commit');
    for (const op of journal.ops) {
      try {
        if (op.nextPath && fs.existsSync(op.nextPath)) {
          const bytes = fs.readFileSync(op.nextPath);
          writeAtomic(op.path, bytes, op.mode != null ? op.mode : null);
          op.after = sha256(bytes);
        } else {
          try {
            op.after = sha256(fs.readFileSync(op.path));
          } catch (_) {
            op.after = null; // target absent at commit time
          }
        }
      } catch (err) {
        fail('commit failed for ' + op.path + ': ' + err.message + ' (rollback to restore)');
      }
    }
    journal.status = 'committed';
    journal.committedAt = Date.now();
    saveJournal(txId, journal);
    return journal;
  }

  // Restore originals byte-exact (reverse order). Works on open AND
  // committed transactions (the rollback-history / undo path). Idempotent.
  function rollback(txId) {
    validTxId(txId);
    const journal = loadJournal(txId);
    if (!journal) fail('unknown transaction ' + txId + ' (begin() first)');
    if (journal.status === 'rolled_back') return { restored: 0, errors: [], status: 'rolled_back' };
    const errors = [];
    let restored = 0;
    for (let i = journal.ops.length - 1; i >= 0; i--) {
      const op = journal.ops[i];
      try {
        if (op.created) {
          // Original state was absence: remove the file if it now exists.
          if (fs.existsSync(op.path)) {
            fs.unlinkSync(op.path);
            restored++;
          }
        } else if (op.backupPath && fs.existsSync(op.backupPath)) {
          writeAtomic(op.path, fs.readFileSync(op.backupPath), op.mode != null ? op.mode : null);
          op.restored = true;
          restored++;
        } else {
          errors.push({ path: op.path, error: 'backup missing, cannot restore' });
        }
      } catch (err) {
        errors.push({ path: op.path, error: err.message });
      }
    }
    journal.status = 'rolled_back';
    journal.rolledBackAt = Date.now();
    saveJournal(txId, journal);
    return { restored, errors, status: journal.status, journal };
  }

  function journal(txId) {
    return loadJournal(txId);
  }

  // Duplicate-write guard for tools.js: true when the key was already seen.
  function idempotencyKey(key) {
    if (typeof key !== 'string' || key === '') fail('idempotency key required');
    fs.mkdirSync(journalDir, { recursive: true });
    const store = readJson(idempotencyFile) || { keys: {} };
    if (store.keys[key]) return true;
    store.keys[key] = Date.now();
    const ids = Object.keys(store.keys);
    if (ids.length > 5000) {
      // Cap the store: drop the oldest quarter.
      ids.sort((a, b) => store.keys[a] - store.keys[b]);
      const dropCount = Math.floor(ids.length / 4);
      for (let i = 0; i < dropCount; i++) delete store.keys[ids[i]];
    }
    writeAtomic(idempotencyFile, Buffer.from(JSON.stringify(store, null, 2) + '\n', 'utf8'));
    return false;
  }

  return { begin, stage, commit, rollback, journal, verifyStaged, idempotencyKey };
}

module.exports = { createTx };
