#include "trade_styles.hpp"

namespace hhr_trade {

void append_trade_styles(std::string& out) {
  out += R"TRD(<style>
:root {
  --bg: #FFFFFF;
  --panel: #F8F9FA;
  --panel-2: #F1F3F5;
  --border: #E9ECEF;
  --border-strong: #DEE2E6;
  --text: #0F172A;
  --text-2: #495057;
  --muted: #6C757D;
  --indigo: #4C6EF5;
  --indigo-soft: #EDF2FF;
  --indigo-border: #BAC8FF;
  --emerald: #12B886;
  --emerald-soft: #E6FCF5;
  --orange: #FF922B;
  --orange-soft: #FFF4E6;
  --coral: #FA5252;
  --coral-soft: #FFF5F5;
  --font: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}
*, *::before, *::after { box-sizing: border-box; }
html, body {
  margin: 0; padding: 0; width: 100%; height: 100%;
  background: var(--bg); color: var(--text);
  font-family: var(--font); font-size: 12.5px; line-height: 1.4;
  overflow: hidden; -webkit-font-smoothing: antialiased;
}
.tabular { font-variant-numeric: tabular-nums; font-feature-settings: "tnum" 1; }
.app-shell { display: flex; flex-direction: column; width: 100vw; height: 100vh; background: var(--bg); position: relative; }

/* TOP BAR */
.topbar {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 6px 12px; background: var(--bg); border-bottom: 1px solid var(--border);
  flex-shrink: 0; min-height: 46px;
}
.top-left, .top-center, .top-right { display: flex; align-items: center; gap: 7px; min-width: 0; }
.top-center { flex: 1; justify-content: center; gap: 8px; }
.brand-btn {
  display: inline-flex; align-items: center; gap: 6px; border: 0; background: transparent;
  padding: 2px 4px; cursor: pointer; font: 700 13.5px/1 var(--font); color: var(--text); white-space: nowrap;
}
.brand-mark {
  width: 22px; height: 22px; border-radius: 6px; display: grid; place-items: center;
  background: linear-gradient(135deg, var(--indigo), #748FFC); color: #fff;
}
.live-pill {
  display: inline-flex; align-items: center; gap: 5px; padding: 3px 8px; border-radius: 999px;
  background: var(--indigo-soft); border: 1px solid var(--indigo-border);
  color: var(--indigo); font: 700 9.5px/1.2 var(--mono); letter-spacing: 0.03em; white-space: nowrap;
}
.live-dot { width: 6px; height: 6px; border-radius: 999px; background: var(--emerald); box-shadow: 0 0 6px var(--emerald); }
.search-box {
  display: flex; align-items: center; gap: 6px; min-width: 205px; max-width: 255px;
  padding: 5px 9px; border-radius: 8px; background: var(--panel); border: 1px solid var(--border);
  cursor: pointer; transition: border-color 140ms ease;
}
.search-box:hover { border-color: var(--indigo); }
.search-box input {
  border: 0; outline: 0; background: transparent; width: 100%; font: 11.5px var(--font); color: var(--text);
  pointer-events: none;
}
.kbd {
  font: 600 10px/1 var(--mono); padding: 2px 5px; border-radius: 4px;
  background: var(--bg); border: 1px solid var(--border-strong); color: var(--muted); white-space: nowrap;
}
.status-pill {
  display: inline-flex; align-items: center; gap: 5px; padding: 4px 9px; border-radius: 999px;
  background: var(--panel); border: 1px solid var(--border);
  font: 600 10.5px/1.2 var(--mono); color: var(--text-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.status-pill strong { color: var(--text); }
.pos { color: var(--emerald); font-weight: 700; }
.neg { color: var(--coral); font-weight: 700; }
.warn-txt { color: var(--orange); font-weight: 700; }

.wallet-btn {
  display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 8px;
  background: var(--emerald-soft); border: 1px solid rgba(18, 184, 134, 0.34);
  color: #087F5B; font: 700 11px/1.1 var(--mono); cursor: pointer; white-space: nowrap;
}
.wallet-btn:hover { background: #D3F9D8; }
.rpc-pill {
  display: inline-flex; align-items: center; gap: 5px; padding: 4px 8px; border-radius: 8px;
  background: var(--panel); border: 1px solid var(--border); color: var(--text-2);
  font: 600 10px/1.2 var(--mono); white-space: nowrap;
}
.auth-pill {
  display: inline-flex; align-items: center; gap: 5px; padding: 4px 8px; border-radius: 8px;
  background: var(--indigo-soft); border: 1px solid var(--indigo-border); color: var(--indigo);
  font: 700 10px/1.2 var(--mono); cursor: pointer; white-space: nowrap;
}
.auth-pill.live-mode { background: var(--orange-soft); border-color: rgba(255, 146, 43, 0.45); color: #D9480F; }

/* SUB-NAV */
.subnav {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 4px 12px; background: var(--panel); border-bottom: 1px solid var(--border); flex-shrink: 0;
}
.subtabs { display: flex; align-items: center; gap: 4px; overflow-x: auto; }
.subtab {
  border: 0; background: transparent; color: var(--muted); font: 600 11.5px/1.2 var(--font);
  padding: 5px 10px; border-radius: 7px; cursor: pointer; white-space: nowrap;
}
.subtab:hover { background: var(--panel-2); color: var(--text); }
.subtab.active {
  background: var(--bg); color: var(--indigo); border: 1px solid var(--border);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.05);
}
.subnav-meta {
  font: 600 10.5px/1 var(--mono); color: var(--muted); white-space: nowrap;
  display: flex; align-items: center; gap: 8px;
}

/* WORKSPACE */
.workspace { flex: 1; min-height: 0; display: flex; width: 100%; background: var(--bg); position: relative; }
.view-pane { display: none; width: 100%; height: 100%; min-height: 0; }
.view-pane.active { display: flex; }

.trade-layout { display: flex; width: 100%; height: 100%; min-height: 0; }
.chart-column {
  flex: 1 1 77%; min-width: 0; display: flex; flex-direction: column;
  border-right: 1px solid var(--border); background: var(--bg);
}
.sidebar-column {
  flex: 0 0 332px; width: 332px; max-width: 26%; min-width: 265px;
  display: flex; flex-direction: column; background: var(--panel); min-height: 0; overflow-y: auto;
}

/* CHART UPPER TOOLBAR */
.chart-toolbar {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 6px 12px; border-bottom: 1px solid var(--border); background: var(--bg); flex-shrink: 0;
}
.tf-group, .tool-group { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.tf-btn {
  border: 1px solid transparent; background: transparent; color: var(--text-2);
  padding: 4px 8px; border-radius: 6px; font: 600 11px/1.1 var(--mono); cursor: pointer;
}
.tf-btn:hover { background: var(--panel); }
.tf-btn.active { background: var(--indigo-soft); color: var(--indigo); border-color: var(--indigo-border); }
.pair-ohlc {
  display: flex; align-items: center; gap: 7px; font: 500 10.5px/1.2 var(--mono); color: var(--text-2);
  white-space: nowrap; overflow: hidden;
}
.pair-ohlc strong { font-family: var(--font); font-size: 12.5px; color: var(--text); }
.fs-pill {
  padding: 4px 9px; border-radius: 6px; background: var(--indigo-soft); color: var(--indigo);
  border: 1px solid var(--indigo-border); font: 600 10.5px/1.1 var(--mono); cursor: pointer;
}

/* CANVAS + FLOATING AI HUB */
.chart-body { flex: 1; min-height: 0; display: flex; position: relative; background: #FFFFFF; }
.draw-rail {
  width: 36px; flex-shrink: 0; border-right: 1px solid var(--border); background: var(--bg);
  display: flex; flex-direction: column; align-items: center; padding: 8px 0; gap: 5px;
}
.rail-btn {
  width: 25px; height: 25px; border-radius: 6px; border: 1px solid transparent;
  background: transparent; color: var(--muted); display: grid; place-items: center; cursor: pointer;
}
.rail-btn:hover, .rail-btn.active { background: var(--panel); color: var(--indigo); border-color: var(--border); }
.canvas-stage { flex: 1; min-width: 0; min-height: 0; position: relative; background: #FFFFFF; overflow: hidden; }
#trade-canvas { width: 100%; height: 100%; display: block; cursor: crosshair; }

.agent-float {
  position: absolute; top: 10px; left: 10px; width: 374px; max-width: calc(100% - 92px);
  background: rgba(255, 255, 255, 0.90); backdrop-filter: blur(12px);
  border: 1px solid var(--border-strong); border-radius: 11px; padding: 9px 11px;
  box-shadow: 0 10px 28px rgba(15, 23, 42, 0.08); z-index: 6;
}
.agent-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 4px; }
.agent-title { font: 700 11px/1.2 var(--font); color: var(--text); }
.agent-status {
  font: 700 9px/1.2 var(--mono); padding: 2px 7px; border-radius: 999px;
  background: var(--emerald-soft); color: #087F5B; border: 1px solid rgba(18, 184, 134, 0.3);
}
.agent-status.paused { background: var(--orange-soft); color: #D9480F; border-color: rgba(255, 146, 43, 0.35); }
.agent-thought {
  font: 11px/1.38 var(--font); color: var(--text-2); margin: 4px 0 6px;
  padding: 5px 8px; border-radius: 7px; background: var(--panel); border: 1px solid var(--border);
}
.agent-metrics {
  font: 600 10.5px/1.3 var(--mono); color: var(--text); margin-bottom: 7px;
  display: flex; flex-wrap: wrap; gap: 5px;
}
.agent-controls { display: flex; flex-wrap: wrap; gap: 5px; }
.mini-btn {
  border: 1px solid var(--border-strong); background: var(--bg); color: var(--text-2);
  padding: 3px 8px; border-radius: 6px; font: 600 10.5px/1.2 var(--font); cursor: pointer;
}
.mini-btn:hover { border-color: var(--indigo); color: var(--indigo); }
.mini-btn.on { background: var(--indigo-soft); border-color: var(--indigo-border); color: var(--indigo); }

/* TOAST NOTIFICATION */
.exec-toast {
  position: fixed; top: 90px; right: 350px; padding: 8px 13px; border-radius: 9px;
  background: #0F172A; color: #FFFFFF; font: 600 11.5px/1.3 var(--mono);
  box-shadow: 0 12px 30px rgba(15, 23, 42, 0.25); z-index: 90; display: none; max-width: 440px;
}
.exec-toast.show { display: block; }
.exec-toast.err { background: #C92A2A; }

/* BOTTOM CHART ACTION BAR */
.trade-actionbar {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 7px 12px; background: var(--panel); border-top: 1px solid var(--border); flex-shrink: 0; flex-wrap: wrap;
}
.sol-presets { display: flex; align-items: center; gap: 4px; }
.sol-btn {
  border: 1px solid var(--border-strong); background: var(--bg); color: var(--text);
  padding: 5px 9px; border-radius: 6px; font: 600 11px/1 var(--mono); cursor: pointer;
}
.sol-btn.active { background: var(--indigo); color: #fff; border-color: var(--indigo); }
.exec-params { display: flex; align-items: center; gap: 5px; }
.param-pill {
  padding: 5px 8px; border-radius: 6px; background: var(--bg); border: 1px solid var(--border);
  font: 600 10.5px/1 var(--mono); color: var(--text-2); cursor: pointer;
}
.order-cta-group { display: flex; align-items: center; gap: 7px; flex: 1; justify-content: flex-end; min-width: 220px; }
.btn-buy, .btn-sell {
  flex: 1; max-width: 185px; border: 0; border-radius: 8px; padding: 8px 14px;
  font: 700 12px/1.1 var(--font); color: #fff; cursor: pointer;
}
.btn-buy { background: var(--emerald); box-shadow: 0 4px 14px rgba(18, 184, 134, 0.24); }
.btn-sell { background: var(--coral); box-shadow: 0 4px 14px rgba(250, 82, 82, 0.2); }
.btn-buy:hover, .btn-sell:hover { filter: brightness(0.95); }

/* RIGHT SIDEBAR */
.side-block { padding: 9px 11px; border-bottom: 1px solid var(--border); }
.side-title {
  display: flex; align-items: center; justify-content: space-between;
  font: 700 11px/1.2 var(--font); color: var(--text); margin: 0 0 7px;
}
.radar-list, .pump-list { display: flex; flex-direction: column; gap: 6px; }
.radar-row, .pump-row {
  background: var(--bg); border: 1px solid var(--border); border-radius: 8px; padding: 7px 9px;
  cursor: pointer; transition: border-color 120ms ease, background 120ms ease;
}
.radar-row:hover, .pump-row:hover, .radar-row.selected, .pump-row.selected {
  border-color: var(--indigo); background: var(--indigo-soft);
}
.radar-top, .pump-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.tok-id { display: flex; align-items: center; gap: 6px; font: 700 11.5px var(--font); color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tok-avatar {
  width: 20px; height: 20px; border-radius: 999px; display: grid; place-items: center;
  font: 700 9px var(--mono); color: #fff; flex-shrink: 0;
}
.radar-sub { font: 500 10px/1.2 var(--mono); color: var(--muted); margin-top: 3px; display: flex; justify-content: space-between; gap: 4px; }
.sig-pill {
  font: 700 9px/1 var(--mono); padding: 2px 6px; border-radius: 999px;
  background: var(--emerald-soft); color: #087F5B; white-space: nowrap;
}
.sig-pill.hot { background: var(--orange-soft); color: #D9480F; }
.sig-pill.blue { background: var(--indigo-soft); color: var(--indigo); }

.curve-bar-bg { width: 100%; height: 6px; border-radius: 999px; background: var(--panel-2); margin: 5px 0 4px; overflow: hidden; }
.curve-bar-fill { height: 100%; border-radius: 999px; background: linear-gradient(90deg, var(--indigo), var(--emerald)); }
.curve-bar-fill.hot { background: linear-gradient(90deg, var(--orange), var(--emerald)); }
.pump-foot { display: flex; align-items: center; justify-content: space-between; gap: 6px; font: 500 10px var(--mono); color: var(--muted); }
.quick-buy-btn {
  border: 0; border-radius: 5px; padding: 3px 9px; background: var(--emerald); color: #fff;
  font: 700 10px var(--font); cursor: pointer;
}

/* SECONDARY PAGES */
.alt-page { width: 100%; height: 100%; overflow-y: auto; padding: 16px 20px; background: var(--panel); }
.hub-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 12px; max-width: 1360px; margin: 0 auto; }
.hub-card { background: var(--bg); border: 1px solid var(--border); border-radius: 11px; padding: 14px; display: flex; flex-direction: column; gap: 8px; }
.hub-card.featured { border-color: var(--indigo); box-shadow: 0 0 0 2px rgba(76, 110, 245, 0.12); }
.hub-btn {
  align-self: flex-start; border: 0; border-radius: 7px; padding: 7px 12px;
  background: var(--indigo); color: #fff; font: 600 11.5px var(--font); cursor: pointer;
}
.alt-card { max-width: 1280px; margin: 0 auto 14px; background: var(--bg); border: 1px solid var(--border); border-radius: 11px; padding: 15px; }
.data-tbl { width: 100%; border-collapse: collapse; font-size: 11.5px; }
.data-tbl th {
  text-align: left; padding: 8px 10px; background: var(--panel); color: var(--muted);
  font: 600 10px var(--mono); text-transform: uppercase; border-bottom: 1px solid var(--border);
}
.data-tbl td { padding: 8px 10px; border-bottom: 1px solid var(--border); }
.cli-log-box { background: #0F172A; color: #E2E8F0; border-radius: 9px; padding: 12px; font: 11px/1.6 var(--mono); max-height: 440px; overflow-y: auto; }

/* TICKER */
.ticker-bar {
  display: flex; align-items: center; gap: 10px; height: 27px; padding: 0 12px;
  background: var(--bg); border-top: 1px solid var(--border); flex-shrink: 0; overflow: hidden;
  font: 600 10.5px/1 var(--mono); color: var(--text-2);
}
.ticker-tag { padding: 2px 7px; border-radius: 4px; background: var(--indigo-soft); color: var(--indigo); font-size: 9.5px; flex-shrink: 0; }
.ticker-track-wrap { flex: 1; overflow: hidden; white-space: nowrap; }
.ticker-track { display: inline-block; animation: hhrMarquee 34s linear infinite; }
.ticker-track:hover { animation-play-state: paused; }
@keyframes hhrMarquee { 0% { transform: translateX(0); } 100% { transform: translateX(-50%); } }

/* MODALS */
.modal-backdrop {
  position: fixed; inset: 0; background: rgba(15, 23, 42, 0.42); backdrop-filter: blur(4px);
  display: none; align-items: flex-start; justify-content: center; padding-top: 9vh; z-index: 100;
}
.modal-backdrop.open { display: flex; }
.modal-card {
  width: min(560px, calc(100vw - 32px)); background: var(--bg); border: 1px solid var(--border-strong);
  border-radius: 12px; box-shadow: 0 22px 54px rgba(15, 23, 42, 0.22); overflow: hidden;
}
.modal-head { display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-bottom: 1px solid var(--border); }
.modal-head input { flex: 1; border: 0; outline: 0; font: 12.5px var(--font); color: var(--text); }
.modal-list { max-height: 300px; overflow-y: auto; padding: 6px; }
.modal-item {
  width: 100%; display: flex; align-items: center; justify-content: space-between; padding: 8px 10px;
  border: 0; background: transparent; border-radius: 7px; cursor: pointer; font: 600 12px var(--font); color: var(--text);
}
.modal-item:hover { background: var(--indigo-soft); color: var(--indigo); }
.wallet-modal-body { padding: 16px; display: grid; grid-template-columns: 164px 1fr; gap: 16px; align-items: start; }
.qr-frame { padding: 6px; border: 1px solid var(--border); border-radius: 10px; background: #FFFFFF; display: grid; place-items: center; }
.addr-box {
  padding: 8px 10px; border-radius: 8px; background: var(--panel); border: 1px solid var(--border);
  font: 600 11px/1.4 var(--mono); word-break: break-all; color: var(--text); margin: 6px 0;
}
</style>
)TRD";
}

} // namespace hhr_trade
