'use strict';

function runSessionsCli(args) {
  const { createSessionStore } = require('../session_store');
  const store = createSessionStore();
  const snap = store.load();
  const list = Array.isArray(snap && snap.sessions) ? snap.sessions : [];
  if (args.includes('--json')) {
    console.log(JSON.stringify({ ok: true, count: list.length, activeId: snap && snap.activeId, sessions: list.map((s) => ({ id: s.id, title: s.title, cwd: s.cwd, messages: (s.messages || []).length, updatedAt: s.updatedAt })) }, null, 2));
    process.exit(0);
  }
  if (!list.length) {
    console.log('No saved HHR sessions found.');
    process.exit(0);
  }
  console.log(`Saved sessions (${list.length}):\n`);
  for (const s of list.slice(0, 25)) {
    const activeMark = snap && snap.activeId === s.id ? '*' : ' ';
    const msgs = Array.isArray(s.messages) ? s.messages.length : 0;
    console.log(`${activeMark} ${String(s.id || '').slice(0, 14).padEnd(15)} (${String(msgs).padStart(3)} msgs)  ${s.title || 'Untitled'}  [${s.cwd || '.'}]`);
  }
  process.exit(0);
}

module.exports = { runSessionsCli };
