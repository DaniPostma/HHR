'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ANSI_CONTROL } = require('./color-gradient');

function safeToolDisplay(value) {
  return String(value == null ? '' : value)
    .replace(ANSI_CONTROL, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, ' ');
}

function toolCallTitle(name) {
  return ({
    read_file: 'Read', write_file: 'Write', edit_file: 'Edit',
    apply_patch: 'Edit', list_files: 'Glob', search_files: 'Grep',
    find_files: 'Glob', run_command: 'Bash', spawn_subagents: 'Task',
  })[name] || String(name || 'Tool');
}

function toolCardTitle(tool) {
  const args = tool && tool.args && typeof tool.args === 'object' ? tool.args : {};
  const name = safeToolDisplay((tool && tool.name) || 'tool').replace(/\s+/g, ' ').trim() || 'tool';
  let title = toolCallTitle(name);
  let target = '';
  if (['read_file', 'write_file', 'edit_file'].includes(name)) target = args.path || tool.target || '';
  else if (name === 'apply_patch') {
    const patchPath = typeof args.patch === 'string' && args.patch.match(/^\*\*\* (?:Update|Add) File: (.+)$/m);
    target = patchPath ? patchPath[1].trim() : '';
  } else if (name === 'list_files') target = args.path || '.';
  else if (name === 'find_files') target = args.pattern || '';
  else if (name === 'search_files') target = args.query || '';
  else if (name === 'run_command') target = args.command || '';
  title = safeToolDisplay(title).replace(/\s+/g, ' ').trim() || 'Tool';
  if (!target) return title;
  let value = safeToolDisplay(target).replace(/\s+/g, ' ').trim();
  const home = os.homedir();
  if (path.isAbsolute(value) && value.startsWith(process.cwd() + path.sep)) value = path.relative(process.cwd(), value);
  else if (value.startsWith(home + path.sep)) value = '~' + value.slice(home.length);
  if (value.length > 42) value = name === 'run_command' ? `${value.slice(0, 39)}…` : `…${value.slice(-39)}`;
  if (name === 'find_files' || name === 'list_files') title = 'Glob';
  else if (name === 'search_files') title = 'Grep';
  else if (name === 'write_file') title = 'Write';
  else if (['edit_file', 'apply_patch', 'apply_multi'].includes(name)) title = 'Update';
  else if (name === 'run_command') title = 'Bash';
  return `${title}(${value})`;
}

function describeToolCall(tool) {
  const args = tool.args && typeof tool.args === 'object' ? tool.args : {};
  const details = [];
  const target = args.path || tool.target;
  if (target) details.push(`Path: ${target}`);
  if (typeof args.command === 'string') details.push(`$ ${args.command}`);
  if (typeof args.cwd === 'string') details.push(`Working directory: ${args.cwd}`);
  if (typeof args.query === 'string') details.push(`Search: ${args.query}`);
  if (args.regex === true) details.push('Mode: regular expression');
  if (args.case_sensitive === true) details.push('Case sensitive');
  if (Number(args.context_lines) > 0) details.push(`Context: ±${args.context_lines} lines`);
  if (typeof args.pattern === 'string') details.push(`Pattern: ${args.pattern}`);
  if (Array.isArray(args.tasks)) {
    details.push(`${args.tasks.length} parallel read-only agent${args.tasks.length === 1 ? '' : 's'}`);
    for (const task of args.tasks.slice(0, 3)) {
      if (task && typeof task.name === 'string') details.push(`• ${task.name}: ${String(task.task || '').slice(0, 120)}`);
    }
  }
  if (Number.isInteger(args.start_line) || Number.isInteger(args.end_line)) {
    details.push(`Lines: ${args.start_line || 1}–${args.end_line || 'end'}`);
  }
  if (typeof args.patch === 'string') {
    const lines = args.patch.split(/\r?\n/);
    const added = lines.filter((line) => line.startsWith('+') && !line.startsWith('+++')).length;
    const removed = lines.filter((line) => line.startsWith('-') && !line.startsWith('---')).length;
    details.push(`Patch: +${added} / −${removed} lines`);
    const preview = lines.filter((line) => (line.startsWith('+') && !line.startsWith('+++')) || (line.startsWith('-') && !line.startsWith('---'))).slice(0, 4);
    for (const line of preview) details.push(`${line[0]} ${line.slice(1).slice(0, 140)}`);
  }
  if (typeof args.old_text === 'string' && typeof args.new_text === 'string') {
    details.push(`Replace ${args.old_text.split(/\r?\n/).length} line${args.old_text.includes('\n') ? 's' : ''} with ${args.new_text.split(/\r?\n/).length} line${args.new_text.includes('\n') ? 's' : ''}`);
    for (const line of args.old_text.split(/\r?\n/).slice(0, 2)) details.push(`− ${line.slice(0, 140)}`);
    for (const line of args.new_text.split(/\r?\n/).slice(0, 2)) details.push(`+ ${line.slice(0, 140)}`);
  }
  if (typeof args.content === 'string') details.push(`Write ${args.content.split(/\r?\n/).length} lines (${Buffer.byteLength(args.content)} bytes)`);
  return details.join('\n') || 'Working…';
}

