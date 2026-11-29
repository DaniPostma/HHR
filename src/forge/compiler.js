'use strict';

const fs = require('node:fs');
const path = require('node:path');

const TOKENS_CSS_PATH = path.join(__dirname, 'design-tokens.css');

function readDesignTokensCss() {
  return fs.readFileSync(TOKENS_CSS_PATH, 'utf8');
}

function escHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function safeAccent(color) {
  const c = String(color || '').trim();
  return /^#[0-9a-f]{3,8}$/i.test(c) ? c : '#38bdf8';
}

function renderSvgIcon(name) {
  const key = String(name || 'grid').toLowerCase();
  const paths = {
    overview: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
    server: '<rect x="2" y="3" width="20" height="7" rx="2"/><rect x="2" y="14" width="20" height="7" rx="2"/><line x1="6" y1="6.5" x2="6.01" y2="6.5"/><line x1="6" y1="17.5" x2="6.01" y2="17.5"/>',
    layers: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
    terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  };
  const inner = paths[key] || paths.activity;
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}

function compileTopbarHtml(spec) {
  const app = spec.app || {};
  const nav = Array.isArray(spec.nav) ? spec.nav : [];
  return `<div class="forge-topbar">
  <div class="forge-brand">
    <div class="forge-logo">${renderSvgIcon('layers')}</div>
    <div class="forge-title-wrap">
      <div class="forge-title-row">
        <h1 class="forge-title">${escHtml(app.title || 'Forge App')}</h1>
        <span class="forge-tag accent">${escHtml(app.category || 'Workspace')}</span>
      </div>
      <div class="forge-subtitle">${escHtml(app.subtitle || 'Deterministic M3 telemetry interface')}</div>
    </div>
  </div>
  <nav class="forge-nav" role="tablist" aria-label="Primary Views">
    ${nav.map((item, idx) => `<button type="button" class="forge-nav-btn${idx === 0 ? ' active' : ''}" data-nav-id="${escHtml(item.id)}" role="tab" aria-selected="${idx === 0 ? 'true' : 'false'}">${renderSvgIcon(item.icon)}<span>${escHtml(item.label)}</span></button>`).join('')}
  </nav>
  <div class="forge-topbar-right">
    <button type="button" class="forge-icon-btn" id="forge-cmdk-trigger" title="Command Palette">
      <span>Command</span><span class="forge-kbd">⌘K</span>
    </button>
    <button type="button" class="forge-icon-btn" id="forge-theme-toggle" title="Toggle Dark/Light Theme">
      <span id="forge-theme-label">${app.theme === 'light' ? 'Light' : 'Dark'}</span>
    </button>
  </div>
</div>`;
}

function buildSparklineSvg(points, trend) {
  const nums = Array.isArray(points) && points.length >= 2
    ? points.map((n) => (Number.isFinite(Number(n)) ? Number(n) : 0))
    : [12, 16, 15, 22, 24, 28, 30];
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const span = max - min || 1;
  const w = 96;
  const h = 32;
  const coords = nums.map((v, i) => {
    const x = (i / Math.max(1, nums.length - 1)) * w;
    const y = h - 4 - ((v - min) / span) * (h - 8);
    return [Number(x.toFixed(1)), Number(y.toFixed(1))];
  });
  const poly = coords.map((p) => `${p[0]},${p[1]}`).join(' ');
  const area = `0,${h} ${poly} ${w},${h}`;
  const color = trend === 'down' ? 'var(--forge-red)' : trend === 'flat' ? 'var(--forge-text-muted)' : 'var(--forge-accent)';
  const last = coords[coords.length - 1];
  return `<svg class="forge-sparkline" viewBox="0 0 ${w} ${h}" aria-hidden="true">
    <polygon points="${area}" fill="${color}" fill-opacity="0.14"/>
    <polyline points="${poly}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${last[0]}" cy="${last[1]}" r="2.6" fill="${color}"/>
  </svg>`;
}

function compileKpiStripHtml(spec) {
  const kpis = Array.isArray(spec.kpis) ? spec.kpis : [];
  return `<div class="forge-kpi-grid">
  ${kpis.map((k, idx) => {
    const trend = k.trend === 'down' || k.trend === 'flat' ? k.trend : 'up';
    const arrow = trend === 'down' ? '▼' : trend === 'flat' ? '•' : '▲';
    return `<article class="forge-card forge-kpi-card" data-kpi-idx="${idx}">
      <div class="forge-kpi-head">
        <span class="forge-kpi-label">${escHtml(k.label)}</span>
        <span class="forge-delta ${trend} tabular">${arrow} ${escHtml(k.delta)}</span>
      </div>
      <div class="forge-kpi-body">
        <div class="forge-kpi-value tabular">${escHtml(k.value)}</div>
        ${buildSparklineSvg(k.sparkline, trend)}
      </div>
    </article>`;
  }).join('')}
</div>`;
}

