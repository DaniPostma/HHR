'use strict';

const http = require('node:http');
const https = require('node:https');

const ALLOWED_METHODS = new Set(['GET', 'HEAD']);

function isLoopbackHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
}

function extractHtmlTitle(bodyText) {
  const m = /<title[^>]*>([\s\S]{1,200}?)<\/title>/i.exec(String(bodyText || ''));
  return m ? m[1].replace(/\s+/g, ' ').trim() : '';
}

/**
 * Perform a single read-only GET or HEAD HTTP(S) request with timing metrics.
 * Honors HHR_NO_NETWORK=1 (blocks remote probes; allows explicit loopback only when allowLoopbackInTests=true).
 * @param {string} targetUrl
 * @param {{method?: string, timeoutMs?: number, maxRedirects?: number, maxBodyBytes?: number, allowLoopbackInTests?: boolean}} [options]
 * @returns {Promise<object>}
 */
async function probeHttpEndpoint(targetUrl, options = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  if (!ALLOWED_METHODS.has(method)) {
    return {
      ok: false,
      url: String(targetUrl || ''),
      error: `Only read-only methods (GET, HEAD) are permitted; got ${method}`,
    };
  }

  let parsed;
  try {
    parsed = new URL(String(targetUrl || '').trim());
  } catch {
    return { ok: false, url: String(targetUrl || ''), error: 'Invalid URL; expected http:// or https://' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, url: parsed.toString(), error: `Unsupported protocol: ${parsed.protocol}` };
  }

  if (process.env.HHR_NO_NETWORK === '1') {
    const allowLoopback = options.allowLoopbackInTests === true && isLoopbackHost(parsed.hostname);
    if (!allowLoopback) {
      return {
        ok: false,
        url: parsed.toString(),
        blockedByPolicy: true,
        error: 'HTTP probe blocked because HHR_NO_NETWORK=1 is set',
      };
    }
  }

  const rawTimeout = Number(options.timeoutMs);
  const timeoutMs = Number.isFinite(rawTimeout) ? Math.min(Math.max(rawTimeout, 300), 20000) : 6000;
  const rawMaxRedirects = options.maxRedirects == null ? 3 : Number(options.maxRedirects);
  const maxRedirects = Number.isFinite(rawMaxRedirects) ? Math.min(Math.max(rawMaxRedirects, 0), 5) : 3;
  const rawMaxBody = Number(options.maxBodyBytes);
  const maxBodyBytes = Number.isFinite(rawMaxBody) ? Math.min(Math.max(rawMaxBody, 512), 65536) : 16384;

  const redirects = [];
  let currentUrl = parsed.toString();

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const hopUrl = new URL(currentUrl);
    if (process.env.HHR_NO_NETWORK === '1' && !(options.allowLoopbackInTests === true && isLoopbackHost(hopUrl.hostname))) {
      return { ok: false, url: currentUrl, blockedByPolicy: true, error: 'Redirect blocked by HHR_NO_NETWORK=1' };
    }

    const res = await singleHop(hopUrl, method, timeoutMs, maxBodyBytes);
    if (!res.ok) {
      return { ...res, redirects };
    }

    if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.location && hop < maxRedirects) {
      const nextUrl = new URL(res.headers.location, hopUrl).toString();
      redirects.push({ from: currentUrl, status: res.status, to: nextUrl });
      currentUrl = nextUrl;
      continue;
    }

    return {
      ok: true,
      method,
      url: parsed.toString(),
      finalUrl: currentUrl,
      status: res.status,
      statusText: res.statusText,
      ttfbMs: res.ttfbMs,
      totalMs: res.totalMs,
      bytes: res.bytes,
      contentType: res.headers['content-type'] || '',
      title: extractHtmlTitle(res.bodyPreview),
      headers: res.headers,
      bodyPreview: res.bodyPreview.slice(0, 600),
      redirects,
    };
  }

  return { ok: false, url: parsed.toString(), error: 'Too many redirects', redirects };
}

function singleHop(urlObj, method, timeoutMs, maxBodyBytes) {
  return new Promise((resolve) => {
    const client = urlObj.protocol === 'https:' ? https : http;
    const start = Date.now();
    let ttfbMs = null;

    const req = client.request(
      urlObj,
      {
        method,
        timeout: timeoutMs,
        headers: {
          'user-agent': 'hhr-ai-http-probe/3.5.4',
          accept: 'application/json, text/html, text/plain, */*',
        },
      },
      (res) => {
        ttfbMs = Date.now() - start;
        const chunks = [];
        let collected = 0;
        let truncated = false;

        res.on('data', (chunk) => {
          if (collected < maxBodyBytes) {
            const slice = chunk.slice(0, maxBodyBytes - collected);
            chunks.push(slice);
            collected += slice.length;
          } else {
            truncated = true;
          }
        });

        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          const pickHeaders = {};
          for (const key of ['content-type', 'content-length', 'server', 'location', 'cache-control', 'x-powered-by']) {
            if (res.headers[key] !== undefined) pickHeaders[key] = res.headers[key];
          }
          resolve({
            ok: true,
            status: res.statusCode || 0,
            statusText: res.statusMessage || '',
            ttfbMs,
            totalMs: Date.now() - start,
            bytes: buf.length,
            truncated,
            headers: pickHeaders,
            bodyPreview: buf.toString('utf8'),
          });
        });
      },
    );

    req.once('timeout', () => {
      req.destroy(new Error(`Request timed out after ${timeoutMs}ms`));
    });
    req.once('error', (err) => {
      resolve({
        ok: false,
        url: urlObj.toString(),
        error: err ? err.message : 'HTTP probe failed',
      });
    });
    req.end();
  });
}

/**
 * Format an HTTP probe report into readable text.
 * @param {object} report
 * @returns {string}
 */
function formatHttpProbeReport(report) {
  if (!report.ok) {
    return `HTTP Probe Failed (${report.url || 'n/a'}): ${report.error}`;
  }
  const lines = [
    `HTTP Probe: ${report.method} ${report.finalUrl} -> ${report.status} ${report.statusText}`,
    `  Timing: TTFB ${report.ttfbMs}ms · Total ${report.totalMs}ms · Bytes ${report.bytes}`,
  ];
  if (report.contentType) lines.push(`  Content-Type: ${report.contentType}`);
  if (report.title) lines.push(`  Title: ${report.title}`);
  if (report.redirects && report.redirects.length > 0) {
    lines.push(`  Redirects (${report.redirects.length}): ${report.redirects.map((r) => `${r.status} -> ${r.to}`).join(' ; ')}`);
  }
  if (report.bodyPreview && report.method !== 'HEAD') {
    lines.push('  Preview:');
    lines.push(`    ${report.bodyPreview.replace(/\s+/g, ' ').slice(0, 240)}`);
  }
  return lines.join('\n');
}

module.exports = {
  isLoopbackHost,
  extractHtmlTitle,
  probeHttpEndpoint,
  formatHttpProbeReport,
};
