'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAX_MESSAGES_PER_CWD = 16;
const MAX_WORKSPACES = 24;
const MAX_ENTRY_CHARS = 12000;

function historyFilePath() {
  const base = process.env.HHR_HOME
    ? path.resolve(process.env.HHR_HOME)
    : path.join(os.homedir(), '.hhr');
  return path.join(base, 'run-history.json');
}

function readStore() {
  try {
    const raw = fs.readFileSync(historyFilePath(), 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.workspaces && typeof parsed.workspaces === 'object') {
      return parsed;
    }
  } catch (_) {}
  return { version: 1, workspaces: {} };
}

function writeStore(store) {
  try {
    const file = historyFilePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const entries = Object.entries(store.workspaces || {});
    entries.sort((a, b) => Number((b[1] && b[1].updatedAt) || 0) - Number((a[1] && a[1].updatedAt) || 0));
    const trimmed = Object.fromEntries(entries.slice(0, MAX_WORKSPACES));
    fs.writeFileSync(file, JSON.stringify({ version: 1, workspaces: trimmed }, null, 2), 'utf8');
  } catch (_) {}
}

function workspaceKey(cwd) {
  return path.resolve(String(cwd || process.cwd()));
}

function loadRunHistory(cwd) {
  const store = readStore();
  const entry = store.workspaces[workspaceKey(cwd)];
  const msgs = Array.isArray(entry && entry.messages) ? entry.messages : [];
  return msgs
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-MAX_MESSAGES_PER_CWD)
    .map((m) => ({ role: m.role, content: m.content }));
}

function appendRunTurn(cwd, userText, assistantText) {
  const u = String(userText || '').trim().slice(0, MAX_ENTRY_CHARS);
  const a = String(assistantText || '').trim().slice(0, MAX_ENTRY_CHARS);
  if (!u || !a) return;
  const key = workspaceKey(cwd);
  const store = readStore();
  const prev = Array.isArray(store.workspaces[key] && store.workspaces[key].messages)
    ? store.workspaces[key].messages
    : [];
  const next = prev
    .concat([{ role: 'user', content: u }, { role: 'assistant', content: a }])
    .slice(-MAX_MESSAGES_PER_CWD);
  store.workspaces[key] = { updatedAt: Date.now(), messages: next };
  writeStore(store);
}

function clearRunHistory(cwd) {
  const key = workspaceKey(cwd);
  const store = readStore();
  if (Object.prototype.hasOwnProperty.call(store.workspaces, key)) {
    delete store.workspaces[key];
    writeStore(store);
  }
}

module.exports = {
  historyFilePath,
  loadRunHistory,
  appendRunTurn,
  clearRunHistory,
};
