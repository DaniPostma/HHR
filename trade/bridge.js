'use strict';

const { shortenAddress } = require('./base58');
const { renderQrSvg } = require('./qr-svg');
const {
  loadOrCreateWallet,
  exportSecretKeyBase58,
  readTradeConfig,
  writeTradeConfig,
} = require('./wallet');
const { fetchWalletChainState, auditMintSafety } = require('./rpc');
const {
  fetchLiveMarketSnapshot,
  searchLiveTokens,
  fetchPoolOhlcv,
} = require('./market-feed');
const {
  listStrategies,
  scoreTokenOpportunity,
  evaluatePositionExit,
  backtestStrategyOnCandles,
} = require('./strategy-engine');
const {
  createPaperPortfolio,
  loadPaperPortfolio,
  savePaperPortfolio,
  executePaperOrder,
  executeLiveMainnetOrder,
} = require('./executor');

function createTradeBridgeSession(emitToWebView, options = {}) {
  const wallet = loadOrCreateWallet(options.walletPath || null);
  let config = readTradeConfig(options.configPath || null);
  let paper = loadPaperPortfolio(config.paperStartingSol, options.paperPath || null);

  const state = {
    cwd: options.cwd || process.cwd(),
    paused: false,
    activeMint: '',
    activeSymbol: '$FOMO_CAT',
    activeTimeframe: '5m',
    solUsdPrice: 68.0,
    rpcPingMs: 0,
    onChainSol: 0,
    onChainTokens: [],
    lastSnapshot: null,
    tokensByMint: new Map(),
    safetyCache: new Map(),
    lastAutoBuyAt: 0,
    backtests: [],
  };

  let scanTimer = null;
  let disposed = false;

  const emit = (payload) => {
    if (disposed) return;
    try { emitToWebView(payload); } catch (_) {}
  };

  const logEvent = (line, tickerMsg = null) => {
    emit({ op: 'cli_log', line, tickerMsg });
  };

  const emitWalletAndPortfolio = () => {
    const openPositions = Object.values(paper.positions).map((p) => {
      const liveTok = state.tokensByMint.get(p.mint);
      const curSol = liveTok && liveTok.priceSol > 0 ? liveTok.priceSol : p.entryPriceSol;
      const curUsd = liveTok && liveTok.priceUsd > 0 ? liveTok.priceUsd : p.entryPriceUsd;
      const valueSol = p.qty * curSol;
      const pnlPct = p.entryPriceSol > 0 ? ((curSol - p.entryPriceSol) / p.entryPriceSol) * 100 : 0;
      return {
        mint: p.mint,
        symbol: p.symbol,
        qty: p.qty,
        entryPriceUsd: p.entryPriceUsd,
        curPriceUsd: curUsd,
        valueSol: Number(valueSol.toFixed(4)),
        valueUsd: Number((valueSol * state.solUsdPrice).toFixed(2)),
        pnlPct: Number(pnlPct.toFixed(1)),
        tp1Done: p.tp1Done,
        tp2Done: p.tp2Done,
        mode: 'paper',
      };
    });

    const paperEquitySol = paper.solBalance + openPositions.reduce((s, p) => s + p.valueSol, 0);
    const totalUsd = config.executionMode === 'live'
      ? state.onChainSol * state.solUsdPrice
      : paperEquitySol * state.solUsdPrice;

    emit({
      op: 'wallet_state',
      publicKey: wallet.publicKey,
      shortAddress: shortenAddress(wallet.publicKey, 4, 4),
      onChainSol: Number(state.onChainSol.toFixed(4)),
      onChainUsd: Number((state.onChainSol * state.solUsdPrice).toFixed(2)),
      onChainTokens: state.onChainTokens,
      paperSol: Number(paper.solBalance.toFixed(4)),
      paperEquitySol: Number(paperEquitySol.toFixed(4)),
      realizedPnlSol: Number(paper.realizedPnlSol.toFixed(4)),
      winRate: paper.totalTrades ? Number(((paper.winningTrades / Math.max(1, paper.totalTrades)) * 100).toFixed(1)) : 0,
      totalTrades: paper.totalTrades,
      totalDisplayUsd: Number(totalUsd.toFixed(2)),
      solUsdPrice: state.solUsdPrice,
      rpcPingMs: state.rpcPingMs,
      config,
      positions: openPositions,
      history: paper.history.slice(0, 15),
    });
  };

  async function refreshChainBalance() {
    const res = await fetchWalletChainState(config.rpcUrl, wallet.publicKey);
    if (res && res.ok) {
      state.onChainSol = res.solBalance;
      state.onChainTokens = res.tokens || [];
      if (res.pingMs > 0) state.rpcPingMs = res.pingMs;
    }
    emitWalletAndPortfolio();
    return res;
  }

  async function loadChartForToken(token, timeframe = state.activeTimeframe) {
    if (!token || !token.mint) return;
    state.activeMint = token.mint;
    state.activeSymbol = token.symbol;
    state.activeTimeframe = timeframe;

    let safety = state.safetyCache.get(token.mint);
    const [candles, audited] = await Promise.all([
      token.pairAddress ? fetchPoolOhlcv(token.pairAddress, timeframe, 72) : Promise.resolve([]),
      safety ? Promise.resolve(safety) : auditMintSafety(config.rpcUrl, token.mint),
    ]);
    if (audited) {
      safety = audited;
      state.safetyCache.set(token.mint, audited);
    }

    const backtests = candles.length >= 24
      ? listStrategies().map((st) => backtestStrategyOnCandles(candles, st.id, 10))
      : [];
    state.backtests = backtests;

    const scored = scoreTokenOpportunity(token, config.strategyId, safety);
    emit({
      op: 'chart_data',
      mint: token.mint,
      symbol: token.symbol,
      timeframe,
      token,
      safety,
      scored,
      candles,
      liveOhlcv: candles.length >= 8,
      backtests,
    });
  }

  async function runAutonomousCycle(snapshot) {
    if (state.paused || !config.zeroPrompt || !snapshot || !snapshot.radar.length) return;

    // 1. Check exits / trailing moonbags / stop losses on open positions
    for (const pos of Object.values(paper.positions)) {
      const live = state.tokensByMint.get(pos.mint);
      if (!live || !(live.priceSol > 0)) continue;
      pos.peakPriceSol = Math.max(pos.peakPriceSol || pos.entryPriceSol, live.priceSol);
      const exitSig = evaluatePositionExit(pos, live.priceSol, config.strategyId);
      if (exitSig) {
        const res = await executeOrder({
          side: 'sell',
          sellFrac: exitSig.sellFrac,
          token: live,
          reason: `AI ${exitSig.reason}`,
        });
        if (res && res.ok) {
          logEvent(
            `ai://exit ${exitSig.action} ${live.symbol} @ $${live.priceUsd.toFixed(5)} -> ${exitSig.reason}`,
            `AI EXIT ${live.symbol} ${exitSig.reason}`,
          );
        }
      }
    }

    // 2. Scan top AI BUY candidates (throttled to <= 1 autonomous entry every 25s)
    const now = Date.now();
    if (now - state.lastAutoBuyAt < 25000) return;
    if (Object.keys(paper.positions).length >= 4) return;

    for (const cand of snapshot.radar.slice(0, 4)) {
      if (paper.positions[cand.mint]) continue;
      let safety = state.safetyCache.get(cand.mint);
      if (!safety) {
        safety = await auditMintSafety(config.rpcUrl, cand.mint);
        state.safetyCache.set(cand.mint, safety);
      }
      if (safety && safety.ok && !safety.freezeRevoked) continue;

      const evalScore = scoreTokenOpportunity(cand, config.strategyId, safety);
      if (evalScore.signal === 'AI BUY SIGNAL' && evalScore.score >= 72) {
        state.lastAutoBuyAt = now;
        const sizeSol = Math.min(0.75, config.maxTradeSol);
        const res = await executeOrder({
          side: 'buy',
          solAmount: sizeSol,
          token: cand,
          reason: `AI Autonomous (${evalScore.score}/100): ${evalScore.summary}`,
        });
        if (res && res.ok) {
          logEvent(
            `ai://entry BUY ${res.solAmount} SOL ${cand.symbol} [${evalScore.score}/100] -> ${evalScore.summary}`,
            `AI BUY ${res.solAmount} SOL ${cand.symbol} @ $${cand.priceUsd.toFixed(5)} (${evalScore.score}/100)`,
          );
        }
        break;
      }
    }
  }

  async function executeOrder({ side, solAmount, sellFrac = null, token, reason = '' }) {
    const targetToken = token || state.tokensByMint.get(state.activeMint);
    if (!targetToken) {
      const err = { ok: false, error: 'Select a live Solana token first' };
      emit({ op: 'order_result', ...err });
      return err;
    }

    let result;
    if (config.executionMode === 'live') {
      try {
        result = await executeLiveMainnetOrder({
          side,
          solAmount,
          sellFrac: sellFrac == null ? 1 : sellFrac,
          token: targetToken,
          config,
          wallet,
        });
      } catch (err) {
        result = { ok: false, error: (err && err.message) || String(err) };
      }
      if (result && result.ok) {
        await refreshChainBalance();
      }
    } else {
      result = executePaperOrder({
        side,
        solAmount,
        sellFrac,
        token: targetToken,
        config,
        paper,
      });
      if (result && result.ok && !options.disablePersist) {
        savePaperPortfolio(paper, options.paperPath || null);
      }
    }

    emit({ op: 'order_result', ...result, reason });
    emitWalletAndPortfolio();
    if (result && result.ok) {
      logEvent(
        `exec://${result.mode} ${side.toUpperCase()} ${result.solAmount} SOL ${result.symbol} @ $${Number(result.fillPriceUsd || 0).toFixed(5)} (${result.txSignature})`,
        `Executed ${side === 'buy' ? 'Buy' : 'Sell'} ${result.solAmount} SOL ${result.symbol} @ $${Number(result.fillPriceUsd || 0).toFixed(5)}`,
      );
    } else if (result && result.error) {
      logEvent(`warn://exec ${result.error}`);
    }
    return result;
  }

  async function refreshMarketTick() {
    if (disposed) return;
    try {
      const [snap] = await Promise.all([
        fetchLiveMarketSnapshot(),
        refreshChainBalance(),
      ]);
      if (!snap || !snap.tokens.length) return;
      state.solUsdPrice = snap.solUsdPrice;
      state.lastSnapshot = snap;
      for (const tok of snap.tokens) {
        state.tokensByMint.set(tok.mint, tok);
      }

      const enrichList = (arr) => arr.map((t) => ({
        ...t,
        eval: scoreTokenOpportunity(t, config.strategyId, state.safetyCache.get(t.mint) || null),
      }));

      const radar = enrichList(snap.radar);
      const pumpfun = enrichList(snap.pumpfun);

      emit({
        op: 'market_snapshot',
        solUsdPrice: snap.solUsdPrice,
        fetchedAt: snap.fetchedAt,
        radar,
        pumpfun,
        allTokens: enrichList(snap.tokens.slice(0, 24)),
      });

      if (!state.activeMint && radar.length) {
        const poolCandidates = radar.filter((t) => t.pairAddress && t.source.startsWith('dexscreener')).slice(0, 4);
        let chosen = poolCandidates[0] || radar[0];
        for (const cand of poolCandidates) {
          const probeCandles = await fetchPoolOhlcv(cand.pairAddress, state.activeTimeframe, 48);
          if (probeCandles.length >= 16) {
            chosen = cand;
            break;
          }
        }
        await loadChartForToken(chosen, state.activeTimeframe);
      } else if (state.activeMint && state.tokensByMint.has(state.activeMint)) {
        const cur = state.tokensByMint.get(state.activeMint);
        emit({
          op: 'live_price_tick',
          mint: cur.mint,
          symbol: cur.symbol,
          token: cur,
          scored: scoreTokenOpportunity(cur, config.strategyId, state.safetyCache.get(cur.mint) || null),
        });
      }

      await runAutonomousCycle(snap);
    } catch (err) {
      logEvent(`warn://feed ${(err && err.message) || err}`);
    }
  }

  async function handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return;

    if (msg.op === 'trade_ready') {
      emit({
        op: 'init_state',
        publicKey: wallet.publicKey,
        shortAddress: shortenAddress(wallet.publicKey, 4, 4),
        qrSvg: renderQrSvg(wallet.publicKey, 152),
        config,
        strategies: listStrategies(),
      });
      if (options.initialView && options.initialView !== 'trade') {
        emit({ op: 'switch_view', view: options.initialView });
      }
      emitWalletAndPortfolio();
      logEvent(`wallet://ready ${wallet.publicKey} (${wallet.created ? 'generated new Ed25519 keypair' : 'loaded ~/.hhr/trade-wallet.json'})`);
      await refreshMarketTick();
      if (!scanTimer && !options.disablePolling) {
        scanTimer = setInterval(() => { refreshMarketTick(); }, 7000);
      }
      return;
    }

    if (msg.op === 'trade_select_token') {
      const tok = (msg.mint && state.tokensByMint.get(msg.mint))
        || Array.from(state.tokensByMint.values()).find((t) => t.symbol === msg.symbol);
      if (tok) await loadChartForToken(tok, msg.timeframe || state.activeTimeframe);
      return;
    }

    if (msg.op === 'trade_set_timeframe' && msg.timeframe) {
      const tok = state.tokensByMint.get(state.activeMint);
      if (tok) await loadChartForToken(tok, String(msg.timeframe));
      return;
    }

    if (msg.op === 'trade_search') {
      const results = await searchLiveTokens(msg.query || '');
      for (const r of results) state.tokensByMint.set(r.mint, r);
      const scored = results.map((t) => ({
        ...t,
        eval: scoreTokenOpportunity(t, config.strategyId, state.safetyCache.get(t.mint) || null),
      }));
      emit({ op: 'search_results', query: msg.query || '', results: scored });
      return;
    }

    if (msg.op === 'trade_order') {
      const tok = (msg.mint && state.tokensByMint.get(msg.mint))
        || Array.from(state.tokensByMint.values()).find((t) => t.symbol === msg.symbol)
        || state.tokensByMint.get(state.activeMint);
      await executeOrder({
        side: msg.side === 'sell' ? 'sell' : 'buy',
        solAmount: msg.sol,
        sellFrac: msg.sellFrac,
        token: tok,
      });
      return;
    }

    if (msg.op === 'trade_update_config') {
      config = writeTradeConfig(msg.patch || {}, options.configPath || null);
      emitWalletAndPortfolio();
      logEvent(`config://updated mode=${config.executionMode} strategy=${config.strategyId} maxTrade=${config.maxTradeSol} zeroPrompt=${config.zeroPrompt}`);
      if (msg.patch && msg.patch.rpcUrl) await refreshChainBalance();
      return;
    }

    if (msg.op === 'trade_toggle_pause') {
      state.paused = Boolean(msg.paused);
      logEvent(`agent://${state.paused ? 'paused' : 'resumed'}`);
      return;
    }

    if (msg.op === 'trade_refresh_wallet') {
      await refreshChainBalance();
      logEvent(`wallet://synced ${wallet.publicKey} -> ${state.onChainSol.toFixed(4)} SOL (RPC ${state.rpcPingMs}ms)`);
      return;
    }

    if (msg.op === 'trade_reveal_secret') {
      const secret58 = exportSecretKeyBase58(wallet);
      emit({ op: 'secret_key_revealed', secret58, publicKey: wallet.publicKey });
      return;
    }

    if (msg.op === 'trade_reset_paper') {
      Object.assign(paper, createPaperPortfolio(config.paperStartingSol));
      if (!options.disablePersist) savePaperPortfolio(paper, options.paperPath || null);
      emitWalletAndPortfolio();
      logEvent(`paper://reset balance=${config.paperStartingSol.toFixed(2)} SOL`);
      return;
    }

    if (msg.op === 'trade_ask_ai_thesis') {
      const tok = state.tokensByMint.get(state.activeMint);
      if (!tok) return;
      try {
        const gateway = require('../src/gateway');
        const settings = require('../src/settings');
        const st = settings.readSettings();
        const safety = state.safetyCache.get(tok.mint);
        const evalScore = scoreTokenOpportunity(tok, config.strategyId, safety);
        const prompt = [
          `Give a concise 3-bullet Solana quant trade thesis for ${tok.symbol} (${tok.mint}):`,
          `Price=$${tok.priceUsd}, 5m=${tok.change5m}%, Vol5m=$${tok.vol5mUsd}, Buys/Sells=${tok.buys5m}/${tok.sells5m}, LP=$${tok.liquidityUsd}, MCAP=$${tok.marketCapUsd}.`,
          `Safety=${safety ? JSON.stringify(safety.flags) : 'unknown'}, Strategy=${config.strategyId}, QuantScore=${evalScore.score}/100 (${evalScore.signal}).`,
          `Mention entry edge, invalidation/stop risk, and position sizing verdict.`,
        ].join('\n');
        const res = await gateway.ask({
          model: st.model,
          provider: st.provider,
          thinkingLevel: 'fast',
          prompt,
        });
        emit({ op: 'ai_thesis_result', ok: Boolean(res && res.text), text: (res && res.text) || (res && res.error) || 'No response', symbol: tok.symbol });
      } catch (err) {
        emit({ op: 'ai_thesis_result', ok: false, text: (err && err.message) || String(err), symbol: tok.symbol });
      }
    }
  }

  function dispose() {
    disposed = true;
    if (scanTimer) {
      clearInterval(scanTimer);
      scanTimer = null;
    }
  }

  return {
    state,
    wallet,
    paper,
    handleMessage,
    refreshMarketTick,
    executeOrder,
    dispose,
  };
}

module.exports = { createTradeBridgeSession };
