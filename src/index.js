'use strict';

const startNs = process.hrtime.bigint();
const VERSION = require('../package.json').version;

let firstFrameMs = null;

function restoreCursor() {
  if (process.stdout.isTTY) {
    process.stdout.write('\x1b[?25h');
  }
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
  process.stderr.write(`${err && err.stack ? err.stack : err}\n`);
  process.exit(1);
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
