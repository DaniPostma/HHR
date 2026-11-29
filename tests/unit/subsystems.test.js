'use strict';

const assert = require('node:assert');
const path = require('node:path');

const agent = require('../../src/agent');
const diag = require('../../src/diagnostics-engine');

async function runSubsystemUnitTests() {
  const root = path.join(__dirname, '..', '..');

  // 1. Agent read-only tools set exposes all v3.2.0 read-only dev tools
  assert.ok(agent.READ_ONLY_TOOL_NAMES instanceof Set);
  for (const toolName of ['check_ports', 'inspect_deps', 'symbol_refs', 'analyze_complexity', 'inspect_env', 'http_probe']) {
    assert.ok(agent.READ_ONLY_TOOL_NAMES.has(toolName), `READ_ONLY_TOOL_NAMES missing ${toolName}`);
  }

  // 2. Diagnostics engine health check on v3.2.0 layout
  if (typeof diag.runQuickHealthCheck === 'function') {
    const health = diag.runQuickHealthCheck(root);
    assert.strictEqual(health.requires.missing.length, 0, 'no missing sibling requires in src/');
  }

  return { ok: true };
}

module.exports = { runSubsystemUnitTests };
