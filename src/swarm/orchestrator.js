'use strict';

const gateway = require('../gateway');
let settingsModule = null;
try { settingsModule = require('../settings'); } catch (_) { settingsModule = null; }

const { DEFAULT_ZONES, EXTRA_COLORS } = require('./swarm-overlay');

const PHASE1_TIMEOUT_MS = 7000;
const WORKER_TIMEOUT_MS = 21000;
const STREAM_THROTTLE_MS = 95;

function resolveModelConfig(options = {}) {
  let saved = {};
  if (settingsModule && typeof settingsModule.readSettings === 'function') {
    try { saved = settingsModule.readSettings() || {}; } catch (_) {}
  }
  const explicitModel = String(options.model || '').trim();
  const provider = String(options.provider || saved.provider || '').trim() || null;
  let model = explicitModel || String(saved.model || gateway.DEFAULT_MODEL || '').trim() || gateway.DEFAULT_MODEL;
  // Swarm builds rely on low-TTFB parallel streaming; swap slow free reasoning models on kilocode
  // to kilo-auto/free unless the caller passed --model explicitly.
  if (!explicitModel && (!provider || provider === 'kilocode') && /(?:recursive\/flint|reasoner|thinking)/i.test(model)) {
    model = 'kilo-auto/free';
  }
  return { model, provider };
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function inferBrandName(prompt) {
  const words = String(prompt || '').trim().split(/\s+/).filter(Boolean);
  const acronym = words.find((w) => /^[A-Z0-9-]{3,}$/.test(w));
  if (acronym) return acronym.replace(/[^A-Za-z0-9-]/g, '');
  const forIdx = words.findIndex((w) => /^for$/i.test(w));
  if (forIdx >= 0 && words[forIdx + 1]) {
    return words.slice(forIdx + 1, forIdx + 3).join(' ').replace(/[.,!?]+$/, '');
  }
  return 'HHR-AI';
}

function assignAgentMeta(index, totalAgents) {
  if (index < DEFAULT_ZONES.length) {
    const z = DEFAULT_ZONES[index];
    return { id: `A${index + 1}`, badge: z.badge, zoneId: z.id, color: z.color };
  }
  const extraBadges = ['Metrics', 'Benchmarks', 'FAQ', 'Pricing', 'Workflow', 'Security'];
  const badge = extraBadges[(index - DEFAULT_ZONES.length) % extraBadges.length];
  const color = EXTRA_COLORS[(index - DEFAULT_ZONES.length) % EXTRA_COLORS.length];
  const zoneId = totalAgents <= 6 ? DEFAULT_ZONES[index % DEFAULT_ZONES.length].id : 'zone-extra';
  return { id: `A${index + 1}`, badge, zoneId, color };
}

function buildFallbackBlueprint(prompt, agentCount = 6) {
  const brand = inferBrandName(prompt);
  const count = Math.max(1, Math.min(12, Number(agentCount) || 6));
  const tokens = {
    bg: '#0d1117',
    surface: '#161b22',
    surfaceAlt: '#1c2331',
    text: '#e6edf3',
    muted: '#8b949e',
    accent: '#22d3ee',
    accentAlt: '#a78bfa',
    border: 'rgba(148, 163, 184, 0.18)',
  };
  const copy = {
    brand,
    tagline: 'Autonomous multi-agent reasoning & real-time engineering',
    heroTitle: `${brand}: Autonomous Systems at Wire Speed`,
    heroSub: `Built from "${String(prompt || '').trim().slice(0, 96)}" — orchestrated parallel inference, live verification, and deterministic synthesis.`,
    ctaPrimary: 'Launch Workspace',
    ctaSecondary: 'Read Architecture',
  };

  const defaultGoals = [
    `Scoped dark cyber-minimal CSS tokens, layout rhythm, glass surfaces, glow borders, and micro-interactions for ${brand}`,
    `Sticky translucent navbar for ${brand} with minimal SVG emblem, section anchors (#features, #showcase), and primary CTA pill`,
    `Hero section for ${brand} with eyebrow pill, bold gradient headline, subcopy, dual CTAs, and live telemetry/terminal card`,
    `Responsive 3-column bento feature grid highlighting speed, determinism, and parallel orchestration for ${brand}`,
    `Interactive product showcase with live mode tabs (Architect / Swarm / Verify) and metric cards for ${brand}`,
    `Sleek final CTA banner and compact 3-column footer with copyright and status badge for ${brand}`,
  ];

  const tasks = [];
  for (let i = 0; i < count; i += 1) {
    const meta = assignAgentMeta(i, count);
    tasks.push({
      ...meta,
      goal: defaultGoals[i] || `Compact ${meta.badge} band complementing ${brand} design tokens`,
    });
  }

  return { brand, tokens, copy, tasks };
}

function parseJsonLoose(raw) {
  const txt = String(raw || '').trim();
  if (!txt) return null;
  const cleaned = txt.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch (_) {}
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(cleaned.slice(start, end + 1));
    } catch (_) {}
  }
  return null;
}

