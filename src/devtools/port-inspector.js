'use strict';

const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const TCP_STATES = Object.freeze({
  '01': 'ESTABLISHED',
  '02': 'SYN_SENT',
  '03': 'SYN_RECV',
  '04': 'FIN_WAIT1',
  '05': 'FIN_WAIT2',
  '06': 'TIME_WAIT',
  '07': 'CLOSE',
  '08': 'CLOSE_WAIT',
  '09': 'LAST_ACK',
  '0A': 'LISTEN',
  '0B': 'CLOSING',
});

const WELL_KNOWN_PORTS = Object.freeze({
  22: 'ssh',
  53: 'dns',
  80: 'http',
  443: 'https',
  3000: 'node/dev',
  3001: 'dev-alt',
  4000: 'graphql/dev',
  4173: 'vite-preview',
  4200: 'angular',
  5000: 'flask/api',
  5173: 'vite',
  5432: 'postgres',
  6379: 'redis',
  8000: 'http-alt',
  8080: 'http-proxy',
  8443: 'https-alt',
  8888: 'notebook/alt',
  9000: 'service',
  9229: 'node-inspect',
  11434: 'ollama',
  27017: 'mongodb',
});

/**
 * Decode a Linux /proc/net/tcp hex address + port (little-endian IPv4).
 * @param {string} hexAddrPort
 * @param {boolean} isV6
 * @returns {{host: string, port: number}|null}
 */
function decodeProcAddr(hexAddrPort, isV6 = false) {
  const parts = String(hexAddrPort || '').split(':');
  if (parts.length !== 2) return null;
  const [hexIp, hexPort] = parts;
  const port = parseInt(hexPort, 16);
  if (!Number.isFinite(port)) return null;

  if (!isV6 && hexIp.length === 8) {
    const octets = [
      parseInt(hexIp.slice(6, 8), 16),
      parseInt(hexIp.slice(4, 6), 16),
      parseInt(hexIp.slice(2, 4), 16),
      parseInt(hexIp.slice(0, 2), 16),
    ];
    return { host: octets.join('.'), port };
  }

  if (isV6 && hexIp.length === 32) {
    if (hexIp === '00000000000000000000000000000000') {
      return { host: '::', port };
    }
    if (hexIp === '00000000000000000000000001000000') {
      return { host: '::1', port };
    }
    // Check IPv4-mapped ::ffff:a.b.c.d
    if (hexIp.startsWith('0000000000000000FFFF0000') || hexIp.startsWith('0000000000000000ffff0000')) {
      const v4 = hexIp.slice(24);
      const octets = [
        parseInt(v4.slice(6, 8), 16),
        parseInt(v4.slice(4, 6), 16),
        parseInt(v4.slice(2, 4), 16),
        parseInt(v4.slice(0, 2), 16),
      ];
      return { host: `::ffff:${octets.join('.')}`, port };
    }
    return { host: hexIp.toLowerCase(), port };
  }

  return null;
}

/**
 * Parse /proc/net/tcp or /proc/net/tcp6 contents for sockets matching stateFilter.
 * @param {string} raw
 * @param {{isV6?: boolean, proto?: string, listenOnly?: boolean}} [opts]
 * @returns {Array<object>}
 */
function parseProcNetTcp(raw, opts = {}) {
  const isV6 = Boolean(opts.isV6);
  const proto = opts.proto || (isV6 ? 'tcp6' : 'tcp');
  const listenOnly = opts.listenOnly !== false;
  const rows = [];
  const lines = String(raw || '').split(/\r?\n/);

  for (let i = 1; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    const cols = trimmed.split(/\s+/);
    if (cols.length < 10) continue;

    const local = decodeProcAddr(cols[1], isV6);
    const remote = decodeProcAddr(cols[2], isV6);
    const stateHex = String(cols[3] || '').toUpperCase();
    const state = TCP_STATES[stateHex] || stateHex;
    if (listenOnly && state !== 'LISTEN') continue;
    if (!local) continue;

    const uid = Number.parseInt(cols[7], 10);
    const inode = cols[9] || '';
    rows.push({
      proto,
      host: local.host,
      port: local.port,
      remoteHost: remote ? remote.host : '*',
      remotePort: remote ? remote.port : 0,
      state,
      uid: Number.isFinite(uid) ? uid : null,
      inode,
      service: WELL_KNOWN_PORTS[local.port] || '',
      process: '',
    });
  }
  return rows;
}

