const readline = require('readline');
const { Writable } = require('stream');

let theme;
try {
  theme = require('./theme');
} catch (e) {
  // Fallback mini-theme (SPEC 1.6.0 "GOATED" warm palette). The composer's
  // warm polish — terracotta `❯` prompt glyph, accent-tinted selection fill,
  // warm dim paste chip — must hold even when ./theme is unavailable, so the
  // baked painters mirror theme.js's live token set (selection tokens are
  // copied verbatim from theme.js for visual parity).
  const chalkModule = require('chalk');
  const chalk = chalkModule.default || chalkModule;
  theme = {
    colors: {
      bg: chalk,
      fg: chalk.hex('#e8e4de'),
      muted: chalk.hex('#9d9a94'),
      accent: chalk.hex('#d4775c'),      // terracotta prompt glyph
      focus: chalk.hex('#f0b39e'),
      selection: chalk.bgHex('#3a2a26').hex('#f5eae3'), // accent-tinted fill
      composer: chalk.bgHex('#232321'),
      panel: chalk.bgHex('#2a2a28'),
      surface: chalk.bgHex('#232321'),
      faint: chalk.hex('#4a4843'),
      dim: chalk.hex('#6e6b65'),          // warm dim (paste chip)
      border: chalk.hex('#3a3a38'),
      green: chalk.hex('#6cbf8a'),
      purple: chalk.hex('#7aa2d6'),
      yellow: chalk.hex('#d4a04a'),
      red: chalk.hex('#d4615c'),
    },
    bold: (t) => chalk.bold(t),
    dim: (t) => chalk.dim(t),
  };
}

// Shared frame scheduler (SPEC 1.5.0 "Silk"). When present, notifications for
// plain insertable characters are coalesced onto its tick, so a burst of
// keystrokes costs one render instead of one render per character.
let animScheduler = null;
try {
  animScheduler = require('./anim');
} catch (e) {
  animScheduler = null;
}
if (!animScheduler || typeof animScheduler.onFrame !== 'function') animScheduler = null;

// CC19 (@-file mentions, R4 #21): guarded sibling — the composer degrades to
// plain typing when mentions.js is absent (bootstrap-before-landing waves).
let mentions = null;
try { mentions = require('./mentions'); } catch (e) { mentions = null; }
if (!mentions || typeof mentions.extractMentions !== 'function') mentions = null;

const colors = theme && theme.colors ? theme.colors : {};
const accent = colors.accent || ((t) => t);
const railAccent = colors.focus || accent;
const borderColor = colors.border || ((t) => t);
const muted = colors.muted || ((t) => t);
// Obsidian composer painters (SPEC 1.5.2; warmed by SPEC 1.6.0 "GOATED"):
// dim/faint for de-emphasis, the theme's selection token (accent-tinted bg)
// for selected text, the warm terracotta accent for the `❯` glyph. All fall
// back through the legacy token set so older themes keep working.
const dimPaint = colors.dim || muted;
const faintPaint = colors.faint || dimPaint;
const selectionPaint = colors.selection || accent;
// Lift the composer slightly from the pure black canvas without making the
// whole terminal feel gray. Themes may supply a more specific composer color.
const surface = colors.composer || colors.panel || colors.surface || ((t) => t);

const TOP_LEFT = '╭';
const TOP_RIGHT = '╮';
const BOTTOM_LEFT = '╰';
const BOTTOM_RIGHT = '╯';
const HORIZ = '─';
const VERT = '│';
// Use the universally supported vertical bar so the caret never renders as a tofu box.
const CURSOR = '|';

function cellWidth(text) {
  let width = 0;
  for (const char of String(text)) {
    const point = char.codePointAt(0);
    // Combining marks and joiners occupy no terminal cells. Variation
    // selectors/modifiers extend the preceding grapheme and must not shift
    // the cursor or cause clipping to drift.
    if (/^[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe00-\ufe0f\ufe20-\ufe2f\u200d\u{1f3fb}-\u{1f3ff}]$/u.test(char)) continue;
    width += point >= 0x1100 && (
      point <= 0x115f || point === 0x2329 || point === 0x232a ||
      (point >= 0x2e80 && point <= 0xa4cf) ||
      (point >= 0xac00 && point <= 0xd7a3) ||
      (point >= 0xf900 && point <= 0xfaff) ||
      (point >= 0xfe10 && point <= 0xfe6f) ||
      (point >= 0xff00 && point <= 0xff60) ||
      (point >= 0x1f300 && point <= 0x1faff)
    ) ? 2 : 1;
  }
  return width;
}

function fitCells(text, width) {
  let result = '';
  let used = 0;
  for (const char of String(text)) {
    const next = cellWidth(char);
    if (used + next > width) break;
    result += char;
    used += next;
  }
  return { text: result, width: used };
}

function visibleCells(text) {
  // ANSI styling should not affect width calculations.
  return String(text).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
}

