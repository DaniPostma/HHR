'use strict';

// HHR 2.1 interactive provider manager (view only). index.js owns state and
// keys; this module turns that state into screen lines and a click map.
const theme = require('./theme');
const { fit, visibleLength, clean, wrap, painterOf } = require('./sidebar');

const accent = painterOf('accent');
const ok = painterOf('ok', 'green');
const warn = painterOf('warn', 'yellow');
const bad = painterOf('bad', 'red');
const dim = painterOf('dim');
const fg = painterOf('fg');
const muted = painterOf('muted', 'dim');
const border = painterOf('border', 'dim');
const surface = painterOf('panel', 'surface', 'fg');
const select = (text) => (typeof theme.selected === 'function' ? theme.selected(text) : accent(text));

let lastLayout = { rows: [], windowStart: 0 };
function getProviderLayout() { return lastLayout; }

function protoName(protocol) {
  return protocol === 'anthropic-messages' ? 'Anthropic' : 'OpenAI-compatible';
}

// rows: providers.listProviders() entries (+ active/hasKey/maskedKey/keySource)
function buildRows(list) {
  const rows = (Array.isArray(list) ? list : []).map((p) => ({ ...p, kind: 'provider' }));
  rows.push({ kind: 'add', id: '+', label: 'Add custom provider…' });
  return rows;
}

function keyBadge(row) {
  if (row.local) return dim('local · no key');
  if (row.kaggleManaged) return row.hasKey ? ok(`kaggle live · ${row.maskedKey}`) : warn('kaggle CLI · auto');
  if (row.hasKey) return ok(`key ${row.maskedKey}`);
  if (row.supportsFree) return warn('free tier · key optional');
  return bad('no key');
}

function boxLine(inner, content, selected) {
  const clipped = fit(content, inner);
  const body = ` ${clipped} `;
  return border('│') + (selected ? select(body) : surface(body)) + border('│');
}

function rule(panelWidth, left, right) {
  return border(left + '─'.repeat(Math.max(0, panelWidth - 2)) + right);
}