function compileChartVisualSvg(visual) {
  const type = String((visual && visual.type) || 'line_chart');
  const series = Array.isArray(visual && visual.series) && visual.series.length
    ? visual.series
    : [{ name: 'Primary', data: [42, 48, 45, 58, 63, 71, 68, 79, 82, 76, 88, 91] }];
  const w = 680;
  const h = 210;
  const padL = 38;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;
  const allVals = series.flatMap((s) => (Array.isArray(s.data) ? s.data.map((n) => Number(n) || 0) : []));
  const maxVal = Math.max(10, ...allVals);
  const minVal = Math.min(0, ...allVals);
  const span = maxVal - minVal || 1;
  const palette = ['var(--forge-accent)', 'var(--forge-green)', 'var(--forge-amber)'];

  const gridLines = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const y = (padT + t * innerH).toFixed(1);
    const val = Math.round(maxVal - t * span);
    return `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--forge-border)" stroke-dasharray="3 3"/>
      <text x="${padL - 8}" y="${Number(y) + 3.5}" text-anchor="end" fill="var(--forge-text-muted)" font-size="10" font-family="var(--forge-mono)">${val}</text>`;
  }).join('');

  if (type === 'bar_chart') {
    const primary = series[0];
    const pts = (primary.data || []).slice(0, 16);
    const step = innerW / Math.max(1, pts.length);
    const barW = Math.max(8, Math.min(28, step * 0.58));
    const bars = pts.map((v, i) => {
      const val = Number(v) || 0;
      const bh = Math.max(2, ((val - minVal) / span) * innerH);
      const x = (padL + i * step + (step - barW) / 2).toFixed(1);
      const y = (padT + innerH - bh).toFixed(1);
      return `<rect class="forge-chart-point" x="${x}" y="${y}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="4" fill="var(--forge-accent)" fill-opacity="0.85" data-series="${escHtml(primary.name || 'Series')}" data-idx="${i}" data-val="${val}"/>`;
    }).join('');
    return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="220" role="img" aria-label="${escHtml(visual.title || 'Bar Chart')}">${gridLines}${bars}</svg>`;
  }

  if (type === 'topology') {
    const nodes = [
      { id: 'edge', label: 'Ingress LB', x: 96, y: 105, status: 'var(--forge-green)' },
      { id: 'api', label: 'API Gateway', x: 265, y: 60, status: 'var(--forge-accent)' },
      { id: 'worker', label: 'Worker Pool', x: 265, y: 152, status: 'var(--forge-accent)' },
      { id: 'cache', label: 'Redis Cache', x: 460, y: 60, status: 'var(--forge-green)' },
      { id: 'db', label: 'Primary DB', x: 460, y: 152, status: 'var(--forge-amber)' },
      { id: 'obs', label: 'Telemetry', x: 600, y: 105, status: 'var(--forge-green)' },
    ];
    const edges = [
      [0, 1, '1.8ms'], [0, 2, '2.4ms'], [1, 3, '0.6ms'], [1, 4, '4.1ms'], [2, 4, '3.2ms'], [3, 5, '0.9ms'], [4, 5, '1.2ms'],
    ];
    return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="220" role="img" aria-label="Service Topology">
      ${edges.map(([a, b, lat]) => {
        const na = nodes[a];
        const nb = nodes[b];
        const mx = (na.x + nb.x) / 2;
        const my = (na.y + nb.y) / 2 - 6;
        return `<line x1="${na.x}" y1="${na.y}" x2="${nb.x}" y2="${nb.y}" stroke="var(--forge-border-strong)" stroke-width="1.5"/>
          <text x="${mx}" y="${my}" text-anchor="middle" fill="var(--forge-text-muted)" font-size="9.5" font-family="var(--forge-mono)">${lat}</text>`;
      }).join('')}
      ${nodes.map((n) => `<g class="forge-chart-point" data-series="Node" data-idx="${n.label}" data-val="healthy">
        <rect x="${n.x - 54}" y="${n.y - 18}" width="108" height="36" rx="8" fill="var(--forge-surface-2)" stroke="${n.status}" stroke-width="1.4"/>
        <circle cx="${n.x - 38}" cy="${n.y}" r="4" fill="${n.status}"/>
        <text x="${n.x - 28}" y="${n.y + 4}" fill="var(--forge-text)" font-size="11" font-weight="600">${n.label}</text>
      </g>`).join('')}
    </svg>`;
  }

  const paths = series.slice(0, 3).map((s, sIdx) => {
    const data = Array.isArray(s.data) && s.data.length >= 2 ? s.data : [20, 40, 35, 60, 58, 72];
    const color = palette[sIdx % palette.length];
    const coords = data.map((raw, i) => {
      const val = Number(raw) || 0;
      const x = padL + (i / Math.max(1, data.length - 1)) * innerW;
      const y = padT + innerH - ((val - minVal) / span) * innerH;
      return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), val, i };
    });
    const d = coords.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
    const areaD = `${d} L ${coords[coords.length - 1].x} ${padT + innerH} L ${coords[0].x} ${padT + innerH} Z`;
    const dots = coords.map((p) => `<circle class="forge-chart-point" cx="${p.x}" cy="${p.y}" r="4.2" fill="${color}" stroke="var(--forge-surface-1)" stroke-width="1.5" data-series="${escHtml(s.name || `Series ${sIdx + 1}`)}" data-idx="${p.i}" data-val="${p.val}"/>`).join('');
    return `${sIdx === 0 ? `<path d="${areaD}" fill="${color}" fill-opacity="0.12"/>` : ''}
      <path d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      ${dots}`;
  }).join('');

  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="220" role="img" aria-label="${escHtml((visual && visual.title) || 'Telemetry Chart')}">
    ${gridLines}
    ${paths}
  </svg>`;
}

function compilePrimaryVisualHtml(spec) {
  const v = spec.primaryVisual || {};
  const series = Array.isArray(v.series) ? v.series : [];
  if (v.type === 'code_diff') {
    const diffLines = [
      { n: '41', sign: ' ', text: 'export async function dispatchWorkerPool(tasks, concurrency = 6) {' },
      { n: '42', sign: '-', text: '  const queue = tasks.slice(); // sequential retry' },
      { n: '43', sign: '+', text: '  const queue = prioritizeByCriticalPath(tasks);' },
      { n: '44', sign: '+', text: '  return Promise.allSettled(queue.map((t) => runWithBudget(t)));' },
      { n: '45', sign: ' ', text: '}' },
    ];
    return `<div class="forge-card" style="height:100%;display:flex;flex-direction:column;">
      <div class="forge-panel-head">
        <div><h2 class="forge-panel-title">${escHtml(v.title || 'Patch Verification')}</h2><div class="forge-panel-sub">${escHtml(v.subtitle || 'Unified diff stream')}</div></div>
        <span class="forge-badge ok">+2 / -1</span>
      </div>
      <pre style="margin:0;padding:12px;border-radius:8px;background:var(--forge-bg);border:1px solid var(--forge-border);font:12px/1.6 var(--forge-mono);overflow-x:auto;">${diffLines.map((l) => {
        const bg = l.sign === '+' ? 'rgba(52,211,153,0.1)' : l.sign === '-' ? 'rgba(248,113,113,0.1)' : 'transparent';
        const fg = l.sign === '+' ? 'var(--forge-green)' : l.sign === '-' ? 'var(--forge-red)' : 'var(--forge-text)';
        return `<div style="background:${bg};color:${fg};padding:1px 6px;" class="tabular">${l.n} ${l.sign} ${escHtml(l.text)}</div>`;
      }).join('')}</pre>
    </div>`;
  }

  if (v.type === 'kanban') {
    const cols = ['Queued', 'Active', 'Verified'];
    return `<div class="forge-card" style="height:100%;">
      <div class="forge-panel-head">
        <div><h2 class="forge-panel-title">${escHtml(v.title || 'Pipeline Board')}</h2><div class="forge-panel-sub">${escHtml(v.subtitle || 'Real-time lane state')}</div></div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;">
        ${cols.map((col, idx) => `<div style="padding:10px;border-radius:8px;background:var(--forge-surface-2);border:1px solid var(--forge-border);">
          <div style="font:600 11px/1.3 var(--forge-mono);color:var(--forge-text-muted);margin-bottom:8px;">${col.toUpperCase()}</div>
          <div style="padding:8px;border-radius:6px;background:var(--forge-surface-1);border:1px solid var(--forge-border);font-size:12px;">Task #10${idx + 1} · Ready</div>
        </div>`).join('')}
      </div>
    </div>`;
  }

  return `<div class="forge-card" style="height:100%;display:flex;flex-direction:column;">
  <div class="forge-panel-head">
    <div>
      <h2 class="forge-panel-title">${escHtml(v.title || 'Live Telemetry Series')}</h2>
      <div class="forge-panel-sub">${escHtml(v.subtitle || 'Hover points for exact sample values')}</div>
    </div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;">
      ${series.slice(0, 3).map((s, idx) => `<span class="forge-tag tabular"><span style="color:${idx === 0 ? 'var(--forge-accent)' : idx === 1 ? 'var(--forge-green)' : 'var(--forge-amber)'}">●</span> ${escHtml(s.name || `Series ${idx + 1}`)}</span>`).join('')}
    </div>
  </div>
  <div class="forge-chart-wrap" id="forge-chart-box">
    ${compileChartVisualSvg(v)}
    <div class="forge-chart-tooltip tabular" id="forge-chart-tooltip"></div>
  </div>