/**
 * Fallback parser for `ss -tulnp` or `ss -tuln` output when /proc is unavailable.
 * @param {string} raw
 * @returns {Array<object>}
 */
function parseSsOutput(raw) {
  const rows = [];
  const lines = String(raw || '').split(/\r?\n/);
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = line.split(/\s+/);
    if (cols.length < 5) continue;
    const proto = cols[0];
    const state = cols[1];
    const localCol = cols[4];
    const lastColon = localCol.lastIndexOf(':');
    if (lastColon <= 0) continue;
    const host = localCol.slice(0, lastColon).replace(/^\[|\]$/g, '');
    const port = Number.parseInt(localCol.slice(lastColon + 1), 10);
    if (!Number.isFinite(port)) continue;
    const procMatch = line.match(/users:\(\("([^"]+)",pid=(\d+)/);
    rows.push({
      proto,
      host,
      port,
      state,
      uid: null,
      inode: '',
      service: WELL_KNOWN_PORTS[port] || '',
      process: procMatch ? `${procMatch[1]} (pid ${procMatch[2]})` : '',
    });
  }
  return rows;
}

/**
 * Map socket inodes to process names/PIDs via /proc/<pid>/fd when readable.
 * @returns {Map<string, string>}
 */
function buildInodeProcessMap() {
  const map = new Map();
  let pids;
  try {
    pids = fs.readdirSync('/proc').filter((entry) => /^\d+$/.test(entry));
  } catch {
    return map;
  }

  for (const pid of pids) {
    const fdDir = path.join('/proc', pid, 'fd');
    let fds;
    try {
      fds = fs.readdirSync(fdDir);
    } catch {
      continue;
    }

    let comm = '';
    for (const fd of fds) {
      let target;
      try {
        target = fs.readlinkSync(path.join(fdDir, fd));
      } catch {
        continue;
      }
      const match = /^socket:\[(\d+)\]$/.exec(target);
      if (!match) continue;
      if (!comm) {
        try {
          comm = fs.readFileSync(path.join('/proc', pid, 'comm'), 'utf8').trim();
        } catch {
          comm = 'proc';
        }
      }
      map.set(match[1], `${comm} (pid ${pid})`);
    }
  }
  return map;
}

/**
 * Probe whether a TCP port is currently free to bind locally or accepting connections.
 * @param {number} port
 * @param {string} [host='127.0.0.1']
 * @param {number} [timeoutMs=400]
 * @returns {Promise<{port: number, host: string, open: boolean, bindable: boolean, error?: string}>}
 */
function probePortAvailable(port, host = '127.0.0.1', timeoutMs = 400) {
  return new Promise((resolve) => {
    const p = Number(port);
    if (!Number.isInteger(p) || p < 1 || p > 65535) {
      resolve({ port: p, host, open: false, bindable: false, error: 'Invalid port (1-65535)' });
      return;
    }

    const socket = new net.Socket();
    let settled = false;
    const finish = (open, extra = {}) => {
      if (settled) return;
      settled = true;
      try { socket.destroy(); } catch {}
      resolve({ port: p, host, open, bindable: !open && !extra.error, ...extra });
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false, { error: 'timeout' }));
    socket.once('error', (err) => {
      if (err && err.code === 'ECONNREFUSED') {
        finish(false);
      } else {
        finish(false, { error: err ? err.code || err.message : 'error' });
      }
    });
    socket.connect(p, host);
  });
}

/**
 * Inspect listening TCP sockets on this machine (or probe specific ports).
 * @param {{port?: number, ports?: number[], filter?: string, includeEstablished?: boolean, host?: string}} [options]
 * @returns {Promise<{ok: boolean, source: string, sockets: Array<object>, probes: Array<object>, summary: string}>}
 */
