#!/usr/bin/env node
'use strict';

const path = require('node:path');
const { execFile } = require('node:child_process');

const { buildHackAddon } = require('./build');
const { createHackBridgeSession } = require('../bridge');

function loadAddon() {
  buildHackAddon({ quiet: true });
  return require('./hhr_hack_gui.node');
}

function runSelftest() {
  const addon = loadAddon();
  const probe = addon.probe();
  const html = typeof addon.renderHtml === 'function' ? addon.renderHtml() : '';
  const ok = Boolean(probe && probe.ok && html.includes('<!doctype html>'));
  console.log(JSON.stringify({ ok, mode: 'hack', ...probe, htmlSource: 'cpp:hack_app_bundle', htmlBytes: html.length }));
  return ok ? 0 : 1;
}

function pickFolderDialog(cwd, done) {
  execFile('zenity', ['--file-selection', '--directory', `--filename=${cwd}/`], (err, stdout) => {
    if (!err && stdout && stdout.trim()) done(stdout.trim());
  });
}

function launchHackGui(options = {}) {
  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    console.error('hhr --hack: no DISPLAY or WAYLAND_DISPLAY found; run inside a graphical desktop session.');
    process.exit(1);
  }

  const addon = loadAddon();
  const probe = addon.probe();
  if (!probe || !probe.ok) {
    console.error(`hhr --hack: ${probe && probe.error ? probe.error : 'GTK4/WebKitGTK6 unavailable'}`);
    process.exit(1);
  }

  const cwd = path.resolve(options.cwd || process.cwd());
  const html = addon.renderHtml();

  const emitToWebView = (payload) => {
    const safeJson = JSON.stringify(payload)
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
    addon.evalJs(`window.__hhrHackReceive && window.__hhrHackReceive(${safeJson});`);
  };

  const session = createHackBridgeSession(emitToWebView, { cwd });
  if (options.model) {
    session.handleMessage({ id: 0, op: 'set_config', model: options.model });
  }

  const keepAlive = setInterval(() => {}, 60000);

  addon.launch({
    title: 'HHR-OFFENSE',
    theme: 'dark',
    width: options.compact ? 1000 : 1280,
    height: options.compact ? 720 : 840,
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
          addon.setTheme(msg.theme === 'light' ? 'light' : 'dark');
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
  const opts = { cwd: process.cwd(), model: '', compact: false };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--cwd' && args[i + 1]) opts.cwd = args[++i];
    else if (a === '--model' && args[i + 1]) opts.model = args[++i];
    else if (a === '--compact') opts.compact = true;
  }
  launchHackGui(opts);
}

module.exports = {
  loadAddon,
  runSelftest,
  launchHackGui,
};
