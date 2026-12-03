# HHR Solana Trade & Backtest Studio (`trade/`)

Solana market radar, Ed25519 wallet ledger, OHLCV strategy backtester, and paper/live execution workbench (`hhr --trade`).

## Layout

| File | Responsibility |
| :--- | :--- |
| `trade/wallet.js`, `trade/base58.js` | Native Node `crypto` Ed25519 keypair storage (`~/.hhr/trade-wallet.json`, mode `0600`) and Legacy / v0 `VersionedTransaction` signing. |
| `trade/rpc.js` | Solana JSON-RPC balance/SPL token lookup and mint safety auditing (uses `HHR_SOLANA_RPC` or configured RPC in `~/.hhr/trade-config.json`). |
| `trade/market-feed.js` | Live Solana pair scanner, token search, and pool OHLCV candle fetcher. |
| `trade/strategy-engine.js` | 4 strategies (`fomo_velocity_breakout`, `pump_graduation_sniper`, `dip_reclaim_scalper`, `whale_flow_climax`) + opportunity scoring + OHLCV backtester. |
| `trade/executor.js` | Paper portfolio ledger (`~/.hhr/trade-paper-state.json`, default `15.0 SOL`) and mainnet execution path. |
| `trade/bridge.js`, `trade/qr-svg.js` | Session bridge, ticker logging, and QR deposit SVG generator. |
| `trade/native/` | C++17 GTK4 / WebKitGTK6 addon (`hhr_trade_gui.node`) built via `trade/native/build.js`. |

## Usage

```bash
hhr --trade                   # Launch HHR-TRADER v1.4 GUI
hhr --trade hub --compact     # Compact trading hub view
hhr --trade wallet            # Show deposit address, on-chain SOL/SPL & RPC ping
hhr --trade scan              # Score live Solana pairs
hhr --trade backtest bonk     # Backtest all 4 strategies on 5m pool candles
hhr --trade --selftest        # Verify native addon and HTML bundle
```

See [Workbenches & GUIs](../docs/workbenches-and-gui.md) and [Building Native Components](../docs/building-native.md).