async function inspectPorts(options = {}) {
  const listenOnly = !options.includeEstablished;
  const filterText = String(options.filter || '').trim().toLowerCase();
  const targetPort = Number.isInteger(Number(options.port)) && Number(options.port) > 0 ? Number(options.port) : null;
  const probeList = Array.isArray(options.ports)
    ? options.ports.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 65535)
    : [];
  if (targetPort && !probeList.includes(targetPort)) probeList.unshift(targetPort);

  let source = 'procfs';
  let sockets = [];

  try {
    const inodeMap = buildInodeProcessMap();
    const readProc = (file, isV6, proto) => {
      if (!fs.existsSync(file)) return [];
      const raw = fs.readFileSync(file, 'utf8');
      return parseProcNetTcp(raw, { isV6, proto, listenOnly }).map((entry) => ({
        ...entry,
        process: entry.inode && inodeMap.get(entry.inode) ? inodeMap.get(entry.inode) : '',
      }));
    };
    sockets = [
      ...readProc('/proc/net/tcp', false, 'tcp'),
      ...readProc('/proc/net/tcp6', true, 'tcp6'),
    ];
  } catch {
    sockets = [];
  }

  if (sockets.length === 0) {
    try {
      const ssRaw = execFileSync('ss', listenOnly ? ['-tlpn'] : ['-tapn'], {
        encoding: 'utf8',
        timeout: 2000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      sockets = parseSsOutput(ssRaw);
      source = 'ss';
    } catch {
      source = sockets.length ? source : 'probe-only';
    }
  }

  // Deduplicate by proto+host+port+state
  const seen = new Set();
  let filtered = sockets.filter((row) => {
    const key = `${row.proto}:${row.host}:${row.port}:${row.state}`;
    if (seen.has(key)) return false;
    seen.add(key);
    if (targetPort && row.port !== targetPort) return false;
    if (filterText) {
      const hay = `${row.proto} ${row.host}:${row.port} ${row.service} ${row.process}`.toLowerCase();
      if (!hay.includes(filterText)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => a.port - b.port || a.host.localeCompare(b.host));
  if (filtered.length > 80) filtered = filtered.slice(0, 80);

  const probes = [];
  for (const p of probeList.slice(0, 12)) {
    probes.push(await probePortAvailable(p, options.host || '127.0.0.1'));
  }

  const summary = `${filtered.length} ${listenOnly ? 'listening ' : ''}socket(s)`
    + (probes.length ? `, ${probes.length} port probe(s)` : '');

  return {
    ok: true,
    source,
    sockets: filtered,
    probes,
    summary,
  };
}

/**
 * Format an inspectPorts() result into readable text.
 * @param {{source: string, sockets: Array<object>, probes: Array<object>, summary: string}} report
 * @returns {string}
 */
function formatPortsReport(report) {
  const lines = [`Port Inspector (${report.source}) — ${report.summary}`];
  if (report.probes && report.probes.length > 0) {
    lines.push('');
    lines.push('Probes:');
    for (const p of report.probes) {
      const status = p.open ? 'IN USE (accepting TCP)' : p.error ? `ERROR (${p.error})` : 'FREE';
      lines.push(`  • ${p.host}:${p.port} -> ${status}`);
    }
  }
  if (report.sockets && report.sockets.length > 0) {
    lines.push('');
    lines.push('Sockets:');
    for (const s of report.sockets) {
      const tag = [s.service, s.process].filter(Boolean).join(' · ');
      lines.push(`  • ${s.proto.padEnd(4)} ${s.host}:${s.port} [${s.state}]${tag ? `  (${tag})` : ''}`);
    }
  } else {
    lines.push('  (no matching sockets found)');
  }
  return lines.join('\n');
}

module.exports = {
  decodeProcAddr,
  parseProcNetTcp,
  parseSsOutput,
  probePortAvailable,
  inspectPorts,
  formatPortsReport,
};
