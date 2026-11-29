'use strict';

function truncatedNote(reason) {
  return `… truncated (${reason})`;
}

function clipResult(text, max = 64 * 1024) {
  const value = String(text == null ? '' : text);
  if (value.length <= max) return value;
  return `${value.slice(0, max)}\n${truncatedNote(`${value.length - max} more characters`)}`;
}

function clipHeadTail(text, max = 28 * 1024) {
  const value = String(text == null ? '' : text);
  if (value.length <= max) return value;
  const marker = `\n${truncatedNote(`${value.length - max} more characters`)} …\n`;
  const body = Math.max(0, max - marker.length);
  const headSize = Math.min(value.length, Math.ceil((body * 2) / 3));
  const tailSize = Math.max(0, body - headSize);
  return `${value.slice(0, headSize)}${marker}${tailSize ? value.slice(value.length - tailSize) : ''}`;
}

function previewDiffValue(value, max = 180) {
  const text = String(value == null ? '' : value)
    .replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]*\n[ \t]*/g, ' ↵ ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '(empty)';
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function redactSecrets(text) {
  let output = String(text == null ? '' : text);
  for (const [name, value] of Object.entries(process.env)) {
    if (!/(?:KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|PRIVATE)/i.test(name) || !value || value.length < 6) continue;
    output = output.split(value).join('[redacted]');
  }
  return output.replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{12,})\b/g, '[redacted token]');
}

module.exports = {
  truncatedNote,
  clipResult,
  clipHeadTail,
  previewDiffValue,
  redactSecrets,
};