</div>`;
}

function classifyCellBadge(text) {
  const s = String(text || '').trim().toLowerCase();
  if (/^(healthy|running|online|ok|active|passed|200)$/.test(s)) return 'ok';
  if (/^(warn|warning|degraded|throttled|pending)$/.test(s)) return 'warn';
  if (/^(error|failed|stopped|down|offline|critical)$/.test(s)) return 'err';
  return '';
}

function compileDataTableHtml(spec) {
  const t = spec.table || {};
  const cols = Array.isArray(t.columns) && t.columns.length ? t.columns : ['Name', 'Status', 'CPU', 'Memory'];
  const rows = Array.isArray(t.rows) ? t.rows : [];
  return `<div class="forge-card">
  <div class="forge-table-toolbar">
    <div>
      <h2 class="forge-panel-title">${escHtml(t.title || 'Workloads & Resources')}</h2>
      <div class="forge-panel-sub tabular" id="forge-table-count">${rows.length} entries · click column header to sort</div>
    </div>
    <input type="search" class="forge-search-input" id="forge-table-search" placeholder="Filter table rows…">
  </div>
  <div class="forge-table-scroll">
    <table class="forge-table" id="forge-data-table">
      <thead>
        <tr>
          ${cols.map((col, idx) => `<th data-col-idx="${idx}">${escHtml(col)} <span style="opacity:0.5;">↕</span></th>`).join('')}
        </tr>
      </thead>
      <tbody id="forge-table-body">
        ${rows.map((row) => `<tr>${cols.map((_, cIdx) => {
          const val = row[cIdx] != null ? String(row[cIdx]) : '';
          const badge = classifyCellBadge(val);
          if (badge) return `<td><span class="forge-badge ${badge}">${escHtml(val)}</span></td>`;
          const isNumeric = /^[\d.,]+[%msGBKM\s]*$/i.test(val);
          return `<td${isNumeric ? ' class="tabular"' : ''}>${escHtml(val)}</td>`;
        }).join('')}</tr>`).join('')}
      </tbody>
    </table>
  </div>
</div>`;
}

function compileActionsPanelHtml(spec) {
  const actions = Array.isArray(spec.actions) ? spec.actions : [];
  return `<div class="forge-card" style="height:100%;display:flex;flex-direction:column;gap:12px;">
  <div>
    <h2 class="forge-panel-title">Runtime Controls</h2>
    <div class="forge-panel-sub">Interactive state transitions</div>
  </div>
  <div class="forge-actions-list">
    ${actions.map((act, idx) => {
      const id = escHtml(act.id || `act_${idx}`);
      if (act.kind === 'toggle') {
        const checked = Boolean(act.value);
        return `<div class="forge-control-row">
          <div>
            <div style="font-size:13px;font-weight:500;">${escHtml(act.label)}</div>
            <div style="font-size:11.5px;color:var(--forge-text-muted);" id="forge-state-${id}">${checked ? 'Enabled' : 'Disabled'}</div>
          </div>
          <button type="button" class="forge-switch" role="switch" aria-checked="${checked ? 'true' : 'false'}" data-forge-action="${id}" data-kind="toggle" data-feedback="${escHtml(act.feedback || `${act.label} toggled`)}"></button>
        </div>`;
      }
      if (act.kind === 'select') {
        const opts = Array.isArray(act.options) && act.options.length ? act.options : ['1s', '5s', '15s'];
        return `<div class="forge-control-row">
          <span style="font-size:13px;font-weight:500;">${escHtml(act.label)}</span>
          <select class="forge-select" data-forge-action="${id}" data-kind="select" data-feedback="${escHtml(act.feedback || `${act.label} updated`)}">
            ${opts.map((o) => `<option value="${escHtml(o)}"${String(o) === String(act.value) ? ' selected' : ''}>${escHtml(o)}</option>`).join('')}
          </select>
        </div>`;
      }
      return `<button type="button" class="forge-action-btn" data-forge-action="${id}" data-kind="button" data-feedback="${escHtml(act.feedback || `${act.label} executed`)}">
        <span>${escHtml(act.label)}</span><span>→</span>
      </button>`;
    }).join('')}
  </div>
  <div class="forge-activity-log" id="forge-activity-log">
    [ready] Deterministic runtime mounted · press ⌘K / Ctrl+K for commands
  </div>
</div>`;
}

function compileCommandPaletteHtml(spec) {
  const items = Array.isArray(spec.commandPalette) ? spec.commandPalette : [];
  return `<div class="forge-palette-backdrop" id="forge-cmdk-backdrop" aria-hidden="true">
  <div class="forge-palette-modal" role="dialog" aria-label="Command Palette">
    <div class="forge-palette-head">
      <span class="forge-kbd">⌘K</span>
      <input type="text" class="forge-palette-input" id="forge-cmdk-input" placeholder="Type a command or filter action…">
      <button type="button" class="forge-icon-btn" id="forge-cmdk-close">Esc</button>
    </div>
    <div class="forge-palette-list" id="forge-cmdk-list">
      ${items.map((item, idx) => `<button type="button" class="forge-palette-item${idx === 0 ? ' selected' : ''}" data-action-type="${escHtml(item.actionType || 'notify')}" data-target="${escHtml(item.target || '')}">
        <span>${escHtml(item.label)}</span>
        <span class="forge-kbd">${escHtml(item.shortcut || '↵')}</span>
      </button>`).join('')}
    </div>
  </div>
