'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { tradeUsage } = require('./help');

function parseTradeArgs(args) {
  const opts = {
    cwd: process.cwd(),
    compact: false,
    selftest: false,
    view: 'trade',
    subcmd: '',
    query: '',
    help: false,
  };
  const rest = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--trade' || a === 'trade' || a === '--gui') continue;
    if (a === 'compact' || a === '--compact') opts.compact = true;
    else if (a === 'selftest' || a === '--selftest' || a === '--self-test') opts.selftest = true;
    else if (a === 'hub' || a === '--hub') opts.view = 'hub';
    else if (a === 'wallet' || a === 'scan' || a === 'backtest') opts.subcmd = a;
    else if (a === '--tab' && args[i + 1]) opts.view = String(args[++i]);
    else if (a.startsWith('--tab=')) opts.view = String(a.slice(6));
    else if (a === '--cwd' && args[i + 1]) opts.cwd = args[++i];
    else if (a.startsWith('--cwd=')) opts.cwd = a.slice(6);
    else if (a === '-h' || a === '--help') opts.help = true;
    else rest.push(a);
  }
  opts.query = rest.join(' ').trim();
  return opts;
}

async function runTradeCliSubcmd(opts, repoRoot) {
  const { loadOrCreateWallet, readTradeConfig } = require(path.join(repoRoot, 'trade', 'wallet'));
  const { fetchWalletChainState } = require(path.join(repoRoot, 'trade', 'rpc'));
  const { fetchLiveMarketSnapshot, searchLiveTokens, fetchPoolOhlcv } = require(path.join(repoRoot, 'trade', 'market-feed'));
  const { listStrategies, scoreTokenOpportunity, backtestStrategyOnCandles } = require(path.join(repoRoot, 'trade', 'strategy-engine'));

  if (opts.subcmd === 'wallet') {
    const wallet = loadOrCreateWallet();
    const cfg = readTradeConfig();
    const chain = await fetchWalletChainState(cfg.rpcUrl, wallet.publicKey);
    console.log(`Solana Deposit Address: ${wallet.publicKey}`);
    console.log(`Wallet File:            ${wallet.filePath}`);
    console.log(`On-Chain Balance:       ${chain.solBalance.toFixed(4)} SOL (${chain.tokens.length} SPL tokens)`);
    console.log(`Paper Sim Starting:     ${cfg.paperStartingSol.toFixed(2)} SOL`);
    console.log(`RPC (${chain.pingMs}ms):          ${cfg.rpcUrl}`);
    console.log(`Mode / Strategy:        ${cfg.executionMode.toUpperCase()} / ${cfg.strategyId}`);
    return 0;
  }

  if (opts.subcmd === 'scan') {
    const cfg = readTradeConfig();
    const snap = await fetchLiveMarketSnapshot();
    console.log(`Solana Market Scan (${snap.tokens.length} pairs · SOL=$${snap.solUsdPrice.toFixed(2)} · Strategy=${cfg.strategyId})`);
    for (const tok of snap.radar.slice(0, 8)) {
      const s = scoreTokenOpportunity(tok, cfg.strategyId);
      console.log(`  ${tok.symbol.padEnd(14)} $${tok.priceUsd.toFixed(6)} | 5m: ${tok.change5m >= 0 ? '+' : ''}${tok.change5m.toFixed(1)}% | Vol5m: $${Math.round(tok.vol5mUsd)} | Score: ${s.score}/100 [${s.signal}]`);
    }
    return 0;
  }

  if (opts.subcmd === 'backtest') {
    const query = opts.query;
    const matches = query ? await searchLiveTokens(query) : (await fetchLiveMarketSnapshot()).radar;
    const poolMatches = matches.filter((m) => m && m.pairAddress);
    if (!poolMatches.length) {
      console.error('hhr --trade backtest: no Solana pool found matching query');
      return 1;
    }
    let target = poolMatches[0];
    let candles = [];
    for (const candidate of poolMatches.slice(0, 6)) {
      const c = await fetchPoolOhlcv(candidate.pairAddress, '5m', 100);
      if (c.length >= 24) {
        target = candidate;
        candles = c;
        break;
      }
      if (!candles.length) candles = c;
    }
    console.log(`Backtest: ${target.symbol} (${candles.length} x 5m candles, pool ${target.pairAddress})`);
    for (const st of listStrategies()) {
      const bt = backtestStrategyOnCandles(candles, st.id, 10);
      console.log(`  ${bt.name.padEnd(20)} trades=${bt.trades} win=${bt.winRate}% net=${bt.netSol >= 0 ? '+' : ''}${bt.netSol} SOL maxDD=${bt.maxDrawdownPct}% best=${bt.bestTradeMult}x`);
    }
    return 0;
  }

  return 0;
}

function runTradeLaunch(args, repoRoot) {
  const opts = parseTradeArgs(args);
  if (opts.help) {
    console.log(tradeUsage());
    process.exit(0);
  }
  if (opts.subcmd) {
    runTradeCliSubcmd(opts, repoRoot)
      .then((code) => process.exit(code))
      .catch((err) => {
        console.error(`hhr --trade ${opts.subcmd}: ${(err && err.message) || err}`);
        process.exit(1);
      });
    return;
  }
  const tradeHostPath = path.join(repoRoot, 'trade', 'native', 'trade-host.js');
  if (!fs.existsSync(tradeHostPath)) {
    console.error(`hhr --trade: native host missing at ${tradeHostPath}`);
    process.exit(1);
  }
  const tradeHost = require(tradeHostPath);
  if (opts.selftest) {
    process.exit(tradeHost.runSelftest());
  }
  tradeHost.launchTradeGui({
    cwd: opts.cwd,
    compact: opts.compact,
    view: opts.view,
  });
}

module.exports = { parseTradeArgs, runTradeLaunch };
