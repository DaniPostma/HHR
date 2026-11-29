'use strict';

function extractDelta(parsed) {
  if (!parsed || typeof parsed !== 'object') return '';
  if (parsed.error) throw new Error(parsed.error.message || String(parsed.error));
  const choice = parsed.choices && parsed.choices[0];
  const content = choice && choice.delta && choice.delta.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((part) => (part && part.text) || '').join('');
  return '';
}

function createSseParser(apiTypeOrCallback, maybeCallback, onEvent) {
  const onText = typeof apiTypeOrCallback === 'function' ? apiTypeOrCallback : maybeCallback;
  let buffer = '';
  let failure = '';
  function dispatch(frame) {
    const data = frame.split(/\r?\n/).filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, '')).join('\n');
    if (!data || data.trim() === '[DONE]') return;
    let value;
    try { value = JSON.parse(data); } catch (_) { return; }
    if (typeof onEvent === 'function') {
      try { onEvent(value); } catch (_) {}
    }
    try {
      const delta = extractDelta(value);
      if (delta && typeof onText === 'function') onText(delta);
    } catch (error) {
      failure = error.message || String(error);
    }
  }
  return {
    push(chunk) {
      buffer += chunk;
      let match;
      while ((match = /\r?\n\r?\n/.exec(buffer))) {
        dispatch(buffer.slice(0, match.index));
        buffer = buffer.slice(match.index + match[0].length);
      }
      if (buffer.length > 1024 * 1024) {
        buffer = '';
        failure = 'Kilo Code sent an oversized stream event.';
      }
    },
    end() {
      if (buffer.trim()) dispatch(buffer);
      return { failure };
    },
  };
}

function sseErrorDetail(text) {
  const frames = String(text || '').split(/\r?\n\r?\n/);
  for (let i = frames.length - 1; i >= 0; i -= 1) {
    const frame = frames[i];
    if (!frame || !frame.trim()) continue;
    if (i === frames.length - 1 && frames.length > 1) continue;
    const data = frame.split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, '')).join('\n').trim();
    if (!data || data === '[DONE]') continue;
    let parsed = null;
    try { parsed = JSON.parse(data); } catch (_) {}
    if (parsed && parsed.error) return parsed.error.message || String(parsed.error);
    if (parsed && typeof parsed.message === 'string') return parsed.message;
    return data.slice(0, 800);
  }
  return '';
}

module.exports = {
  extractDelta,
  createSseParser,
  sseErrorDetail,
};