function normalizeBlueprint(parsed, prompt, agentCount) {
  const fb = buildFallbackBlueprint(prompt, agentCount);
  if (!parsed || typeof parsed !== 'object') return fb;

  const rawTokens = parsed.tokens && typeof parsed.tokens === 'object' ? parsed.tokens : {};
  const tokens = {
    bg: /^#[0-9a-f]{3,8}$/i.test(rawTokens.bg || '') ? rawTokens.bg : fb.tokens.bg,
    surface: /^#[0-9a-f]{3,8}$/i.test(rawTokens.surface || '') ? rawTokens.surface : fb.tokens.surface,
    surfaceAlt: fb.tokens.surfaceAlt,
    text: /^#[0-9a-f]{3,8}$/i.test(rawTokens.text || '') ? rawTokens.text : fb.tokens.text,
    muted: /^#[0-9a-f]{3,8}$/i.test(rawTokens.muted || '') ? rawTokens.muted : fb.tokens.muted,
    accent: /^#[0-9a-f]{3,8}$/i.test(rawTokens.accent || '') ? rawTokens.accent : fb.tokens.accent,
    accentAlt: /^#[0-9a-f]{3,8}$/i.test(rawTokens.accentAlt || '') ? rawTokens.accentAlt : fb.tokens.accentAlt,
    border: fb.tokens.border,
  };

  const rawCopy = parsed.copy && typeof parsed.copy === 'object' ? parsed.copy : {};
  const copy = {
    brand: String(parsed.brand || rawCopy.brand || fb.brand).trim().slice(0, 48),
    tagline: String(rawCopy.tagline || fb.copy.tagline).trim().slice(0, 120),
    heroTitle: String(rawCopy.heroTitle || fb.copy.heroTitle).trim().slice(0, 120),
    heroSub: String(rawCopy.heroSub || fb.copy.heroSub).trim().slice(0, 260),
    ctaPrimary: String(rawCopy.ctaPrimary || fb.copy.ctaPrimary).trim().slice(0, 36),
    ctaSecondary: String(rawCopy.ctaSecondary || fb.copy.ctaSecondary).trim().slice(0, 36),
  };

  const count = Math.max(1, Math.min(12, Number(agentCount) || 6));
  const rawTasks = Array.isArray(parsed.tasks) ? parsed.tasks : [];
  const tasks = [];
  for (let i = 0; i < count; i += 1) {
    const base = fb.tasks[i];
    const candidate = rawTasks[i] && typeof rawTasks[i] === 'object' ? rawTasks[i] : {};
    const validZone = DEFAULT_ZONES.some((z) => z.id === candidate.zoneId) || candidate.zoneId === 'zone-extra';
    tasks.push({
      id: base.id,
      badge: String(candidate.badge || base.badge).trim().slice(0, 16) || base.badge,
      zoneId: validZone ? candidate.zoneId : base.zoneId,
      color: base.color,
      goal: String(candidate.goal || base.goal).trim().slice(0, 220) || base.goal,
    });
  }

  return { brand: copy.brand, tokens, copy, tasks };
}

