'use strict';

function previewOf(text, maxChars) {
  try {
    const flat = String(text == null ? '' : text)
      .replace(/\r\n?/g, '\n')
      .replace(/\s+/g, ' ')
      .trim();
    const requested = Math.floor(Number(maxChars));
    const limit = Number.isFinite(requested) && requested > 0 ? requested : 100;
    if (flat.length <= limit) return flat;
    return `${flat.slice(0, limit - 1)}…`;
  } catch (_) {
    return '';
  }
}

function firstMeaningfulLine(value) {
  const text = value && typeof value === 'object' && typeof value.content === 'string'
    ? value.content
    : String(value == null ? '' : value);
  for (const line of text.split(/\r?\n/)) {
    const flat = line.replace(/\s+/g, ' ').trim();
    if (flat) return flat;
  }
  return '';
}

const SIMPLE_PATH_TOOLS = new Set([
  'write_file', 'edit_file', 'list_files', 'inspect_deps', 'analyze_complexity',
  'map_tests', 'scan_code_smells', 'analyze_call_graph', 'security_scan',
]);

function summaryFor(name, args, result) {
  try {
    const safeArgs = args && typeof args === 'object' ? args : {};
    const tool = String(name == null ? '' : name);
    let derived = '';
    if (tool === 'read_file') {
      const target = String(safeArgs.path || '').trim();
      if (target) {
        const start = Math.floor(Number(safeArgs.start_line));
        const end = Math.floor(Number(safeArgs.end_line));
        derived = Number.isFinite(start) && start > 0 && Number.isFinite(end) && end >= start
          ? `${target}:${start}-${end}`
          : target;
      }
    } else if (tool === 'read_history') {
      derived = String(safeArgs.query || '').trim();
    } else if (tool === 'read_constraints') {
      derived = 'session constraints';
    } else if (SIMPLE_PATH_TOOLS.has(tool)) {
      derived = String(safeArgs.path || (tool === 'write_file' || tool === 'edit_file' || tool === 'list_files' ? '' : '.')).trim();
    } else if (tool === 'apply_patch') {
      let file = '';
      let additions = 0;
      let removals = 0;
      for (const line of String(safeArgs.patch || '').split(/\r?\n/)) {
        if (line.startsWith('*** Add File: ') || line.startsWith('*** Update File: ')) file = line.slice(line.indexOf(': ') + 2).trim();
        else if (line === '*** End Patch') break;
        else if (line.startsWith('+')) additions += 1;
        else if (line.startsWith('-')) removals += 1;
      }
      if (file) derived = additions || removals ? `${file} (+${additions}/-${removals} lines)` : file;
    } else if (tool === 'apply_multi') {
      const editList = Array.isArray(safeArgs.edits) ? safeArgs.edits : [];
      const names = editList.map((entry) => String((entry && entry.path) || '').trim()).filter(Boolean);
      if (names.length) {
        derived = `${names.length} file${names.length === 1 ? '' : 's'}: ${names.slice(0, 3).join(', ')}${names.length > 3 ? `, +${names.length - 3} more` : ''}`;
      }
    } else if (tool === 'search_files') {
      derived = String(safeArgs.query || '').trim();
      if (derived && safeArgs.regex === true) derived = `/${derived}/`;
    } else if (tool === 'find_files') {
      derived = String(safeArgs.pattern || '').trim();
    } else if (tool === 'check_ports') {
      derived = safeArgs.port ? `:${safeArgs.port}` : (String(safeArgs.filter || '').trim() || 'listening');
    } else if (tool === 'symbol_refs') {
      derived = String(safeArgs.symbol || '').trim();
    } else if (tool === 'inspect_env') {
      derived = String(safeArgs.path || 'toolchain').trim();
    } else if (tool === 'http_probe') {
      derived = String(safeArgs.url || '').trim();
    } else if (tool === 'git_insights') {
      derived = String(safeArgs.path || 'history').trim();
    } else if (tool === 'analyze_logs' || tool === 'inspect_json_schema') {
      derived = String(safeArgs.file || '').trim();
    } else if (tool === 'assess_diff_risk') {
      derived = String(safeArgs.base || 'HEAD').trim();
    } else if (tool === 'release_check') {
      derived = String(safeArgs.target_version || '.').trim();
    } else if (tool === 'decide_architecture') {
      derived = String(safeArgs.topic || '').trim();
    } else if (tool === 'load_skill') {
      const sName = String(safeArgs.name || '').trim();
      derived = safeArgs.reason ? `${sName} — ${safeArgs.reason}` : sName;
    } else if (tool === 'unload_skill') {
      const sName = String(safeArgs.name || '').trim();
      derived = safeArgs.summary ? `${sName} — ${safeArgs.summary}` : sName;
    } else if (tool === 'run_command') {
      derived = String(safeArgs.command || '').trim().slice(0, 60);
    } else if (tool === 'task_state') {
      const op = String(safeArgs.op || '').trim();
      const count = Array.isArray(safeArgs.tasks) ? safeArgs.tasks.length : 0;
      derived = op ? `${op} ${count} task${count === 1 ? '' : 's'}` : '';
    }
    if (!derived) derived = firstMeaningfulLine(result);
    return previewOf(derived, 100);
  } catch (_) {
    return '';
  }
}

module.exports = {
  previewOf,
  firstMeaningfulLine,
  summaryFor,
};