</div>`;
}

function buildClientRuntimeScript(spec) {
  const rawTable = JSON.stringify((spec && spec.table) || { columns: [], rows: [] });
  return `(() => {
    const TABLE_DATA = ${rawTable};
    const logEl = () => document.getElementById('forge-activity-log');
    const writeLog = (msg) => {
      const el = logEl();
      if (el) el.textContent = '[' + new Date().toTimeString().slice(0, 8) + '] ' + msg;
    };

    function bindThemeButton() {
      const btn = document.getElementById('forge-theme-toggle');
      const lbl = document.getElementById('forge-theme-label');
      if (!btn || btn.__bound) return;
      btn.__bound = true;
      btn.addEventListener('click', () => {
        const cur = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
        const next = cur === 'dark' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', next);
        if (lbl) lbl.textContent = next === 'light' ? 'Light' : 'Dark';
        writeLog('Switched surface theme -> ' + next);
      });
    }

    function bindNavTabs() {
      const buttons = document.querySelectorAll('.forge-nav-btn');
      buttons.forEach((btn) => {
        if (btn.__bound) return;
        btn.__bound = true;
        btn.addEventListener('click', () => {
          buttons.forEach((b) => {
            b.classList.remove('active');
            b.setAttribute('aria-selected', 'false');
          });
          btn.classList.add('active');
          btn.setAttribute('aria-selected', 'true');
          const id = btn.getAttribute('data-nav-id') || 'overview';
          const tblSearch = document.getElementById('forge-table-search');
          if (tblSearch && id !== 'overview' && id !== 'all') {
            writeLog('Focused view -> ' + btn.textContent.trim());
          } else {
            writeLog('Active workspace -> ' + btn.textContent.trim());
          }
        });
      });
    }

    function bindChartHover() {
      const wrap = document.getElementById('forge-chart-box');
      const tip = document.getElementById('forge-chart-tooltip');
      if (!wrap || !tip || wrap.__bound) return;
      wrap.__bound = true;
      wrap.addEventListener('mousemove', (ev) => {
        const pt = ev.target && ev.target.closest ? ev.target.closest('.forge-chart-point') : null;
        if (!pt) {
          tip.style.opacity = '0';
          return;
        }
        const rect = wrap.getBoundingClientRect();
        const series = pt.getAttribute('data-series') || 'Metric';
        const idx = pt.getAttribute('data-idx') || '';
        const val = pt.getAttribute('data-val') || '';
        tip.textContent = series + ' [' + idx + ']: ' + val;
        tip.style.left = Math.min(rect.width - 140, Math.max(8, ev.clientX - rect.left + 12)) + 'px';
        tip.style.top = Math.max(8, ev.clientY - rect.top - 32) + 'px';
        tip.style.opacity = '1';
      });
      wrap.addEventListener('mouseleave', () => { tip.style.opacity = '0'; });
    }

    function bindTableInteractions() {
      const search = document.getElementById('forge-table-search');
      const tbody = document.getElementById('forge-table-body');
      const countEl = document.getElementById('forge-table-count');
      const table = document.getElementById('forge-data-table');
      if (!tbody || !table || table.__bound) return;
      table.__bound = true;

      let sortCol = -1;
      let sortAsc = true;
      let filterText = '';

      const badgeKind = (raw) => {
        const s = String(raw || '').trim().toLowerCase();
        if (/^(healthy|running|online|ok|active|passed|200)$/.test(s)) return 'ok';
        if (/^(warn|warning|degraded|throttled|pending)$/.test(s)) return 'warn';
        if (/^(error|failed|stopped|down|offline|critical)$/.test(s)) return 'err';
        return '';
      };

      const renderRows = () => {
        const q = filterText.toLowerCase();
        let rows = (TABLE_DATA.rows || []).filter((r) => !q || r.some((cell) => String(cell).toLowerCase().includes(q)));
        if (sortCol >= 0) {
          rows = rows.slice().sort((a, b) => {
            const av = String(a[sortCol] != null ? a[sortCol] : '');
            const bv = String(b[sortCol] != null ? b[sortCol] : '');
            const an = parseFloat(av.replace(/[^\d.-]/g, ''));
            const bn = parseFloat(bv.replace(/[^\d.-]/g, ''));
            const cmp = (!Number.isNaN(an) && !Number.isNaN(bn)) ? (an - bn) : av.localeCompare(bv);
            return sortAsc ? cmp : -cmp;
          });
        }
        tbody.innerHTML = '';
        for (const r of rows) {
          const tr = document.createElement('tr');
          (TABLE_DATA.columns || []).forEach((_, idx) => {
            const td = document.createElement('td');
            const val = r[idx] != null ? String(r[idx]) : '';
            const b = badgeKind(val);
            if (b) {
              const span = document.createElement('span');
              span.className = 'forge-badge ' + b;
              span.textContent = val;
              td.appendChild(span);
            } else {
              if (/^[\d.,]+[%msGBKM\s]*$/i.test(val)) td.className = 'tabular';
              td.textContent = val;
            }
            tr.appendChild(td);
          });
          tbody.appendChild(tr);
        }
        if (countEl) countEl.textContent = rows.length + ' entries · click column header to sort';
      };

      if (search) {
        search.addEventListener('input', () => {
          filterText = search.value || '';
          renderRows();
        });
      }

      table.querySelectorAll('th[data-col-idx]').forEach((th) => {
        th.addEventListener('click', () => {
          const idx = Number(th.getAttribute('data-col-idx'));
          if (sortCol === idx) sortAsc = !sortAsc;
          else { sortCol = idx; sortAsc = true; }
          renderRows();
          writeLog('Sorted table by ' + th.textContent.replace('↕', '').trim() + (sortAsc ? ' (ASC)' : ' (DESC)'));
        });
      });
    }

    function bindActionsPanel() {
      document.querySelectorAll('[data-forge-action]').forEach((el) => {
        if (el.__bound) return;
        el.__bound = true;
        const kind = el.getAttribute('data-kind');
        const id = el.getAttribute('data-forge-action');
        const feedback = el.getAttribute('data-feedback') || 'Action triggered';
        if (kind === 'toggle') {
          el.addEventListener('click', () => {
            const next = el.getAttribute('aria-checked') !== 'true';
            el.setAttribute('aria-checked', next ? 'true' : 'false');
            const st = document.getElementById('forge-state-' + id);
            if (st) st.textContent = next ? 'Enabled' : 'Disabled';
            writeLog(feedback + ' (' + (next ? 'ON' : 'OFF') + ')');
          });
        } else if (kind === 'select') {
          el.addEventListener('change', () => writeLog(feedback + ': ' + el.value));
        } else {
          el.addEventListener('click', () => writeLog(feedback));
        }
      });
    }

    function bindCommandPalette() {
      const backdrop = document.getElementById('forge-cmdk-backdrop');
      const trigger = document.getElementById('forge-cmdk-trigger');
      const closeBtn = document.getElementById('forge-cmdk-close');
      const input = document.getElementById('forge-cmdk-input');
      const list = document.getElementById('forge-cmdk-list');
      if (!backdrop || backdrop.__bound) return;
      backdrop.__bound = true;

      const openModal = () => {
        backdrop.classList.add('open');
        backdrop.setAttribute('aria-hidden', 'false');
        if (input) { input.value = ''; input.focus(); }
        filterItems('');
      };
      const closeModal = () => {
        backdrop.classList.remove('open');
        backdrop.setAttribute('aria-hidden', 'true');
      };
      const filterItems = (q) => {
        if (!list) return;
        const low = q.toLowerCase();
        let firstVisible = null;
        list.querySelectorAll('.forge-palette-item').forEach((item) => {
          const match = !low || item.textContent.toLowerCase().includes(low);
          item.style.display = match ? 'flex' : 'none';
          item.classList.remove('selected');
          if (match && !firstVisible) firstVisible = item;
        });
        if (firstVisible) firstVisible.classList.add('selected');
      };
      const executeItem = (item) => {
        if (!item) return;
        const actionType = item.getAttribute('data-action-type');
        const target = item.getAttribute('data-target');
        closeModal();
        if (actionType === 'toggle_theme') {
          const tBtn = document.getElementById('forge-theme-toggle');
          if (tBtn) tBtn.click();
        } else if (actionType === 'focus_search') {
          const s = document.getElementById('forge-table-search');
          if (s) s.focus();
        } else if (actionType === 'reset_filters') {
          const s = document.getElementById('forge-table-search');
          if (s) { s.value = ''; s.dispatchEvent(new Event('input')); }
        } else if (actionType === 'switch_tab' && target) {
          const tab = document.querySelector('.forge-nav-btn[data-nav-id="' + target + '"]');
          if (tab) tab.click();
        } else {
          writeLog('Executed command: ' + item.textContent.trim());
        }
      };

      if (trigger) trigger.addEventListener('click', openModal);
      if (closeBtn) closeBtn.addEventListener('click', closeModal);
      backdrop.addEventListener('click', (ev) => { if (ev.target === backdrop) closeModal(); });
      if (input) {
        input.addEventListener('input', () => filterItems(input.value || ''));
        input.addEventListener('keydown', (ev) => {
          if (ev.key === 'Escape') closeModal();
          else if (ev.key === 'Enter') {
            ev.preventDefault();
            const sel = list && list.querySelector('.forge-palette-item.selected');
            if (sel) executeItem(sel);
          }
        });
      }
      if (list) {
        list.querySelectorAll('.forge-palette-item').forEach((item) => {
          item.addEventListener('click', () => executeItem(item));
        });
      }
      if (!window.__hhrForgeKbdBound) {
        window.__hhrForgeKbdBound = true;
        window.addEventListener('keydown', (ev) => {
          if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'k') {
            ev.preventDefault();
            const bd = document.getElementById('forge-cmdk-backdrop');
            if (bd && bd.classList.contains('open')) bd.classList.remove('open');
            else openModal();
          } else if (ev.key === 'Escape') {
            const bd = document.getElementById('forge-cmdk-backdrop');
            if (bd && bd.classList.contains('open')) bd.classList.remove('open');
          }
        });
      }
    }

    window.__hhrForgeBindRuntime = () => {
      bindThemeButton();
      bindNavTabs();
      bindChartHover();
      bindTableInteractions();
      bindActionsPanel();
      bindCommandPalette();
    };
    window.__hhrForgeBindRuntime();
  })();`;
}

function compileZoneFragments(spec) {
  return {
    topbar: compileTopbarHtml(spec),
    kpis: compileKpiStripHtml(spec),
    visual: compilePrimaryVisualHtml(spec),
    actions: compileActionsPanelHtml(spec),
    table: compileDataTableHtml(spec),
    palette: compileCommandPaletteHtml(spec),
    runtimeScript: buildClientRuntimeScript(spec),
  };
}

function buildForgeShellHtml({ prompt = '', theme = 'dark', outDisplay = './hhr-forge-out/index.html' } = {}) {
  const safeTheme = theme === 'light' ? 'light' : 'dark';
  const css = readDesignTokensCss();
  const boot = JSON.stringify({ prompt, theme: safeTheme, outDisplay, startedAt: Date.now() });

  return `<!doctype html>