function withTimeout(promise, ms, onTimeout) {
  let timer = null;
  const timeoutPromise = new Promise((resolve) => {
    timer = setTimeout(() => {
      try { if (typeof onTimeout === 'function') onTimeout(); } catch (_) {}
      resolve({ __timedOut: true });
    }, ms);
  });
  return Promise.race([
    Promise.resolve(promise).finally(() => { if (timer) clearTimeout(timer); }),
    timeoutPromise,
  ]);
}

async function phaseArchitectBlueprint({ prompt, agentCount = 6, model, provider, signal, timeoutMs = PHASE1_TIMEOUT_MS }) {
  const cfg = resolveModelConfig({ model, provider });
  const count = Math.max(1, Math.min(12, Number(agentCount) || 6));
  const ctrl = new AbortController();
  const onParentAbort = () => ctrl.abort();
  if (signal) signal.addEventListener('abort', onParentAbort, { once: true });

  const architectPrompt = [
    `Create a compact UI design blueprint JSON for: "${String(prompt || '').trim()}"`,
    `Output ONLY valid JSON (no markdown fences, no commentary) matching:`,
    `{"brand":"string","tokens":{"bg":"#0d1117","surface":"#161b22","text":"#e6edf3","muted":"#8b949e","accent":"#22d3ee","accentAlt":"#a78bfa"},"copy":{"tagline":"string","heroTitle":"string","heroSub":"string","ctaPrimary":"string","ctaSecondary":"string"},"tasks":[{"zoneId":"zone-theme","badge":"Theme","goal":"concise spec"},...]}`,
    `Include exactly ${count} tasks mapping sequentially across zone-theme, zone-nav, zone-hero, zone-features, zone-showcase, zone-footer (and zone-extra if N>6). Keep goals under 16 words each.`,
  ].join('\n');

  try {
    const res = await withTimeout(
      gateway.ask({
        model: cfg.model,
        provider: cfg.provider,
        thinkingLevel: 'fast',
        signal: ctrl.signal,
        prompt: architectPrompt,
      }),
      timeoutMs,
      () => ctrl.abort(),
    );
    if (!res || res.__timedOut || res.error || !res.text) {
      return { blueprint: buildFallbackBlueprint(prompt, count), usedFallback: true };
    }
    const parsed = parseJsonLoose(res.text);
    return {
      blueprint: normalizeBlueprint(parsed, prompt, count),
      usedFallback: !parsed,
    };
  } catch (_) {
    return { blueprint: buildFallbackBlueprint(prompt, count), usedFallback: true };
  } finally {
    if (signal) signal.removeEventListener('abort', onParentAbort);
  }
}

function sanitizeModelMarkup(raw, zoneId, isFinal = true) {
  let text = String(raw || '').trim();
  if (!text) return '';

  // Strip fenced blocks
  const fenceStart = text.match(/^```(?:html|css|xml|svg)?\s*\r?\n?/i);
  if (fenceStart) text = text.slice(fenceStart[0].length);
  text = text.replace(/\r?\n?```\s*$/g, '').trim();

  if (zoneId === 'zone-theme') {
    text = text.replace(/<\/?style[^>]*>/gi, '').trim();
    if (!isFinal) {
      const opens = (text.match(/\{/g) || []).length;
      const closes = (text.match(/\}/g) || []).length;
      if (opens > closes) text += '\n' + '}'.repeat(opens - closes);
    }
    return text;
  }

  // Drop full-document wrappers if model included them
  text = text
    .replace(/<!doctype[^>]*>/gi, '')
    .replace(/<\/?html[^>]*>/gi, '')
    .replace(/<head\b[\s\S]*?<\/head>/gi, '')
    .replace(/<\/?body[^>]*>/gi, '')
    .trim();

  // If explanatory text appeared before the first HTML/style tag, trim leading prose
  const firstTag = text.indexOf('<');
  if (firstTag > 0 && firstTag < 220) {
    text = text.slice(firstTag).trim();
  }
  return text;
}

function isUsableMarkup(markup, zoneId) {
  const s = String(markup || '').trim();
  if (zoneId === 'zone-theme') {
    return s.length >= 24 && s.includes('{') && s.includes(':');
  }
  return s.length >= 40 && /<[a-z][\s\S]*>/i.test(s);
}

