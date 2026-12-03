'use strict';

// fuzzy command palette & action launcher overlay — Ctrl+P / Ctrl+K style instant jump
// built with raw imperative scoring loops so it stays fast even with 500+ actions
const { visibleWidth, clip, fit } = require('../ansi');
const {
  paintAnsi,
  clampFinite,
  renderStatusBadgeStrip,
  isNoColor,
  isAsciiMode,
  renderModalTopBorder,
  formatScrolledInputValue,
  createSurfaceRowFormatter,
  computeScrollbarThumb,
  highlightQueryMatches,
} = require('./rich-widgets');

// category display priority so core navigation always floats above obscure maintenance junk
const CATEGORY_ORDER = {
  Navigation: 1,
  Session: 2,
  Git: 3,
  Model: 4,
  Tools: 5,
  View: 6,
  System: 7,
};

// builtin action catalog that augments whatever dynamic slash commands app.js passes in
const BUILTIN_PALETTE_ACTIONS = [
  { id: 'view:devtools', label: 'Open DevTools & Telemetry', shortcut: 'Ctrl+D', category: 'View', keywords: 'telemetry latency memory events fps inspector', command: '/devtools' },
  { id: 'view:models', label: 'Switch Model / Provider', shortcut: '/model', category: 'Model', keywords: 'llm provider anthropic openai gemini free paid', command: '/model' },
  { id: 'view:git', label: 'Open Git Stage & Diff Modal', shortcut: '/git', category: 'Git', keywords: 'diff commit branch stage unstage checkout', command: '/git' },
  { id: 'view:rewind', label: 'Rewind to Checkpoint', shortcut: 'Esc Esc', category: 'Session', keywords: 'undo restore snapshot checkpoint rollback', command: '/rewind' },
  { id: 'view:history', label: 'Search Prompt History', shortcut: 'Ctrl+R', category: 'Navigation', keywords: 'history search previous prompt recall', action: 'open-history' },
  { id: 'session:new', label: 'New Chat Session Tab', shortcut: '/new', category: 'Session', keywords: 'fresh tab clear conversation reset', command: '/new' },
  { id: 'session:cycle', label: 'Cycle Active Session Tab', shortcut: 'Ctrl+Tab', category: 'Navigation', keywords: 'next tab switch session', action: 'cycle-session' },
  { id: 'view:status', label: 'Check Workspace & Git Status', shortcut: '/status', category: 'Git', keywords: 'branch dirty clean repo cwd', command: '/status' },
  { id: 'view:diff', label: 'Render Working Tree Diff', shortcut: '/diff', category: 'Git', keywords: 'patch changes hunks', command: '/diff' },
  { id: 'view:timeline', label: 'Open Event Timeline', shortcut: '/timeline', category: 'View', keywords: 'events log trace', command: '/timeline' },
  { id: 'view:rollback', label: 'Inspect Rollback Compare', shortcut: '/rollback', category: 'Session', keywords: 'revert compare before after', command: '/rollback' },
  { id: 'view:patchnotes', label: 'View Release Patchnotes', shortcut: '/patchnotes', category: 'System', keywords: 'changelog updates version', command: '/patchnotes' },
  { id: 'view:help', label: 'Show Help & Keybindings', shortcut: '/help', category: 'System', keywords: 'shortcuts docs manual', command: '/help' },
];