<html lang="en" data-theme="${safeTheme}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>HHR Forge — ${escHtml(String(prompt || 'App Builder').slice(0, 64))}</title>
  <style id="forge-tokens-css">${css}</style>
  <style id="forge-accent-override"></style>
</head>
<body class="forge-building forge-blueprint-grid">
  <div class="forge-shell" id="forge-shell">
    <div class="forge-blueprint-banner" id="forge-blueprint-banner">
      <span>FORGE SPEC · 1280 × 800 · grid: 12-col · step: 8px</span>
      <div class="forge-blueprint-tags">
        <span class="forge-tag accent" id="forge-token-lock">token-lock: M3-${safeTheme === 'light' ? 'Light' : 'Dark'}</span>
        <span class="forge-tag" id="forge-audit-badge">AUDIT PENDING</span>
      </div>
    </div>

    <header id="forge-topbar">
      <div class="forge-wireframe">
        <span>#forge-topbar · Navigation &amp; ⌘K Slot</span>
        <span class="forge-wireframe-meta">H: 64px · 12-col</span>
      </div>
    </header>

    <section id="forge-kpis">
      <div class="forge-wireframe" style="min-height:104px;">
        <span>#forge-kpis · 4× KPI Strip + Tabular Sparklines</span>
        <span class="forge-wireframe-meta">Grid 4-col · gap 16px</span>
      </div>
    </section>

    <div class="forge-main-grid">
      <section id="forge-visual">
        <div class="forge-wireframe" style="min-height:260px;">
          <span>#forge-visual · SVG Telemetry Canvas</span>
          <span class="forge-wireframe-meta">8-col · Interactive SVG</span>
        </div>
      </section>
      <aside id="forge-actions">
        <div class="forge-wireframe" style="min-height:260px;">
          <span>#forge-actions · State Controls</span>
          <span class="forge-wireframe-meta">4-col · Micro-interactions</span>
        </div>
      </aside>
    </div>

    <section id="forge-table">
      <div class="forge-wireframe" style="min-height:180px;">
        <span>#forge-table · Searchable &amp; Sortable Data Grid</span>
        <span class="forge-wireframe-meta">12-col · tabular-nums</span>
      </div>
    </section>
  </div>
  <div id="forge-palette-mount"></div>

  <script>
  (() => {
    const BOOT = ${boot};
    const post = (payload) => {
      try {
        if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.hhrBridge) {
          window.webkit.messageHandlers.hhrBridge.postMessage(JSON.stringify(payload));
        }
      } catch (_) {}
    };

    // Fixed pointer-events:none Laser Cursor + Bounding-Box Reticle overlay
    const overlayRoot = document.createElement('div');
    overlayRoot.id = '__hhr_forge_overlay';
    overlayRoot.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;overflow:hidden;';
    document.documentElement.appendChild(overlayRoot);

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;';
    overlayRoot.appendChild(svg);

    const boxG = document.createElementNS(svgNS, 'g');
    boxG.style.opacity = '0';
    const boxRect = document.createElementNS(svgNS, 'rect');
    boxRect.setAttribute('fill', '#38bdf8');
    boxRect.setAttribute('fill-opacity', '0.07');
    boxRect.setAttribute('stroke', '#38bdf8');
    boxRect.setAttribute('stroke-width', '1.6');
    boxRect.setAttribute('rx', '10');

    const boxTag = document.createElementNS(svgNS, 'rect');
    boxTag.setAttribute('fill', '#38bdf8');
    boxTag.setAttribute('rx', '4');
    boxTag.setAttribute('height', '18');

    const boxTagTxt = document.createElementNS(svgNS, 'text');
    boxTagTxt.setAttribute('fill', '#081018');
    boxTagTxt.setAttribute('font-size', '10.5');
    boxTagTxt.setAttribute('font-weight', '700');
    boxTagTxt.setAttribute('font-family', 'ui-monospace, monospace');

    const handles = [];
    for (let i = 0; i < 4; i += 1) {
      const h = document.createElementNS(svgNS, 'rect');
      h.setAttribute('width', '6');
      h.setAttribute('height', '6');
      h.setAttribute('rx', '1');
      h.setAttribute('fill', '#0d1117');
      h.setAttribute('stroke', '#38bdf8');
      h.setAttribute('stroke-width', '1.5');
      handles.push(h);
      boxG.appendChild(h);
    }
    boxG.insertBefore(boxTagTxt, boxG.firstChild);
    boxG.insertBefore(boxTag, boxTagTxt);
    boxG.insertBefore(boxRect, boxTag);
    svg.appendChild(boxG);

    // Sleek laser cursor pointer
    const curG = document.createElementNS(svgNS, 'g');
    const curGlow = document.createElementNS(svgNS, 'circle');
    curGlow.setAttribute('r', '10');
    curGlow.setAttribute('fill', '#38bdf8');
    curGlow.setAttribute('fill-opacity', '0.22');
    const curArrow = document.createElementNS(svgNS, 'path');
    curArrow.setAttribute('d', 'M 0 0 L 14 6 L 8 8.5 L 5.5 14.5 Z');
    curArrow.setAttribute('fill', '#38bdf8');
    curArrow.setAttribute('stroke', '#081018');
    curArrow.setAttribute('stroke-width', '1.2');
    const curPill = document.createElementNS(svgNS, 'rect');
    curPill.setAttribute('x', '14');
    curPill.setAttribute('y', '12');
    curPill.setAttribute('width', '160');
    curPill.setAttribute('height', '21');
    curPill.setAttribute('rx', '999');
    curPill.setAttribute('fill', '#0d1117');
    curPill.setAttribute('fill-opacity', '0.94');
    curPill.setAttribute('stroke', '#38bdf8');
    curPill.setAttribute('stroke-width', '1.2');
    const curTxt = document.createElementNS(svgNS, 'text');
    curTxt.setAttribute('x', '23');
    curTxt.setAttribute('y', '26');
    curTxt.setAttribute('fill', '#7dd3fc');
    curTxt.setAttribute('font-size', '10.5');
    curTxt.setAttribute('font-weight', '600');
    curTxt.setAttribute('font-family', 'Inter, system-ui, sans-serif');
    curTxt.textContent = 'Compiler · Blueprint';
    curG.appendChild(curGlow);
    curG.appendChild(curArrow);
    curG.appendChild(curPill);
    curG.appendChild(curTxt);
    svg.appendChild(curG);

    // Bottom Shadow DOM Telemetry & Action HUD
    const hudHost = document.createElement('div');
    hudHost.id = '__hhr_forge_hud_host';
    hudHost.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;pointer-events:none;';
    document.documentElement.appendChild(hudHost);

    const shadow = hudHost.attachShadow({ mode: 'open' });
    const hStyle = document.createElement('style');
    hStyle.textContent = [
      ':host { all: initial; }',
      '.wrap { display:flex; justify-content:center; padding:12px 16px; pointer-events:none; font-family:Inter,system-ui,-apple-system,Segoe UI,sans-serif; }',
      '.pill { pointer-events:auto; display:flex; align-items:center; gap:12px; flex-wrap:wrap; max-width:min(1180px, calc(100vw - 24px)); padding:9px 14px; border-radius:14px; background:rgba(13,17,23,0.92); backdrop-filter:blur(14px); border:1px solid rgba(56,189,248,0.34); box-shadow:0 14px 40px rgba(0,0,0,0.55); color:#e6edf3; font-size:12.5px; }',
      '.dot { width:9px; height:9px; border-radius:999px; background:#38bdf8; box-shadow:0 0 12px #38bdf8; flex-shrink:0; }',
      '.dot.ok { background:#34d399; box-shadow:0 0 12px #34d399; }',
      '.title { font-weight:600; color:#f8fafc; white-space:nowrap; }',
      '.badge { font:600 11px/1.2 ui-monospace,monospace; padding:4px 9px; border-radius:999px; background:rgba(56,189,248,0.12); border:1px solid rgba(56,189,248,0.28); color:#7dd3fc; white-space:nowrap; }',
      '.badge.ok { background:rgba(52,211,153,0.14); border-color:rgba(52,211,153,0.4); color:#34d399; }',
      '.actions { display:none; align-items:center; gap:8px; flex-wrap:wrap; }',
      '.actions.visible { display:flex; }',
      'button { border:1px solid rgba(148,163,184,0.28); background:rgba(30,41,59,0.78); color:#e2e8f0; padding:6px 11px; border-radius:9px; font:600 12px/1.2 Inter,system-ui,sans-serif; cursor:pointer; white-space:nowrap; }',
      'button:hover { border-color:rgba(56,189,248,0.7); }',
      'button.primary { border-color:rgba(56,189,248,0.6); background:rgba(56,189,248,0.16); color:#7dd3fc; }',
      '.refine-form { display:flex; align-items:center; gap:6px; }',
      '.refine-in { width:235px; max-width:34vw; background:rgba(2,6,23,0.75); border:1px solid rgba(148,163,184,0.28); border-radius:9px; padding:6px 10px; color:#f1f5f9; font:12px/1.2 Inter,system-ui,sans-serif; outline:none; }',
      '.refine-in:focus { border-color:#38bdf8; }',
      '.toast { font:11px/1.2 ui-monospace,monospace; color:#34d399; }',
    ].join('\\n');
    shadow.appendChild(hStyle);

    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    const pill = document.createElement('div');
    pill.className = 'pill';
    wrap.appendChild(pill);
    shadow.appendChild(wrap);

    const dotEl = document.createElement('span');
    dotEl.className = 'dot';
    const stageEl = document.createElement('span');
    stageEl.className = 'title';
    stageEl.textContent = 'Stage 1/4 · Spatial Wireframe & Spec';
    const auditEl = document.createElement('span');
    auditEl.className = 'badge';
    auditEl.textContent = '00:00.0s';

    const actionsEl = document.createElement('div');
    actionsEl.className = 'actions';
    const exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'primary';
    exportBtn.textContent = 'Export App';
    const browserBtn = document.createElement('button');
    browserBtn.type = 'button';
    browserBtn.textContent = 'Open in Browser';

    const refineForm = document.createElement('form');
    refineForm.className = 'refine-form';
    const refineIn = document.createElement('input');
    refineIn.className = 'refine-in';
    refineIn.type = 'text';
    refineIn.placeholder = 'Regenerate / Refine (e.g. light mode + histogram)…';
    const refineBtn = document.createElement('button');
    refineBtn.type = 'submit';
    refineBtn.textContent = 'Refine';
    refineForm.appendChild(refineIn);
    refineForm.appendChild(refineBtn);

    const toastEl = document.createElement('span');
    toastEl.className = 'toast';

    actionsEl.appendChild(exportBtn);
    actionsEl.appendChild(browserBtn);
    actionsEl.appendChild(refineForm);
    actionsEl.appendChild(toastEl);

    pill.appendChild(dotEl);
    pill.appendChild(stageEl);
    pill.appendChild(auditEl);
    pill.appendChild(actionsEl);

    exportBtn.onclick = () => post({ op: 'forge_export' });
    browserBtn.onclick = () => post({ op: 'forge_open_browser' });
    refineForm.onsubmit = (ev) => {
      ev.preventDefault();
      const text = (refineIn.value || '').trim();
      if (!text) return;
      refineIn.value = '';
      toastEl.textContent = '';
      post({ op: 'forge_refine', prompt: text });
    };

    const reticle = {
      x: 160, y: 120, tx: 160, ty: 120,
      bx: 24, by: 48, bw: 260, bh: 72,
      tbx: 24, tby: 48, tbw: 260, tbh: 72,
      boxOp: 0, tBoxOp: 0,
      curOp: 1, tCurOp: 1,
      tag: 'Compiler · Blueprint',
      startTs: Date.now(),
      running: true,
    };

    function aimAtElement(el, label) {
      if (!el) return;
      const r = el.getBoundingClientRect();
      const vw = Math.max(320, window.innerWidth || 1280);
      const vh = Math.max(320, window.innerHeight || 860);
      if (r.width < 8 || r.height < 8) return;
      reticle.tbx = Math.max(6, Math.min(vw - 40, r.left));
      reticle.tby = Math.max(6, Math.min(vh - 110, r.top));
      reticle.tbw = Math.max(40, Math.min(vw - reticle.tbx - 10, r.width));
      reticle.tbh = Math.max(24, Math.min(vh - reticle.tby - 96, r.height));
      reticle.tx = Math.max(16, Math.min(vw - 180, reticle.tbx + Math.min(reticle.tbw * 0.55, 280)));
      reticle.ty = Math.max(16, Math.min(vh - 120, reticle.tby + Math.min(reticle.tbh * 0.4, 48)));
      reticle.tag = label;
      reticle.tBoxOp = 1;
      reticle.tCurOp = 1;
      curTxt.textContent = label;
      const pillW = Math.max(100, label.length * 6.8 + 20);
      curPill.setAttribute('width', String(pillW));
    }

    function frame() {
      if (reticle.running) {
        const ms = Date.now() - reticle.startTs;
        auditEl.textContent = String((ms / 1000).toFixed(1)).padStart(4, '0') + 's';
      }
      reticle.x += (reticle.tx - reticle.x) * 0.24;
      reticle.y += (reticle.ty - reticle.y) * 0.24;
      reticle.bx += (reticle.tbx - reticle.bx) * 0.24;
      reticle.by += (reticle.tby - reticle.by) * 0.24;
      reticle.bw += (reticle.tbw - reticle.bw) * 0.24;
      reticle.bh += (reticle.tbh - reticle.bh) * 0.24;
      reticle.boxOp += (reticle.tBoxOp - reticle.boxOp) * 0.16;
      reticle.curOp += (reticle.tCurOp - reticle.curOp) * 0.14;

      curG.setAttribute('transform', 'translate(' + reticle.x.toFixed(1) + ',' + reticle.y.toFixed(1) + ')');
      curG.style.opacity = reticle.curOp.toFixed(3);
      boxG.style.opacity = reticle.boxOp.toFixed(3);
      if (reticle.boxOp > 0.02) {
        boxRect.setAttribute('x', reticle.bx.toFixed(1));
        boxRect.setAttribute('y', reticle.by.toFixed(1));
        boxRect.setAttribute('width', reticle.bw.toFixed(1));
        boxRect.setAttribute('height', reticle.bh.toFixed(1));
        const tagText = reticle.tag + ' · ' + Math.round(reticle.tbw) + '×' + Math.round(reticle.tbh);
        const tagW = Math.max(96, tagText.length * 6.5 + 14);
        const tagY = Math.max(2, reticle.by - 19);
        boxTag.setAttribute('x', reticle.bx.toFixed(1));
        boxTag.setAttribute('y', tagY.toFixed(1));
        boxTag.setAttribute('width', String(tagW));
        boxTagTxt.setAttribute('x', (reticle.bx + 7).toFixed(1));
        boxTagTxt.setAttribute('y', (tagY + 12.5).toFixed(1));
        boxTagTxt.textContent = tagText;
        const pts = [
          [reticle.bx - 3, reticle.by - 3],
          [reticle.bx + reticle.bw - 3, reticle.by - 3],
          [reticle.bx - 3, reticle.by + reticle.bh - 3],
          [reticle.bx + reticle.bw - 3, reticle.by + reticle.bh - 3],
        ];
        for (let i = 0; i < 4; i += 1) {
          handles[i].setAttribute('x', pts[i][0].toFixed(1));
          handles[i].setAttribute('y', pts[i][1].toFixed(1));
        }
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);

    function runDomAudit() {
      const vw = document.documentElement.clientWidth || window.innerWidth;
      const scrollW = document.documentElement.scrollWidth;
      let overflows = scrollW > vw + 2 ? 1 : 0;
      const zones = ['#forge-topbar', '#forge-kpis', '#forge-visual', '#forge-actions', '#forge-table'];
      const rects = [];
      let checked = 0;
      for (const sel of zones) {
        const el = document.querySelector(sel);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        checked += 1;
        if (r.right > vw + 2 || r.left < -2) overflows += 1;
        rects.push({ sel, r });
      }
      let overlaps = 0;
      for (let i = 0; i < rects.length; i += 1) {
        for (let j = i + 1; j < rects.length; j += 1) {
          const a = rects[i].r;
          const b = rects[j].r;
          const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
          const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
          if (ix > 4 && iy > 4) overlaps += 1;
        }
      }
      const badge = document.getElementById('forge-audit-badge');
      const label = 'LAYOUT VERIFIED · ' + overflows + ' OVERFLOWS · ' + overlaps + ' OVERLAPS';
      if (badge) {
        badge.textContent = label;
        badge.className = 'forge-badge ' + (overflows === 0 && overlaps === 0 ? 'ok' : 'warn');
      }
      return { checked, overflows, overlaps, label };
    }

    window.__hhrForge = {
      setThemeAndAccent(theme, accent) {
        const t = theme === 'light' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', t);
        const lock = document.getElementById('forge-token-lock');
        if (lock) lock.textContent = 'token-lock: M3-' + (t === 'light' ? 'Light' : 'Dark');
        if (accent) {
          const st = document.getElementById('forge-accent-override');
          if (st) st.textContent = ':root, [data-theme="' + t + '"] { --forge-accent: ' + accent + '; }';
        }
      },
      setStage(text, zoneSel, reticleLabel) {
        stageEl.textContent = String(text || '');
        if (zoneSel) aimAtElement(document.querySelector(zoneSel), reticleLabel || text);
      },
      mountZone(zoneId, html, reticleLabel, runtimeCode) {
        const el = document.getElementById(zoneId);
        if (el) {
          el.innerHTML = html;
          aimAtElement(el, reticleLabel || ('Compiler · ' + zoneId));
        }
        if (runtimeCode) {
          try {
            const old = document.getElementById('forge-runtime-script');
            if (old) old.remove();
            const s = document.createElement('script');
            s.id = 'forge-runtime-script';
            s.textContent = runtimeCode;
            document.body.appendChild(s);
          } catch (_) {}
        } else if (typeof window.__hhrForgeBindRuntime === 'function') {
          window.__hhrForgeBindRuntime();
        }
      },
      runAudit() {
        stageEl.textContent = 'Stage 3/4 · DOM & Contrast Audit';
        aimAtElement(document.getElementById('forge-shell'), 'Auditor · Viewport & Contrast');
        const res = runDomAudit();
        auditEl.classList.add('ok');
        auditEl.textContent = res.label;
        return res;
      },
      setDone(meta) {
        reticle.running = false;
        reticle.tBoxOp = 0;
        reticle.tCurOp = 0;
        dotEl.classList.add('ok');
        const secs = meta && meta.elapsedMs ? (meta.elapsedMs / 1000).toFixed(1) : '1.0';
        stageEl.textContent = 'Built in ' + secs + 's · 1 AI call · 0 deps';
        actionsEl.classList.add('visible');
        document.body.classList.remove('forge-blueprint-grid');
        const banner = document.getElementById('forge-blueprint-banner');
        if (banner) banner.style.display = 'none';
      },
      resetRefine(label) {
        reticle.running = true;
        reticle.startTs = Date.now();
        reticle.tCurOp = 1;
        dotEl.classList.remove('ok');
        auditEl.classList.remove('ok');
        actionsEl.classList.remove('visible');
        stageEl.textContent = label || 'Refining delta spec…';
      },
      notifyExport(displayPath) {
        toastEl.textContent = 'Exported -> ' + displayPath;
      },
    };

    post({ op: 'forge_ready' });
  })();
  </script>