function buildFallbackZoneContent(task, blueprint, prompt) {
  const t = (blueprint && blueprint.tokens) || buildFallbackBlueprint(prompt).tokens;
  const c = (blueprint && blueprint.copy) || buildFallbackBlueprint(prompt).copy;
  const brand = esc(c.brand || 'HHR-AI');
  const zoneId = task && task.zoneId ? task.zoneId : 'zone-hero';

  if (zoneId === 'zone-theme') {
    return `:root {
  --bg: ${t.bg};
  --surface: ${t.surface};
  --text: ${t.text};
  --muted: ${t.muted};
  --accent: ${t.accent};
  --accent-2: ${t.accentAlt};
}
.hhr-container { max-width: 1160px; margin: 0 auto; padding: 0 24px; }
.hhr-pill { display:inline-flex; align-items:center; gap:8px; padding:5px 12px; border-radius:999px; font:600 12px/1 var(--font-mono); border:1px solid rgba(34,211,238,0.28); background:rgba(34,211,238,0.08); color:var(--accent); }
.hhr-btn { display:inline-flex; align-items:center; justify-content:center; padding:11px 20px; border-radius:10px; font-weight:600; font-size:14px; text-decoration:none; transition:transform 140ms ease, box-shadow 140ms ease, border-color 140ms ease; cursor:pointer; }
.hhr-btn-primary { background:linear-gradient(135deg, var(--accent), var(--accent-2)); color:#081018; border:none; box-shadow:0 8px 28px rgba(34,211,238,0.22); }
.hhr-btn-primary:hover { transform:translateY(-1px); box-shadow:0 12px 34px rgba(34,211,238,0.34); }
.hhr-btn-ghost { background:rgba(255,255,255,0.03); color:var(--text); border:1px solid var(--border); }
.hhr-btn-ghost:hover { border-color:var(--accent); }
.hhr-card { background:rgba(22,27,34,0.86); border:1px solid var(--border); border-radius:14px; padding:22px; backdrop-filter:blur(10px); transition:border-color 180ms ease, transform 180ms ease; }
.hhr-card:hover { border-color:rgba(34,211,238,0.45); transform:translateY(-2px); }`;
  }

  if (zoneId === 'zone-nav') {
    return `<nav style="position:sticky;top:0;z-index:20;backdrop-filter:blur(12px);background:rgba(13,17,23,0.82);border-bottom:1px solid var(--border);">
  <div class="hhr-container" style="display:flex;align-items:center;justify-content:space-between;height:64px;gap:20px;">
    <a href="#" style="display:flex;align-items:center;gap:10px;text-decoration:none;color:var(--text);font-weight:700;font-size:16px;letter-spacing:-0.02em;">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none"><rect x="2" y="2" width="20" height="20" rx="6" stroke="${t.accent}" stroke-width="1.8"/><path d="M7 15L10.5 9L13.5 13L17 8" stroke="${t.accentAlt}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
      <span>${brand}</span>
    </a>
    <div style="display:flex;align-items:center;gap:24px;font-size:13.5px;color:var(--muted);">
      <a href="#zone-features" style="color:inherit;text-decoration:none;">Architecture</a>
      <a href="#zone-showcase" style="color:inherit;text-decoration:none;">Swarm Live</a>
      <a href="#zone-footer" style="color:inherit;text-decoration:none;">Deploy</a>
    </div>
    <a href="#zone-showcase" class="hhr-btn hhr-btn-primary" style="padding:8px 15px;font-size:13px;">${esc(c.ctaPrimary)}</a>
  </div>
</nav>`;
  }

  if (zoneId === 'zone-hero') {
    return `<div class="hhr-container" style="padding:72px 24px 56px;display:grid;grid-template-columns:repeat(auto-fit,minmax(310px,1fr));gap:38px;align-items:center;">
  <div>
    <div class="hhr-pill"><span style="width:7px;height:7px;border-radius:99px;background:var(--accent);"></span> HYPER-HORIZON ENGINE v3.3</div>
    <h1 style="margin:18px 0 14px;font-size:clamp(34px,5vw,56px);line-height:1.06;letter-spacing:-0.03em;font-weight:800;background:linear-gradient(125deg,#ffffff 30%,var(--accent) 75%,var(--accent-2));-webkit-background-clip:text;-webkit-text-fill-color:transparent;">${esc(c.heroTitle)}</h1>
    <p style="margin:0 0 26px;font-size:16.5px;line-height:1.6;color:var(--muted);max-width:560px;">${esc(c.heroSub)}</p>
    <div style="display:flex;flex-wrap:wrap;gap:12px;">
      <a href="#zone-showcase" class="hhr-btn hhr-btn-primary">${esc(c.ctaPrimary)}</a>
      <a href="#zone-features" class="hhr-btn hhr-btn-ghost">${esc(c.ctaSecondary)}</a>
    </div>
  </div>
  <div class="hhr-card" style="font-family:var(--font-mono);font-size:12.5px;line-height:1.65;">
    <div style="display:flex;justify-content:space-between;color:var(--muted);margin-bottom:12px;border-bottom:1px solid var(--border);padding-bottom:8px;">
      <span>swarm://live-telemetry</span><span style="color:#34d399;">● ONLINE</span>
    </div>
    <div style="color:var(--accent);">$ hhr --swarm --gui "${esc(String(prompt || '').slice(0, 42))}"</div>
    <div style="color:var(--muted);margin-top:8px;">[architect] tokens synced · 6 DOM zones allocated</div>
    <div style="color:var(--text);">[workers] 6/6 streams locked · 18.4s wall-clock</div>
    <div style="margin-top:14px;display:grid;grid-template-columns:repeat(3,1fr);gap:10px;">
      <div style="padding:10px;border-radius:10px;background:rgba(255,255,255,0.03);"><div style="color:var(--muted);font-size:11px;">Latency</div><div style="font-size:17px;font-weight:700;color:var(--text);">24ms</div></div>
      <div style="padding:10px;border-radius:10px;background:rgba(255,255,255,0.03);"><div style="color:var(--muted);font-size:11px;">Swarm</div><div style="font-size:17px;font-weight:700;color:var(--accent);">6×</div></div>
      <div style="padding:10px;border-radius:10px;background:rgba(255,255,255,0.03);"><div style="color:var(--muted);font-size:11px;">Verified</div><div style="font-size:17px;font-weight:700;color:#34d399;">100%</div></div>
    </div>
  </div>
</div>`;
  }

  if (zoneId === 'zone-features') {
    const items = [
      { title: 'Zero-Conflict Design Tokens', desc: 'Single architect pass emits deterministic palette, radius, and zone ownership before parallel streams fire.' },
      { title: 'Sub-Millisecond DOM Patching', desc: 'Six autonomous workers stream scoped markup over native IPC straight into mounted layout slots.' },
      { title: 'Deterministic Failover Guard', desc: 'Automatic fallback synthesis ensures incomplete workers never stall compilation past the target window.' },
    ];
    return `<div class="hhr-container" style="padding:36px 24px 64px;">
  <div style="margin-bottom:28px;">
    <span class="hhr-pill">CAPABILITIES</span>
    <h2 style="margin:12px 0 6px;font-size:30px;letter-spacing:-0.02em;">Built for multi-agent precision</h2>
    <p style="margin:0;color:var(--muted);font-size:15px;">Parallel generation without layout drift or wasted tokens.</p>
  </div>
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:18px;">
    ${items.map((it, idx) => `<article class="hhr-card">
      <div style="font:600 11.5px/1 var(--font-mono);color:var(--accent);margin-bottom:10px;">0${idx + 1} · MODULE</div>
      <h3 style="margin:0 0 8px;font-size:18px;">${it.title}</h3>
      <p style="margin:0;color:var(--muted);font-size:14px;line-height:1.55;">${it.desc}</p>
    </article>`).join('')}
  </div>
</div>`;
  }

  if (zoneId === 'zone-showcase') {
    return `<div class="hhr-container" style="padding:16px 24px 72px;">
  <div class="hhr-card" style="padding:28px;">
    <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:14px;margin-bottom:20px;">
      <div>
        <div class="hhr-pill">INTERACTIVE PIPELINE</div>
        <h2 style="margin:10px 0 0;font-size:24px;">Inspect live execution stages</h2>
      </div>
      <div id="hhr-showcase-tabs" style="display:flex;gap:8px;">
        <button type="button" data-tab="architect" class="hhr-btn hhr-btn-primary" style="padding:7px 14px;font-size:12.5px;">Architect</button>
        <button type="button" data-tab="swarm" class="hhr-btn hhr-btn-ghost" style="padding:7px 14px;font-size:12.5px;">Swarm</button>
        <button type="button" data-tab="export" class="hhr-btn hhr-btn-ghost" style="padding:7px 14px;font-size:12.5px;">Export</button>
      </div>
    </div>
    <pre id="hhr-showcase-pane" style="margin:0;padding:18px;border-radius:10px;background:#090d14;border:1px solid var(--border);color:#7dd3fc;font:12.5px/1.6 var(--font-mono);overflow-x:auto;">phase=architect · brand="${brand}" · status=synced · zones=6</pre>
  </div>
  <script>
    const tabs = document.querySelectorAll('#hhr-showcase-tabs button');
    const pane = document.getElementById('hhr-showcase-pane');
    const views = {
      architect: 'phase=architect · brand="${brand}" · tokens=#0d1117/#22d3ee · zones=6',
      swarm: 'phase=parallel_workers · concurrency=6 · bridge=WebKitGTK6 · fps=60',
      export: 'phase=export · bundle=standalone/index.html · dependencies=0'
    };
    tabs.forEach((btn) => btn.addEventListener('click', () => {
      tabs.forEach((b) => { b.className = 'hhr-btn hhr-btn-ghost'; b.style.padding='7px 14px'; b.style.fontSize='12.5px'; });
      btn.className = 'hhr-btn hhr-btn-primary';
      btn.style.padding='7px 14px'; btn.style.fontSize='12.5px';
      if (pane) pane.textContent = views[btn.getAttribute('data-tab')] || '';
    }));
  </script>
</div>`;
  }

  return `<div class="hhr-container" style="padding:28px 24px 48px;border-top:1px solid var(--border);display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:14px;color:var(--muted);font-size:13px;">
  <div><strong style="color:var(--text);">${brand}</strong> · ${esc(c.tagline)}</div>
  <div style="font-family:var(--font-mono);font-size:12px;">Synthesized by HHR Swarm · Zero Dependencies</div>
</div>`;
}