// builds a unified deduplicated action index from slash commands, files, and builtin actions
function createCommandIndex(options = {}) {
  const index = [];
  const seenIds = new Set();
  const usageMap = options && options.usageMap instanceof Map ? options.usageMap : new Map();
  // push builtins first so their curated shortcuts and keywords take precedence
  for (let i = 0; i < BUILTIN_PALETTE_ACTIONS.length; i += 1) {
    const item = BUILTIN_PALETTE_ACTIONS[i];
    if (!item || !item.id || seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    index.push({
      id: item.id,
      label: item.label,
      shortcut: item.shortcut || '',
      category: item.category || 'System',
      keywords: item.keywords || '',
      command: item.command || null,
      action: item.action || null,
      filePath: null,
      usageCount: usageMap.get(item.id) || 0,
      lastUsedAt: 0,
    });
  }
  // merge dynamic COMMANDS array from app.js ([cmdName, description, group])
  const cmds = Array.isArray(options && options.commands) ? options.commands : [];
  for (let i = 0; i < cmds.length; i += 1) {
    const entry = cmds[i];
    const cmdName = Array.isArray(entry) ? String(entry[0] || '') : String((entry && entry.command) || '');
    if (!cmdName) continue;
    const id = `cmd:${cmdName}`;
    // skip if a builtin already owns this slash command so we don't show ugly duplicates
    let alreadyCovered = false;
    for (let j = 0; j < index.length; j += 1) {
      if (index[j].command === cmdName) {
        alreadyCovered = true;
        break;
      }
    }
    if (alreadyCovered || seenIds.has(id)) continue;
    seenIds.add(id);
    const desc = Array.isArray(entry) ? String(entry[1] || '') : String((entry && entry.description) || '');
    const cat = Array.isArray(entry) ? String(entry[2] || 'Tools') : String((entry && entry.category) || 'Tools');
    index.push({
      id,
      label: desc ? `${cmdName} — ${desc}` : cmdName,
      shortcut: cmdName,
      category: cat,
      keywords: `${cmdName} ${desc} ${cat}`.toLowerCase(),
      command: cmdName,
      action: null,
      filePath: null,
      usageCount: usageMap.get(id) || 0,
      lastUsedAt: 0,
    });
  }
  // merge recent/workspace files so user can jump straight to @mentioning a file
  const files = Array.isArray(options && options.recentFiles) ? options.recentFiles : [];
  for (let i = 0; i < files.length; i += 1) {
    const fp = String(files[i] || '').trim();
    if (!fp) continue;
    const id = `file:${fp}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    index.push({
      id,
      label: `Mention ${fp}`,
      shortcut: `@${fp.split('/').pop()}`,
      category: 'Navigation',
      keywords: `${fp} file mention open`,
      command: null,
      action: 'mention-file',
      filePath: fp,
      usageCount: usageMap.get(id) || 0,
      lastUsedAt: 0,
    });
  }
  return {
    items: index,
    usageMap,
    builtAt: Date.now(),
  };
}

// records an action launch so frequently used items float to the top on empty queries
function recordActionUsage(indexObj, actionId) {
  if (!indexObj || !actionId) return;
  const id = String(actionId);
  if (indexObj.usageMap instanceof Map) {
    indexObj.usageMap.set(id, (indexObj.usageMap.get(id) || 0) + 1);
  }
  const list = Array.isArray(indexObj.items) ? indexObj.items : [];
  const now = Date.now();
  for (let i = 0; i < list.length; i += 1) {
    if (list[i] && list[i].id === id) {
      list[i].usageCount = (list[i].usageCount || 0) + 1;
      list[i].lastUsedAt = now;
      break;
    }
  }
}

// manual fuzzy scorer: awards consecutive run bonuses, word-boundary hits, and prefix matches
function fuzzyScoreAction(queryRaw, item) {
  const query = String(queryRaw || '').trim().toLowerCase();
  if (!item) return { score: -1, matchedIndices: [] };
  const label = String(item.label || '');
  const labelLow = label.toLowerCase();
  const hay = `${labelLow} ${String(item.shortcut || '').toLowerCase()} ${String(item.keywords || '').toLowerCase()} ${String(item.category || '').toLowerCase()}`;
  // empty query ranks by usage frequency + category priority
  if (!query) {
    const catBoost = Math.max(0, 10 - (CATEGORY_ORDER[item.category] || 8));
    const useBoost = Math.min(50, (Number(item.usageCount) || 0) * 6);
    return { score: 10 + catBoost + useBoost, matchedIndices: [] };
  }
  // exact substring match in label gets huge priority over scattered fuzzy chars
  const exactPos = labelLow.indexOf(query);
  if (exactPos >= 0) {
    const indices = [];
    for (let k = 0; k < query.length; k += 1) indices.push(exactPos + k);
    const startBonus = exactPos === 0 ? 60 : (labelLow[exactPos - 1] === ' ' || labelLow[exactPos - 1] === '/' ? 35 : 15);
    return { score: 120 + startBonus + Math.min(40, (item.usageCount || 0) * 5), matchedIndices: indices };
  }
  // fallback to character-by-character subsequence matching across label first, then full haystack
  let qIdx = 0;
  let score = 0;
  let streak = 0;
  const matchedIndices = [];
  for (let i = 0; i < labelLow.length && qIdx < query.length; i += 1) {
    if (labelLow[i] === query[qIdx]) {
      matchedIndices.push(i);
      streak += 1;
      // reward word boundaries and consecutive character runs
      const isBoundary = i === 0 || labelLow[i - 1] === ' ' || labelLow[i - 1] === '/' || labelLow[i - 1] === ':' || labelLow[i - 1] === '-';
      score += 12 + (streak * 6) + (isBoundary ? 14 : 0);
      qIdx += 1;
    } else {
      streak = 0;
    }
  }
  if (qIdx === query.length) {
    return { score: score + Math.min(30, (item.usageCount || 0) * 4), matchedIndices };
  }
  // second chance: match across keywords + category + shortcut if label alone missed
  let hIdx = 0;
  let hScore = 0;
  for (let i = 0; i < hay.length && hIdx < query.length; i += 1) {
    if (hay[i] === query[hIdx]) {
      hScore += 7;
      hIdx += 1;
    }
  }
  if (hIdx === query.length) {
    return { score: hScore + Math.min(20, (item.usageCount || 0) * 3), matchedIndices: [] };
  }
  return { score: -1, matchedIndices: [] };
}

// filters and ranks all actions for the current query + optional category filter
function rankPaletteActions(indexObj, query = '', categoryFilter = 'All') {
  const items = indexObj && Array.isArray(indexObj.items) ? indexObj.items : [];
  const catFilter = String(categoryFilter || 'All');
  const scored = [];
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i];
    if (!it) continue;
    if (catFilter !== 'All' && it.category !== catFilter) continue;
    const res = fuzzyScoreAction(query, it);
    if (res.score >= 0) {
      scored.push({
        item: it,
        score: res.score,
        matchedIndices: res.matchedIndices,
      });
    }
  }
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const catA = CATEGORY_ORDER[a.item.category] || 99;
    const catB = CATEGORY_ORDER[b.item.category] || 99;
    if (catA !== catB) return catA - catB;
    return String(a.item.label).localeCompare(String(b.item.label));
  });
  return scored;
}

// extracts distinct categories present in the index so user can Tab-cycle filters
function listPaletteCategories(indexObj) {
  const items = indexObj && Array.isArray(indexObj.items) ? indexObj.items : [];
  const seen = new Set();
  for (let i = 0; i < items.length; i += 1) {
    if (items[i] && items[i].category) seen.add(items[i].category);
  }
  const cats = Array.from(seen);
  cats.sort((a, b) => (CATEGORY_ORDER[a] || 99) - (CATEGORY_ORDER[b] || 99));
  return ['All', ...cats];
}

// highlights matched codepoint runs inside the action label without splitting surrogates or breaking ansi resets
function highlightMatchedLabel(rawLabel, matchedIndices, maxW, isActive) {
  return highlightQueryMatches(rawLabel, matchedIndices, maxW, {
    baseOpen: isActive ? '\x1b[1;38;5;255m' : '\x1b[38;5;252m',
    baseClose: '\x1b[22;39m',
    matchOpen: '\x1b[1;38;5;214m',
    matchClose: '\x1b[22;39m',
  });
}

// renders the centered floating Command Palette overlay with category tabs, fuzzy highlights, and mouse hit regions
function renderCommandPaletteOverlay(termW, termH, state = {}) {
  const w = clampFinite(termW, 42, 240, 80);
  const h = clampFinite(termH, 16, 120, 24);
  const boxW = Math.min(82, Math.max(46, w - 8));
  const inner = boxW - 4;
  const ascii = isAsciiMode();
  const noColor = isNoColor();
  const b = ascii
    ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|' }
    : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' };

  const query = String(state.query || '');
  const indexObj = state.index || createCommandIndex(state);
  const categories = listPaletteCategories(indexObj);
  const activeCat = categories.includes(state.category) ? state.category : 'All';
  const ranked = rankPaletteActions(indexObj, query, activeCat);
  const sel = ranked.length ? clampFinite(state.selection, 0, ranked.length - 1, 0) : 0;
  const maxVisible = Math.max(4, Math.min(10, h - 11));
  const start = ranked.length > maxVisible
    ? Math.min(Math.max(0, sel - Math.floor(maxVisible / 2)), ranked.length - maxVisible)
    : 0;
  const visible = ranked.slice(start, start + maxVisible);

  const border = (s) => paintAnsi('\x1b[38;5;75m', '\x1b[39m', s);
  const { wrapBg: bgWrap, fillRow } = createSurfaceRowFormatter({
    inner,
    borderChar: b.v,
    borderPaint: border,
    surfaceBg: '\x1b[48;5;235m',
    noColor,
  });

  const title = ` Command Palette (${ranked.length}/${indexObj.items.length}) `;
  // build category filter pills strip and keep active category visible if wrapped on narrow screens
  const catBadges = [];
  for (let c = 0; c < categories.length; c += 1) {
    catBadges.push({ label: categories[c], tone: categories[c] === activeCat ? 'accent' : 'muted' });
  }
  const catLines = renderStatusBadgeStrip(catBadges, inner);
  const catLine = catLines.find((row) => row.includes(` ${activeCat} `) || row.includes(`[${activeCat}]`)) || catLines[0] || '';
  const rule = paintAnsi('\x1b[38;5;240m', '\x1b[39m', b.h.repeat(inner));
  const chev = ascii ? '> ' : '› ';
  const shownQuery = formatScrolledInputValue(query, Math.max(4, inner - 3));

  const lines = [
    bgWrap(renderModalTopBorder(boxW, b, title, border, (t) => paintAnsi('\x1b[1;38;5;255m', '\x1b[22;39m', t))),
    fillRow(`${paintAnsi('\x1b[38;5;75m', '\x1b[39m', chev)}${paintAnsi('\x1b[38;5;255m', '\x1b[39m', shownQuery)}${paintAnsi('\x1b[7m', '\x1b[27m', ' ')}`),
    fillRow(catLine),
    fillRow(rule),
  ];

  const rowOffsets = [];
  if (visible.length === 0) {
    lines.push(fillRow(paintAnsi('\x1b[2m', '\x1b[22m', query ? `No actions match "${query}"` : 'No actions in this category')));
  } else {
    const maxKeyW = Math.min(20, Math.max(8, Math.floor(inner * 0.32)));
    const thumbChar = ascii ? '#' : '┃';
    const sb = computeScrollbarThumb(ranked.length, visible.length, start, visible.length);
    for (let i = 0; i < visible.length; i += 1) {
      const idx = start + i;
      const entry = visible[i];
      const it = entry.item;
      const isActive = idx === sel;
      const catTag = paintAnsi('\x1b[38;5;141m', '\x1b[39m', fit(it.category.slice(0, 8), 8));
      const shortKey = it.shortcut ? clip(it.shortcut, maxKeyW) : '';
      const keyTag = shortKey ? paintAnsi('\x1b[38;5;214m', '\x1b[39m', `[${shortKey}]`) : '';
      const suffix = ` ${catTag}${keyTag ? ' ' + keyTag : ''}`;
      const labelBudget = Math.max(12, inner - 3 - visibleWidth(suffix));
      const prefix = isActive ? paintAnsi('\x1b[38;5;75m', '\x1b[39m', chev) : '  ';
      const labelTxt = highlightMatchedLabel(it.label, entry.matchedIndices, labelBudget, isActive);
      const leftTxt = `${prefix}${labelTxt}`;
      const pad = ' '.repeat(Math.max(1, inner - visibleWidth(leftTxt) - visibleWidth(suffix)));
      const inThumb = sb.scrollable && i >= sb.thumbStart && i < sb.thumbStart + sb.thumbSize;
      rowOffsets.push({ index: idx, item: it, rowOffset: lines.length });
      lines.push(fillRow(`${leftTxt}${pad}${suffix}`, isActive ? '\x1b[48;5;238m' : null, inThumb ? thumbChar : null));
    }
  }

  const sep = ascii ? '|' : '·';
  const arrows = ascii ? '^/v' : '↑/↓';
  lines.push(fillRow(rule));
  lines.push(fillRow(paintAnsi('\x1b[2m', '\x1b[22m', `Type to filter ${sep} Tab category ${sep} ${arrows} select ${sep} Enter/Click run ${sep} Esc`)));
  lines.push(bgWrap(border(`${b.bl}${b.h.repeat(Math.max(1, boxW - 2))}${b.br}`)));

  const startY = Math.max(1, Math.min(Math.max(1, h - lines.length - 1), Math.floor((h - lines.length) / 2)));
  const startX = Math.max(0, Math.floor((w - boxW) / 2));
  const regions = [];
  for (let i = 0; i < rowOffsets.length; i += 1) {
    const r = rowOffsets[i];
    regions.push({
      index: r.index,
      item: r.item,
      y: startY + r.rowOffset + 1,
      x1: startX + 1,
      x2: startX + boxW,
    });
  }
  return {
    startX,
    startY,
    width: boxW,
    lines,
    regions,
    ranked,
    categories,
    activeCategory: activeCat,
    selectedItem: ranked[sel] ? ranked[sel].item : null,
  };
}

module.exports = {
  BUILTIN_PALETTE_ACTIONS,
  createCommandIndex,
  recordActionUsage,
  fuzzyScoreAction,
  rankPaletteActions,
  listPaletteCategories,
  highlightMatchedLabel,
  renderCommandPaletteOverlay,
};
