'use strict';

const { StringDecoder } = require('node:string_decoder');

const SSE_EVENT_SPLIT_RE = /\r\n\r\n|\n\n|\r(?!\n)\r(?!\n)/;

function extractDelta(parsed) {
  if (!parsed || typeof parsed !== 'object') return '';
  if (parsed.error) throw new Error(parsed.error.message || String(parsed.error));
  if (parsed.type === 'response.output_text.delta' && typeof parsed.delta === 'string') {
    return parsed.delta;
  }
  const choice = parsed.choices && parsed.choices[0];
  const content = choice && choice.delta && choice.delta.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((part) => (part && part.text) || '').join('');
  return '';
}

function parseSseDataFrame(frame) {
  let eventName = '';
  const dataLines = [];
  for (const rawLine of String(frame || '').split(/\r?\n|\r/)) {
    if (!rawLine || rawLine.startsWith(':')) continue;
    if (rawLine.startsWith('event:')) {
      eventName = rawLine.slice(6).trim();
    } else if (rawLine.startsWith('data:')) {
      dataLines.push(rawLine.slice(5).replace(/^ /, ''));
    }
  }
  return { eventName, data: dataLines.join('\n') };
}

function createSseParser(apiTypeOrCallback, maybeCallback, onEvent) {
  const apiType = typeof apiTypeOrCallback === 'string' ? apiTypeOrCallback : '';
  const onText = typeof apiTypeOrCallback === 'function' ? apiTypeOrCallback : maybeCallback;
  const decoder = new StringDecoder('utf8');
  let buffer = '';
  let failure = '';
  function dispatch(frame) {
    const { eventName, data } = parseSseDataFrame(frame);
    if (!data || data.trim() === '[DONE]') return;
    let value;
    try { value = JSON.parse(data); } catch (_) { return; }
    if (eventName === 'error' && value && typeof value === 'object' && !value.error && typeof value.message === 'string') {
      value = { ...value, error: { message: value.message } };
    }
    if (typeof onEvent === 'function') {
      try { onEvent(value); } catch (_) {}
    }
    try {
      let delta = extractDelta(value);
      if (
        !delta
        && typeof onEvent !== 'function'
        && apiType === 'anthropic-messages'
        && value.type === 'content_block_delta'
        && value.delta
        && value.delta.type === 'text_delta'
        && typeof value.delta.text === 'string'
      ) {
        delta = value.delta.text;
      }
      if (delta && typeof onText === 'function') onText(delta);
    } catch (error) {
      failure = error.message || String(error);
    }
  }
  return {
    push(chunk) {
      if (chunk == null) return;
      const text = typeof chunk === 'string'
        ? chunk
        : Buffer.isBuffer(chunk) || ArrayBuffer.isView(chunk)
          ? decoder.write(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength))
          : String(chunk);
      if (!text) return;
      buffer += text;
      let match;
      while ((match = SSE_EVENT_SPLIT_RE.exec(buffer))) {
        dispatch(buffer.slice(0, match.index));
        buffer = buffer.slice(match.index + match[0].length);
      }
      if (buffer.length > 1024 * 1024) {
        buffer = '';
        failure = 'Upstream sent an oversized stream event.';
      }
    },
    end() {
      const rest = decoder.end();
      if (rest) buffer += rest;
      if (buffer.trim()) dispatch(buffer);
      return { failure };
    },
  };
}

function extractFrameError(frame) {
  const { data } = parseSseDataFrame(frame);
  const trimmed = data.trim();
  if (!trimmed || trimmed === '[DONE]') return { parsed: false, detail: '' };
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && parsed.error) return { parsed: true, detail: parsed.error.message || String(parsed.error) };
    if (parsed && typeof parsed.message === 'string' && parsed.message.trim()) return { parsed: true, detail: parsed.message };
    return { parsed: true, detail: '' };
  } catch (_) {
    return { parsed: false, detail: trimmed.slice(0, 800) };
  }
}

function sseErrorDetail(text) {
  const frames = String(text || '').split(SSE_EVENT_SPLIT_RE);
  if (!frames.length) return '';
  // Check the trailing frame first if it already contains a complete JSON error;
  // only skip an unparseable truncated tail when earlier complete frames exist.
  const lastFrame = frames[frames.length - 1];
  if (lastFrame && lastFrame.trim()) {
    const lastRes = extractFrameError(lastFrame);
    if (lastRes.detail && (lastRes.parsed || frames.length === 1)) return lastRes.detail;
  }
  for (let i = frames.length - 1; i >= 0; i -= 1) {
    const frame = frames[i];
    if (!frame || !frame.trim()) continue;
    if (i === frames.length - 1 && frames.length > 1) continue;
    const res = extractFrameError(frame);
    if (res.detail) return res.detail;
    const { data } = parseSseDataFrame(frame);
    const trimmed = data.trim();
    if (trimmed && trimmed !== '[DONE]') return trimmed.slice(0, 800);
  }
  return '';
}

module.exports = {
  extractDelta,
  createSseParser,
  sseErrorDetail,
};
