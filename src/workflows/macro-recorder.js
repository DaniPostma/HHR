'use strict';

const fs = require('node:fs');
const path = require('node:path');

function loadMacros(dataDir) {
  if (!dataDir) return {};
  const file = path.join(dataDir, 'macros.json');
  try {
    if (!fs.existsSync(file)) return {};
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveMacros(dataDir, store) {
  if (!dataDir) return false;
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'macros.json'), `${JSON.stringify(store, null, 2)}\n`, 'utf8');
    return true;
  } catch {
    return false;
  }
}

/**
 * Expand `{{param}}` placeholders inside macro command steps safely.
 * @param {string[]} steps
 * @param {Record<string, string>} vars
 * @returns {{commands: string[], missingParams: string[]}}
 */
function expandMacroSteps(steps, vars = {}) {
  const list = Array.isArray(steps) ? steps : [];
  const missing = new Set();
  const commands = list.map((tpl) =>
    String(tpl || '').replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g, (_, key) => {
      if (Object.prototype.hasOwnProperty.call(vars, key) && vars[key] !== undefined) {
        return String(vars[key]);
      }
      missing.add(key);
      return `{{${key}}}`;
    }),
  );
  return { commands, missingParams: [...missing] };
}

function parseKeyValueArgs(tokens) {
  const vars = {};
  for (const tok of tokens) {
    const eq = tok.indexOf('=');
    if (eq > 0) {
      vars[tok.slice(0, eq)] = tok.slice(eq + 1);
    }
  }
  return vars;
}

/**
 * Save, list, show, delete, or expand parameterized reusable slash-command macros.
 * @param {string} argument
 * @param {{dataDir?: string, memoryStore?: object}} [ctx]
 * @returns {{ok: boolean, output: string, expandedCommands?: string[]}}
 */
function handleMacroCommand(argument, ctx = {}) {
  const raw = String(argument || '').trim();
  const tokens = raw.split(/\s+/).filter(Boolean);
  const sub = (tokens[0] || 'list').toLowerCase();
  const dataDir = ctx.dataDir || null;
  const mem = ctx.memoryStore || (handleMacroCommand._mem = handleMacroCommand._mem || {});
  const store = dataDir ? loadMacros(dataDir) : mem;

  const commit = () => {
    if (dataDir) saveMacros(dataDir, store);
  };

  if (sub === 'list' || sub === 'ls') {
    const entries = Object.entries(store);
    if (!entries.length) {
      return {
        ok: true,
        output: 'Macros: (none saved)\nSave one with: /macro save preflight /deps ;; /risk ;; /tests',
      };
    }
    const lines = [`Saved Workflow Macros (${entries.length}):`];
    for (const [name, m] of entries) {
      lines.push(`  • ${name.padEnd(16)} (${m.steps.length} steps) -> ${m.steps.join(' ;; ')}`);
    }
    return { ok: true, output: lines.join('\n') };
  }

  if (sub === 'save' || sub === 'add') {
    const name = tokens[1];
    const body = raw.replace(/^(?:save|add)\s+\S+\s*/i, '').trim();
    const steps = body.split(';;').map((s) => s.trim()).filter(Boolean);
    if (!name || steps.length === 0) {
      return { ok: false, output: 'Usage: /macro save <name> <cmd1> ;; <cmd2> ...' };
    }
    store[name] = { name, steps, updatedAt: new Date().toISOString().slice(0, 19) };
    commit();
    return { ok: true, output: `Saved macro \`${name}\` with ${steps.length} step(s).` };
  }

  if (sub === 'del' || sub === 'rm' || sub === 'remove') {
    const name = tokens[1];
    if (!name || !Object.prototype.hasOwnProperty.call(store, name)) {
      return { ok: false, output: `Macro not found: ${name || '(missing name)'}` };
    }
    delete store[name];
    commit();
    return { ok: true, output: `Deleted macro \`${name}\`.` };
  }

  if (sub === 'run' || sub === 'expand' || sub === 'show') {
    const name = tokens[1];
    const entry = name ? store[name] : null;
    if (!entry) {
      return { ok: false, output: `Unknown macro "${name || ''}". Run /macro list.` };
    }
    const vars = parseKeyValueArgs(tokens.slice(2));
    const expanded = expandMacroSteps(entry.steps, vars);
    if (expanded.missingParams.length > 0 && sub === 'run') {
      return {
        ok: false,
        output: `Macro \`${name}\` missing parameter(s): ${expanded.missingParams.join(', ')} (pass key=value)`,
      };
    }
    return {
      ok: true,
      expandedCommands: expanded.commands,
      output: `Macro \`${name}\` plan (${expanded.commands.length} step(s)):\n${expanded.commands.map((c, i) => `  ${i + 1}. ${c}`).join('\n')}`,
    };
  }

  return { ok: false, output: 'Usage: /macro [list | save <name> <cmd1> ;; <cmd2> | run <name> [k=v] | del <name>]' };
}

module.exports = {
  expandMacroSteps,
  parseKeyValueArgs,
  handleMacroCommand,
};
