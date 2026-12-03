'use strict';

const fs = require('node:fs');
const { resolvePath, readTextFile } = require('./path-utils');
const { truncatedNote, clipResult } = require('./text-clip');

const LARGE_READ_HEAD_LINES = 100;
const LARGE_READ_TAIL_LINES = 50;
const LARGE_FILE_VIEW_BYTES = 256 * 1024;
const LARGE_FILE_LINE_SCAN_MAX_BYTES = 64 * 1024 * 1024;
const LARGE_FILE_SCAN_CHUNK_BYTES = 1024 * 1024;
const LARGE_FILE_LINE_CLIP_CHARS = 2000;

function clipViewLine(line) {
  const text = String(line == null ? '' : line);
  if (text.length <= LARGE_FILE_LINE_CLIP_CHARS) return text;
  return `${text.slice(0, LARGE_FILE_LINE_CLIP_CHARS)} [${truncatedNote(`${text.length - LARGE_FILE_LINE_CLIP_CHARS} more characters on this line`)}]`;
}

function readTextSlice(target, position, length, fileSize = null) {
  const fd = fs.openSync(target, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const read = fs.readSync(fd, buffer, 0, length, position);
    let slice = read === length ? buffer : buffer.subarray(0, read);
    if (position > 0) {
      let start = 0;
      while (start < slice.length && start < 3 && (slice[start] & 0xc0) === 0x80) start += 1;
      if (start > 0) slice = slice.subarray(start);
    }
    if (fileSize != null && position + read < fileSize && slice.length > 0) {
      let end = slice.length;
      let cont = 0;
      while (end > 0 && cont < 3 && (slice[end - 1] & 0xc0) === 0x80) { end -= 1; cont += 1; }
      if (end > 0 && (slice[end - 1] & 0xc0) === 0xc0) {
        const lead = slice[end - 1];
        const expected = (lead & 0xe0) === 0xc0 ? 2 : (lead & 0xf0) === 0xe0 ? 3 : (lead & 0xf8) === 0xf0 ? 4 : 1;
        if (slice.length - (end - 1) < expected) slice = slice.subarray(0, end - 1);
      }
    }
    return new TextDecoder('utf8').decode(slice);
  } finally {
    fs.closeSync(fd);
  }
}

function countLinesBounded(target, size) {
  if (size > LARGE_FILE_LINE_SCAN_MAX_BYTES) return null;
  let newlines = 0;
  try {
    const fd = fs.openSync(target, 'r');
    try {
      const buffer = Buffer.alloc(LARGE_FILE_SCAN_CHUNK_BYTES);
      let position = 0;
      while (position < size) {
        const length = Math.min(buffer.length, size - position);
        const read = fs.readSync(fd, buffer, 0, length, position);
        if (read <= 0) break;
        for (let index = 0; index < read; index += 1) {
          if (buffer[index] === 0x0a) newlines += 1;
        }
        position += read;
      }
    } finally {
      fs.closeSync(fd);
    }
  } catch (_) {
    return null;
  }
  let lastByte = -1;
  try {
    const fd = fs.openSync(target, 'r');
    try {
      const one = Buffer.alloc(1);
      lastByte = fs.readSync(fd, one, 0, 1, Math.max(0, size - 1)) === 1 ? one[0] : -1;
    } finally {
      fs.closeSync(fd);
    }
  } catch (_) {}
  return lastByte === 0x0a ? Math.max(newlines, 1) : newlines + 1;
}

function largeFileView(target, stat, { maxReadBytes, makeResult }) {
  const perSide = Math.min(LARGE_FILE_VIEW_BYTES, Math.max(stat.size, 1));
  const headText = readTextSlice(target, 0, perSide, stat.size);
  const tailStart = Math.max(0, stat.size - perSide);
  const tailText = tailStart > 0 ? readTextSlice(target, tailStart, stat.size - tailStart, stat.size) : '';
  if (headText.includes('\0') || tailText.includes('\0')) {
    throw new Error(`Cannot process a binary file as UTF-8 text: ${target}`);
  }
  let headBody = headText;
  const headCut = headBody.lastIndexOf('\n');
  if (headCut !== -1) headBody = headBody.slice(0, headCut + 1);
  let tailBody = tailText;
  if (tailStart > 0) {
    const tailCut = tailBody.indexOf('\n');
    if (tailCut !== -1) tailBody = tailBody.slice(tailCut + 1);
  }
  const headLines = headBody.split('\n');
  if (headLines.length && headLines[headLines.length - 1] === '') headLines.pop();
  const tailLines = tailBody.split('\n');
  if (tailLines.length && tailLines[tailLines.length - 1] === '') tailLines.pop();
  const headView = headLines.slice(0, LARGE_READ_HEAD_LINES).map((line, index) => `${index + 1}: ${clipViewLine(line)}`);
  const totalLines = countLinesBounded(target, stat.size);
  const tailShown = tailLines.slice(-LARGE_READ_TAIL_LINES);
  const tailView = totalLines != null
    ? tailShown.map((line, index) => `${totalLines - tailShown.length + 1 + index}: ${clipViewLine(line)}`)
    : tailShown.map((line) => clipViewLine(line));
  const metadata = totalLines != null
    ? `large file: ${stat.size} bytes, ${totalLines} lines — smart view: first ${headView.length} + last ${tailView.length} lines (line ranges ${1}-${headView.length} and ${totalLines - tailView.length + 1}-${totalLines})`
    : `large file: ${stat.size} bytes — smart view: first ${headView.length} + last ${tailView.length} lines (total line count skipped for files over ${LARGE_FILE_LINE_SCAN_MAX_BYTES} bytes)`;
  const note = `File exceeds the ${maxReadBytes}-byte read cap, so start_line/end_line paging is unavailable for it; use search_files to locate exact lines, or read a copy split into smaller files.`;
  const hidden = Math.max(0, (totalLines != null ? totalLines : 0) - headView.length - tailView.length);
  const marker = totalLines != null && hidden > 0 ? `\n${truncatedNote(`${hidden} more lines`)}\n` : '\n';
  return makeResult(true, `File: ${target} (${metadata})\n${headView.join('\n')}${marker}${tailView.join('\n')}\n\nNote: ${note}`);
}

function readFileWith(args, base, { argumentString, maxReadBytes, groundingModule, makeResult }) {
  const requested = argumentString(args, 'path');
  const target = resolvePath(requested, base);
  const stat = fs.statSync(target);
  if (!stat.isFile()) throw new Error(`Not a file: ${target}`);
  if (stat.size > maxReadBytes) return largeFileView(target, stat, { maxReadBytes, makeResult });
  const content = readTextFile(target);
  const lines = content.split(/\r?\n/);
  const start = args.start_line == null ? 1 : Math.max(1, Math.floor(Number(args.start_line) || 1));
  const end = args.end_line == null ? lines.length : Math.max(start, Math.floor(Number(args.end_line) || start));
  if (groundingModule && groundingModule.sharedReadTracker) {
    try { groundingModule.sharedReadTracker.markRead(target); } catch (_) {}
  }
  if (start > lines.length) {
    return makeResult(true, `File: ${target}\n(EOF: file has ${lines.length} line${lines.length === 1 ? '' : 's'}; requested lines ${start}-${end})`);
  }
  const selected = lines.slice(start - 1, end).map((line, index) => `${start + index}: ${line}`).join('\n');
  return makeResult(true, `File: ${target}\n${clipResult(selected)}`);
}

module.exports = {
  clipViewLine,
  readTextSlice,
  countLinesBounded,
  largeFileView,
  readFileWith,
};