function summarizeToolResult(name, result, args = {}) {
  const text = String(result || '').trim();
  if (/^(?:Denied:|Tool failed:|Invalid arguments:|This tool is unavailable|Not a file:|File does not exist:|File is too large to (?:read|edit)|File content exceeds|Edited file exceeds|File already exists:|Cannot patch|Cannot search|Invalid regular expression|Could not start command:|Command canceled before it started\.?)/i.test(text)) return text.slice(0, 500);
  if (name === 'read_file') {
    if (!/^File: [^\r\n]+(?:\r?\n|$)/.test(text)) return text.slice(0, 500) || 'Read failed without a result.';
    const lines = text.split(/\r?\n/).slice(1).filter((line) => /^\d+:/.test(line)).length;
    return `Read ${lines} line${lines === 1 ? '' : 's'}.`;
  }
  if (name === 'list_files' || name === 'find_files') {
    const successHeader = name === 'list_files' ? /^Directory: [^\r\n]*/ : /^Files matching .+ in .+/;
    if (!successHeader.test(text)) return text.slice(0, 500) || 'File listing failed without a result.';
    const entries = text.split(/\r?\n/).slice(1).map((line) => line.trim()).filter((line) => line && !/^\((?:no matches|empty)\)$/.test(line) && !line.startsWith('…'));
    const noun = name === 'list_files' ? (entries.length === 1 ? 'entry' : 'entries') : (entries.length === 1 ? 'file' : 'files');
    return `${name === 'list_files' ? 'Listed' : 'Found'} ${entries.length} ${noun}`;
  }
  if (name === 'search_files') {
    if (!/^Search: [^\r\n]*/.test(text)) return text.slice(0, 500) || 'Search failed without a result.';
    const lines = text.split(/\r?\n/).slice(1).filter((line) => line.trim() && !/^\(no matches\)$/.test(line.trim()) && !line.trim().startsWith('…'));
    if (!lines.length) return 'Search complete · no matches.';
    const countLabel = Number(args.context_lines) > 0 ? 'result lines (context included)' : `match${lines.length === 1 ? '' : 'es'}`;
    return `Search returned ${lines.length} ${countLabel}.`;
  }
  if (name === 'run_command') {
    const canceled = text.match(/Command canceled(?: before it started)?\.?/i);
    if (canceled) return canceled[0];
    const timeout = text.match(/Command timed out after [^\n]+/i);
    if (timeout) return timeout[0];
    const startError = text.match(/Could not start command:[^\n]+/i);
    if (startError) return startError[0];
    const exit = text.match(/Exit code: (-?\d+)\./i);
    if (exit) return Number(exit[1]) === 0 ? 'Command completed · exit code 0' : `Command failed · exit code ${exit[1]}`;
    return 'Command completed.';
  }
  if (name === 'task_state') {
    const cleanLines = text.split(/\r?\n/).filter((l) => !/^STOP:\s/.test(l));
    return cleanLines.slice(0, 8).join('\n') || 'Tasks updated.';
  }
  if (name === 'write_file') {
    const match = text.match(/^(Created|Updated) .*\((\d+) bytes\)/);
    const lineCount = typeof args.content === 'string' && args.content ? args.content.split(/\r?\n/).length : 0;
    const rel = args.path ? path.basename(String(args.path)) : 'file';
    return match ? `${match[1]} ${rel} (${lineCount} lines, ${match[2]} bytes)` : `Updated ${rel}`;
  }
  if (name === 'edit_file' || name === 'apply_patch') {
    const rel = args.path ? path.relative(process.cwd(), path.resolve(String(args.path))) : 'file';
    const removed = args.old_text ? String(args.old_text).split(/\r?\n/).length : 0;
    const added = args.new_text ? String(args.new_text).split(/\r?\n/).length : 0;
    if (name === 'apply_patch') {
      const m = text.match(/\(\+(\d+)\/(?:-|−)(\d+) lines\)/);
      if (m) return `Updated file with ${m[1]} additions and ${m[2]} removals`;
    }
    return `Updated ${rel} with ${added} additions and ${removed} removals`;
  }
  return text.slice(0, 700) + (text.length > 700 ? '\n…' : '');
}

function writeTextFileAtomic(destination, payload) {
  const temp = `${destination}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  const fd = fs.openSync(temp, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, payload, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.renameSync(temp, destination);
  } catch (error) {
    try { fs.unlinkSync(temp); } catch (_) {}
    throw error;
  }
}

function safeExportFileName(value) {
  const clean = String(value || '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 80);
  return clean || 'session';
}

module.exports = {
  safeToolDisplay,
  toolCallTitle,
  toolCardTitle,
  describeToolCall,
  summarizeToolResult,
  writeTextFileAtomic,
  safeExportFileName,
};
