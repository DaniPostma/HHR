'use strict';

const assert = require('node:assert');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const { Input } = require('../../src/input');

// Simulates what readline itself does with an arrow key: it re-dispatches the
// keypress to the interface's tty writer, which recalls history into the line
// buffer. A modal that owns the keyboard must keep that writer silent.
function pressUp(input) {
  const rl = input.rl;
  rl._ttyWrite('up', { name: 'up', sequence: '\x1b[A', ctrl: false, meta: false, shift: false });
}

async function runModalFocusTests() {
  // A fresh Input alone starts from historyIndex 0 on this Node build, which
  // parks readline's walk at the end of history before the test types anything.
  // A user-created prompt starts on the live line (-1); normalise to that so the
  // Up assertions test the guard and not readline's initial walk position.
  const makeInput = () => {
    const created = new Input();
    created.rl.history = [];
    created.rl.historyIndex = -1;
    return created;
  };

  const input = makeInput();

  // 1. Nothing is locked while no modal is open: Up recalls history.
  assert.strictEqual(input._modalView, null);
  assert.strictEqual(input._readlineKeyGuardInstalled, false);
  // readline stores the walk position as "index of the newest entry": -1 means
  // "on the live line", so anything >= 0 parks the walk at the end of history.
  input.rl.history = ['/model'];
  input.rl.historyIndex = -1;
  input.rl.line = '';
  pressUp(input);
  assert.strictEqual(input.rl.line, '/model', 'Up must recall history when no modal owns the keyboard');

  // 2. Opening the picker installs the guard and freezes the hidden buffer.
  input.rl.line = '';
  input.setModalView('models');
  assert.strictEqual(input._modalView, 'models');
  assert.strictEqual(input._readlineKeyGuardInstalled, true);
  assert.strictEqual(input.rl._ttyWrite, input._ttyWriteGuard, 'tty writer must be guarded per instance');
  pressUp(input);
  assert.strictEqual(input.rl.line, '', 'Up must not recall prompt history while the models picker is open');

  // 3. The guard survives being re-installed for another modal.
  input.setModalView('sessions');
  assert.strictEqual(input._modalView, 'sessions');
  assert.strictEqual(input.rl._ttyWrite, input._ttyWriteGuard);
  pressUp(input);
  assert.strictEqual(input.rl.line, '', 'guarded writer must stay installed across modal switches');

  // 4. Closing every modal restores the original writer and history recall.
  input.setModalView(null);
  assert.strictEqual(input._modalView, null);
  assert.strictEqual(input._readlineKeyGuardInstalled, false);
  assert.notStrictEqual(input.rl._ttyWrite, input._ttyWriteGuard, 'original writer must be restored');

  // 4b. Drive readline's own writer directly: this proves the guard without
  //     depending on the echo/history machinery readline disables when stdin is
  //     piped, and it pins the exact bug — Up inside the picker recalling a
  //     command into the hidden prompt line.
  //     readline only walks history from historyIndex === -1 (the live line);
  //     any index >= 0 parks the walk at the end and recalls nothing.
  input.setModalView('models');
  input.rl.history = ['/model'];
  input.rl.historyIndex = -1;
  input.rl.line = '';
  pressUp(input);
  assert.strictEqual(input.rl.line, '', 'readline Up must not recall history while the picker is open');
  assert.strictEqual(input.rl.historyIndex, -1, 'readline must not even start the history walk');

  input.setModalView(null);
  input.rl.historyIndex = -1;
  input.rl.line = '';
  pressUp(input);
  assert.strictEqual(input.rl.line, '/model', 'history recall must work again after the modal closes');

  // 5. Typed text is a modal leak; arrows and control chords are not.
  input.setModalView('models');
  for (const str of ['/', 'm', 'o', 'd', 'e', 'l']) {
    assert.strictEqual(input._isModalLeak({ key: str, str, ctrl: false, meta: false }), true,
      `plain text "${str}" must not reach the prompt while a modal is open`);
  }
  for (const key of ['backspace', 'delete']) {
    assert.strictEqual(input._isModalLeak({ key, str: key === 'backspace' ? '\x7f' : '', ctrl: false, meta: false }), true,
      `${key} must not reach the prompt while a modal is open`);
  }
  // Enter still reaches the modal: the picker's filter box needs it, and the
  // guarded writer above stops readline from consuming it as a prompt submit.
  for (const key of ['enter', 'return']) {
    assert.strictEqual(input._isModalLeak({ key, str: '\r', ctrl: false, meta: false }), false,
      `${key} must keep flowing to the modal`);
  }
  for (const key of ['up', 'down', 'left', 'right', 'tab', 'escape', 'pageup', 'pagedown', 'home', 'end']) {
    assert.strictEqual(input._isModalLeak({ key, str: '\x1b[A', ctrl: false, meta: false }), false,
      `${key} must keep flowing to the modal`);
  }
  assert.strictEqual(input._isModalLeak({ key: 'c', str: '\u0003', ctrl: true, meta: false }), false,
    'Ctrl chords must keep flowing so Ctrl+C can abort');
  assert.strictEqual(input._isModalLeak(null), false);

  // 6. Stray key presses are dropped before the app's handler sees them; the
  //    navigation keys that the picker needs still arrive.
  const seen = [];
  input.onKey((ev) => seen.push(ev.key));
  input._dispatchKey({ key: 'm', str: 'm', ctrl: false, meta: false });
  input._dispatchKey({ key: 'backspace', str: '\x7f', ctrl: false, meta: false });
  input._dispatchKey({ key: 'up', str: '\x1b[A', ctrl: false, meta: false });
  input._dispatchKey({ key: 'enter', str: '\r', ctrl: false, meta: false });
  input._dispatchKey({ key: 'c', str: '\u0003', ctrl: true, meta: false });
  assert.deepStrictEqual(seen, ['up', 'enter', 'c'], 'only navigation/control keys may reach the modal handler');

  seen.length = 0;
  input.setModalView(null);
  input._dispatchKey({ key: 'm', str: 'm', ctrl: false, meta: false });
  assert.deepStrictEqual(seen, ['m'], 'plain text must reach the prompt again once the modal closes');

  // 7. The app wires the lock from its own view state.
  const appSrc = require('node:fs').readFileSync(path.join(root, 'src', 'app.js'), 'utf8');
  assert.ok(/input\.setModalView\(view === 'models' \? 'models' : null\)/.test(appSrc),
    'renderFrame must sync the readline guard with the models view');
  const modalSetCalls = (appSrc.match(/setModalView\('models'\)/g) || []).length;
  assert.ok(modalSetCalls >= 2, 'both models-picker entry points must lock the keyboard');

  // 8. A second instance must start unlocked and keep its own writer binding.
  const second = makeInput();
  assert.strictEqual(second._modalView, null);
  assert.strictEqual(second._readlineKeyGuardInstalled, false);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(second.rl, '_ttyWrite'), false);
  second.close();

  input.close();
  return { ok: true };
}

if (require.main === module) {
  runModalFocusTests()
    .then(() => {
      console.log('Modal focus unit tests passed.');
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = { runModalFocusTests };
