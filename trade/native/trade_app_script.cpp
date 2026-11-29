#include "trade_app_script.hpp"

namespace hhr_trade {

void append_trade_app_script(std::string& out) {
  out += R"TRD(<script>
(() => {
  const { fmtUsd, buildSyntheticCurveFromToken, computeEma, drawTradeChart } = window.__hhrTradeChart;
  const post = (payload) => {
    try {
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.hhrBridge) {
        window.webkit.messageHandlers.hhrBridge.postMessage(JSON.stringify(payload));
      }
    } catch (_) {}
  };

  function fmtCompactUsd(n) {
    const v = Number(n || 0);
    if (v >= 1e6) return '$' + (v / 1e6).toFixed(2) + 'M';
    if (v >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(v);
  }

  const state = {
    activeView: 'trade',
    activeMint: '',
    activeSymbol: '$FOMO_CAT',
    activeToken: { symbol: '$FOMO_CAT', priceUsd: 0.01428, change5m: 142.8, change1h: 142.8, vol5mUsd: 412000, vol24hUsd: 4200000, marketCapUsd: 1420000, bondingCurvePct: 82 },
    activeCandles: [],
    activeMarkers: [
      { index: 26, side: 'buy', label: 'AI Trade: Autonomous Buy 1.5 SOL @ $0.0094' },
      { index: 44, side: 'buy', label: 'AI Trade: Auto-Scaled Buy 2.0 SOL @ $0.0121' },
      { index: 58, side: 'sell', kind: 'profit', label: 'AI Profit Take: +34% at $0.0142' },
    ],
    liveOhlcv: false,
    timeframe: '5m',
    showIndicators: true,
    fullScreen: true,
    agentPaused: false,
    selectedSol: 1,
    hoverX: -1,
    hoverY: -1,
    publicKey: 'Initializing…',
    shortAddress: '...',
    qrSvg: '',
    config: {
      rpcUrl: 'https://api.mainnet-beta.solana.com',
      strategyId: 'fomo_velocity_breakout',
      executionMode: 'paper',
      zeroPrompt: true,
      maxTradeSol: 1.5,
      slippagePct: 2.0,
      priorityFeeSol: 0.0005,
    },
    strategies: [],
    wallet: {
      onChainSol: 0,
      onChainUsd: 0,
      paperSol: 15,
      paperEquitySol: 15,
      realizedPnlSol: 0,
      winRate: 0,
      totalTrades: 0,
      totalDisplayUsd: 0,
      rpcPingMs: 0,
      positions: [],
      history: [],
      onChainTokens: [],
    },
    radar: [],
    pumpfun: [],
    allTokens: [],
    backtests: [],
    safety: null,
    scored: null,
    cliLogs: ['[boot] HHR-TRADER v1.4 connecting to Solana Mainnet RPC + DexScreener + Pump.fun…'],
  };

  state.activeCandles = buildSyntheticCurveFromToken(state.activeToken, 64);

  let toastTimer = null;
  function showToast(text, isErr = false) {
    const el = document.getElementById('exec-toast');
    if (!el) return;
    el.textContent = text;
    el.className = 'exec-toast show' + (isErr ? ' err' : '');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 3800);
  }

  function syncTopAndAgent() {
    const t = state.activeToken;
    const pill = document.getElementById('top-token-status');
    if (pill && t) {
      const chg = Number(t.change5m || 0);
      const cls = chg >= 0 ? 'pos' : 'neg';
      pill.innerHTML = '<strong>' + t.symbol + '</strong> <span>' + fmtUsd(t.priceUsd) + '</span> <span class="' + cls + '">(' + (chg >= 0 ? '+' : '') + chg.toFixed(1) + '%)</span> • 5m Vol: <strong>' + fmtCompactUsd(t.vol5mUsd) + '</strong> • MCAP: <strong>' + fmtCompactUsd(t.marketCapUsd) + '</strong> • Curve: <span class="warn-txt">' + (t.bondingCurvePct || 100) + '%</span>';
    }

    const pairLbl = document.getElementById('chart-pair-name');
    if (pairLbl && t) pairLbl.textContent = t.symbol + ' / USD';
    const tfBadge = document.getElementById('chart-tf-badge');
    if (tfBadge) tfBadge.textContent = state.timeframe;

    const srcBadge = document.getElementById('chart-source-badge');
    if (srcBadge) srcBadge.textContent = state.liveOhlcv ? 'LIVE POOL OHLCV' : 'LIVE FEED DELTAS';

    const safetyBadge = document.getElementById('mint-safety-badge');
    if (safetyBadge && state.safety) {
      safetyBadge.textContent = (state.safety.flags && state.safety.flags[0]) || 'Audited';
      safetyBadge.className = 'sig-pill' + (state.safety.safeScore >= 75 ? '' : ' hot');
    }

    const candles = state.activeCandles;
    const last = candles[candles.length - 1];
    if (last) {
      const ema9 = computeEma(candles, 9);
      const ema21 = computeEma(candles, 21);
      const set = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
      set('ohlc-o', fmtUsd(last.o));
      set('ohlc-h', fmtUsd(last.h));
      set('ohlc-l', fmtUsd(last.l));
      set('ohlc-c', fmtUsd(last.c));
      set('ohlc-ema9', fmtUsd(ema9[ema9.length - 1] || last.c));
      set('ohlc-ema21', fmtUsd(ema21[ema21.length - 1] || last.c));
    }

    const wBtn = document.getElementById('top-wallet-text');
    if (wBtn) {
      const solStr = state.config.executionMode === 'live'
        ? state.wallet.onChainSol.toFixed(3) + ' SOL'
        : state.wallet.paperSol.toFixed(2) + ' SIM SOL';
      wBtn.textContent = 'Wallet: ' + state.shortAddress + ' (' + solStr + ' · Deposit)';
    }
    const rpcEl = document.getElementById('top-rpc-pill');
    if (rpcEl) {
      rpcEl.textContent = 'Solana Mainnet • ' + (state.wallet.rpcPingMs ? state.wallet.rpcPingMs + 'ms' : 'Ready');
    }
    const modeBtn = document.getElementById('btn-toggle-exec-mode');
    if (modeBtn) {
      const isLive = state.config.executionMode === 'live';
      modeBtn.textContent = (isLive ? 'LIVE MAINNET' : 'PAPER SIM') + ' • ' + (state.config.zeroPrompt ? 'Zero-Prompt ON' : 'Confirm');
      modeBtn.classList.toggle('live-mode', isLive);
    }

    // Floating Agent metrics
    const pnlEl = document.getElementById('agent-pnl-lbl');
    if (pnlEl) {
      const lbl = state.config.executionMode === 'live'
        ? 'On-Chain: <strong>' + state.wallet.onChainSol.toFixed(3) + ' SOL</strong>'
        : 'Paper Equity: <strong>' + state.wallet.paperEquitySol.toFixed(2) + ' SOL</strong>';
      pnlEl.innerHTML = lbl;
    }
    const winEl = document.getElementById('agent-win-lbl');
    if (winEl) winEl.innerHTML = 'Win: <strong>' + state.wallet.winRate.toFixed(1) + '%</strong>';
    const trEl = document.getElementById('agent-trades-lbl');
    if (trEl) trEl.innerHTML = 'Trades: <strong>' + state.wallet.totalTrades + '</strong>';
    const stEl = document.getElementById('agent-strat-lbl');
    if (stEl) {
      const curStrat = (state.strategies || []).find((s) => s.id === state.config.strategyId);
      stEl.textContent = curStrat ? curStrat.shortName : state.config.strategyId;
    }

    const maxBtn = document.getElementById('btn-max-trade');
    if (maxBtn) maxBtn.textContent = 'Max: ' + Number(state.config.maxTradeSol || 1.5).toFixed(1) + ' SOL';
    const zpBtn = document.getElementById('btn-zero-prompt');
    if (zpBtn) {
      zpBtn.textContent = 'Zero-Prompt [' + (state.config.zeroPrompt ? 'ON' : 'OFF') + ']';
      zpBtn.classList.toggle('on', Boolean(state.config.zeroPrompt));
    }
    const slipBtn = document.getElementById('btn-slippage');
    if (slipBtn) slipBtn.textContent = 'Slippage: ' + Number(state.config.slippagePct || 2).toFixed(1) + '%';

    // Wallet modal fields
    const fullAddr = document.getElementById('wallet-full-addr');
    if (fullAddr) fullAddr.textContent = state.publicKey;
    const qrBox = document.getElementById('wallet-qr-box');
    if (qrBox && state.qrSvg) qrBox.innerHTML = state.qrSvg;
    const balSum = document.getElementById('wallet-bal-summary');
    if (balSum) {
      balSum.textContent = 'On-Chain: ' + state.wallet.onChainSol.toFixed(4) + ' SOL ($' + state.wallet.onChainUsd.toFixed(2) + ') • Paper Sim: ' + state.wallet.paperSol.toFixed(3) + ' SOL';
    }
    const mPaper = document.getElementById('mode-btn-paper');
    const mLive = document.getElementById('mode-btn-live');
    if (mPaper) mPaper.classList.toggle('on', state.config.executionMode !== 'live');
    if (mLive) mLive.classList.toggle('on', state.config.executionMode === 'live');
  }

  function renderSidebar() {
    const radarEl = document.getElementById('sidebar-radar-list');
    if (radarEl) {
      radarEl.innerHTML = (state.radar || []).slice(0, 4).map((r) => {
        const cls = state.activeMint === r.mint ? 'radar-row selected' : 'radar-row';
        const sig = (r.eval && r.eval.signal) || 'SCAN';
        const score = (r.eval && r.eval.score) || 50;
        const sigCls = sig === 'AI BUY SIGNAL' ? 'sig-pill' : (score >= 60 ? 'sig-pill hot' : 'sig-pill blue');
        const chg = Number(r.change5m || 0);
        return '<div class="' + cls + '" data-select-mint="' + r.mint + '">'
          + '<div class="radar-top"><span class="tok-id"><span class="tok-avatar" style="background:' + (r.color || '#4C6EF5') + ';">' + r.symbol.slice(1, 3) + '</span>' + r.symbol + '</span><span class="' + sigCls + '">' + score + ' · ' + sig + '</span></div>'
          + '<div class="radar-sub tabular"><span class="' + (chg >= 0 ? 'pos' : 'neg') + '">' + (chg >= 0 ? '+' : '') + chg.toFixed(1) + '% 5m</span><span>Vol5m ' + fmtCompactUsd(r.vol5mUsd) + ' · ' + (r.buys5m || 0) + 'B/' + (r.sells5m || 0) + 'S</span></div>'
          + '</div>';
      }).join('');
    }

    const pumpEl = document.getElementById('sidebar-pump-list');
    if (pumpEl) {
      pumpEl.innerHTML = (state.pumpfun || []).slice(0, 4).map((p) => {
        const cls = state.activeMint === p.mint ? 'pump-row selected' : 'pump-row';
        const curve = Number(p.bondingCurvePct || 80);
        const badge = curve >= 90 ? 'Raydium Migration Soon' : (p.complete ? 'Migrated Pool' : 'Bonding Curve Active');
        return '<div class="' + cls + '" data-select-mint="' + p.mint + '">'
          + '<div class="pump-top"><span class="tok-id"><span class="tok-avatar" style="background:' + (p.color || '#FF922B') + ';">' + p.symbol.slice(1, 3) + '</span>' + p.symbol + '</span><span class="tabular" style="font-weight:700;color:#4C6EF5;">' + curve + '% Curve</span></div>'
          + '<div class="curve-bar-bg"><div class="curve-bar-fill' + (curve >= 88 ? ' hot' : '') + '" style="width:' + Math.min(100, curve) + '%"></div></div>'
          + '<div class="pump-foot"><span>' + badge + ' · ' + fmtCompactUsd(p.marketCapUsd) + '</span><button type="button" class="quick-buy-btn" data-quick-mint="' + p.mint + '">Buy</button></div>'
          + '</div>';
      }).join('');
    }

    document.querySelectorAll('[data-select-mint]').forEach((el) => {
      el.addEventListener('click', (ev) => {
        if (ev.target && ev.target.hasAttribute('data-quick-mint')) return;
        const mint = el.getAttribute('data-select-mint');
        post({ op: 'trade_select_token', mint, timeframe: state.timeframe });
      });
    });
    document.querySelectorAll('[data-quick-mint]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const mint = btn.getAttribute('data-quick-mint');
        const sol = state.selectedSol === 'Max' ? state.config.maxTradeSol : Number(state.selectedSol);
        post({ op: 'trade_order', side: 'buy', sol, mint });
      });
    });
  }

  function renderSecondaryTabs() {
    const agentBody = document.getElementById('pane-agent-body');
    if (agentBody) {
      const stratCards = (state.strategies || []).map((st) => {
        const active = st.id === state.config.strategyId;
        return '<div class="hub-card' + (active ? ' featured' : '') + '">'
          + '<div style="display:flex;justify-content:space-between;"><strong>' + st.name + '</strong><span class="sig-pill">' + st.riskLabel + '</span></div>'
          + '<div style="font-size:11.5px;color:var(--text-2);">' + st.description + '</div>'
          + '<button type="button" class="hub-btn" data-pick-strat="' + st.id + '">' + (active ? 'Active Strategy ✓' : 'Activate Strategy') + '</button>'
          + '</div>';
      }).join('');

      const btRows = (state.backtests || []).map((b) => '<tr><td><strong>' + b.name + '</strong></td><td class="tabular">' + b.trades + '</td><td class="tabular">' + b.winRate + '%</td><td class="tabular ' + (b.netSol >= 0 ? 'pos' : 'neg') + '">' + (b.netSol >= 0 ? '+' : '') + b.netSol + ' SOL (' + b.roiPct + '%)</td><td class="tabular">' + b.maxDrawdownPct + '%</td><td class="tabular"><strong>' + b.bestTradeMult + 'x</strong></td></tr>').join('');

      agentBody.innerHTML = '<div class="alt-card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;"><h2 style="margin:0;">Quantitative Solana &amp; Pump.fun Strategies</h2><button type="button" class="hub-btn" id="btn-ask-ai-thesis">Ask HHR AI Quant Thesis</button></div><div id="ai-thesis-output" class="addr-box" style="display:none;white-space:pre-wrap;margin-bottom:12px;"></div><div class="hub-grid">' + stratCards + '</div></div>'
        + '<div class="alt-card"><h3 style="margin:0 0 8px;">Real OHLCV Pool Backtest Comparison (' + state.activeSymbol + ' · ' + state.timeframe + ' candles)</h3>'
        + (btRows ? '<table class="data-tbl"><thead><tr><th>Strategy</th><th>Trades</th><th>Win Rate</th><th>Simulated Net SOL</th><th>Max Drawdown</th><th>Peak Mult</th></tr></thead><tbody>' + btRows + '</tbody></table>' : '<div style="color:var(--muted);">Select any graduated DEX pool with GeckoTerminal OHLCV history to benchmark all 4 strategies on real candles.</div>')
        + '</div>';

      document.getElementById('btn-ask-ai-thesis')?.addEventListener('click', (ev) => {
        ev.currentTarget.textContent = 'Analyzing with HHR AI…';
        const out = document.getElementById('ai-thesis-output');
        if (out) { out.style.display = 'block'; out.textContent = 'Querying active HHR model for live microstructure thesis…'; }
        post({ op: 'trade_ask_ai_thesis' });
      });

      agentBody.querySelectorAll('[data-pick-strat]').forEach((btn) => {
        btn.addEventListener('click', () => {
          post({ op: 'trade_update_config', patch: { strategyId: btn.getAttribute('data-pick-strat') } });
        });
      });
    }

    const radarBody = document.getElementById('pane-radar-body');
    if (radarBody) {
      radarBody.innerHTML = '<div class="alt-card"><h2 style="margin:0 0 10px;">FOMO Radar — Live Solana Momentum Scanner</h2><table class="data-tbl"><thead><tr><th>Token</th><th>Price USD</th><th>5m %</th><th>5m Volume</th><th>5m Buys/Sells</th><th>AI Score</th><th>Reason</th><th>Action</th></tr></thead><tbody>'
        + (state.radar || []).map((r) => '<tr><td><strong>' + r.symbol + '</strong></td><td class="tabular">' + fmtUsd(r.priceUsd) + '</td><td class="tabular ' + (r.change5m >= 0 ? 'pos' : 'neg') + '">' + r.change5m.toFixed(1) + '%</td><td class="tabular">' + fmtCompactUsd(r.vol5mUsd) + '</td><td class="tabular">' + r.buys5m + ' / ' + r.sells5m + '</td><td class="tabular"><strong>' + ((r.eval && r.eval.score) || 0) + '/100</strong></td><td>' + ((r.eval && r.eval.summary) || '') + '</td><td><button type="button" class="hub-btn" data-open-mint="' + r.mint + '">Chart</button></td></tr>').join('')
        + '</tbody></table></div>';
    }

    const pumpBody = document.getElementById('pane-pumpfun-body');
    if (pumpBody) {
      pumpBody.innerHTML = '<div class="alt-card"><h2 style="margin:0 0 10px;">pump.fun Graduating Coins</h2><table class="data-tbl"><thead><tr><th>Token</th><th>Mint CA</th><th>Curve %</th><th>MCAP</th><th>Price USD</th><th>Action</th></tr></thead><tbody>'
        + (state.pumpfun || []).map((p) => '<tr><td><strong>' + p.symbol + '</strong></td><td class="tabular" style="font-family:var(--mono);font-size:10.5px;">' + p.mint + '</td><td class="tabular">' + p.bondingCurvePct + '%</td><td class="tabular">' + fmtCompactUsd(p.marketCapUsd) + '</td><td class="tabular">' + fmtUsd(p.priceUsd) + '</td><td><button type="button" class="quick-buy-btn" data-open-mint="' + p.mint + '">Open</button></td></tr>').join('')
        + '</tbody></table></div>';
    }

    const obBody = document.getElementById('pane-orderbook-body');
    if (obBody && state.activeToken) {
      const px = Number(state.activeToken.priceUsd || 0.001);
      const depthRows = Array.from({ length: 8 }, (_, i) => {
        const ask = px * (1 + (8 - i) * 0.008);
        const bid = px * (1 - (i + 1) * 0.008);
        const sz = (1.1 + i * 0.65).toFixed(2);
        return '<tr><td class="neg tabular">' + fmtUsd(ask) + '</td><td class="tabular">' + sz + ' SOL</td><td class="pos tabular">' + fmtUsd(bid) + '</td><td class="tabular">' + (Number(sz) * 1.1).toFixed(2) + ' SOL</td></tr>';
      }).join('');
      const fillRows = (state.wallet.history || []).map((h) => '<tr><td>' + h.at.slice(11, 19) + '</td><td><strong>' + h.symbol + '</strong></td><td class="' + (h.side === 'buy' ? 'pos' : 'neg') + '">' + h.side.toUpperCase() + '</td><td class="tabular">' + h.solAmount + ' SOL</td><td class="tabular">' + fmtUsd(h.fillPriceUsd) + '</td><td class="tabular">' + h.txSignature.slice(0, 18) + '…</td></tr>').join('');
      obBody.innerHTML = '<div class="alt-card"><h2 style="margin:0 0 10px;">Liquidity Ladder (' + state.activeSymbol + ') &amp; Recent Fills</h2><table class="data-tbl"><thead><tr><th>Ask</th><th>Size</th><th>Bid</th><th>Size</th></tr></thead><tbody>' + depthRows + '</tbody></table></div>'
        + '<div class="alt-card"><h3 style="margin:0 0 8px;">Execution History</h3><table class="data-tbl"><thead><tr><th>Time</th><th>Token</th><th>Side</th><th>SOL</th><th>Fill Price</th><th>Tx / Paper ID</th></tr></thead><tbody>' + (fillRows || '<tr><td colspan="6">No trades executed in this session yet.</td></tr>') + '</tbody></table></div>';
    }

    const portBody = document.getElementById('pane-portfolio-body');
    if (portBody) {
      const posRows = (state.wallet.positions || []).map((p) => '<tr><td><strong>' + p.symbol + '</strong></td><td class="tabular">' + p.qty.toFixed(1) + '</td><td class="tabular">' + fmtUsd(p.entryPriceUsd) + '</td><td class="tabular">' + fmtUsd(p.curPriceUsd) + '</td><td class="tabular">' + p.valueSol + ' SOL ($' + p.valueUsd + ')</td><td class="tabular ' + (p.pnlPct >= 0 ? 'pos' : 'neg') + '">' + (p.pnlPct >= 0 ? '+' : '') + p.pnlPct + '%</td><td><button type="button" class="mini-btn" data-sell-mint="' + p.mint + '">Sell 100%</button></td></tr>').join('');
      const splRows = (state.wallet.onChainTokens || []).map((t) => '<tr><td style="font-family:var(--mono);font-size:10.5px;">' + t.mint + '</td><td class="tabular">' + t.uiAmount + '</td></tr>').join('');
      portBody.innerHTML = '<div class="alt-card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;"><h2 style="margin:0;">Wallet &amp; Open Positions</h2><div style="display:flex;gap:8px;"><button type="button" class="mini-btn" id="pane-reset-paper">Reset Paper Stack</button><button type="button" class="hub-btn" id="pane-open-deposit">Deposit SOL / Keys</button></div></div>'
        + '<div class="addr-box tabular">Address: ' + state.publicKey + ' · On-Chain: ' + state.wallet.onChainSol.toFixed(4) + ' SOL ($' + state.wallet.onChainUsd.toFixed(2) + ') · Paper Sim Balance: ' + state.wallet.paperSol.toFixed(3) + ' SOL · Realized PnL: ' + (state.wallet.realizedPnlSol >= 0 ? '+' : '') + state.wallet.realizedPnlSol.toFixed(4) + ' SOL</div>'
        + '<table class="data-tbl"><thead><tr><th>Token</th><th>Qty</th><th>Entry</th><th>Current</th><th>Value</th><th>Unrealized</th><th>Action</th></tr></thead><tbody>' + (posRows || '<tr><td colspan="7">No open positions yet — BUY on chart or wait for AI Agent signal.</td></tr>') + '</tbody></table></div>'
        + (splRows ? '<div class="alt-card"><h3 style="margin:0 0 8px;">On-Chain SPL Holdings</h3><table class="data-tbl"><thead><tr><th>Mint</th><th>Balance</th></tr></thead><tbody>' + splRows + '</tbody></table></div>' : '');

      document.getElementById('pane-reset-paper')?.addEventListener('click', () => post({ op: 'trade_reset_paper' }));
      document.getElementById('pane-open-deposit')?.addEventListener('click', openWalletModal);
      portBody.querySelectorAll('[data-sell-mint]').forEach((btn) => {
        btn.addEventListener('click', () => post({ op: 'trade_order', side: 'sell', sellFrac: 1, mint: btn.getAttribute('data-sell-mint') }));
      });
    }

    const logBody = document.getElementById('pane-logs-body');
    if (logBody) {
      logBody.innerHTML = '<div class="alt-card"><h2 style="margin:0 0 10px;">CLI &amp; Execution Telemetry Logs</h2><div class="cli-log-box">' + state.cliLogs.map((l) => '<div>' + l + '</div>').join('') + '</div></div>';
    }

    document.querySelectorAll('[data-open-mint]').forEach((btn) => {
      btn.addEventListener('click', () => {
        post({ op: 'trade_select_token', mint: btn.getAttribute('data-open-mint'), timeframe: state.timeframe });
        switchView('trade');
      });
    });
  }

  function switchView(viewId) {
    state.activeView = viewId;
    document.querySelectorAll('.subtab').forEach((b) => b.classList.toggle('active', b.getAttribute('data-view') === viewId));
    document.querySelectorAll('.view-pane').forEach((p) => p.classList.toggle('active', p.id === 'view-' + viewId));
    if (viewId === 'trade') requestAnimationFrame(() => drawTradeChart(state));
    else renderSecondaryTabs();
  }

  function openWalletModal() {
    const bd = document.getElementById('wallet-backdrop');
    const rpcIn = document.getElementById('rpc-url-input');
    if (rpcIn) rpcIn.value = state.config.rpcUrl || '';
    if (bd) bd.classList.add('open');
    syncTopAndAgent();
  }

  function closeWalletModal() {
    document.getElementById('wallet-backdrop')?.classList.remove('open');
  }

  // UI Event Bindings
  document.getElementById('subtab-bar')?.addEventListener('click', (ev) => {
    const btn = ev.target && ev.target.closest ? ev.target.closest('.subtab') : null;
    if (btn) switchView(btn.getAttribute('data-view'));
  });
  document.getElementById('btn-open-hub')?.addEventListener('click', () => switchView(state.activeView === 'hub' ? 'trade' : 'hub'));
  document.querySelectorAll('[data-jump-view]').forEach((b) => b.addEventListener('click', () => switchView(b.getAttribute('data-jump-view'))));

  document.getElementById('btn-open-wallet')?.addEventListener('click', openWalletModal);
  document.getElementById('btn-deposit-quick')?.addEventListener('click', openWalletModal);
  document.getElementById('wallet-close')?.addEventListener('click', closeWalletModal);
  document.getElementById('wallet-backdrop')?.addEventListener('click', (ev) => { if (ev.target.id === 'wallet-backdrop') closeWalletModal(); });

  document.getElementById('btn-copy-addr')?.addEventListener('click', (ev) => {
    if (navigator.clipboard && state.publicKey) navigator.clipboard.writeText(state.publicKey).catch(() => {});
    ev.currentTarget.textContent = 'Copied ✓';
    setTimeout(() => { const b = document.getElementById('btn-copy-addr'); if (b) b.textContent = 'Copy Address'; }, 1500);
  });
  document.getElementById('btn-refresh-bal')?.addEventListener('click', () => post({ op: 'trade_refresh_wallet' }));
  document.getElementById('btn-reveal-secret')?.addEventListener('click', () => post({ op: 'trade_reveal_secret' }));
  document.getElementById('mode-btn-paper')?.addEventListener('click', () => post({ op: 'trade_update_config', patch: { executionMode: 'paper' } }));
  document.getElementById('mode-btn-live')?.addEventListener('click', () => post({ op: 'trade_update_config', patch: { executionMode: 'live' } }));
  document.getElementById('btn-toggle-exec-mode')?.addEventListener('click', () => {
    const next = state.config.executionMode === 'live' ? 'paper' : 'live';
    post({ op: 'trade_update_config', patch: { executionMode: next } });
  });
  document.getElementById('btn-save-rpc')?.addEventListener('click', () => {
    const val = (document.getElementById('rpc-url-input')?.value || '').trim();
    if (val) post({ op: 'trade_update_config', patch: { rpcUrl: val } });
  });

  document.getElementById('tf-buttons')?.addEventListener('click', (ev) => {
    const btn = ev.target && ev.target.closest ? ev.target.closest('[data-tf]') : null;
    if (!btn) return;
    state.timeframe = btn.getAttribute('data-tf');
    document.querySelectorAll('#tf-buttons .tf-btn').forEach((b) => b.classList.toggle('active', b === btn));
    post({ op: 'trade_set_timeframe', timeframe: state.timeframe });
  });
  document.getElementById('btn-indicators')?.addEventListener('click', (ev) => {
    state.showIndicators = !state.showIndicators;
    ev.currentTarget.classList.toggle('active', state.showIndicators);
    drawTradeChart(state);
  });
  document.getElementById('btn-fullscreen')?.addEventListener('click', (ev) => {
    state.fullScreen = !state.fullScreen;
    const sb = document.getElementById('right-sidebar');
    if (sb) sb.style.display = state.fullScreen ? 'flex' : 'none';
    ev.currentTarget.textContent = 'Full Screen [' + (state.fullScreen ? 'ON' : 'EXPANDED') + ']';
    requestAnimationFrame(() => drawTradeChart(state));
  });

  document.getElementById('btn-pause-agent')?.addEventListener('click', (ev) => {
    state.agentPaused = !state.agentPaused;
    ev.currentTarget.textContent = state.agentPaused ? 'Resume Agent' : 'Pause Agent';
    const b = document.getElementById('agent-status-badge');
    if (b) {
      b.textContent = state.agentPaused ? 'STATUS: PAUSED' : 'STATUS: AUTONOMOUS (ZERO-PROMPT ACTIVE)';
      b.classList.toggle('paused', state.agentPaused);
    }
    post({ op: 'trade_toggle_pause', paused: state.agentPaused });
  });
  document.getElementById('btn-adjust-strategy')?.addEventListener('click', () => {
    const list = state.strategies || [];
    if (!list.length) return;
    const idx = list.findIndex((s) => s.id === state.config.strategyId);
    const next = list[(idx + 1) % list.length];
    post({ op: 'trade_update_config', patch: { strategyId: next.id } });
  });
  document.getElementById('btn-max-trade')?.addEventListener('click', () => {
    const caps = [0.5, 1.0, 1.5, 2.0, 5.0];
    const next = caps[(caps.indexOf(state.config.maxTradeSol) + 1) % caps.length];
    post({ op: 'trade_update_config', patch: { maxTradeSol: next } });
  });
  document.getElementById('btn-zero-prompt')?.addEventListener('click', () => {
    post({ op: 'trade_update_config', patch: { zeroPrompt: !state.config.zeroPrompt } });
  });

  document.querySelectorAll('#sol-presets .sol-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#sol-presets .sol-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const v = btn.getAttribute('data-sol');
      state.selectedSol = v === 'Max' ? 'Max' : Number(v);
    });
  });
  document.getElementById('btn-slippage')?.addEventListener('click', () => {
    const vals = [1.5, 2.0, 3.5, 5.0, 10.0];
    const next = vals[(vals.indexOf(state.config.slippagePct) + 1) % vals.length];
    post({ op: 'trade_update_config', patch: { slippagePct: next } });
  });
  document.getElementById('btn-exec-buy')?.addEventListener('click', () => {
    const sol = state.selectedSol === 'Max' ? state.config.maxTradeSol : Number(state.selectedSol);
    post({ op: 'trade_order', side: 'buy', sol, mint: state.activeMint, symbol: state.activeSymbol });
  });
  document.getElementById('btn-exec-sell')?.addEventListener('click', () => {
    post({ op: 'trade_order', side: 'sell', sellFrac: 1, mint: state.activeMint, symbol: state.activeSymbol });
  });

  const canvas = document.getElementById('trade-canvas');
  canvas?.addEventListener('mousemove', (ev) => {
    const r = canvas.getBoundingClientRect();
    state.hoverX = ev.clientX - r.left;
    state.hoverY = ev.clientY - r.top;
    drawTradeChart(state);
  });
  canvas?.addEventListener('mouseleave', () => { state.hoverX = -1; state.hoverY = -1; drawTradeChart(state); });

  // Cmd+K Live Search Modal
  const cmdkBd = document.getElementById('cmdk-backdrop');
  const cmdkIn = document.getElementById('cmdk-input');
  const cmdkList = document.getElementById('cmdk-results');
  function renderCmdkList(list) {
    if (!cmdkList) return;
    cmdkList.innerHTML = (list || []).map((t) => '<button type="button" class="modal-item" data-cmdk-mint="' + t.mint + '"><span><strong>' + t.symbol + '</strong> · ' + t.name + ' (' + fmtCompactUsd(t.vol24hUsd) + ' vol)</span><span class="kbd">' + fmtUsd(t.priceUsd) + '</span></button>').join('');
    cmdkList.querySelectorAll('[data-cmdk-mint]').forEach((btn) => {
      btn.addEventListener('click', () => {
        post({ op: 'trade_select_token', mint: btn.getAttribute('data-cmdk-mint'), timeframe: state.timeframe });
        switchView('trade');
        cmdkBd?.classList.remove('open');
      });
    });
  }
  let searchDebounce = null;
  function openCmdk() {
    cmdkBd?.classList.add('open');
    renderCmdkList(state.radar);
    if (cmdkIn) { cmdkIn.value = ''; cmdkIn.focus(); }
  }
  document.getElementById('open-search-box')?.addEventListener('click', openCmdk);
  document.getElementById('cmdk-close')?.addEventListener('click', () => cmdkBd?.classList.remove('open'));
  cmdkBd?.addEventListener('click', (ev) => { if (ev.target === cmdkBd) cmdkBd.classList.remove('open'); });
  cmdkIn?.addEventListener('input', () => {
    const q = (cmdkIn.value || '').trim();
    if (!q) { renderCmdkList(state.radar); return; }
    if (searchDebounce) clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => post({ op: 'trade_search', query: q }), 220);
  });
  window.addEventListener('keydown', (ev) => {
    if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'k') { ev.preventDefault(); openCmdk(); }
    else if (ev.key === 'Escape') { cmdkBd?.classList.remove('open'); closeWalletModal(); }
  });

  // Backend Message Receiver
  window.__hhrTradeReceive = (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.op === 'init_state') {
      state.publicKey = msg.publicKey || '';
      state.shortAddress = msg.shortAddress || '';
      state.qrSvg = msg.qrSvg || '';
      state.config = msg.config || state.config;
      state.strategies = msg.strategies || [];
      syncTopAndAgent();
    } else if (msg.op === 'switch_view' && msg.view) {
      switchView(msg.view);
    } else if (msg.op === 'wallet_state') {
      state.publicKey = msg.publicKey || state.publicKey;
      state.shortAddress = msg.shortAddress || state.shortAddress;
      state.config = msg.config || state.config;
      state.wallet = {
        onChainSol: Number(msg.onChainSol || 0),
        onChainUsd: Number(msg.onChainUsd || 0),
        paperSol: Number(msg.paperSol || 0),
        paperEquitySol: Number(msg.paperEquitySol || 0),
        realizedPnlSol: Number(msg.realizedPnlSol || 0),
        winRate: Number(msg.winRate || 0),
        totalTrades: Number(msg.totalTrades || 0),
        rpcPingMs: Number(msg.rpcPingMs || 0),
        positions: msg.positions || [],
        history: msg.history || [],
        onChainTokens: msg.onChainTokens || [],
      };
      syncTopAndAgent();
      if (state.activeView !== 'trade') renderSecondaryTabs();
    } else if (msg.op === 'market_snapshot') {
      state.radar = msg.radar || [];
      state.pumpfun = msg.pumpfun || [];
      state.allTokens = msg.allTokens || [];
      renderSidebar();
      if (state.radar.length) {
        const top = state.radar[0];
        const thought = document.getElementById('agent-live-text');
        if (thought && !state.agentPaused) {
          thought.textContent = 'Live Scan (' + state.radar.length + ' Solana pairs): Top leader ' + top.symbol + ' [' + ((top.eval && top.eval.score) || 0) + '/100] — ' + ((top.eval && top.eval.summary) || 'Monitoring velocity') + '. Zero-prompt execution armed.';
        }
      }
      if (state.activeView !== 'trade') renderSecondaryTabs();
    } else if (msg.op === 'chart_data') {
      state.activeMint = msg.mint;
      state.activeSymbol = msg.symbol;
      state.activeToken = msg.token;
      state.timeframe = msg.timeframe || state.timeframe;
      state.safety = msg.safety;
      state.scored = msg.scored;
      state.backtests = msg.backtests || [];
      state.liveOhlcv = Boolean(msg.liveOhlcv);
      state.activeCandles = (msg.candles && msg.candles.length >= 4)
        ? msg.candles
        : buildSyntheticCurveFromToken(msg.token, 64);
      const btMarkers = state.backtests.find((b) => b.strategyId === state.config.strategyId)?.markers || [];
      state.activeMarkers = btMarkers;
      syncTopAndAgent();
      renderSidebar();
      drawTradeChart(state);
      if (state.activeView === 'agent') renderSecondaryTabs();
    } else if (msg.op === 'live_price_tick' && msg.token) {
      state.activeToken = msg.token;
      if (state.activeCandles.length) {
        const last = state.activeCandles[state.activeCandles.length - 1];
        const px = Number(msg.token.priceUsd || last.c);
        last.c = px;
        if (px > last.h) last.h = px;
        if (px < last.l) last.l = px;
      }
      syncTopAndAgent();
      if (state.activeView === 'trade') drawTradeChart(state);
    } else if (msg.op === 'search_results') {
      renderCmdkList(msg.results || []);
    } else if (msg.op === 'order_result') {
      if (msg.ok) {
        showToast(msg.mode.toUpperCase() + ' ' + msg.side.toUpperCase() + ' ' + msg.solAmount + ' SOL ' + msg.symbol + ' @ ' + fmtUsd(msg.fillPriceUsd));
        if (msg.mint === state.activeMint && state.activeCandles.length) {
          state.activeMarkers.push({
            index: state.activeCandles.length - 1,
            side: msg.side,
            kind: msg.side === 'sell' ? 'profit' : 'entry',
            label: msg.mode.toUpperCase() + ' ' + msg.side.toUpperCase() + ' ' + msg.solAmount + ' SOL',
          });
          drawTradeChart(state);
        }
      } else {
        showToast(msg.error || 'Order failed', true);
      }
    } else if (msg.op === 'cli_log') {
      if (msg.line) {
        state.cliLogs.unshift('[' + new Date().toTimeString().slice(0, 8) + '] ' + msg.line);
        if (state.cliLogs.length > 60) state.cliLogs.pop();
      }
      if (msg.tickerMsg) {
        const tr = document.getElementById('bottom-marquee-track');
        if (tr) tr.textContent = msg.tickerMsg + '   |   ' + tr.textContent.slice(0, 600);
      }
      if (state.activeView === 'logs') renderSecondaryTabs();
    } else if (msg.op === 'secret_key_revealed') {
      const box = document.getElementById('wallet-secret-box');
      if (box) {
        box.style.display = 'block';
        box.textContent = 'Phantom Base58 Private Key (NEVER share): ' + msg.secret58;
      }
    } else if (msg.op === 'ai_thesis_result') {
      const btn = document.getElementById('btn-ask-ai-thesis');
      if (btn) btn.textContent = 'Ask HHR AI Quant Thesis';
      const out = document.getElementById('ai-thesis-output');
      if (out) {
        out.style.display = 'block';
        out.textContent = (msg.symbol || '') + ' Quantitative Thesis:\n' + (msg.text || '');
      }
    }
  };

  window.addEventListener('resize', () => { if (state.activeView === 'trade') drawTradeChart(state); });
  syncTopAndAgent();
  renderSidebar();
  requestAnimationFrame(() => drawTradeChart(state));
  post({ op: 'trade_ready' });
})();
</script>
)TRD";
}

} // namespace hhr_trade
