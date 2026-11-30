'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const startNs = process.hrtime.bigint();
const VERSION = require('../package.json').version;

let firstFrameMs = null;

function restoreCursor() {
  if (process.stdout.isTTY) {
    const seq = '\x1b[0m\x1b[?2004l\x1b[?1006l\x1b[?1003l\x1b[?1002l\x1b[?1000l\x1b[?25h\x1b[?1049l';
    try {
      if (typeof process.stdout.fd === 'number') fs.writeSync(process.stdout.fd, seq);
      else process.stdout.write(seq);
    } catch (_) {
      try { process.stdout.write('\x1b[?25h'); } catch (_) {}
    }
  }
}

function recordCrashLog(kind, err) {
  try {
    const logPath = path.join(os.homedir(), '.hhr', 'last-crash.log');
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${kind}: ${err && err.stack ? err.stack : err}\n`);
  } catch (_) {}
}

function paintFirstFrame() {
  const noColor = Boolean(process.env.NO_COLOR);
  const ascii = process.env.HHR_ASCII === '1';
  const title = noColor ? `HHR v${VERSION}` : `\x1b[1;36mHHR\x1b[0m \x1b[36mv${VERSION}\x1b[0m`;
  const status = noColor ? 'starting...' : '\x1b[2mstarting...\x1b[0m';
  const bar = ascii ? `+-- HHR v${VERSION} --+` : `╭─ ${title} ─╮`;
  if (process.stdout.isTTY) {
    process.stdout.write(`\x1b[?25l\x1b[?2026h${bar}  ${status}\n\x1b[?2026l`);
  }
  firstFrameMs = Number(process.hrtime.bigint() - startNs) / 1e6;
  if (process.env.HHR_DEBUG === '1') {
    process.stderr.write(`[hhr:debug] first-frame=${firstFrameMs.toFixed(2)}ms\n`);
  }
}

process.on('exit', restoreCursor);
process.on('SIGINT', () => { restoreCursor(); process.exit(130); });
process.on('SIGTERM', () => { restoreCursor(); process.exit(143); });
process.on('uncaughtException', (err) => {
  restoreCursor();
  recordCrashLog('uncaughtException', err);
  process.stderr.write(`${err && err.stack ? err.stack : err}\n`);
  process.exit(1);
});
process.on('unhandledRejection', (err) => {
  recordCrashLog('unhandledRejection', err);
});

function start(...args) {
  paintFirstFrame();
  const app = require('./app');
  return app.start(...args);
}

module.exports = {
  start,
  paintFirstFrame,
  restoreCursor,
  getFirstFrameMs: () => firstFrameMs,
};
