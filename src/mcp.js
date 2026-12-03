// MCP stdio client (A22/A28) — JSON-RPC 2.0 over a child process, zero deps.
//
// Contract (SPEC 1.5.3):
//   createMcpClient({command, args}) -> {
//     initialize() -> server handshake result {protocolVersion, capabilities, serverInfo}
//     listTools()  -> [{name, description, inputSchema}]
//     callTool(name, args) -> result {content, isError, ...}
//     close()      -> resolves once the server process is gone (kill + wait)
//   }
//   mcpHelpText() -> help string for the /mcp terminal command.
//
// Transport: newline-delimited JSON on the server's stdin/stdout. Requests are
// correlated by id; each request times out after 10s; malformed lines are
// ignored (and counted), responses that match no pending request are dropped,
// and a server crash fails every pending call fast. MCP tools surface as plain
// terminal commands — no GUI.

'use strict';

const { spawn } = require('child_process');

const PROTOCOL_VERSION = '2025-06-18';
const DEFAULT_TIMEOUT_MS = 10 * 1000;
const CLOSE_GRACE_MS = 3 * 1000;
const CLOSE_KILL_GRACE_MS = 2 * 1000;
const MAX_FRAME_BYTES = 32 * 1024 * 1024; // drop oversized garbage lines
const STDERR_TAIL_BYTES = 8 * 1024;       // kept for crash diagnostics
const MAX_LIST_PAGES = 20;                // pagination cap for tools/list

class McpError extends Error {
  constructor(message, code, data) {
    super(message);
    this.name = 'McpError';
    this.code = code || 'MCP_ERROR';
    if (data !== undefined) this.data = data;
  }
}

let clientVersion = '0.0.0';
try { clientVersion = require('../package.json').version || clientVersion; } catch (_) {}

function describeExit(client, extra) {
  const exit = client._exited;
  const tail = client._stderrTail.trim();
  let why = extra || 'MCP server is not running';
  if (exit) {
    why = `MCP server exited unexpectedly (code=${exit.code === null ? 'none' : exit.code}` +
      `${exit.signal ? `, signal=${exit.signal}` : ''})`;
  }
  const spawnErr = client._spawnError;
  if (spawnErr && !exit) why = `MCP server failed to start (${spawnErr.code || spawnErr.message})`;
  if (tail) why += `; stderr tail: ${tail.slice(-400)}`;
  return why;
}