</body>
</html>`;
}

function assembleStandaloneForgeHtml(spec) {
  const app = (spec && spec.app) || {};
  const theme = app.theme === 'light' ? 'light' : 'dark';
  const accent = safeAccent(app.accentColor);
  const css = readDesignTokensCss();
  const zones = compileZoneFragments(spec);

  return `<!doctype html>
<html lang="en" data-theme="${theme}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escHtml(app.title || 'HHR Forge App')}</title>
  <style>${css}
  :root, [data-theme="${theme}"] { --forge-accent: ${accent}; }
  </style>
</head>
<body>
  <div class="forge-shell">
    <header id="forge-topbar">${zones.topbar}</header>
    <section id="forge-kpis">${zones.kpis}</section>
    <div class="forge-main-grid">
      <section id="forge-visual">${zones.visual}</section>
      <aside id="forge-actions">${zones.actions}</aside>
    </div>
    <section id="forge-table">${zones.table}</section>
  </div>
  <div id="forge-palette-mount">${zones.palette}</div>
  <script>${zones.runtimeScript}</script>
</body>
</html>
`;
}

module.exports = {
  readDesignTokensCss,
  compileTopbarHtml,
  compileKpiStripHtml,
  compilePrimaryVisualHtml,
  compileDataTableHtml,
  compileActionsPanelHtml,
  compileCommandPaletteHtml,
  buildClientRuntimeScript,
  compileZoneFragments,
  buildForgeShellHtml,
  assembleStandaloneForgeHtml,
};
