#!/usr/bin/env node
'use strict';

const path = require('node:path');
const { buildTradeAddon, needsRebuild } = require('./build');
const { createTradeBridgeSession } = require('../bridge');

function loadAddon() {
  if (needsRebuild()) {
    process.stderr.write('  Building native GTK4/WebKitGTK Trade addon...\n');
  }
  buildTradeAddon({ quiet: true });
  return require('./hhr_trade_gui.node');
}

function runSelftest() {
  const addon = loadAddon();
  const probe = addon.probe();
  const html = typeof addon.renderHtml === 'function' ? addon.renderHtml() : '';
  const ok = Boolean(
    probe
    && probe.ok
    && html.includes('<!doctype html>')
    && html.includes('HHR-TRADER v1.4')
    && html.includes('$FOMO_CAT'),
  );
  console.log(JSON.stringify({
    ok,
    mode: 'trade',
    ...probe,
    htmlSource: 'cpp:trade_bundle',
    htmlBytes: html.length,
  }));
  return ok ? 0 : 1;
}

function launchTradeGui(options = {}) {
  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    console.error('hhr --trade: no DISPLAY or WAYLAND_DISPLAY found; run inside a graphical desktop session.');
    process.exit(1);
  }

  const addon = loadAddon();
  const probe = addon.probe();
  if (!probe || !probe.ok) {
    console.error(`hhr --trade: ${probe && probe.error ? probe.error : 'GTK4/WebKitGTK6 unavailable'}`);
    process.exit(1);
  }

  const cwd = path.resolve(options.cwd || process.cwd());
  const html = addon.renderHtml();
  const emitToWebView = (payload) => {
    const safeJson = JSON.stringify(payload)
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
    addon.evalJs(`window.__hhrTradeReceive && window.__hhrTradeReceive(${safeJson});`);
  };

  const session = createTradeBridgeSession(emitToWebView, {
    cwd,
    initialView: options.view || 'trade',
  });

  const keepAlive = setInterval(() => {}, 60000);

  addon.launch({
    title: 'hhr --trade · Autonomous AI Solana Terminal',
    theme: 'light',
    width: options.compact ? 1120 : 1400,
    height: options.compact ? 740 : 880,
    html,
    onMessage: (rawJson) => {
      let msg;
      try {
        msg = JSON.parse(rawJson);
      } catch {
        return;
      }
      if (msg && msg.op === 'set_theme' && typeof addon.setTheme === 'function') {
        addon.setTheme(msg.theme === 'dark' ? 'dark' : 'light');
        return;
      }
      session.handleMessage(msg);
    },
    onClose: () => {
      if (typeof session.dispose === 'function') session.dispose();
      clearInterval(keepAlive);
      process.exit(0);
    },
  });
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.includes('--selftest')) {
    process.exit(runSelftest());
  }
  launchTradeGui({
    cwd: process.cwd(),
    compact: args.includes('--compact'),
  });
}

module.exports = { loadAddon, runSelftest, launchTradeGui };