function createMcpClient(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const command = opts.command;
  if (typeof command !== 'string' || !command.trim()) {
    throw new TypeError('createMcpClient: command must be a non-empty string');
  }
  let args = opts.args === undefined || opts.args === null ? [] : opts.args;
  if (!Array.isArray(args) || args.some((a) => typeof a !== 'string')) {
    throw new TypeError('createMcpClient: args must be an array of strings');
  }

  const client = {
    _command: command,
    _args: args.slice(),
    _env: opts.env && typeof opts.env === 'object' ? opts.env : null,
    _cwd: typeof opts.cwd === 'string' && opts.cwd ? opts.cwd : null,
    _timeoutMs: Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : DEFAULT_TIMEOUT_MS,
    _child: null,
    _exited: null,
    _spawnError: null,
    _buf: '',
    _skipLine: false,
    _stderrTail: '',
    _pending: new Map(), // String(id) -> {resolve, reject, timer, method}
    _nextId: 1,
    _initialized: null,
    _initializing: null,
    _closePromise: null,
    _closed: false,
    _malformed: 0,
    _stray: 0,
    _notifications: 0,
    _onNotification: typeof opts.onNotification === 'function' ? opts.onNotification : null,
  };

  // ---- process lifecycle ------------------------------------------------

  client._spawn = function () {
    if (client._child || client._closed) return;
    const child = spawn(client._command, client._args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: client._env ? Object.assign({}, process.env, client._env) : process.env,
      cwd: client._cwd || undefined,
    });
    client._child = child;
    // EPIPE on write-after-exit is expected; 'exit' handles the rejection path.
    child.stdin.on('error', () => {});
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => client._onStdout(chunk));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      client._stderrTail = (client._stderrTail + chunk).slice(-STDERR_TAIL_BYTES);
    });
    child.on('exit', (code, signal) => client._onExit(code, signal));
    child.on('error', (err) => client._onSpawnError(err));
  };

  client._onStdout = function (chunk) {
    client._buf += chunk;
    for (;;) {
      const idx = client._buf.indexOf('\n');
      if (idx < 0) {
        if (client._buf.length > MAX_FRAME_BYTES) {
          client._buf = '';
          client._skipLine = true;
          client._malformed += 1;
        }
        return;
      }
      const line = client._buf.slice(0, idx);
      client._buf = client._buf.slice(idx + 1);
      if (client._skipLine) { client._skipLine = false; continue; }
      client._handleLine(line);
    }
  };

  client._onExit = function (code, signal) {
    client._exited = { code, signal };
    client._child = null;
    client._initialized = null;
    client._initializing = null;
    client._failPending(describeExit(client), 'MCP_SERVER_EXIT');
  };

  client._onSpawnError = function (err) {
    client._spawnError = err;
    client._failPending(describeExit(client), 'MCP_SERVER_START');
  };

  client._failPending = function (message, code) {
    for (const entry of client._pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new McpError(message, code));
    }
    client._pending.clear();
  };

  client._destroy = function () {
    const child = client._child;
    client._failPending('MCP client closed', 'MCP_CLOSED');
    if (!child || client._exited) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(grace);
        clearTimeout(killer);
        resolve();
      };
      const grace = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch (_) {}
      }, CLOSE_GRACE_MS);
      const killer = setTimeout(finish, CLOSE_GRACE_MS + CLOSE_KILL_GRACE_MS);
      child.once('exit', finish);
      child.once('error', finish);
      try { child.kill('SIGTERM'); } catch (_) { finish(); }
    });
  };

  // ---- wire protocol ----------------------------------------------------

  client._handleLine = function (line) {
    const text = line.trim();
    if (!text) return;
    let msg;
    try { msg = JSON.parse(text); } catch (_) { client._malformed += 1; return; }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) { client._malformed += 1; return; }
    // Server -> client request: answer method-not-found so conforming servers
    // never hang waiting on us; server notifications increment diagnostics and
    // dispatch to the optional `onNotification({ method, params })` observer.
    if (typeof msg.method === 'string') {
      if (msg.id !== undefined && msg.id !== null) {
        client._replyMethodNotFound(msg.id);
      } else {
        client._notifications += 1;
        if (client._onNotification) {
          try { client._onNotification({ method: msg.method, params: msg.params }); } catch (_) {}
        }
      }
      return;
    }
    if (typeof msg.id !== 'number' && typeof msg.id !== 'string') { client._stray += 1; return; }
    const key = String(msg.id);
    const entry = client._pending.get(key);
    if (!entry) { client._stray += 1; return; } // late answer after timeout, or unknown id
    client._pending.delete(key);
    clearTimeout(entry.timer);
    if (msg.error !== undefined && msg.error !== null) {
      const err = msg.error;
      const text2 = typeof err.message === 'string' && err.message
        ? err.message
        : `MCP server error${err.code !== undefined ? ` (code ${err.code})` : ''} for "${entry.method}"`;
      entry.reject(new McpError(text2, err.code, err.data));
      return;
    }
    if ('result' in msg) { entry.resolve(msg.result); return; }
    entry.reject(new McpError(`Malformed MCP response for "${entry.method}": neither result nor error`, 'MCP_MALFORMED'));
  };

  client._replyMethodNotFound = function (id) {
    const child = client._child;
    if (!child || client._closed) return;
    try {
      child.stdin.write(JSON.stringify({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: 'Method not found' },
      }) + '\n');
    } catch (_) {}
  };

  client._notify = function (method, params) {
    const child = client._child;
    if (!child || client._closed) return;
    const payload = { jsonrpc: '2.0', method };
    if (params !== undefined) payload.params = params;
    try { child.stdin.write(JSON.stringify(payload) + '\n'); } catch (_) {}
  };

  client._request = function (method, params) {
    const child = client._child;
    if (client._closed) return Promise.reject(new McpError('MCP client is closed', 'MCP_CLOSED'));
    if (!child || client._exited) {
      return Promise.reject(new McpError(describeExit(client), 'MCP_SERVER_EXIT'));
    }
    const id = client._nextId++;
    const payload = { jsonrpc: '2.0', id, method };
    if (params !== undefined) payload.params = params;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        client._pending.delete(String(id));
        reject(new McpError(`MCP request timed out after ${client._timeoutMs}ms: ${method}`, 'MCP_TIMEOUT'));
      }, client._timeoutMs);
      client._pending.set(String(id), { resolve, reject, timer, method });
      try {
        child.stdin.write(JSON.stringify(payload) + '\n');
      } catch (err) {
        client._pending.delete(String(id));
        clearTimeout(timer);
        reject(new McpError(`Failed to send "${method}" to MCP server: ${err.message}; ${describeExit(client)}`, 'MCP_SEND'));
      }
    });
  };

  // ---- public API -------------------------------------------------------

  client.initialize = async function () {
    if (client._closed) throw new McpError('MCP client is closed', 'MCP_CLOSED');
    if (client._initialized) return client._initialized;
    if (client._initializing) return client._initializing;
    client._initializing = (async () => {
      client._spawn();
      let result;
      try {
        result = await client._request('initialize', {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: 'hhr', version: clientVersion },
        });
      } catch (err) {
        await client._destroy(); // discard the half-open process; client stays reusable
        throw err;
      }
      if (!result || typeof result !== 'object' || Array.isArray(result)) {
        await client._destroy();
        throw new McpError('Malformed MCP initialize response: expected an object', 'MCP_MALFORMED');
      }
      client._initialized = result;
      client._notify('notifications/initialized');
      return result;
    })();
    try {
      return await client._initializing;
    } finally {
      client._initializing = null;
    }
  };

  client.listTools = async function () {
    await client.initialize();
    const tools = [];
    let cursor;
    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      const result = await client._request('tools/list', cursor ? { cursor } : {});
      if (!result || typeof result !== 'object' || Array.isArray(result) || !Array.isArray(result.tools)) {
        throw new McpError('Malformed MCP tools/list response: missing tools array', 'MCP_MALFORMED');
      }
      for (const tool of result.tools) {
        if (tool && typeof tool === 'object' && typeof tool.name === 'string') tools.push(tool);
      }
      if (typeof result.nextCursor === 'string' && result.nextCursor) cursor = result.nextCursor;
      else break;
    }
    return tools;
  };

  client.callTool = async function (name, args) {
    if (typeof name !== 'string' || !name) throw new TypeError('callTool: name must be a non-empty string');
    let toolArgs = args;
    if (toolArgs === undefined || toolArgs === null) toolArgs = {};
    if (typeof toolArgs !== 'object' || Array.isArray(toolArgs)) {
      throw new TypeError('callTool: args must be an object');
    }
    await client.initialize();
    const result = await client._request('tools/call', { name, arguments: toolArgs });
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
      throw new McpError(`Malformed MCP tools/call response for "${name}": expected an object`, 'MCP_MALFORMED');
    }
    return result;
  };

  client.ping = async function () {
    await client.initialize();
    return client._request('ping', {});
  };

  client.close = function () {
    if (client._closePromise) return client._closePromise;
    client._closed = true;
    client._closePromise = client._destroy();
    return client._closePromise;
  };

  return client;
}

function mcpHelpText() {
  return [
    'MCP — Model Context Protocol over stdio (external tools as terminal commands)',
    '',
    'Configure servers in settings.json:',
    '  "mcpServers": {',
    '    "context7": { "command": "npx", "args": ["-y", "@upstash/context7-mcp"] },',
    '    "files":    { "command": "node", "args": ["srv/mcp-fileserver.js"] }',
    '  }',
    '',
    'Commands:',
    '  /mcp                             list servers, tools, and connection state',
    '  /mcp call <server> <tool> [json] call a tool; json is the arguments object',
    '  /mcp reconnect <server>          restart a server connection',
    '',
    'Notes:',
    '  - Handshake: initialize -> notifications/initialized -> tools/list -> tools/call.',
    '  - Each request times out after 10s; a crashed server fails its pending calls fast.',
    '  - Tool results are plain text content blocks; isError results render as errors.',
    '  - MCP tools are terminal commands only — no GUI surfaces.',
  ].join('\n');
}

module.exports = { createMcpClient, mcpHelpText };
