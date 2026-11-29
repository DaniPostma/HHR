'use strict';

const path = require('node:path');

function runDoctorCli(repoRoot) {
  const pkg = require(path.join(repoRoot, 'package.json'));
  const providers = require('../providers');
  const settings = require('../settings');
  const grounding = require('../grounding');
  const cfg = settings.readSettings();
  const prov = providers.getProvider(cfg.provider, cfg);
  const keyInfo = providers.resolveProviderApiKey(cfg.provider, cfg);
  const all = providers.listProviders(cfg);
  const customCount = all.filter((p) => !p.builtin).length;
  const snap = grounding.buildRepoSnapshot(process.cwd(), { force: true });
  console.log([
    `HHR Doctor · v${pkg.version} · Node ${process.version} (${process.platform}/${process.arch})`,
    `Provider:  ${prov ? prov.label : cfg.provider} (${cfg.provider})${prov ? ` · ${prov.protocol}` : ''}`,
    `Endpoint:  ${prov ? providers.endpointForProvider(prov) : 'default'}`,
    `Auth key:  ${keyInfo.key ? `${providers.maskKey(keyInfo.key)} (${keyInfo.source})` : (prov && prov.local ? 'not required (local)' : 'none configured')}`,
    `Model:     ${cfg.model}`,
    `Mode:      ${cfg.mode || 'build'} · Grounding: ${cfg.grounding || 'standard'} · Permissions: ${cfg.permissionMode}`,
    `Providers: ${all.length} total (${customCount} custom)`,
    `Workspace: ${process.cwd()}`,
    snap && snap.text ? `\n${snap.text}` : '',
  ].filter(Boolean).join('\n'));
  process.exit(0);
}

module.exports = { runDoctorCli };