function renderProviderView({ width, height, rows, selection = 0, status = {}, form = null, confirmRemove = null } = {}) {
  const w = Math.max(20, Math.floor(Number(width) || 80));
  const h = Math.max(12, Math.floor(Number(height) || 24));
  const panelWidth = Math.min(84, w - 2);
  const inner = Math.max(10, panelWidth - 4);
  const pad = ' '.repeat(Math.max(0, Math.floor((w - panelWidth) / 2)));
  const lines = [];
  const add = (line) => lines.push(pad + line);
  const active = rows.find((r) => r.active);

  add(rule(panelWidth, '╭', '╮'));
  const title = theme.bold(accent('PROVIDERS'));
  const right = dim(`${rows.length - 1} configured · active: ${active ? active.id : '—'}`);
  add(boxLine(inner, `${title}${' '.repeat(Math.max(1, inner - visibleLength(title) - visibleLength(right)))}${right}`, false));
  add(rule(panelWidth, '├', '┤'));

  if (form) {
    // Wizard: one prompt at a time with the answers so far listed above it.
    for (const done of form.done) add(boxLine(inner, `${ok('✓')} ${dim(done.label + ':')} ${fg(done.shown)}`, false));
    add(boxLine(inner, '', false));
    add(boxLine(inner, `${accent('›')} ${theme.bold(fg(form.prompt))}`, false));
    if (form.help) for (const line of wrap(form.help, inner - 2)) add(boxLine(inner, dim(`  ${line}`), false));
    const shown = form.secret ? '•'.repeat(form.value.length) : form.value;
    add(boxLine(inner, `  ${accent('▏')}${fg(shown)}${accent('▌')}`, true));
    if (form.error) add(boxLine(inner, warn(`  ${form.error}`), false));
    add(rule(panelWidth, '├', '┤'));
    add(boxLine(inner, dim(`↵ ${form.last ? 'save' : 'next'} · esc cancel${form.skippable ? ' · ↵ on empty skips' : ''}`), false));
    add(rule(panelWidth, '╰', '╯'));
    lastLayout = { rows: [], windowStart: 0 };
    return lines;
  }

  // Detail pane (6 lines) + chrome (footer 3 + status 1) bound the list size.
  const listBudget = Math.max(3, Math.min(rows.length, h - lines.length - 14));
  const sel = Math.max(0, Math.min(rows.length - 1, selection));
  const start = Math.min(Math.max(0, sel - Math.floor(listBudget / 2)), Math.max(0, rows.length - listBudget));
  const layoutRows = [];
  rows.slice(start, start + listBudget).forEach((row, offset) => {
    const index = start + offset;
    const selected = index === sel;
    let text;
    if (row.kind === 'add') {
      text = `${selected ? accent('› ') : '  '}${accent('＋')} ${theme.bold(fg(row.label))}`;
    } else {
      const dot = row.active ? ok('●') : dim('○');
      const name = theme.bold(selected ? fg(row.label) : fg(row.label));
      const tag = row.builtin ? '' : ` ${accent('custom')}`;
      const left = `${selected ? accent('› ') : '  '}${dot} ${name}${tag}`;
      const rightText = keyBadge(row);
      const gap = Math.max(1, inner - visibleLength(left) - visibleLength(rightText));
      text = `${left}${' '.repeat(gap)}${rightText}`;
    }
    layoutRows.push({ lineIndex: lines.length, rowIndex: index });
    add(boxLine(inner, text, selected));
  });
  lastLayout = { rows: layoutRows, windowStart: start };
  if (rows.length > listBudget) {
    add(boxLine(inner, dim(`${start > 0 ? '↑' : ' '} ${start + 1}–${Math.min(rows.length, start + listBudget)} of ${rows.length} ${start + listBudget < rows.length ? '↓' : ' '}`), false));
  }

  add(rule(panelWidth, '├', '┤'));
  const row = rows[sel];
  if (row && row.kind === 'provider') {
    add(boxLine(inner, `${dim('Endpoint ')} ${fg(row.baseUrl)}`, false));
    add(boxLine(inner, `${dim('Protocol ')} ${fg(protoName(row.protocol))}${dim('   Model ')} ${fg(clean(row.defaultModel) || '—')}`, false));
    const keyText = row.hasKey ? `${row.maskedKey} ${dim(`(${row.keySource})`)}` : (row.local ? 'not required' : 'not set — press k');
    add(boxLine(inner, `${dim('API key  ')} ${fg(keyText)}`, false));
    const result = status[row.id];
    add(boxLine(inner, result ? `${dim('Test     ')} ${result.ok ? ok(result.text) : bad(result.text)}` : `${dim('Test     ')} ${dim('press t to test the connection')}`, false));
    if (confirmRemove === row.id) add(boxLine(inner, warn(`Press d again to remove "${row.id}" (or any other key to cancel)`), false));
    else add(boxLine(inner, dim(clean(row.description || '')), false));
  } else {
    add(boxLine(inner, fg('Connect any OpenAI-compatible or Anthropic-compatible endpoint:'), false));
    add(boxLine(inner, dim('vLLM, LiteLLM, LM Studio, Ollama, OpenRouter-style proxies, company gateways.'), false));
    add(boxLine(inner, dim('You will be asked for an id, base URL, protocol, API key and default model.'), false));
    add(boxLine(inner, '', false));
    add(boxLine(inner, dim('Press Enter or a to start.'), false));
  }

  add(rule(panelWidth, '├', '┤'));
  const hint = row && row.kaggleManaged
    ? '↑↓ select · ↵ use · s start/attach · x stop GPU · t test · m models · esc'
    : '↑↓/wheel select · ↵/click use · k key · t test · m models · a add · d remove · esc';
  add(boxLine(inner, dim(hint), false));
  add(rule(panelWidth, '╰', '╯'));
  return lines;
}

module.exports = { renderProviderView, buildRows, getProviderLayout, protoName };
