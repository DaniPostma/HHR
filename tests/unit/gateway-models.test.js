'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');

async function runGatewayModelsTests() {
  const origHome = process.env.HOME;
  const origFetch = global.fetch;
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-gw-models-'));
  try {
    process.env.HOME = tempHome;
    const hhrDir = path.join(tempHome, '.hhr');
    fs.mkdirSync(hhrDir, { recursive: true });
    fs.writeFileSync(path.join(hhrDir, 'config.json'), JSON.stringify({
      provider: 'mygw',
      model: 'kilo-auto/free',
      customProviders: {
        mygw: {
          id: 'mygw',
          label: 'My Gateway',
          baseUrl: 'https://gw.example.test',
          protocol: 'openai-chat-completions',
          apiKey: 'sk-test-1234',
        },
      },
    }, null, 2));

    const gateway = require('../../src/gateway');

    // 1. buildModelListUrl strips endpoint paths cleanly
    assert.strictEqual(
      gateway.buildModelListUrl('https://gw.example.test/v1/chat/completions'),
      'https://gw.example.test/v1/models',
    );
    assert.strictEqual(
      gateway.buildModelListUrl('https://gw.example.test/v1/messages/'),
      'https://gw.example.test/v1/models',
    );
    assert.strictEqual(
      gateway.buildModelListUrl('https://gw.example.test/v1/models'),
      'https://gw.example.test/v1/models',
    );

    // 2. configuredModels does not pollute custom providers with Kilo fallback models
    const customConfigured = gateway.configuredModels('kilo-auto/free', 'mygw');
    assert.strictEqual(customConfigured.includes('kilo-auto/free'), false,
      'Custom gateway must not inherit kilo-auto/free in configuredModels');

    // 3. modelCatalog falls back to /v1/models on 404 and parses id/name/string entries
    const requestedUrls = [];
    global.fetch = async (url) => {
      requestedUrls.push(String(url));
      if (String(url) === 'https://gw.example.test/models') {
        return { ok: false, status: 404, json: async () => ({}) };
      }
      if (String(url) === 'https://gw.example.test/v1/models') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              { id: 'gw/llama-3.3-70b' },
              { name: 'gw/qwen-2.5-coder' },
              '@cf/meta/llama-3-8b-instruct',
            ],
          }),
        };
      }
      return { ok: false, status: 500, json: async () => ({}) };
    };

    gateway.invalidateProviderModelCache('mygw');
    const catalog = await gateway.modelCatalog('mygw');
    assert.strictEqual(catalog.source, 'live');
    assert.deepStrictEqual(requestedUrls, [
      'https://gw.example.test/models',
      'https://gw.example.test/v1/models',
    ]);
    assert.deepStrictEqual(
      catalog.models.map((m) => m.id),
      ['gw/llama-3.3-70b', 'gw/qwen-2.5-coder', '@cf/meta/llama-3-8b-instruct'],
    );

    // 4. app.js handles Enter/Return in the models picker before swallowing keys
    const appSrc = fs.readFileSync(path.join(root, 'src', 'app.js'), 'utf8');
    const enterIdx = appSrc.indexOf("if (view === 'models' && (key === 'return' || key === 'enter'))");
    const swallowIdx = appSrc.indexOf("if (view === 'models') {\n      // The picker is modal:");
    assert.ok(enterIdx > -1, 'app.js must handle return/enter when view === models');
    assert.ok(swallowIdx > enterIdx, 'Enter handler must run before the modal key swallow');
  } finally {
    global.fetch = origFetch;
    if (origHome === undefined) delete process.env.HOME;
    else process.env.HOME = origHome;
    fs.rmSync(tempHome, { recursive: true, force: true });
  }
  return { ok: true };
}

if (require.main === module) {
  runGatewayModelsTests()
    .then(() => console.log('Gateway models unit tests passed.'))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = { runGatewayModelsTests };
