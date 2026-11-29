#include "trade_views.hpp"

namespace hhr_trade {

void append_trade_views(std::string& out) {
  out += R"TRD(<div class="app-shell">
  <!-- TOP BAR -->
  <header class="topbar">
    <div class="top-left">
      <button type="button" class="brand-btn" id="btn-open-hub" title="Open Main Navigation Hub">
        <span class="brand-mark">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><polyline points="3 17 9 11 13 15 21 7"/><polyline points="16 7 21 7 21 12"/></svg>
        </span>
        <span>hhr --trade</span>
      </button>
      <span class="live-pill"><span class="live-dot"></span>AUTONOMOUS AI TERMINAL • LIVE</span>
    </div>

    <div class="top-center">
      <div class="search-box" id="open-search-box" role="button" tabindex="0">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#6C757D" stroke-width="2.2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input type="text" readonly value="" placeholder="Search token, CA, or pair...">
        <span class="kbd">⌘K</span>
      </div>
      <div class="status-pill tabular" id="top-token-status">
        <strong>$FOMO_CAT</strong> <span>$0.01428</span> <span class="pos">(+142.8%)</span> • Vol: <strong>$4.2M</strong> • MCAP: <strong>$1.42M</strong> • Bonding Curve: <span class="warn-txt">82%</span>
      </div>
    </div>

    <div class="top-right">
      <button type="button" class="wallet-btn tabular" id="btn-open-wallet" title="Deposit SOL / Export Keypair">
        <span id="top-wallet-text">Wallet: ... (0.000 SOL · Deposit)</span>
      </button>
      <span class="rpc-pill tabular" id="top-rpc-pill">Solana Mainnet • Syncing…</span>
      <button type="button" class="auth-pill" id="btn-toggle-exec-mode" title="Toggle Paper Sim vs Live On-Chain Mainnet Execution">PAPER SIM • Zero-Prompt ON</button>
    </div>
  </header>

  <!-- SUB-NAVIGATION -->
  <nav class="subnav" aria-label="Terminal Views">
    <div class="subtabs" id="subtab-bar">
      <button type="button" class="subtab active" data-view="trade">Trade (Chart)</button>
      <button type="button" class="subtab" data-view="hub">Main Hub</button>
      <button type="button" class="subtab" data-view="agent">AI Agent Controls</button>
      <button type="button" class="subtab" data-view="radar">FOMO Radar</button>
      <button type="button" class="subtab" data-view="pumpfun">pump.fun Popular</button>
      <button type="button" class="subtab" data-view="orderbook">Order Book</button>
      <button type="button" class="subtab" data-view="portfolio">Portfolio &amp; Wallet</button>
      <button type="button" class="subtab" data-view="logs">CLI Terminal Logs</button>
    </div>
    <div class="subnav-meta tabular">
      <span id="chart-source-badge" class="kbd">LIVE SOLANA FEED</span>
      <span id="mint-safety-badge" class="sig-pill">Checking Mint Safety…</span>
      <span class="pos" id="agent-top-state">HHR-TRADER v1.4 ACTIVE</span>
    </div>
  </nav>

  <!-- WORKSPACE -->
  <main class="workspace">
    <!-- TAB 1: MASSIVE TRADE CHART + SIDEBAR -->
    <section class="view-pane active" id="view-trade">
      <div class="trade-layout">
        <div class="chart-column" id="chart-column">
          <div class="chart-toolbar">
            <div class="pair-ohlc tabular" id="chart-pair-bar">
              <strong id="chart-pair-name">$FOMO_CAT / SOL</strong>
              <span class="kbd" id="chart-tf-badge">5m</span>
              <span>O <span class="pos" id="ohlc-o">0.00000</span></span>
              <span>H <span class="pos" id="ohlc-h">0.00000</span></span>
              <span>L <span class="neg" id="ohlc-l">0.00000</span></span>
              <span>C <span class="pos" id="ohlc-c">0.00000</span></span>
              <span>EMA9 <span style="color:#4C6EF5;font-weight:700;" id="ohlc-ema9">0.00000</span></span>
              <span>EMA21 <span style="color:#FF922B;font-weight:700;" id="ohlc-ema21">0.00000</span></span>
            </div>
            <div class="tf-group" id="tf-buttons">
              <button type="button" class="tf-btn" data-tf="1m">1m</button>
              <button type="button" class="tf-btn active" data-tf="5m">5m</button>
              <button type="button" class="tf-btn" data-tf="15m">15m</button>
              <button type="button" class="tf-btn" data-tf="1h">1h</button>
              <button type="button" class="tf-btn" data-tf="4h">4h</button>
            </div>
            <div class="tool-group">
              <button type="button" class="tf-btn active" id="btn-indicators">Indicators</button>
              <button type="button" class="tf-btn" id="btn-deposit-quick">+ Deposit SOL</button>
              <button type="button" class="fs-pill" id="btn-fullscreen">Full Screen [ON]</button>
            </div>
          </div>

          <div class="chart-body">
            <aside class="draw-rail" aria-label="Chart Drawing Tools">
              <button type="button" class="rail-btn active" title="Crosshair">+</button>
              <button type="button" class="rail-btn" title="Trendline">/</button>
              <button type="button" class="rail-btn" title="Fib Retracement">≡</button>
              <button type="button" class="rail-btn" title="Brush">✎</button>
              <button type="button" class="rail-btn" title="Text Callout">T</button>
              <button type="button" class="rail-btn" title="Measure Ruler">⊞</button>
              <button type="button" class="rail-btn" title="Zoom">⊕</button>
              <button type="button" class="rail-btn" title="Magnet">∩</button>
            </aside>
            <div class="canvas-stage" id="canvas-stage">
              <canvas id="trade-canvas"></canvas>

              <!-- FLOATING AI AGENT HUB OVERLAY -->
              <div class="agent-float" id="floating-agent-hub">
                <div class="agent-head">
                  <div class="agent-title">🤖 AI AGENT: HHR-TRADER v1.4</div>
                  <span class="agent-status" id="agent-status-badge">STATUS: AUTONOMOUS (ZERO-PROMPT ACTIVE)</span>
                </div>
                <div class="agent-thought" id="agent-live-text">
                  Connecting to Solana Mainnet, DexScreener &amp; Pump.fun velocity streams… Zero-prompt execution armed.
                </div>
                <div class="agent-metrics tabular" id="agent-metrics-line">
                  <span id="agent-pnl-lbl">Paper Equity: <strong>15.00 SOL</strong></span> •
                  <span id="agent-win-lbl">Win: <strong>0.0%</strong></span> •
                  <span id="agent-trades-lbl">Trades: <strong>0</strong></span> •
                  <span style="color:#4C6EF5;font-weight:700;" id="agent-strat-lbl">Velocity Breakout</span>
                </div>
                <div class="agent-controls">
                  <button type="button" class="mini-btn" id="btn-pause-agent">Pause Agent</button>
                  <button type="button" class="mini-btn" id="btn-adjust-strategy">Switch Strategy</button>
                  <button type="button" class="mini-btn" id="btn-max-trade">Max: 1.5 SOL</button>
                  <button type="button" class="mini-btn on" id="btn-zero-prompt">Zero-Prompt [ON]</button>
                </div>
              </div>
            </div>
          </div>

          <!-- BOTTOM ACTION BAR -->
          <div class="trade-actionbar">
            <div class="sol-presets" id="sol-presets">
              <button type="button" class="sol-btn" data-sol="0.1">0.1</button>
              <button type="button" class="sol-btn" data-sol="0.5">0.5</button>
              <button type="button" class="sol-btn active" data-sol="1">1</button>
              <button type="button" class="sol-btn" data-sol="2">2</button>
              <button type="button" class="sol-btn" data-sol="5">5</button>
              <button type="button" class="sol-btn" data-sol="Max">Max</button>
            </div>
            <div class="exec-params">
              <button type="button" class="param-pill tabular" id="btn-slippage">Slippage: 2.0%</button>
              <button type="button" class="param-pill tabular" id="btn-priority">Priority: Ultra-High</button>
            </div>
            <div class="order-cta-group">
              <button type="button" class="btn-buy" id="btn-exec-buy">BUY (SOL)</button>
              <button type="button" class="btn-sell" id="btn-exec-sell">SELL (TOKEN)</button>
            </div>
          </div>
        </div>

        <!-- RIGHT SIDEBAR -->
        <aside class="sidebar-column" id="right-sidebar">
          <div class="side-block">
            <h2 class="side-title"><span>🔥 FOMO RADAR (Live Solana Velocity)</span><span class="kbd" id="radar-count-badge">LIVE</span></h2>
            <div class="radar-list" id="sidebar-radar-list"></div>
          </div>
          <div class="side-block" style="border-bottom:0;">
            <h2 class="side-title"><span>🚀 PUMP.FUN POPULAR (Graduating Soon)</span><span class="kbd" id="pump-count-badge">CURVE</span></h2>
            <div class="pump-list" id="sidebar-pump-list"></div>
          </div>
        </aside>
      </div>
    </section>

    <!-- HUB & SECONDARY TABS -->
    <section class="view-pane" id="view-hub">
      <div class="alt-page">
        <div class="alt-card" style="display:flex;justify-content:space-between;align-items:center;">
          <div>
            <h2 style="margin:0;font-size:18px;">Main Menu / AI Terminal Hub</h2>
            <div style="color:var(--muted);font-size:12px;">Live Solana Mainnet • Non-Custodial Ed25519 Wallet • Zero-Prompt Autonomous Engine</div>
          </div>
          <button type="button" class="hub-btn" data-jump-view="trade">Enter Chart Terminal →</button>
        </div>
        <div class="hub-grid">
          <article class="hub-card featured">
            <div style="font:700 10.5px var(--mono);color:var(--indigo);">TERMINAL &amp; CHARTING</div>
            <h3 style="margin:0;font-size:15px;">TRADING TERMINAL</h3>
            <p style="margin:0;color:var(--text-2);font-size:12px;">Live GeckoTerminal OHLCV candlesticks, EMA9/EMA21, safety audits, and 1-click SOL execution.</p>
            <button type="button" class="hub-btn" data-jump-view="trade">Enter Trading Terminal →</button>
          </article>
          <article class="hub-card">
            <div style="font:700 10.5px var(--mono);color:#7950F2;">QUANTITATIVE STRATEGIES &amp; BACKTESTER</div>
            <h3 style="margin:0;font-size:15px;">AI TRADING AGENT</h3>
            <p style="margin:0;color:var(--text-2);font-size:12px;">4 asymmetric capture strategies with breakeven ratchet, tiered TP1/TP2, trailing moonbags &amp; real-candle backtests.</p>
            <button type="button" class="hub-btn" data-jump-view="agent">Launch AI Agent Hub →</button>
          </article>
          <article class="hub-card">
            <div style="font:700 10.5px var(--mono);color:var(--orange);">FOMO RADAR &amp; SPIKES</div>
            <h3 style="margin:0;font-size:15px;">FOMO RADAR</h3>
            <p style="margin:0;color:var(--text-2);font-size:12px;">Live DexScreener velocity scanner ranking 5m buy flow, turnover rate, and safety score.</p>
            <button type="button" class="hub-btn" data-jump-view="radar">View FOMO Radar →</button>
          </article>
          <article class="hub-card">
            <div style="font:700 10.5px var(--mono);color:var(--emerald);">PUMP.FUN POPULAR</div>
            <h3 style="margin:0;font-size:15px;">PUMP.FUN GRADUATION</h3>
            <p style="margin:0;color:var(--text-2);font-size:12px;">Live bonding curves approaching Raydium/PumpSwap migration with PumpPortal local signing.</p>
            <button type="button" class="hub-btn" data-jump-view="pumpfun">Explore pump.fun Tokens →</button>
          </article>
          <article class="hub-card">
            <div style="font:700 10.5px var(--mono);color:var(--emerald);">DEPOSIT WALLET &amp; PORTFOLIO</div>
            <h3 style="margin:0;font-size:15px;">WALLET &amp; PERFORMANCE</h3>
            <p style="margin:0;color:var(--text-2);font-size:12px;">Local Ed25519 Solana deposit address, scannable QR, live RPC balances &amp; position tracking.</p>
            <button type="button" class="hub-btn" data-jump-view="portfolio">Manage Wallet &amp; Portfolio →</button>
          </article>
          <article class="hub-card">
            <div style="font:700 10.5px var(--mono);color:var(--text-2);">EXECUTION TELEMETRY</div>
            <h3 style="margin:0;font-size:15px;">CLI &amp; TX TERMINAL LOGS</h3>
            <p style="margin:0;color:var(--text-2);font-size:12px;">Real-time RPC status, safety check outputs, paper &amp; Solscan tx signatures.</p>
            <button type="button" class="hub-btn" data-jump-view="logs">Open CLI Logs →</button>
          </article>
        </div>
      </div>
    </section>

    <section class="view-pane" id="view-agent"><div class="alt-page" id="pane-agent-body"></div></section>
    <section class="view-pane" id="view-radar"><div class="alt-page" id="pane-radar-body"></div></section>
    <section class="view-pane" id="view-pumpfun"><div class="alt-page" id="pane-pumpfun-body"></div></section>
    <section class="view-pane" id="view-orderbook"><div class="alt-page" id="pane-orderbook-body"></div></section>
    <section class="view-pane" id="view-portfolio"><div class="alt-page" id="pane-portfolio-body"></div></section>
    <section class="view-pane" id="view-logs"><div class="alt-page" id="pane-logs-body"></div></section>
  </main>

  <footer class="ticker-bar">
    <span class="ticker-tag">AI AGENT FEED</span>
    <div class="ticker-track-wrap">
      <div class="ticker-track tabular" id="bottom-marquee-track">
        HHR-TRADER v1.4 connecting to Solana Mainnet, DexScreener &amp; Pump.fun streams… &nbsp;|&nbsp; Non-custodial local Ed25519 signer ready &nbsp;|&nbsp; Zero-Prompt execution active.
      </div>
    </div>
  </footer>

  <div class="exec-toast" id="exec-toast"></div>
</div>

<!-- CMD+K SEARCH MODAL (LIVE DEXSCREENER + CA LOOKUP) -->
<div class="modal-backdrop" id="cmdk-backdrop">
  <div class="modal-card">
    <div class="modal-head">
      <span class="kbd">⌘K</span>
      <input type="text" id="cmdk-input" placeholder="Search token symbol OR paste Solana Mint CA…">
      <button type="button" class="mini-btn" id="cmdk-close">Esc</button>
    </div>
    <div class="modal-list" id="cmdk-results"></div>
  </div>
</div>

<!-- WALLET DEPOSIT & SETTINGS MODAL -->
<div class="modal-backdrop" id="wallet-backdrop">
  <div class="modal-card" style="width:min(620px, calc(100vw - 32px));">
    <div class="modal-head" style="justify-content:space-between;">
      <strong>Solana Non-Custodial Trading Wallet (~/.hhr/trade-wallet.json)</strong>
      <button type="button" class="mini-btn" id="wallet-close">Esc</button>
    </div>
    <div class="wallet-modal-body">
      <div>
        <div class="qr-frame" id="wallet-qr-box">Loading QR…</div>
        <div style="font:600 10px var(--mono);color:var(--muted);text-align:center;margin-top:6px;">Scan to Deposit SOL</div>
      </div>
      <div>
        <div style="font:600 11px var(--font);color:var(--muted);">Solana Mainnet Deposit Address:</div>
        <div class="addr-box" id="wallet-full-addr">Loading…</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
          <button type="button" class="mini-btn on" id="btn-copy-addr">Copy Address</button>
          <button type="button" class="mini-btn" id="btn-refresh-bal">Refresh SOL Balance</button>
          <button type="button" class="mini-btn" id="btn-reveal-secret">Reveal Private Key</button>
        </div>
        <div class="addr-box tabular" id="wallet-bal-summary">On-Chain: 0.0000 SOL • Paper Sim: 15.0000 SOL</div>
        <div class="addr-box" id="wallet-secret-box" style="display:none;background:#FFF5F5;border-color:#FFC9C9;color:#C92A2A;"></div>
        <div style="margin-top:8px;">
          <label style="font:600 11px var(--font);color:var(--muted);">Execution Mode:</label>
          <div style="display:flex;gap:6px;margin-top:4px;">
            <button type="button" class="mini-btn" id="mode-btn-paper">Paper Sim (Live Quotes)</button>
            <button type="button" class="mini-btn" id="mode-btn-live">Live Mainnet (Zero-Prompt)</button>
          </div>
        </div>
        <div style="margin-top:8px;">
          <label style="font:600 11px var(--font);color:var(--muted);">Custom Solana RPC URL (Helius / QuickNode / Mainnet):</label>
          <div style="display:flex;gap:6px;margin-top:4px;">
            <input type="text" id="rpc-url-input" style="flex:1;padding:5px 8px;border:1px solid var(--border-strong);border-radius:6px;font:11px var(--mono);" placeholder="https://api.mainnet-beta.solana.com">
            <button type="button" class="mini-btn on" id="btn-save-rpc">Save RPC</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</div>
)TRD";
}

} // namespace hhr_trade
