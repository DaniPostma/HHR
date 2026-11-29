'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const portInspector = require('../../src/devtools/port-inspector');
const depAudit = require('../../src/devtools/dep-audit');
const symbolXref = require('../../src/devtools/symbol-xref');
const complexityRadar = require('../../src/devtools/complexity-radar');
const envDoctor = require('../../src/devtools/env-doctor');
const httpProbe = require('../../src/devtools/http-probe');
const contracts = require('../../src/tool-contracts');
const tools = require('../../src/tools');

async function runDevtoolsUnitTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-devtools-'));

  try {
    // 1. Port Inspector: /proc parser, ss parser, live TCP bind & probe
    const decoded = portInspector.decodeProcAddr('0100007F:0BB8', false);
    assert.deepStrictEqual(decoded, { host: '127.0.0.1', port: 3000 });

    const procRows = portInspector.parseProcNetTcp(
      '  sl local_address rem_address st tx_queue rx_queue tr tm->when retrnsmt uid timeout inode\n'
      + '   0: 0100007F:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000 1000 0 12345 1\n',
    );
    assert.strictEqual(procRows.length, 1);
    assert.strictEqual(procRows[0].port, 8080);
    assert.strictEqual(procRows[0].state, 'LISTEN');

    const srv = net.createServer();
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const boundPort = srv.address().port;
    try {
      const probeOpen = await portInspector.probePortAvailable(boundPort, '127.0.0.1');
      assert.strictEqual(probeOpen.open, true);
      const report = await portInspector.inspectPorts({ port: boundPort, host: '127.0.0.1' });
      assert.strictEqual(report.ok, true);
      assert.ok(portInspector.formatPortsReport(report).includes(String(boundPort)));
    } finally {
      await new Promise((resolve) => srv.close(resolve));
    }

    // 2. Dep Audit: temp workspace with broken import + cycle
    fs.writeFileSync(path.join(tmpDir, 'package.json'), JSON.stringify({
      name: 'fixture-pkg',
      version: '1.0.0',
      engines: { node: '>=18' },
      dependencies: { chalk: '^4.0.0' },
    }), 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'a.js'), "const b = require('./b');\nconst miss = require('./missing-file');\n", 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'b.js'), "const a = require('./a');\nconst left = require('left-pad');\n", 'utf8');

    const depRep = depAudit.auditWorkspaceDeps({ cwd: tmpDir });
    assert.strictEqual(depRep.graph.missingImports.length, 1);
    assert.strictEqual(depRep.graph.missingImports[0].specifier, './missing-file');
    assert.ok(depRep.graph.circularDependencies.length >= 1, 'must detect a <-> b cycle');
    assert.ok(depRep.graph.undeclaredPackages.some((u) => u.package === 'left-pad'));
    assert.ok(depAudit.formatDepsReport(depRep).includes('Circular dependencies'));

    // 3. Symbol XRef
    fs.writeFileSync(path.join(tmpDir, 'lib.js'), [
      'function computeMagicValue(x) {',
      '  return x * 2;',
      '}',
      'module.exports = { computeMagicValue };',
    ].join('\n'), 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'consumer.js'), [
      "const { computeMagicValue } = require('./lib');",
      'const y = computeMagicValue(21);',
    ].join('\n'), 'utf8');

    const xref = symbolXref.findSymbolReferences('computeMagicValue', { cwd: tmpDir });
    assert.strictEqual(xref.ok, true);
    assert.strictEqual(xref.definitions.length, 1);
    assert.strictEqual(xref.exports.length, 1);
    assert.ok(xref.references.length >= 1);
    assert.ok(symbolXref.formatSymbolRefsReport(xref).includes('lib.js:1'));

    // 4. Complexity Radar
    fs.writeFileSync(path.join(tmpDir, 'branchy.js'), [
      '// comment line',
      'function check(a, b) {',
      '  if (a > 0 && b > 0) {',
      '    for (let i = 0; i < a; i++) {',
      '      if (i === b) return true;',
      '    }',
      '  }',
      '  return false;',
      '}',
    ].join('\n'), 'utf8');
    const comp = complexityRadar.analyzeComplexity({ cwd: tmpDir });
    assert.strictEqual(comp.ok, true);
    assert.ok(comp.hotspots.some((h) => h.file === 'branchy.js' && h.branchCount >= 4));
    assert.ok(complexityRadar.formatComplexityReport(comp).includes('Top Hotspots'));

    // 5. Env Doctor (secret masking invariant)
    const rawSecret = 'sk_live_SUPER_SECRET_SHOULD_NEVER_APPEAR_999';
    fs.writeFileSync(path.join(tmpDir, '.env'), `STRIPE_API_KEY="${rawSecret}"\nNODE_ENV=test\n`, 'utf8');
    fs.writeFileSync(path.join(tmpDir, '.env.example'), 'STRIPE_API_KEY=\nMISSING_EXAMPLE_VAR=\n', 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'env-use.js'), 'const k = process.env.STRIPE_API_KEY;\n', 'utf8');

    const envRep = envDoctor.auditEnvAndToolchain({ cwd: tmpDir, binaries: ['node'] });
    const envFormatted = envDoctor.formatEnvReport(envRep);
    assert.ok(!envFormatted.includes(rawSecret), 'secret must NEVER appear in formatted env report');
    assert.ok(!JSON.stringify(envRep).includes(rawSecret), 'secret must NEVER appear in env report object');
    assert.ok(envRep.missingFromExample.includes('MISSING_EXAMPLE_VAR'));
    assert.strictEqual(envRep.binaries[0].present, true);

    // 6. HTTP Probe: policy block under HHR_NO_NETWORK=1 + live local mock server
    const prevNet = process.env.HHR_NO_NETWORK;
    process.env.HHR_NO_NETWORK = '1';
    try {
      const blocked = await httpProbe.probeHttpEndpoint('https://example.com');
      assert.strictEqual(blocked.ok, false);
      assert.strictEqual(blocked.blockedByPolicy, true);

      const badMethod = await httpProbe.probeHttpEndpoint('http://127.0.0.1:80', { method: 'POST' });
      assert.strictEqual(badMethod.ok, false);

      const httpSrv = http.createServer((req, res) => {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end('<html><head><title>HHR Probe Ok</title></head><body>hi</body></html>');
      });
      await new Promise((resolve) => httpSrv.listen(0, '127.0.0.1', resolve));
      const { port } = httpSrv.address();
      try {
        const okRes = await httpProbe.probeHttpEndpoint(`http://127.0.0.1:${port}/health`, {
          allowLoopbackInTests: true,
        });
        assert.strictEqual(okRes.ok, true);
        assert.strictEqual(okRes.status, 200);
        assert.strictEqual(okRes.title, 'HHR Probe Ok');
        assert.ok(httpProbe.formatHttpProbeReport(okRes).includes('200'));
      } finally {
        await new Promise((resolve) => httpSrv.close(resolve));
      }
    } finally {
      if (prevNet === undefined) delete process.env.HHR_NO_NETWORK;
      else process.env.HHR_NO_NETWORK = prevNet;
    }

    // 7. Contracts + Tool Registry wiring
    const devToolNames = ['check_ports', 'inspect_deps', 'symbol_refs', 'analyze_complexity', 'inspect_env', 'http_probe'];
    for (const name of devToolNames) {
      assert.ok(contracts.TOOLS_SCHEMA[name], `missing contract schema: ${name}`);
      assert.ok(contracts.contracts(name), `missing contract behavior: ${name}`);
      assert.ok(tools.TOOL_DEFINITIONS.some((d) => d.function && d.function.name === name), `missing TOOL_DEFINITIONS: ${name}`);
    }
    assert.strictEqual(contracts.validate('check_ports', { bogus: 1 }).ok, false);
    assert.strictEqual(contracts.validate('symbol_refs', { symbol: 'auditWorkspaceDeps' }).ok, true);

    const execRes = await tools.executeTool('analyze_complexity', { path: 'src/devtools', top_n: 5 }, {
      cwd: path.join(__dirname, '..', '..'),
    });
    assert.strictEqual(execRes.ok, true);
    assert.ok(execRes.content.includes('Complexity Radar'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  return { ok: true };
}

module.exports = { runDevtoolsUnitTests };
