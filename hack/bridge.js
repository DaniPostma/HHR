'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createBridgeSession } = require('../src/gui-bridge');
const localTools = require('../src/tools');
const securityScanner = require('../src/devtools/security-scanner');
const depAudit = require('../src/devtools/dep-audit');
const portInspector = require('../src/devtools/port-inspector');
const httpProbe = require('../src/devtools/http-probe');
const diffRisk = require('../src/devtools/diff-risk');
const astQueries = require('../src/devtools/ast-queries');

function decodeCodec(opName, input) {
  const raw = String(input == null ? '' : input);
  try {
    switch (opName) {
      case 'b64_decode':
        return { ok: true, output: Buffer.from(raw.trim(), 'base64').toString('utf8') };
      case 'b64_encode':
        return { ok: true, output: Buffer.from(raw, 'utf8').toString('base64') };
      case 'hex_decode': {
        const clean = raw.replace(/[^0-9a-fA-F]/g, '');
        return { ok: true, output: Buffer.from(clean, 'hex').toString('utf8') };
      }
      case 'hex_encode':
        return { ok: true, output: Buffer.from(raw, 'utf8').toString('hex') };
      case 'url_decode':
        return { ok: true, output: decodeURIComponent(raw) };
      case 'url_encode':
        return { ok: true, output: encodeURIComponent(raw) };
      case 'sha256':
        return { ok: true, output: crypto.createHash('sha256').update(raw, 'utf8').digest('hex') };
      case 'jwt_decode': {
        const parts = raw.trim().split('.');
        if (parts.length < 2) return { ok: false, error: 'Expected JWT format header.payload[.sig]' };
        const decPart = (seg) => {
          const b64 = seg.replace(/-/g, '+').replace(/_/g, '/');
          const txt = Buffer.from(b64, 'base64').toString('utf8');
          return JSON.parse(txt);
        };
        const out = {
          header: decPart(parts[0]),
          payload: decPart(parts[1]),
          hasSignature: Boolean(parts[2] && parts[2].length > 0),
        };
        return { ok: true, output: JSON.stringify(out, null, 2) };
      }
      default:
        return { ok: false, error: `Unknown codec op: ${opName}` };
    }
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
}

async function buildTopologySnapshot(cwd) {
  const sec = securityScanner.scanWorkspaceSecurity({ cwd, maxFindings: 40 });
  const callGraph = astQueries.analyzeModuleCallGraph({ cwd, topN: 6 });
  const deps = depAudit.auditWorkspaceDeps({ cwd });
  const portsRes = await portInspector.inspectPorts({});

  const sockets = Array.isArray(portsRes && portsRes.sockets) ? portsRes.sockets : [];
  const findings = Array.isArray(sec && sec.findings) ? sec.findings : [];
  const topHubs = Array.isArray(callGraph && callGraph.topHubs) ? callGraph.topHubs : [];
  const depGraph = deps && deps.graph ? deps.graph : {};
  const cycles = Array.isArray(depGraph.circularDependencies) ? depGraph.circularDependencies : [];
  const undeclared = Array.isArray(depGraph.undeclaredPackages) ? depGraph.undeclaredPackages : [];

  const nodes = [];
  const seenLabels = new Set();
  const pushNode = (id, label, kind, meta) => {
    if (seenLabels.has(id)) return;
    seenLabels.add(id);
    nodes.push({ id, label, kind, meta });
  };

  const repoName = path.basename(cwd) || 'workspace';
  pushNode('root', repoName, 'root', `${sec.filesScanned} files`);

  for (const f of findings.slice(0, 4)) {
    const shortFile = path.basename(f.file || 'finding');
    pushNode(`vuln_${shortFile}`, `${shortFile}:${f.line}`, 'alert', `${f.severity} · ${f.rule}`);
  }
  for (const s of sockets.slice(0, 4)) {
    pushNode(`port_${s.port}`, `:${s.port} ${s.service || s.proto}`, 'port', `${s.host} [${s.state}]`);
  }
  for (const h of topHubs.slice(0, 5)) {
    if (nodes.length >= 10) break;
    pushNode(`hub_${h.name}`, h.name, 'hub', `in=${h.fanIn} out=${h.fanOut}`);
  }

  return {
    ok: true,
    cwd,
    stats: {
      filesScanned: sec.filesScanned || 0,
      riskScore: sec.riskScore || 0,
      totalFindings: sec.totalFindings || 0,
      criticalCount: (sec.counts && sec.counts.CRITICAL) || 0,
      highCount: (sec.counts && sec.counts.HIGH) || 0,
      openPorts: sockets.length,
      depCycles: cycles.length,
      undeclaredDeps: undeclared.length,
    },
    nodes,
    securityFormatted: securityScanner.formatSecurityReport(sec),
    portsFormatted: portInspector.formatPortsReport(portsRes),
    depsFormatted: depAudit.formatDepsReport(deps),
  };
}

function createHackBridgeSession(emit, options = {}) {
  const send = typeof emit === 'function' ? emit : () => {};
  const baseSession = createBridgeSession(send, {
    cwd: path.resolve(options.cwd || process.cwd()),
    approvalMode: options.approvalMode || 'auto',
    persona: 'offense',
  });
  baseSession.state.sysPrompt = 'security-auditor.md';
  let activeExecAbort = null;

  async function runDirectShellCommand(rawCommand, replyFn) {
    const command = String(rawCommand || '').trim();
    if (!command) return replyFn({ ok: false, error: 'Command cannot be empty' });

    if (command === 'cd' || (/^cd\s+/.test(command) && !/[&;|><]/.test(command))) {
      const arg = command === 'cd' ? '~' : command.slice(2).trim().replace(/^["']|["']$/g, '');
      const expanded = arg === '~' ? os.homedir() : arg.startsWith('~/') ? path.join(os.homedir(), arg.slice(2)) : arg;
      const target = path.resolve(baseSession.state.cwd, expanded);
      if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
        return replyFn({ ok: false, command, cwd: baseSession.state.cwd, output: `cd: no such directory: ${arg}` });
      }
      baseSession.state.cwd = target;
      try { process.chdir(target); } catch {}
      return replyFn({ ok: true, command, cwd: target, output: target, state: baseSession.snapshotState() });
    }

    const ctrl = new AbortController();
    activeExecAbort = ctrl;
    try {
      const res = await localTools.executeTool(
        'run_command',
        { command },
        {
          cwd: baseSession.state.cwd,
          signal: ctrl.signal,
          authorize: async () => true,
        },
      );
      return replyFn({
        ok: Boolean(res && res.ok),
        command,
        cwd: baseSession.state.cwd,
        output: (res && res.content) || '',
      });
    } finally {
      if (activeExecAbort === ctrl) activeExecAbort = null;
    }
  }

  async function handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return { ok: false, error: 'Invalid request' };
    const id = msg.id ?? null;
    const op = String(msg.op || '').trim();
    const reply = (payload) => {
      const out = { id, op, ...payload };
      send(out);
      return out;
    };

    try {
      if (op === 'hack_scan') {
        const report = securityScanner.scanWorkspaceSecurity({
          cwd: baseSession.state.cwd,
          maxFindings: Number(msg.maxFindings) || 60,
        });
        return reply({
          ok: true,
          report,
          formatted: securityScanner.formatSecurityReport(report),
        });
      }

      if (op === 'hack_deps') {
        const res = depAudit.auditWorkspaceDeps({ cwd: baseSession.state.cwd });
        return reply({
          ok: Boolean(res && res.ok !== false),
          report: res,
          formatted: depAudit.formatDepsReport(res),
        });
      }

      if (op === 'hack_ports') {
        const res = await portInspector.inspectPorts(msg.port ? { port: Number(msg.port) } : {});
        return reply({
          ok: Boolean(res && res.ok !== false),
          report: res,
          formatted: portInspector.formatPortsReport(res),
        });
      }

      if (op === 'hack_diff_risk') {
        const res = await diffRisk.assessDiffRisk({ cwd: baseSession.state.cwd, base: msg.base || 'HEAD' });
        return reply({
          ok: Boolean(res && res.ok !== false),
          report: res,
          formatted: diffRisk.formatDiffRiskReport(res),
        });
      }

      if (op === 'hack_http_probe') {
        const url = String(msg.url || '').trim();
        if (!url) return reply({ ok: false, error: 'URL is required' });
        const res = await httpProbe.probeUrl(url, { method: msg.method || 'GET', timeoutMs: 8000 });
        return reply({
          ok: Boolean(res && res.ok !== false),
          report: res,
          formatted: httpProbe.formatHttpProbeReport(res),
        });
      }

      if (op === 'hack_topology') {
        const topo = await buildTopologySnapshot(baseSession.state.cwd);
        return reply(topo);
      }

      if (op === 'hack_run_pipeline') {
        send({ type: 'hack_pipeline', step: 0, status: 'running', text: 'Mapping call graph & open sockets…' });
        const portsRes = await portInspector.inspectPorts({});
        const callGraph = astQueries.analyzeModuleCallGraph({ cwd: baseSession.state.cwd, topN: 6 });
        send({ type: 'hack_pipeline', step: 0, status: 'done', text: `Mapped ${callGraph.topHubs.length} hubs, ${(portsRes.sockets || []).length} sockets` });

        send({ type: 'hack_pipeline', step: 1, status: 'running', text: 'Scanning workspace secrets, sinks & dependencies…' });
        const sec = securityScanner.scanWorkspaceSecurity({ cwd: baseSession.state.cwd, maxFindings: 60 });
        const deps = depAudit.auditWorkspaceDeps({ cwd: baseSession.state.cwd });
        const cycles = deps && deps.graph && Array.isArray(deps.graph.circularDependencies) ? deps.graph.circularDependencies : [];
        send({ type: 'hack_pipeline', step: 1, status: 'done', text: `Risk ${sec.riskScore}/100 · ${sec.totalFindings} finding(s) · ${cycles.length} dep cycle(s)` });

        send({ type: 'hack_pipeline', step: 2, status: 'running', text: 'Assessing git diff blast radius…' });
        const dr = await diffRisk.assessDiffRisk({ cwd: baseSession.state.cwd, base: 'HEAD' });
        send({ type: 'hack_pipeline', step: 2, status: 'done', text: `Diff risk ${dr.riskScore ?? dr.score ?? 0}/100` });

        const topo = await buildTopologySnapshot(baseSession.state.cwd);
        return reply({ ...topo, pipelineCompleted: true });
      }

      if (op === 'hack_codec') {
        const res = decodeCodec(msg.codec, msg.input);
        return reply(res);
      }

      if (op === 'hack_exec') {
        return runDirectShellCommand(msg.command, reply);
      }

      if (op === 'prompt' && String(msg.question || '').trim().startsWith('//')) {
        const directCmd = String(msg.question || '').trim().slice(2).trim();
        return runDirectShellCommand(directCmd, (payload) => {
          const out = { id, op: 'hack_exec', ...payload };
          send(out);
          return out;
        });
      }

      if (op === 'cancel' && activeExecAbort) {
        activeExecAbort.abort();
      }

      return baseSession.handleMessage(msg);
    } catch (err) {
      return reply({ ok: false, error: err && err.message ? err.message : String(err) });
    }
  }

  return {
    state: baseSession.state,
    snapshotState: baseSession.snapshotState,
    handleMessage,
  };
}

module.exports = {
  decodeCodec,
  buildTopologySnapshot,
  createHackBridgeSession,
};
