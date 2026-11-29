'use strict';

function runProvidersCli() {
  const providers = require('../providers');
  const settings = require('../settings');
  const cfg = settings.readSettings();
  const list = providers.listProviders(cfg);
  console.log(`Active provider: ${cfg.provider} · model: ${cfg.model}\n`);
  for (const p of list) {
    const dot = p.active ? '●' : '○';
    const proto = p.protocol === 'anthropic-messages' ? 'anthropic' : 'openai';
    const keyTag = p.local ? 'local' : (p.hasKey ? `key:${p.maskedKey} (${p.keySource})` : (p.supportsFree ? 'free/key' : 'no-key'));
    const customTag = p.builtin ? '' : ' [custom]';
    console.log(`${dot} ${p.id.padEnd(12)} ${p.label} (${proto}, ${keyTag})${customTag}`);
    console.log(`    ${p.baseUrl}`);
  }
  process.exit(0);
}

module.exports = { runProvidersCli };