function buildWorkerPrompt({ task, blueprint, prompt, refineInstruction = '' }) {
  const { brand, tokens, copy } = blueprint;
  const isTheme = task.zoneId === 'zone-theme';
  const commonTokens = `Design tokens: --bg:${tokens.bg}, --surface:${tokens.surface}, --text:${tokens.text}, --muted:${tokens.muted}, --accent:${tokens.accent}, --accent-2:${tokens.accentAlt}, --border:${tokens.border}. Brand: "${brand}". Tagline: "${copy.tagline}".`;

  if (refineInstruction) {
    return [
      `Refine ONLY the "${task.zoneId}" section for: "${prompt}".`,
      `Refinement instruction: "${refineInstruction}".`,
      commonTokens,
      isTheme
        ? `Return ONLY pure CSS rules (no <style> wrapper, no markdown fences, max 35 lines) styling :root and #swarm-canvas sections cohesively.`
        : `Return ONLY concise self-contained inner HTML for #${task.zoneId} (no <!doctype>, no <html>/<body>, no markdown fences, no external URLs/images, optional inline <style>/<script>, max 45 lines).`,
    ].join('\n');
  }

  if (isTheme) {
    return [
      `Write scoped dark cyber-minimal CSS for site "${brand}" (${prompt}).`,
      `Goal: ${task.goal}.`,
      commonTokens,
      `Define helpful classes (.hhr-container, .hhr-card, .hhr-pill, .hhr-btn, .hhr-btn-primary, .hhr-btn-ghost) plus subtle glow/hover transitions. Return ONLY raw CSS rules (no <style> tags, no markdown code fences, under 35 lines).`,
    ].join('\n');
  }

  return [
    `Build ONLY the HTML fragment for container #${task.zoneId} (${task.badge}) of "${brand}" for prompt: "${prompt}".`,
    `Goal: ${task.goal}.`,
    commonTokens,
    `Hero copy context: "${copy.heroTitle}" / "${copy.ctaPrimary}".`,
    `Rules: responsive inline CSS / var(--accent) tokens, inline SVG icons only (NO external images, fonts, or CDNs), crisp dark cyber-minimal aesthetics on #0d1117. Optional small <script> for micro-interaction. Output ONLY raw HTML fragment (no <!doctype>, no <html>/<body>, no \`\`\`, under 45 lines).`,
  ].join('\n');
}

