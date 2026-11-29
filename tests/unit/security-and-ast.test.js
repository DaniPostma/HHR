'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ast = require('../../src/devtools/ast-queries');
const sec = require('../../src/devtools/security-scanner');
const contracts = require('../../src/tool-contracts');
const tools = require('../../src/tools');
const agent = require('../../src/agent');

async function runSecurityAndAstTests() {
  const tuiRoot = path.join(__dirname, '..', '..');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-sec-'));

  try {
    // 1. AST / Call Graph queries
    const sampleCode = [
      'function unusedPrivateHelper() { return 1; }',
      'function leafUtil(x) { return x + 1; }',
      'function orchestrator(v) {',
      '  return leafUtil(v) + leafUtil(v * 2);',
      '}',
      'module.exports = { orchestrator };',
    ].join('\n');
    const extracted = ast.extractFunctionUnits('demo.js', sampleCode);
    assert.strictEqual(extracted.functions.length, 3);

    fs.writeFileSync(path.join(tmpDir, 'demo.js'), sampleCode, 'utf8');
    const cg = ast.analyzeModuleCallGraph({ cwd: tmpDir });
    assert.strictEqual(cg.ok, true);
    assert.strictEqual(cg.totalFunctions, 3);
    assert.ok(cg.topHubs.some((h) => h.name === 'leafUtil' && h.fanIn >= 1));
    assert.ok(cg.orphanFunctions.some((o) => o.name === 'unusedPrivateHelper'));
    assert.ok(!cg.orphanFunctions.some((o) => o.name === 'orchestrator'));
    assert.ok(ast.formatCallGraphReport(cg).includes('Call Graph'));

    // 2. Security Scanner (secret redaction + rules + entropy)
    const highEnt = 'AbCdEf1234567890GhIjKlMnOpQrStUvWxYz';
    assert.ok(sec.shannonEntropy(highEnt) > 4.0);
    const unsafeCode = [
      `const STRIPE_API_KEY = "${highEnt}";`,
      'const out = eval(input);',
      'execSync(`ls ${dir}`);',
      'fs.chmodSync("secret.txt", 0o777);',
    ].join('\n');
    const findings = sec.scanTextForSecurityIssues('bad.js', unsafeCode);
    assert.ok(findings.some((f) => f.rule === 'high-entropy-secret-assignment'));
    assert.ok(findings.some((f) => f.rule === 'dynamic-code-exec'));
    assert.ok(findings.some((f) => f.rule === 'shell-interpolation'));
    assert.ok(findings.some((f) => f.rule === 'world-writable-mode'));
    assert.ok(!JSON.stringify(findings).includes(highEnt), 'security scanner must mask secret values');

    fs.writeFileSync(path.join(tmpDir, 'bad.js'), unsafeCode, 'utf8');
    const scanRep = sec.scanWorkspaceSecurity({ cwd: tmpDir });
    assert.ok(scanRep.riskScore >= 40);
    assert.ok(sec.formatSecurityReport(scanRep).includes('Security Audit'));

    // 3. Tool wiring
    for (const name of ['analyze_call_graph', 'security_scan', 'release_check', 'decide_architecture']) {
      assert.ok(contracts.TOOLS_SCHEMA[name], `missing schema ${name}`);
      assert.ok(contracts.contracts(name), `missing behavior ${name}`);
      assert.ok(tools.TOOL_DEFINITIONS.some((d) => d.function && d.function.name === name));
      assert.ok(agent.READ_ONLY_TOOL_NAMES.has(name));
    }

    const cgTool = await tools.executeTool('analyze_call_graph', { path: 'src/workflows' }, { cwd: tuiRoot });
    assert.strictEqual(cgTool.ok, true);
    assert.ok(cgTool.content.includes('Call Graph'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  return { ok: true };
}

module.exports = { runSecurityAndAstTests };
