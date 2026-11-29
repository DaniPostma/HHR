#!/usr/bin/env node
'use strict';

const path = require('node:path');
const { execFile } = require('node:child_process');

const { buildNativeAddon } = require('./build');
const { createBridgeSession } = require('../../src/gui-bridge');

function loadAddon() {
  buildNativeAddon({ quiet: true });
  return require('./hhr_native_gui.node');
}

function runSelftest() {
  const addon = loadAddon();
  const probe = addon.probe();
  const html = typeof addon.renderHtml === 'function' ? addon.renderHtml() : '';
  const ok = Boolean(probe && probe.ok && html.includes('<!doctype html>'));
  console.log(JSON.stringify({ ok, ...probe, htmlSource: 'cpp:app_bundle', htmlBytes: html.length }));
  return ok ? 0 : 1;
}

function pickFolderDialog(cwd, done) {
  execFile('zenity', ['--file-selection', '--directory', `--filename=${cwd}/`], (err, stdout) => {
    if (!err && stdout && stdout.trim()) {
      done(stdout.trim());
    }
  });
}

function launchNativeGui(options = {}) {
  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    console.error('hhr --gui native: no DISPLAY or WAYLAND_DISPLAY found; run inside a graphical desktop session.');
    process.exit(1);
  }

  const addon = loadAddon();
  const probe = addon.probe();
  if (!probe || !probe.ok) {
    console.error(`hhr --gui native: ${probe && probe.error ? probe.error : 'GTK4/WebKitGTK6 unavailable'}`);
    process.exit(1);
  }

  const cwd = path.resolve(options.cwd || process.cwd());
  const html = typeof addon.renderHtml === 'function' ? addon.renderHtml() : '';

  const emitToWebView = (payload) => {
    const safeJson = JSON.stringify(payload)
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
    const js = `window.__hhrReceive && window.__hhrReceive(${safeJson});`;
    addon.evalJs(js);
  };

  const session = createBridgeSession(emitToWebView, { cwd });
  if (options.model || options.thinking) {
    session.handleMessage({
      id: 0,
      op: 'set_config',
      ...(options.model ? { model: options.model } : {}),
      ...(options.thinking ? { thinkingLevel: options.thinking } : {}),
    });
  }

  // Keep libuv alive while native UI window is open
  const keepAlive = setInterval(() => {}, 60000);

  addon.launch({
    title: 'HHR',
    theme: 'light',
    width: options.compact ? 980 : 1240,
    height: options.compact ? 700 : 840,
    html,
    onMessage: (rawJson) => {
      let msg;
      try {
        msg = JSON.parse(rawJson);
      } catch {
        return;
      }
      if (msg && msg.op === 'set_theme') {
        if (typeof addon.setTheme === 'function') {
          addon.setTheme(msg.theme === 'dark' ? 'dark' : 'light');
        }
        return;
      }
      if (msg && msg.op === 'pick_cwd') {
        pickFolderDialog(session.state.cwd, (chosen) => {
          session.handleMessage({ id: msg.id, op: 'set_config', cwd: chosen });
        });
        return;
      }
      session.handleMessage(msg);
    },
    onClose: () => {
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
  const opts = { cwd: process.cwd(), model: '', thinking: '', compact: false };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--cwd' && args[i + 1]) opts.cwd = args[++i];
    else if (a === '--model' && args[i + 1]) opts.model = args[++i];
    else if (a === '--thinking' && args[i + 1]) opts.thinking = args[++i];
    else if (a === '--compact') opts.compact = true;
  }
  launchNativeGui(opts);
}

module.exports = {
  loadAddon,
  runSelftest,
  launchNativeGui,
};