async function runSingleWorker({ task, blueprint, prompt, model, provider, signal, refineInstruction, timeoutMs, onEvent }) {
  const startedAt = Date.now();
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  if (signal) signal.addEventListener('abort', onAbort, { once: true });

  let rawBuffer = '';
  let lastEmitAt = 0;

  const emitChunk = (force = false) => {
    const now = Date.now();
    if (!force && now - lastEmitAt < STREAM_THROTTLE_MS) return;
    const cleaned = sanitizeModelMarkup(rawBuffer, task.zoneId, false);
    if (!cleaned || cleaned.length < 18) return;
    lastEmitAt = now;
    if (typeof onEvent === 'function') {
      onEvent({
        type: 'chunk',
        agentId: task.id,
        zoneId: task.zoneId,
        badge: task.badge,
        markup: cleaned,
      });
    }
  };

  try {
    const workerPrompt = buildWorkerPrompt({ task, blueprint, prompt, refineInstruction });
    const res = await withTimeout(
      gateway.ask({
        model,
        provider,
        thinkingLevel: 'fast',
        signal: ctrl.signal,
        prompt: workerPrompt,
        onChunk: (delta) => {
          rawBuffer += delta;
          emitChunk(false);
        },
      }),
      timeoutMs,
      () => ctrl.abort(),
    );

    const finalCandidate = sanitizeModelMarkup(
      (res && !res.__timedOut && res.text) ? res.text : rawBuffer,
      task.zoneId,
      true,
    );
    const usable = isUsableMarkup(finalCandidate, task.zoneId);
    const finalMarkup = usable ? finalCandidate : buildFallbackZoneContent(task, blueprint, prompt);
    const fallbackUsed = !usable;

    if (typeof onEvent === 'function') {
      onEvent({
        type: 'zone_done',
        agentId: task.id,
        zoneId: task.zoneId,
        badge: task.badge,
        markup: finalMarkup,
        fallbackUsed,
        durationMs: Date.now() - startedAt,
      });
    }
    return {
      agentId: task.id,
      zoneId: task.zoneId,
      badge: task.badge,
      markup: finalMarkup,
      fallbackUsed,
      durationMs: Date.now() - startedAt,
    };
  } catch (_) {
    const fallbackMarkup = buildFallbackZoneContent(task, blueprint, prompt);
    if (typeof onEvent === 'function') {
      onEvent({
        type: 'zone_done',
        agentId: task.id,
        zoneId: task.zoneId,
        badge: task.badge,
        markup: fallbackMarkup,
        fallbackUsed: true,
        durationMs: Date.now() - startedAt,
      });
    }
    return {
      agentId: task.id,
      zoneId: task.zoneId,
      badge: task.badge,
      markup: fallbackMarkup,
      fallbackUsed: true,
      durationMs: Date.now() - startedAt,
    };
  } finally {
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

async function runSwarmBuild({
  prompt,
  agentCount = 6,
  model,
  provider,
  signal,
  phase1TimeoutMs = PHASE1_TIMEOUT_MS,
  workerTimeoutMs = WORKER_TIMEOUT_MS,
  onEvent,
} = {}) {
  const t0 = Date.now();
  const cfg = resolveModelConfig({ model, provider });
  const count = Math.max(1, Math.min(12, Number(agentCount) || 6));

  if (typeof onEvent === 'function') {
    onEvent({ type: 'phase', phase: 'architect', label: 'Architecting layout blueprint…' });
  }

  const { blueprint, usedFallback: architectFallback } = await phaseArchitectBlueprint({
    prompt,
    agentCount: count,
    model: cfg.model,
    provider: cfg.provider,
    signal,
    timeoutMs: phase1TimeoutMs,
  });

  if (typeof onEvent === 'function') {
    onEvent({ type: 'blueprint', blueprint, architectFallback });
    onEvent({ type: 'phase', phase: 'workers', label: `Streaming ${blueprint.tasks.length} parallel workers` });
  }

  const workerResults = await Promise.all(
    blueprint.tasks.map((task) => runSingleWorker({
      task,
      blueprint,
      prompt,
      model: cfg.model,
      provider: cfg.provider,
      signal,
      timeoutMs: workerTimeoutMs,
      onEvent,
    })),
  );

  const zones = {};
  for (const r of workerResults) {
    if (zones[r.zoneId] && r.zoneId === 'zone-extra') {
      zones[r.zoneId] += '\n' + r.markup;
    } else {
      zones[r.zoneId] = r.markup;
    }
  }

  const elapsedMs = Date.now() - t0;
  if (typeof onEvent === 'function') {
    onEvent({ type: 'complete', blueprint, zones, workerResults, elapsedMs });
  }

  return {
    ok: true,
    prompt,
    blueprint,
    architectFallback,
    zones,
    workerResults,
    elapsedMs,
  };
}

function selectRefineTasks(instruction, blueprint) {
  const lower = String(instruction || '').toLowerCase();
  const tasks = (blueprint && Array.isArray(blueprint.tasks) ? blueprint.tasks : []).slice();
  if (!tasks.length) return [];

  const matched = tasks.filter((t) => {
    const k = t.zoneId.replace('zone-', '');
    if (lower.includes(k)) return true;
    if (k === 'theme' && /\b(color|accent|dark|light|theme|font|emerald|blue|purple|cyan|glow|style)\b/.test(lower)) return true;
    if (k === 'nav' && /\b(nav|header|menu|logo|link)\b/.test(lower)) return true;
    if (k === 'hero' && /\b(hero|headline|title|cta|above the fold)\b/.test(lower)) return true;
    if (k === 'features' && /\b(feature|card|bento|grid|benefit)\b/.test(lower)) return true;
    if (k === 'showcase' && /\b(pricing|tab|demo|showcase|benchmark|toggle|table)\b/.test(lower)) return true;
    if (k === 'footer' && /\b(footer|copyright|bottom|sitemap)\b/.test(lower)) return true;
    return false;
  });

  if (matched.length) return matched;
  return tasks.filter((t) => ['zone-theme', 'zone-hero', 'zone-showcase'].includes(t.zoneId)).slice(0, 3);
}

async function runSwarmRefine({
  prompt,
  instruction,
  blueprint,
  zones,
  model,
  provider,
  signal,
  workerTimeoutMs = WORKER_TIMEOUT_MS,
  onEvent,
} = {}) {
  const t0 = Date.now();
  const cfg = resolveModelConfig({ model, provider });
  const chosenTasks = selectRefineTasks(instruction, blueprint);
  if (typeof onEvent === 'function') {
    onEvent({ type: 'refine_start', tasks: chosenTasks, instruction });
  }

  const workerResults = await Promise.all(
    chosenTasks.map((task) => runSingleWorker({
      task,
      blueprint,
      prompt,
      refineInstruction: instruction,
      model: cfg.model,
      provider: cfg.provider,
      signal,
      timeoutMs: workerTimeoutMs,
      onEvent,
    })),
  );

  const nextZones = { ...(zones || {}) };
  for (const r of workerResults) {
    nextZones[r.zoneId] = r.markup;
  }
  const elapsedMs = Date.now() - t0;
  if (typeof onEvent === 'function') {
    onEvent({ type: 'complete', blueprint, zones: nextZones, workerResults, elapsedMs });
  }
  return { ok: true, zones: nextZones, workerResults, elapsedMs };
}

module.exports = {
  buildFallbackBlueprint,
  buildFallbackZoneContent,
  sanitizeModelMarkup,
  isUsableMarkup,
  parseJsonLoose,
  normalizeBlueprint,
  phaseArchitectBlueprint,
  runSwarmBuild,
  runSwarmRefine,
  selectRefineTasks,
};