class Input {
  constructor() {
    this.focused = true;
    this._onSubmit = null;
    this._onKey = null;
    this.rl = null;
    this._value = '';

    // --- Silk input pipeline state -----------------------------------------
    // Bracketed paste: between the terminal's paste markers, per-character
    // keypresses are suppressed and buffered; the whole paste is committed
    // into the line buffer in one operation (see _commitPaste).
    this._pasteActive = false;
    this._pasteText = '';
    this._pasteLineBefore = null;
    this._pasteCursorBefore = 0;
    this._pasteStartedAt = 0;
    this._pasteLastAt = 0;
    this._pasteMaxChars = 2097152;
    this._pasteMaxMs = 15000;
    // Unbracketed paste coalescing: terminals without DECSET 2004 send raw
    // lines in bursts; collect rapid line events before committing or submitting.
    this._burstLines = [];
    this._burstTimer = null;
    this._burstWindowMs = 25;
    // Keystroke batching: insertable plain characters queue here and flush on
    // the shared animation tick (or immediately when the scheduler is off).
    this._charBatch = [];
    this._batchFlushArmed = false;
    this._batchFlushTick = null;
    this._animUnsubscribe = null;
    // Render memo: render() output depends only on these inputs, so repeated
    // calls within one frame reuse the computed lines (stability + perf).
    this._renderCache = null;
    // CC19: short-lived memo for @-mention suggestions (invalidated per
    // keystroke and on close(); see mentionSuggestions).
    this._mentionMemo = null;
    // Modals that own the keyboard: while view lock is non-empty readline must
    // not re-dispatch arrow keys to its own line editor (Up/Down recall would
    // rewrite the hidden prompt behind the overlay).
    this._modalView = null;
    this._readlineKeyGuardInstalled = false;
    // The guard and the captured original are per instance: installing the
    // guarded writer on the shared Interface prototype would leak the modal
    // lock into every other readline user.
    this._ttyWriteOriginal = null;
    this._ttyWriteGuard = (key, ...rest) => {
      if (this._modalView) return;
      const original = this._ttyWriteOriginal;
      if (typeof original === 'function') return original.call(this.rl, key, ...rest);
    };

    const sink = new Writable({ write() {} });

    this.rl = readline.createInterface({
      input: process.stdin,
      output: sink,
      terminal: true
    });

    try { process.stdin.setRawMode(true); } catch (e) {}

    this.rl.on('line', (line) => {
      // A newline arriving inside a bracketed paste is content, not a submit:
      // readline turns the byte into a line event mid-paste. Swallow it, keep
      // the newline in the paste buffer, and repair the line cursor state.
      if (this._pasteActive) {
        this._pasteLastAt = Date.now();
        this._pasteText += '\n';
        this._repairPaste();
        return;
      }
      this._burstLines.push(String(line == null ? '' : line));
      this._armLineBurstTimer();
    });

    this._dispatchKey = (event) => {
      // modals own the keyboard: fresh readline keypresses may still fire
      // before the guard installs, so drop stray text/backspace/enter here.
      if (this._modalView && event && this._isModalLeak(event)) return;
      if (this._onKey) this._onKey(event);
    };
    // readline consumes Ctrl+C itself and emits SIGINT on the interface. It
    // may close the interface when SIGINT has no listener, so handle it and
    // forward the same normalized key event used by the app's key handler.
    this._onReadlineSigint = () => this._dispatchKey({
      key: 'c', sequence: '\u0003', code: undefined, str: '\u0003',
      ctrl: true, shift: false, meta: false,
    });
    this.rl.on('SIGINT', this._onReadlineSigint);

    // Mouse wheel input is reported as an SGR mouse escape sequence when the
    // app enables terminal mouse tracking. Keep a short suffix so sequences
    // split across stdin chunks are still recognized.
    this._mousePending = '';
    this._recentMouseBodies = [];
    this._stdinMouseData = (chunk) => {
      // X10 mouse coordinates are raw single-byte values. Keep them intact
      // instead of letting UTF-8 replace wide-terminal coordinates > 0x7f.
      const chunkText = Buffer.isBuffer(chunk) ? chunk.toString('latin1') : String(chunk);
      const data = this._mousePending + chunkText;
      const mouse = /\x1b\[<(\d+);(\d+);(\d+)([Mm])/g;
      let match;
      let end = 0;
      while ((match = mouse.exec(data)) !== null) {
        end = mouse.lastIndex;
        const nowMouse = Date.now();
        this._recentMouseBodies.push({ full: match[0].slice(2), digits: match[0].slice(3), ts: nowMouse });
        if (this._recentMouseBodies.length > 24) this._recentMouseBodies.shift();
        const button = Number(match[1]);
        const x = Number(match[2]);
        const y = Number(match[3]);
        const buttonCode = button & 3;
        const modifiers = {
          ctrl: (button & 16) === 16,
          alt: (button & 8) === 8,
          shift: (button & 4) === 4,
          meta: false,
        };
        if ((button & 64) === 64 && match[4] === 'M') {
          this._dispatchKey({
            key: (button & 1) === 1 ? 'wheeldown' : 'wheelup',
            sequence: match[0], code: 'mouse-wheel', str: '', ...modifiers,
          });
        } else if ((button & 32) === 32) {
          // SGR motion reports set bit 5. Lower bits identify the held button;
          // value 3 means motion with no button pressed.
          this._dispatchKey({
            key: 'mousemove', sequence: match[0], code: 'mouse-move', x, y,
            button: buttonCode, buttons: buttonCode === 3 ? [] : [buttonCode],
            pressed: buttonCode !== 3, str: '', ...modifiers,
          });
        } else if (match[4] === 'm' || buttonCode === 3) {
          // SGR lowercase-m is an explicit release. Some terminals report the
          // released button in the code, others use code 3 (unknown button).
          const releasedButton = buttonCode === 3 ? null : buttonCode;
          this._dispatchKey({
            key: 'mouseup', sequence: match[0], code: 'mouse-up', x, y,
            button: releasedButton, buttons: [], pressed: false, str: '', ...modifiers,
          });
        } else if (match[4] === 'M') {
          this._dispatchKey({
            key: 'mousedown', sequence: match[0], code: 'mouse-down', x, y,
            button: buttonCode, buttons: [buttonCode], pressed: true, str: '', ...modifiers,
          });
          // Retain the existing left-click event for consumers that act on a
          // press directly; selection consumers can use down/move/up instead.
          if (buttonCode === 0) this._dispatchKey({
            key: 'mouseclick', sequence: match[0], code: 'mouse-click', x, y,
            button: buttonCode, str: '', ...modifiers,
          });
        }
      }

      // Some terminals still report wheel input with X10 mouse encoding even
      // when SGR mode was requested. Translate it to the same wheel events.
      const legacyMouse = /\x1b\[M([\x20-\xff])([\x20-\xff])([\x20-\xff])/g;
      while ((match = legacyMouse.exec(data)) !== null) {
        end = Math.max(end, legacyMouse.lastIndex);
        const button = match[1].charCodeAt(0) - 32;
        const x = match[2].charCodeAt(0) - 32;
        const y = match[3].charCodeAt(0) - 32;
        const buttonCode = button & 3;
        const modifiers = {
          ctrl: (button & 16) === 16,
          alt: (button & 8) === 8,
          shift: (button & 4) === 4,
          meta: false,
        };
        if ((button & 64) === 64) {
          this._dispatchKey({
            key: (button & 1) === 1 ? 'wheeldown' : 'wheelup',
            sequence: match[0], code: 'mouse-wheel', str: '', ...modifiers,
          });
        } else if ((button & 32) === 32) {
          this._dispatchKey({
            key: 'mousemove', sequence: match[0], code: 'mouse-move', x, y,
            button: buttonCode, buttons: buttonCode === 3 ? [] : [buttonCode],
            pressed: buttonCode !== 3, str: '', ...modifiers,
          });
        } else if (buttonCode === 3) {
          this._dispatchKey({
            key: 'mouseup', sequence: match[0], code: 'mouse-up', x, y,
            button: null, buttons: [], pressed: false, str: '', ...modifiers,
          });
        } else {
          this._dispatchKey({
            key: 'mousedown', sequence: match[0], code: 'mouse-down', x, y,
            button: buttonCode, buttons: [buttonCode], pressed: true, str: '', ...modifiers,
          });
          if (buttonCode === 0) this._dispatchKey({
            key: 'mouseclick', sequence: match[0], code: 'mouse-click', x, y,
            button: buttonCode, str: '', ...modifiers,
          });
        }
      }

      // Preserve only a plausible incomplete SGR mouse sequence at the end;
      // ordinary typed text and unrelated escape keys never accumulate here.
      const tail = data.slice(end);
      const partial = tail.match(/(?:\x1b\[<\d{0,3}(?:;\d{0,5}){0,2}|\x1b\[M[\x20-\xff]{0,2})$/);
      this._mousePending = partial ? partial[0].slice(-64) : '';
    };
    process.stdin.on('data', this._stdinMouseData);

    this._stdinKeypress = (str, key) => {
      const sequence = key && key.sequence != null ? key.sequence : str;
      const keyName = key && key.name;
      // --- Bracketed paste (SPEC 1.5.0 "Silk") --------------------------------
      // Terminals that enable bracketed paste wrap pastes in \x1b[200~ /
      // \x1b[201~. readline reports the markers as paste-start/paste-end
      // keypresses and inserts the payload character by character, and each
      // \r fires a submit. Buffer the payload here instead and commit the
      // whole paste in one operation, so large pastes cost one insert and one
      // render and cannot submit mid-paste.
      if (this._pasteActive) {
        if (keyName === 'paste-end' || sequence === '\x1b[201~' || (key && key.code) === '[201~') {
          this._commitPaste();
          return;
        }
        // Ctrl+C during a paste: abort the paste; the interface SIGINT event
        // remains the authoritative Ctrl+C delivery.
        if ((key && key.ctrl && String(keyName || '').toLowerCase() === 'c') || sequence === '\u0003') {
          this._abortPaste();
          return;
        }
        if (key && key.ctrl && keyName === 'u') {
          this._abortPaste();
          this.clear();
          return;
        }
        // Safety valve: recover only if a paste stalls without paste-end beyond _pasteMaxMs.
        if (Date.now() - (this._pasteLastAt || this._pasteStartedAt || 0) > this._pasteMaxMs) {
          this._commitPaste();
        } else {
          this._accumulatePasteFragment(str);
          return;
        }
      }
      if (keyName === 'paste-start' || sequence === '\x1b[200~' || (key && key.code) === '[200~') {
        this._clearLineBurst();
        this._enterPasteMode();
        return;
      }
      if (this._burstLines.length > 0 && !(key && key.ctrl && String(keyName || '').toLowerCase() === 'c') && sequence !== '\u0003') {
        if (this._isInsertableChar(str, key) || keyName === 'enter' || keyName === 'return' || keyName === 'tab') {
          this._armLineBurstTimer();
          if (this._burstLines.length > 1) return;
        }
      }
      // Node's readline key parser does not recognize SGR mouse reports and
      // otherwise turns the report into visible characters ("64;...M").
      // The raw data listener above handles the actual wheel action; discard
      // its corresponding keypress fragments here so they never enter prompt.
      const startsMouseSequence = (typeof sequence === 'string'
        && (sequence.startsWith('\x1b[<') || sequence.startsWith('\x1b[M') || sequence.startsWith('[<')))
        || Boolean(key && (key.code === '[<' || key.code === '[M'));
      // if readline dropped the ESC[ prefix and leaked "<35;4;7M" or "35;4;7M" into rl.line, scrub it immediately
      if (this.rl && this._recentMouseBodies && this._recentMouseBodies.length) {
        const nowTs = Date.now();
        const lineStr = String(this.rl.line || '');
        const leakMatch = lineStr.match(/(<?\d{1,3};\d{1,5};\d{1,5}[Mm])$/);
        if (leakMatch) {
          const leaked = leakMatch[1];
          const matchedRecent = this._recentMouseBodies.some((r) => nowTs - r.ts < 300 && (r.full === leaked || r.digits === leaked));
          if (matchedRecent) {
            const cleaned = lineStr.slice(0, lineStr.length - leaked.length);
            this.rl.line = cleaned;
            this.rl.cursor = Math.min(this.rl.cursor || 0, cleaned.length);
            this._charBatch.length = 0;
            return;
          }
        }
      }
      if (this._mouseKeypressBuffer != null || startsMouseSequence) {
        if (this._mouseKeypressBuffer == null) {
          this._mouseLineBefore = this.rl ? String(this.rl.line || '') : this._value;
          this._mouseCursorBefore = this.rl ? Math.max(0, Number(this.rl.cursor) || 0) : this._mouseLineBefore.length;
          this._mouseKeypressBuffer = '';
        }
        this._mouseKeypressBuffer += sequence === '\x1b[<' ? '\x1b[<' : String(sequence == null ? str || '' : sequence);
        // readline may already have inserted the fragments as ordinary text;
        // restore the pre-mouse line on each keypress fragment.
        if (this.rl) {
          this.rl.line = this._mouseLineBefore;
          this.rl.cursor = this._mouseCursorBefore;
        } else {
          this._value = this._mouseLineBefore;
        }
        if (/^(?:\x1b\[<\d{1,3};\d{1,5};\d{1,5}[Mm]|\x1b\[M[\s\S]{3})$/.test(this._mouseKeypressBuffer)) {
          this._mouseKeypressBuffer = null;
          this._mouseLineBefore = null;
          this._mouseCursorBefore = null;
        } else if (!/^(?:\x1b\[<[\d;]*|\x1b\[M[\s\S]{0,3})$/.test(this._mouseKeypressBuffer) || this._mouseKeypressBuffer.length > 64) {
          this._mouseKeypressBuffer = null;
          this._mouseLineBefore = null;
          this._mouseCursorBefore = null;
        }
        return;
      }
      // readline has already applied backspace before emitting `keypress`.
      // Mutating `rl.line` here as well removes a second character.
      if (key && key.ctrl && key.name === 'u') {
        this.clear();
      }
      const isCtrlC = Boolean((key && key.ctrl && String(key.name || '').toLowerCase() === 'c') || sequence === '\u0003');
      // The interface's SIGINT event is the authoritative Ctrl+C delivery;
      // suppress its corresponding keypress to avoid a duplicate callback.
      if (isCtrlC) return;
      // Keystroke→render coalescing: queue plain insertable characters and
      // flush them as one event on the animation tick, so bursts (fast typing,
      // non-bracketed pastes) produce one render instead of one per character.
      if (this._isInsertableChar(str, key)) {
        this._charBatch.push({
          key: keyName,
          sequence,
          code: key && key.code,
          str,
          ctrl: false,
          shift: Boolean(key && key.shift),
          meta: false,
        });
        this._scheduleBatchFlush();
        return;
      }
      // Special keys and shortcuts stay instantaneous. Flush any pending
      // character batch first so render order matches key order.
      this._flushCharBatch();
      // CC19 (@-mentions): plain Tab completes the active @path token when a
      // suggestion exists. Applied only on a real completion; otherwise the
      // event falls through unchanged, so every pre-existing Tab consumer
      // (Ctrl+Tab session cycling, palette flows) keeps its behavior.
      if (keyName === 'tab' && !(key && key.ctrl) && !(key && key.meta) && !(key && key.shift)) {
        if (this._tabCompleteMention()) {
          this._dispatchKey({
            key: 'tab', sequence, code: key && key.code, str,
            ctrl: false, shift: false, meta: false,
          });
          return;
        }
      }
      this._dispatchKey({
        key: keyName,
        sequence,
        code: key && key.code,
        str,
        ctrl: Boolean(key && key.ctrl),
        shift: Boolean(key && key.shift),
        meta: Boolean(key && key.meta),
      });
    };
    process.stdin.on('keypress', this._stdinKeypress);

    // Flush pending keystroke batches on the shared animation tick. The
    // subscription is torn down in close(); with the scheduler unavailable or
    // motion off, _scheduleBatchFlush falls back to a setImmediate flush.
    if (animScheduler) {
      this._animUnsubscribe = animScheduler.onFrame(() => {
        this._batchFlushArmed = false;
        this._batchFlushTick = null;
        this._flushCharBatch();
      });
    }
  }

  onSubmit(cb) {
    this._onSubmit = cb;
    return this;
  }

  onKey(cb) {
    this._onKey = cb;
    return this;
  }

  // Modals own the keyboard while they are open. readline re-dispatches
  // `keypress` to its own line editor synchronously after this handler, so an
  // arrow key would recall prompt history and rewrite the hidden buffer (and
  // with it the slash menu) behind the overlay. Install the guard from inside
  // the key handler for the same reason.
  setModalView(name) {
    this._modalView = name || null;
    if (this._modalView) this._installReadlineKeyGuard();
    else this._releaseReadlineKeyGuard();
  }

  _installReadlineKeyGuard() {
    // Idempotent and re-runnable: setModalView() may switch between modals, and
    // readline reinstalls its own writer whenever the Interface gets reset.
    const rl = this.rl;
    if (!rl || this._readlineKeyGuardInstalled) return;
    const original = rl._ttyWrite;
    if (typeof original !== 'function') return;
    // Only patch this instance: the shared readline prototype stays untouched.
    this._ttyWriteOriginal = rl._ttyWrite;
    rl._ttyWrite = this._ttyWriteGuard;
    this._readlineKeyGuardInstalled = true;
  }

  _releaseReadlineKeyGuard() {
    // Bind the arrow/history writer the interface had before we patched it.
    if (!this._ttyWriteOriginal && this.rl && typeof this.rl._ttyWrite === 'function') {
      this._ttyWriteOriginal = this.rl._ttyWrite;
    }
    if (!this._readlineKeyGuardInstalled) return;
    if (this.rl && this.rl._ttyWrite === this._ttyWriteGuard) {
      this.rl._ttyWrite = this._ttyWriteOriginal || this._ttyWriteGuard;
    }
    this._ttyWriteOriginal = null;
    this._readlineKeyGuardInstalled = false;
  }

  // Text, backspace and enter must never reach the main input while a modal
  // is open: they would pollute the prompt and re-open the slash menu behind
  // the overlay. Navigation keys still go through so the modal can use them.
  _isModalLeak(event) {
    if (!event) return false;
    if (event.ctrl || event.meta) return false;
    if (event.key === 'backspace' || event.key === 'delete') return true;
    return this._isInsertableChar(event.str, event);
  }

  // --- CC19 @-mention support ----------------------------------------------
  // The "@ghost" suggestion line and Tab completion. Both are read-only over
  // the line buffer: the paste pipeline, char coalescing and cursor handling
  // above are untouched; completion only rewrites rl.line/rl.cursor in one
  // operation (the same single-shot contract as _commitPaste).

  // The @token the cursor currently sits inside, or null.
  _activeMention() {
    if (!mentions) return null;
    const val = this.value;
    if (!val.includes('@')) return null;
    let cursor = 0;
    if (this.rl && this.rl.cursor != null) {
      const parsed = Number(this.rl.cursor);
      cursor = Number.isFinite(parsed) ? Math.floor(Math.max(0, parsed)) : 0;
    }
    cursor = Math.min(cursor, val.length);
    for (const mention of mentions.extractMentions(val)) {
      if (cursor >= mention.start && cursor <= mention.end) return mention;
    }
    return null;
  }

  // First 3 ranked suggestions for the active mention (fs scan is cached
  // inside mentions.js and re-ranked here; short-lived memo per keystroke).
  mentionSuggestions() {
    const active = this._activeMention();
    if (!active) return [];
    const memo = this._mentionMemo;
    if (memo && memo.value === this.value && memo.cursor === active.path
      && memo.start === active.start && Date.now() - memo.at < 500) {
      return memo.list;
    }
    let list = [];
    try {
      const resolved = mentions.resolveMention(active.path, process.cwd());
      if (resolved && Array.isArray(resolved.suggestions)) list = resolved.suggestions.slice(0, 3);
    } catch (e) {
      list = [];
    }
    this._mentionMemo = { value: this.value, cursor: active.path, start: active.start, at: Date.now(), list };
    return list;
  }

  // Replace the active @partial with the top suggestion. Returns true only
  // when a completion was actually applied.
  _tabCompleteMention() {
    if (!mentions || typeof mentions.resolveMention !== 'function') return false;
    const active = this._activeMention();
    if (!active) return false;
    let best = null;
    try {
      const resolved = mentions.resolveMention(active.path, process.cwd());
      const suggestions = resolved && Array.isArray(resolved.suggestions) ? resolved.suggestions : [];
      best = suggestions.length ? suggestions[0] : null;
    } catch (e) {
      return false;
    }
    if (!best || best.path === active.path) return false; // nothing better than what's typed
    const val = this.value;
    const merged = val.slice(0, active.start) + '@' + best.path + val.slice(active.end);
    const caret = Math.min(merged.length, active.start + 1 + best.path.length);
    if (this.rl) {
      try { this.rl.line = merged; } catch (e) { return false; }
      try { this.rl.cursor = caret; } catch (e) {}
    } else {
      this._value = merged;
    }
    this._mentionMemo = null;
    this._renderCache = null;
    return true;
  }

  // The dim "@a @b @c ╌ Tab" ghost line for render(): plain text is built and
  // width-fitted BEFORE painting so ANSI codes never skew the cell math.
  _mentionGhostLines(width) {
    if (!this.focused || this._pasteActive) return [];
    if (!mentions) return [];
    const matches = this.mentionSuggestions();
    if (!matches.length) return [];
    const inner = Math.max(1, (Number(width) || 1) - 2);
    const plain = matches.map((m) => '@' + m.path).join('  ') + '  · Tab completes';
    const fit = fitCells(plain, Math.max(1, inner - 4));
    return [surface('   ' + dimPaint(fit.text))];
  }

  focus() {
    this.focused = true;
    try { process.stdin.resume(); } catch (e) {}
    return this;
  }

  blur() {
    this.focused = false;
    try { process.stdin.pause(); } catch (e) {}
    return this;
  }

  setValue(v) {
    const s = String(v == null ? '' : v);
    this._clearLineBurst();
    if (this._pasteActive) this._abortPaste();
    this._value = s;
    this._renderCache = null;
    if (this.rl) {
      try { this.rl.line = s; } catch (e) {}
      try { this.rl.cursor = s.length; } catch (e) {}
    }
    return this;
  }

  get value() {
    if (this.rl && this.rl.line != null) return this.rl.line;
    return this._value || '';
  }

  clear() {
    this._clearLineBurst();
    if (this._pasteActive) this._abortPaste();
    this._value = '';
    this._renderCache = null;
    if (this.rl) {
      try { this.rl.line = ''; } catch (e) {}
      try { this.rl.cursor = 0; } catch (e) {}
    }
    return this;
  }

  close() {
    this._releaseReadlineKeyGuard();
    if (this._animUnsubscribe) {
      try { this._animUnsubscribe(); } catch (e) {}
      this._animUnsubscribe = null;
    }
    this._clearLineBurst();
    this._abortPaste();
    this._charBatch = [];
    this._batchFlushArmed = false;
    this._batchFlushTick = null;
    this._renderCache = null;
    this._mentionMemo = null;
    if (this._stdinMouseData) {
      process.stdin.removeListener('data', this._stdinMouseData);
      this._stdinMouseData = null;
    }
    this._mousePending = '';
    this._mouseKeypressBuffer = null;
    this._mouseLineBefore = null;
    this._mouseCursorBefore = null;
    if (this._stdinKeypress) {
      process.stdin.removeListener('keypress', this._stdinKeypress);
      this._stdinKeypress = null;
    }
    try { process.stdin.setRawMode(false); } catch (e) {}
    if (this.rl) {
      if (this._onReadlineSigint) this.rl.removeListener('SIGINT', this._onReadlineSigint);
      this.rl.close();
      this.rl = null;
    }
    this._onReadlineSigint = null;
    this._dispatchKey = null;
    this._onKey = null;
    this._onSubmit = null;
    return this;
  }

  // --- Silk input pipeline helpers -----------------------------------------

  _enterPasteMode() {
    this._pasteActive = true;
    this._pasteText = '';
    this._pasteStartedAt = Date.now();
    this._pasteLastAt = this._pasteStartedAt;
    const line = this.rl && this.rl.line != null ? String(this.rl.line) : (this._value || '');
    this._pasteLineBefore = line;
    this._pasteCursorBefore = this.rl && this.rl.cursor != null
      ? Math.max(0, Math.floor(Number(this.rl.cursor) || 0))
      : line.length;
  }

  // readline has already inserted the fragment (or fired a submit) by the time
  // keypress runs; restore the pre-paste line so the buffer never shows
  // half-applied paste state and the cursor stays put until commit.
  _repairPaste() {
    if (!this.rl) return;
    try { this.rl.line = this._pasteLineBefore != null ? this._pasteLineBefore : ''; } catch (e) {}
    try { this.rl.cursor = this._pasteCursorBefore; } catch (e) {}
  }

  _accumulatePasteFragment(str) {
    this._pasteLastAt = Date.now();
    if (typeof str === 'string' && str.length && !str.includes('\x1b')) {
      for (const ch of str) {
        if (this._pasteText.length >= this._pasteMaxChars) break;
        if (ch === '\t') {
          this._pasteText += '  ';
          continue;
        }
        const point = ch.codePointAt(0);
        if (point >= 32 && point !== 0x7f) this._pasteText += ch;
      }
    }
    this._repairPaste();
  }

  _commitPaste() {
    const text = this._pasteText;
    const lineBefore = this._pasteLineBefore != null ? this._pasteLineBefore : '';
    const cursorBefore = this._pasteCursorBefore || 0;
    this._pasteActive = false;
    this._pasteText = '';
    this._pasteLineBefore = null;
    this._pasteCursorBefore = 0;
    this._pasteStartedAt = 0;
    this._pasteLastAt = 0;
    const merged = lineBefore.slice(0, cursorBefore) + text + lineBefore.slice(cursorBefore);
    // One operation: the whole paste lands in the buffer at once and the
    // cursor rests exactly after the inserted text (zero cursor jank).
    if (this.rl) {
      try { this.rl.line = merged; } catch (e) {}
      try { this.rl.cursor = Math.min(merged.length, cursorBefore + text.length); } catch (e) {}
    } else {
      this._value = merged;
    }
    this._renderCache = null;
    if (this._dispatchKey) {
      this._dispatchKey({
        key: 'paste',
        sequence: '\x1b[200~' + text + '\x1b[201~',
        code: undefined,
        str: text,
        ctrl: false,
        shift: false,
        meta: false,
      });
    }
  }

  _abortPaste() {
    this._pasteActive = false;
    this._pasteText = '';
    this._pasteLineBefore = null;
    this._pasteCursorBefore = 0;
    this._pasteStartedAt = 0;
    this._pasteLastAt = 0;
    this._renderCache = null;
  }

  _clearLineBurst() {
    if (this._burstTimer) {
      clearTimeout(this._burstTimer);
      this._burstTimer = null;
    }
    this._burstLines = [];
  }

  _armLineBurstTimer() {
    if (this._burstTimer) clearTimeout(this._burstTimer);
    this._burstTimer = setTimeout(() => this._flushLineBurst(), this._burstWindowMs);
    if (this._burstTimer && typeof this._burstTimer.unref === 'function') this._burstTimer.unref();
  }

  _flushLineBurst() {
    if (this._burstTimer) {
      clearTimeout(this._burstTimer);
      this._burstTimer = null;
    }
    const lines = this._burstLines;
    this._burstLines = [];
    if (!lines || !lines.length) return;
    const tail = this.rl && this.rl.line != null ? String(this.rl.line) : String(this._value || '');
    if (lines.length === 1 && !tail.length) {
      const trimmed = String(lines[0] == null ? '' : lines[0]).trim();
      if (this._onSubmit) this._onSubmit(trimmed);
      return;
    }
    const body = lines.join('\n');
    const merged = tail.length ? `${body}\n${tail}` : body;
    this._charBatch = [];
    if (this.rl) {
      try { this.rl.line = merged; } catch (e) {}
      try { this.rl.cursor = merged.length; } catch (e) {}
    } else {
      this._value = merged;
    }
    this._renderCache = null;
    if (this._dispatchKey) {
      this._dispatchKey({
        key: 'paste',
        sequence: merged,
        code: undefined,
        str: merged,
        ctrl: false,
        shift: false,
        meta: false,
      });
    }
  }

  _isInsertableChar(str, key) {
    if (!key || key.ctrl || key.meta) return false;
    if (typeof str !== 'string' || !str.length) return false;
    if (str.includes('\x1b')) return false;
    for (const ch of str) {
      const point = ch.codePointAt(0);
      if (point < 32 || point === 0x7f) return false;
    }
    return true;
  }

  _scheduleBatchFlush() {
    const running = Boolean(animScheduler
      && typeof animScheduler.isRunning === 'function'
      && animScheduler.isRunning());
    const tickFlush = running
      && typeof animScheduler.getMotion === 'function'
      && animScheduler.getMotion() !== 'off';
    if (this._batchFlushArmed && this._batchFlushTick === tickFlush) return;
    this._batchFlushArmed = true;
    this._batchFlushTick = tickFlush;
    if (!tickFlush) {
      // No shared scheduler (or idle/animations off): flush at the end of this
      // input turn so typing `/` or any character renders immediately.
      setImmediate(() => {
        this._batchFlushArmed = false;
        this._batchFlushTick = null;
        this._flushCharBatch();
      });
    }
  }

  _flushCharBatch() {
    const batch = this._charBatch;
    if (!batch || !batch.length) return;
    this._charBatch = [];
    if (!this._dispatchKey) return;
    if (batch.length === 1) {
      this._dispatchKey(batch[0]);
      return;
    }
    let str = '';
    let sequence = '';
    for (const event of batch) {
      str += event.str || '';
      sequence += event.sequence || '';
    }
    this._dispatchKey({
      key: undefined,
      sequence,
      code: undefined,
      str,
      ctrl: false,
      shift: false,
      meta: false,
    });
  }

  render(requestedWidth, renderOptions = {}) {
    renderOptions = renderOptions || {};
    const terminalWidth = Math.max(1, process.stdout.columns || 80);
    const width = Math.max(1, Math.min(requestedWidth || terminalWidth, terminalWidth));
    if (width < 5) return [accent('❯') + ' '.repeat(Math.max(0, width - 1)), ''];
    const inner = width - 2;
    const val = String(this.value || '');
    // Normalize the cursor: readline may transiently report NaN, negative or
    // out-of-range positions; clamping here keeps the caret inside the value
    // and prevents frame-to-frame flicker.
    let rawCursor = 0;
    if (this.rl && this.rl.cursor != null) {
      const parsed = Number(this.rl.cursor);
      rawCursor = Number.isFinite(parsed) ? Math.floor(Math.max(0, parsed)) : 0;
    }
    const cursorPos = Math.min(rawCursor, val.length);
    const cursorIndex = Array.from(val.slice(0, cursorPos)).length;
    // Render memo: output depends only on (value, cursor, width, focus,
    // options). Repeat calls with unchanged inputs reuse the computed lines,
    // which keeps repeated per-frame renders free and the caret steady.
    const cacheOptions = renderOptions;
    const maxRowsOption = cacheOptions.maxRows == null ? null : Number(cacheOptions.maxRows) || 0;
    // Selection window (char indices into the value): rendered accent-tinted
    // through the theme's selection painter. Absent/invalid option = none.
    const selectionOption = cacheOptions.selection && typeof cacheOptions.selection === 'object' ? cacheOptions.selection : null;
    let selStart = 0;
    let selEnd = 0;
    if (selectionOption) {
      const rawA = Number(selectionOption.start);
      const rawB = Number(selectionOption.end);
      if (Number.isFinite(rawA) && Number.isFinite(rawB)) {
        selStart = Math.max(0, Math.floor(Math.min(rawA, rawB)));
        selEnd = Math.max(0, Math.floor(Math.max(rawA, rawB)));
        if (selEnd === selStart) { selEnd = 0; selStart = 0; }
      }
    }
    const selectionSignature = `${selStart}:${selEnd}`;
    // Paste chip signature: while a bracketed paste is buffered, the pending
    // size is part of the render output, so it joins the memo key.
    const pastePendingLines = this._pasteActive && this._pasteText ? this._pasteText.split('\n').length : 0;
    const pasteSignature = this._pasteActive ? `${this._pasteText.length}:${pastePendingLines}` : '';
    // CC19: the @-mention ghost line is part of the render output, so the
    // active mention (cursor + token) joins the memo key; unchanged frames
    // still reuse the memoized lines.
    const activeMention = this.focused ? this._activeMention() : null;
    const mentionSignature = activeMention ? `${this.focused ? 1 : 0}:${cursorPos}:${activeMention.start}:${activeMention.path}` : '';
    const cache = this._renderCache;
    if (cache
      && cache.width === width
      && cache.focused === this.focused
      && cache.cursor === cursorIndex
      && cache.value === val
      && cache.model === cacheOptions.model
      && cache.provider === cacheOptions.provider
      && cache.placeholder === cacheOptions.placeholder
      && cache.maxRows === maxRowsOption
      && cache.selection === selectionSignature
      && cache.paste === pasteSignature
      && cache.mention === mentionSignature) {
      return cache.lines.slice();
    }
    const chars = Array.from(val);
    const placeholder = cacheOptions.placeholder || 'Type your message... Try /help or $skill for quick actions';
    const available = Math.max(1, inner - 4);
    const textBudget = Math.max(1, available - (this.focused ? 1 : 0));
    const visualLines = [{ chars: [], width: 0, start: 0, end: 0 }];
    let cursorRow = 0;
    let cursorColumn = 0;
    const pushLine = (nextIndex) => {
      const previous = visualLines[visualLines.length - 1];
      previous.end = nextIndex;
      visualLines.push({ chars: [], width: 0, start: nextIndex, end: nextIndex });
    };
    for (let index = 0; index < chars.length; index += 1) {
      let line = visualLines[visualLines.length - 1];
      const char = chars[index];
      const charWidth = cellWidth(char);
      if (char === '\n') {
        if (index === cursorIndex) { cursorRow = visualLines.length - 1; cursorColumn = line.width; }
        line.end = index;
        pushLine(index + 1);
        continue;
      }
      if (line.chars.length && line.width + charWidth > textBudget) {
        pushLine(index);
        line = visualLines[visualLines.length - 1];
      }
      if (index === cursorIndex) { cursorRow = visualLines.length - 1; cursorColumn = line.width; }
      line.chars.push({ char, index, width: charWidth });
      line.width += charWidth;
      line.end = index + 1;
    }
    const lastLine = visualLines[visualLines.length - 1];
    if (cursorIndex >= chars.length) { cursorRow = visualLines.length - 1; cursorColumn = lastLine.width; }
    const maxRows = Math.max(1, Math.floor(Number(renderOptions.maxRows) || 6));
    const firstVisibleRow = Math.min(Math.max(0, cursorRow - maxRows + 1), Math.max(0, visualLines.length - maxRows));
    const visibleLines = visualLines.slice(firstVisibleRow, firstVisibleRow + maxRows);
    const commandMatch = val.match(/^[/\$][^\s]*/);
    const commandEnd = commandMatch ? Array.from(commandMatch[0]).length : 0;
    const styleChar = ({ char, index }) => {
      if (selEnd > selStart && index >= selStart && index < selEnd) return selectionPaint(char);
      return index < commandEnd
        ? (val.startsWith('$') && colors.purple ? colors.purple(char) : accent(char))
        : char;
    };
    const renderedRows = visibleLines.map((line, rowOffset) => {
      const rowIndex = firstVisibleRow + rowOffset;
      let text = '';
      let widthUsed = 0;
      const addCursor = () => {
        if (this.focused && rowIndex === cursorRow && widthUsed === cursorColumn) {
          text += railAccent(CURSOR);
          widthUsed += 1;
        }
      };
      for (const item of line.chars) {
        addCursor();
        text += styleChar(item);
        widthUsed += item.width;
      }
      addCursor();
      if (!chars.length && rowIndex === 0) {
        const placeholderFit = fitCells(placeholder, Math.max(0, available - (this.focused ? 1 : 0)));
        text += dimPaint(placeholderFit.text);
        widthUsed += placeholderFit.width;
      }
      // Composer prompt (SPEC 1.5.2 "Obsidian"): accent `❯` heads the input
      // line (dimmed when blurred); wrapped rows carry a faint rail so the
      // warm accent stays on the prompt alone.
      const rowGlyph = rowIndex === 0
        ? (this.focused ? accent('❯') : dimPaint('❯'))
        : faintPaint('▏');
      const row = rowGlyph + '  ' + text + ' '.repeat(Math.max(0, available - widthUsed + 1)) + ' ';
      return surface(row);
    });
    
    const modelLabel = renderOptions.model || '⟐ HHR';
    const providerLabel = renderOptions.provider || 'Kilo Code';
    const providerSuffix = modelLabel.toLowerCase().includes(providerLabel.toLowerCase()) ? '' : ` ${muted(providerLabel)}`;
    const metaBudget = Math.max(0, inner - 3);
    const metaChoices = [
      `${accent('Build')}  ·  ${modelLabel}${providerSuffix}`,
      `${accent('Build')}  ·  ${modelLabel}`,
      `${accent('Build')}  ·  ⟐ HHR`,
      accent('⟐ HHR'),
    ];
    let meta = metaChoices.find((candidate) => cellWidth(visibleCells(candidate)) <= metaBudget) || '';
    let metaWidth = cellWidth(visibleCells(meta));
    if (!meta && metaBudget > 0) {
      const compact = fitCells('⟐ HHR', metaBudget);
      meta = accent(compact.text);
      metaWidth = compact.width;
    }
    
    let indicator = '';
    let indicatorWidth = 0;
    if (visualLines.length > 1) {
      const lineText = `${cursorRow + 1}/${visualLines.length} lines`;
      const maxInd = Math.max(0, metaBudget - metaWidth - 3);
      if (cellWidth(lineText) <= maxInd) {
        indicator = '  ' + muted(lineText);
        indicatorWidth = cellWidth(visibleCells(indicator));
      }
    } else if (chars.length > 80) {
      const count = chars.length;
      const words = val.trim().split(/\s+/).filter(Boolean).length;
      const countText = `${words}w · ${count}c`;
      const maxInd = Math.max(0, metaBudget - metaWidth - 3);
      if (cellWidth(countText) <= maxInd) {
        indicator = '  ' + muted(countText);
        indicatorWidth = cellWidth(visibleCells(indicator));
      }
    }
    
    // Pending-paste chip: while a large bracketed paste is buffered, show a
    // dim `[pasted N lines]` chip so the commit is not a surprise. Small
    // (single-line, short) pastes stay silent.
    let pasteChipIndicator = '';
    let pasteChipWidth = 0;
    if (pasteSignature && (pastePendingLines > 1 || this._pasteText.length > 80)) {
      const chipText = pastePendingLines === 1
        ? '[pasted 1 line]'
        : `[pasted ${pastePendingLines} lines]`;
      pasteChipIndicator = '  ' + dimPaint(chipText);
      pasteChipWidth = cellWidth(visibleCells(pasteChipIndicator));
    }

    const secondLine = '   ' + meta + pasteChipIndicator + indicator
      + ' '.repeat(Math.max(0, inner - 3 - metaWidth - pasteChipWidth - indicatorWidth));
    const lines = [...renderedRows, surface(secondLine)];
    // CC19: @-mention ghost suggestions ride below the composer meta line —
    // first 3 matches, dim, with the Tab affordance. One extra row only while
    // the cursor sits inside an @token that still has matches.
    const ghostLines = mentionSignature ? this._mentionGhostLines(width) : [];
    for (const ghost of ghostLines) lines.push(ghost);
    this._renderCache = {
      width,
      focused: this.focused,
      cursor: cursorIndex,
      value: val,
      model: cacheOptions.model,
      provider: cacheOptions.provider,
      placeholder: cacheOptions.placeholder,
      maxRows: maxRowsOption,
      selection: selectionSignature,
      paste: pasteSignature,
      mention: mentionSignature,
      lines,
    };
    // Hand out a copy so consumers can mutate their array without corrupting
    // the memoized frame.
    return lines.slice();
  }
}

module.exports = { Input };
