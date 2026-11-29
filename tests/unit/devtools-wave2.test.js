'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const gitInsights = require('../../src/devtools/git-insights');
const logAnalyzer = require('../../src/devtools/log-analyzer');
const testMapper = require('../../src/devtools/test-mapper');
const diffRisk = require('../../src/devtools/diff-risk');
const schemaSniffer = require('../../src/devtools/schema-sniffer');
const contracts = require('../../src/tool-contracts');
const tools = require('../../src/tools');
const agent = require('../../src/agent');

async function runDevtoolsWave2Tests() {
  const tuiRoot = path.join(__dirname, '..', '..');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-dt2-'));

  try {
    // 1. Git Insights
    const fakeGit = [
      '@@COMMIT@@abcdef123456\tAlice\t2026-11-24\tfeat: expand core',
      '12\t3\tsrc/app.js',
      '5\t0\tsrc/tools.js',
      '@@COMMIT@@112233445566\tBob\t2026-11-23\tfix: typo',
      '1\t1\tsrc/app.js',
    ].join('\n');
    const parsedGit = gitInsights.parseGitLogStats(fakeGit);
    assert.strictEqual(parsedGit.commits, 2);
    assert.strictEqual(parsedGit.hotFiles[0].file, 'src/app.js');
    assert.strictEqual(parsedGit.hotFiles[0].commits, 2);

    const liveGit = await gitInsights.analyzeGitInsights({ cwd: tuiRoot, maxCommits: 10 });
    assert.strictEqual(liveGit.ok, true);
    assert.ok(gitInsights.formatGitInsightsReport(liveGit).includes('Git Insights'));

    // 2. Log Analyzer
    const logPath = path.join(tmpDir, 'server.log');
    fs.writeFileSync(logPath, [
      '{"ts":"2026-11-24T10:00:00Z","level":"INFO","msg":"Server booted"}',
      '{"ts":"2026-11-24T10:01:00Z","level":"ERROR","msg":"DB timeout for user 12345 in pool 4"}',
      '2026-11-24T10:02:00Z ERROR DB timeout for user 99881 in pool 2',
      '    at queryPool (src/db.js:44:12)',
      '    at queryPool (src/db.js:44:12)',
      '2026-11-24T10:03:00Z WARN Disk usage at 85%',
    ].join('\n'), 'utf8');

    const logRep = logAnalyzer.analyzeLogFile(logPath, { cwd: tmpDir });
    assert.strictEqual(logRep.ok, true);
    assert.strictEqual(logRep.levels.error, 2);
    assert.strictEqual(logRep.levels.warn, 1);
    assert.strictEqual(logRep.topErrors[0].count, 2, 'must cluster similar error numbers together');
    assert.strictEqual(logRep.topFrames[0].location, 'src/db.js:44:12');
    assert.ok(logAnalyzer.formatLogReport(logRep).includes('Top Error Clusters'));

    // 3. Test Mapper
    const mapRep = testMapper.mapTestsToSources({ cwd: tuiRoot });
    assert.strictEqual(mapRep.ok, true);
    assert.ok(mapRep.coveredCount >= 5);
    assert.ok(testMapper.formatTestMapReport(mapRep).includes('Test-to-Source Map'));

    // 4. Diff Risk
    const riskyDiff = [
      'diff --git a/src/danger.js b/src/danger.js',
      '+++ b/src/danger.js',
      '+const out = eval(userInput);',
      '+it.skip("broken assertion", () => {});',
    ].join('\n');
    const riskRep = diffRisk.scoreUnifiedDiff(riskyDiff);
    assert.strictEqual(riskRep.ok, true);
    assert.ok(riskRep.riskScore >= 40);
    assert.ok(riskRep.findings.some((f) => f.rule === 'dynamic-eval'));
    assert.ok(riskRep.findings.some((f) => f.rule === 'test-skip'));
    assert.ok(diffRisk.formatDiffRiskReport(riskRep).includes('Diff Risk:'));

    const cleanDiff = diffRisk.scoreUnifiedDiff('');
    assert.strictEqual(cleanDiff.riskLevel, 'LOW');

    // 5. Schema Sniffer (JSONL & CSV)
    const jsonlPath = path.join(tmpDir, 'events.jsonl');
    fs.writeFileSync(jsonlPath, [
      '{"id":1,"name":"alpha","meta":{"ok":true}}',
      '{"id":2,"name":null,"tags":["x","y"]}',
    ].join('\n'), 'utf8');
    const jsonlSchema = schemaSniffer.inspectDataSchema(jsonlPath);
    assert.strictEqual(jsonlSchema.ok, true);
    assert.strictEqual(jsonlSchema.format, 'jsonl');
    assert.strictEqual(jsonlSchema.records, 2);
    assert.ok(jsonlSchema.schema.properties.name.types.includes('string'));
    assert.ok(jsonlSchema.schema.properties.name.types.includes('null'));
    assert.ok(schemaSniffer.formatSchemaReport(jsonlSchema).includes('Schema Sniffer'));

    const csvPath = path.join(tmpDir, 'rows.csv');
    fs.writeFileSync(csvPath, 'port,open,service\n3000,true,dev\n8080,false,proxy\n', 'utf8');
    const csvSchema = schemaSniffer.inspectDataSchema(csvPath);
    assert.strictEqual(csvSchema.format, 'csv');
    assert.deepStrictEqual(csvSchema.schema.properties.port.types, ['integer']);
    assert.deepStrictEqual(csvSchema.schema.properties.open.types, ['boolean']);

    // 6. Contract, TOOL_DEFINITIONS & agent READ_ONLY_TOOL_NAMES registration
    for (const toolName of ['git_insights', 'analyze_logs', 'map_tests', 'assess_diff_risk', 'inspect_json_schema']) {
      assert.ok(contracts.TOOLS_SCHEMA[toolName], `missing schema: ${toolName}`);
      assert.ok(contracts.contracts(toolName), `missing behavior: ${toolName}`);
      assert.ok(tools.TOOL_DEFINITIONS.some((d) => d.function && d.function.name === toolName));
      assert.ok(agent.READ_ONLY_TOOL_NAMES.has(toolName));
    }

    const execSchema = await tools.executeTool('inspect_json_schema', { file: csvPath }, { cwd: tmpDir });
    assert.strictEqual(execSchema.ok, true);
    assert.ok(execSchema.content.includes('CSV'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  return { ok: true };
}

module.exports = { runDevtoolsWave2Tests };
