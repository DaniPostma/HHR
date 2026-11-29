'use strict';

// Quantitative multi-factor Solana meme-coin & pump.fun strategy engine +
// real OHLCV historical backtester. Focuses on high-velocity asymmetric capture
// (2x–10x+ moonbag trailing stops paired with tight drawdown stop-losses).

const STRATEGIES = Object.freeze({
  fomo_velocity_breakout: {
    id: 'fomo_velocity_breakout',
    name: 'Velocity Breakout (Asymmetric 10x Runner)',
    shortName: 'Velocity Breakout',
    riskLabel: 'Moderate (Adaptive)',
    stopLossPct: -18,
    breakEvenTriggerPct: 28,
    tp1Pct: 42,
    tp1SellFrac: 0.30,
    tp2Pct: 140,
    tp2SellFrac: 0.35,
    moonbagTrailPct: 22,
    minBuyRatio: 0.57,
    minVol5mUsd: 6000,
    minScore: 65,
    description: 'Ratchets stop to breakeven at +28%, banks 30% at +42% & 35% at +140%, and trails a 35% moonbag (-22% ATH) to ride 5x–10x runners.',
  },
  pump_graduation_sniper: {
    id: 'pump_graduation_sniper',
    name: 'Pump.fun Graduation Sniper (70%–98% Curve)',
    shortName: 'Graduation Sniper',
    riskLabel: 'Aggressive (Migration)',
    stopLossPct: -20,
    breakEvenTriggerPct: 30,
    tp1Pct: 55,
    tp1SellFrac: 0.35,
    tp2Pct: 185,
    tp2SellFrac: 0.35,
    moonbagTrailPct: 24,
    minBuyRatio: 0.55,
    minVol5mUsd: 3000,
    minScore: 62,
    description: 'Targets Pump.fun curves at 70%–98% accelerating into Raydium/PumpSwap migration with breakeven ratchet + uncapped moonbag.',
  },
  dip_reclaim_scalper: {
    id: 'dip_reclaim_scalper',
    name: 'EMA9 Pullback & Reclaim Scalper',
    shortName: 'Dip Reclaim',
    riskLabel: 'Conservative (VWAP)',
    stopLossPct: -13,
    breakEvenTriggerPct: 18,
    tp1Pct: 34,
    tp1SellFrac: 0.50,
    tp2Pct: 88,
    tp2SellFrac: 0.30,
    moonbagTrailPct: 16,
    minBuyRatio: 0.53,
    minVol5mUsd: 10000,
    minScore: 63,
    description: 'Buys pullbacks to EMA21 that reclaim EMA9 with surge flow, ratchets to breakeven at +18%, and cuts losers fast at -13%.',
  },
  whale_flow_climax: {
    id: 'whale_flow_climax',
    name: 'Whale Flow & Vol-Acceleration Runner',
    shortName: 'Whale Climax',
    riskLabel: 'Aggressive (High Alpha)',
    stopLossPct: -22,
    breakEvenTriggerPct: 32,
    tp1Pct: 65,
    tp1SellFrac: 0.35,
    tp2Pct: 240,
    tp2SellFrac: 0.35,
    moonbagTrailPct: 25,
    minBuyRatio: 0.60,
    minVol5mUsd: 8000,
    minScore: 66,
    description: 'Detects >=2.2x 5m volume acceleration with >=60% buy imbalance and trails a 30% uncapped runner for multi-X spikes.',
  },
});

function getStrategy(strategyId) {
  return STRATEGIES[strategyId] || STRATEGIES.fomo_velocity_breakout;
}

function listStrategies() {
  return Object.values(STRATEGIES);
}

function computeEmaArray(values, period) {
  if (!Array.isArray(values) || !values.length) return [];
  const k = 2 / (period + 1);
  const out = [];
  let prev = values[0];
  for (let i = 0; i < values.length; i += 1) {
    prev = i === 0 ? values[0] : values[i] * k + prev * (1 - k);
    out.push(prev);
  }
  return out;
}

function computeRsi(closes, period = 14) {
  if (!Array.isArray(closes) || closes.length < 3) return 50;
  let gains = 0;
  let losses = 0;
  const start = Math.max(1, closes.length - period);
  for (let i = start; i < closes.length; i += 1) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gains += diff;
    else losses -= diff;
  }
  if (losses === 0) return gains > 0 ? 95 : 50;
  const rs = gains / losses;
  return Number((100 - 100 / (1 + rs)).toFixed(1));
}

function scoreTokenOpportunity(token, strategyId = 'fomo_velocity_breakout', safetyAudit = null) {
  const strat = getStrategy(strategyId);
  const buys5 = Number(token.buys5m || 0);
  const sells5 = Number(token.sells5m || 0);
  const totalTx5 = buys5 + sells5;
  const buyRatio5 = totalTx5 > 0 ? buys5 / totalTx5 : 0.5;

  const vol5 = Number(token.vol5mUsd || 0);
  const vol1h = Number(token.vol1hUsd || 0);
  const mcap = Math.max(5000, Number(token.marketCapUsd || 0));
  const liq = Number(token.liquidityUsd || 0);
  const velocityRatio = vol5 / mcap; // turnover in last 5m
  const avg5mFrom1h = vol1h > 0 ? vol1h / 12 : vol5;
  const volAccel = avg5mFrom1h > 0 ? vol5 / avg5mFrom1h : 1;

  let score = 30;
  const reasons = [];

  // 1. Order flow imbalance (0..26 pts)
  if (buyRatio5 >= 0.68 && totalTx5 >= 10) {
    score += 26;
    reasons.push(`Flow ${Math.round(buyRatio5 * 100)}% buys`);
  } else if (buyRatio5 >= strat.minBuyRatio && totalTx5 >= 5) {
    score += 17;
    reasons.push(`Buy flow ${Math.round(buyRatio5 * 100)}%`);
  } else if (buyRatio5 < 0.44 && totalTx5 >= 10) {
    score -= 18;
    reasons.push(`Sell heavy ${Math.round(buyRatio5 * 100)}%`);
  }

  // 2. Turnover velocity & volume acceleration (0..24 pts)
  if (velocityRatio >= 0.08) {
    score += 14;
    reasons.push(`Vel ${(velocityRatio * 100).toFixed(1)}%/5m`);
  } else if (velocityRatio >= 0.025) {
    score += 8;
  }
  if (volAccel >= 2.2) {
    score += 12;
    reasons.push(`VolAccel ${volAccel.toFixed(1)}x`);
  } else if (volAccel >= 1.3) {
    score += 6;
  }

  // 3. Strategy-specific sweet spots (0..18 pts)
  const curve = Number(token.bondingCurvePct || 0);
  if (strategyId === 'pump_graduation_sniper' && !token.complete && curve >= 70 && curve <= 97) {
    score += 18;
    reasons.push(`Curve ${curve}% graduating`);
  } else if (strategyId === 'dip_reclaim_scalper' && token.change1h < 0 && token.change5m > 0 && liq >= 20000) {
    score += 16;
    reasons.push(`Dip reclaim +${token.change5m.toFixed(1)}% 5m`);
  } else if (token.change5m >= 4 && token.change5m <= 160) {
    score += 10;
    reasons.push(`+${token.change5m.toFixed(1)}% 5m`);
  } else if (token.change5m > 280) {
    score -= 14;
    reasons.push('Blowoff exhaustion risk');
  }

  // 4. Liquidity & Safety Gate (-40..+10 pts)
  if (liq >= 15000) score += 8;
  else if (liq < 4000 && token.complete) {
    score -= 22;
    reasons.push('Thin LP');
  }

  if (safetyAudit) {
    if (!safetyAudit.freezeRevoked) {
      score -= 40;
      reasons.push('FREEZE RISK');
    } else if (safetyAudit.mintRevoked) {
      score += 8;
      reasons.push('Safety OK');
    }
    if (safetyAudit.top5Pct > 55) {
      score -= 18;
      reasons.push(`Top5 ${safetyAudit.top5Pct}%`);
    }
  }

  score = Math.max(0, Math.min(99, Math.round(score)));
  const highVelocityMicro = velocityRatio >= 0.08 && vol5 >= 3500;
  const signal = score >= strat.minScore && buyRatio5 >= strat.minBuyRatio && (vol5 >= strat.minVol5mUsd || highVelocityMicro)
    ? 'AI BUY SIGNAL'
    : score >= 58 ? 'WATCHLIST' : 'HOLD';

  return {
    score,
    signal,
    buyRatioPct: Math.round(buyRatio5 * 100),
    velocityPct: Number((velocityRatio * 100).toFixed(2)),
    volAccel: Number(volAccel.toFixed(2)),
    reasons: reasons.slice(0, 4),
    summary: reasons.slice(0, 3).join(' · ') || 'Baseline scan',
  };
}

// Evaluates whether an open position should scale out (TP1, TP2), trail stop (Moonbag),
// or cut loss according to the active strategy rules.
function evaluatePositionExit(position, currentPriceSol, strategyId) {
  if (!position || !(currentPriceSol > 0) || !(position.entryPriceSol > 0)) return null;
  const strat = getStrategy(strategyId);
  const peakPrice = Math.max(position.peakPriceSol || position.entryPriceSol, currentPriceSol);
  const gainPct = ((currentPriceSol - position.entryPriceSol) / position.entryPriceSol) * 100;
  const peakGainPct = ((peakPrice - position.entryPriceSol) / position.entryPriceSol) * 100;
  const drawdownFromPeakPct = ((peakPrice - currentPriceSol) / peakPrice) * 100;

  if (gainPct <= strat.stopLossPct) {
    return { action: 'SELL_ALL', reason: `STOP LOSS ${gainPct.toFixed(1)}% <= ${strat.stopLossPct}%`, sellFrac: 1, gainPct };
  }
  if (!position.tp1Done && peakGainPct >= (strat.breakEvenTriggerPct || 28) && gainPct <= 2) {
    return { action: 'BREAKEVEN', reason: `BE RATCHET (+2% protect after +${peakGainPct.toFixed(0)}% peak)`, sellFrac: 1, gainPct };
  }
  if (!position.tp1Done && gainPct >= strat.tp1Pct) {
    return { action: 'TP1', reason: `TP1 +${gainPct.toFixed(1)}% (Lock ${Math.round(strat.tp1SellFrac * 100)}%)`, sellFrac: strat.tp1SellFrac, gainPct };
  }
  if (position.tp1Done && !position.tp2Done && gainPct >= strat.tp2Pct) {
    return { action: 'TP2', reason: `TP2 +${gainPct.toFixed(1)}% (Scale ${Math.round(strat.tp2SellFrac * 100)}%)`, sellFrac: strat.tp2SellFrac, gainPct };
  }
  if (position.tp1Done && drawdownFromPeakPct >= strat.moonbagTrailPct) {
    return { action: 'TRAIL_STOP', reason: `MOONBAG TRAIL -${drawdownFromPeakPct.toFixed(1)}% from ATH (+${gainPct.toFixed(1)}%)`, sellFrac: 1, gainPct };
  }
  return null;
}

// Historical bar-by-bar backtester on real OHLCV candles for transparent validation.
function backtestStrategyOnCandles(candles, strategyId = 'fomo_velocity_breakout', initialSol = 10) {
  if (!Array.isArray(candles) || candles.length < 24) {
    return {
      strategyId,
      name: getStrategy(strategyId).shortName,
      trades: 0,
      wins: 0,
      winRate: 0,
      netSol: 0,
      roiPct: 0,
      maxDrawdownPct: 0,
      bestTradeMult: 1,
      markers: [],
    };
  }
  const strat = getStrategy(strategyId);
  const closes = candles.map((c) => Number(c.c));
  const ema9 = computeEmaArray(closes, 9);
  const ema21 = computeEmaArray(closes, 21);

  let cashSol = initialSol;
  let peakEquity = initialSol;
  let maxDrawdownPct = 0;
  let pos = null;
  let wins = 0;
  let closedTrades = 0;
  let bestMult = 1;
  const markers = [];

  let lastExitIndex = -10;
  for (let i = 21; i < candles.length; i += 1) {
    const c = candles[i];
    const prevVol = candles.slice(Math.max(0, i - 6), i).reduce((s, x) => s + Number(x.v || 0), 0) / 6 || 1;
    const volBoost = Number(c.v || 0) / prevVol;
    const rsi = computeRsi(closes.slice(0, i + 1), 10);
    const range = Math.max(1e-12, c.h - c.l);
    const closeConviction = (c.c - c.o) / range;

    if (!pos) {
      if (i - lastExitIndex < 3) continue; // 3-bar anti-whipsaw cooldown
      const healthyBullBody = c.c > c.o && closeConviction >= 0.35;
      const bullCross = ema9[i] > ema21[i] && c.c > ema9[i] && healthyBullBody;
      const dipReclaim = strategyId === 'dip_reclaim_scalper'
        && ema9[i] >= ema21[i] * 0.992
        && candles[i - 1].l <= ema21[i - 1]
        && c.c > ema9[i]
        && healthyBullBody;
      const breakoutConfirm = strategyId === 'whale_flow_climax'
        ? (bullCross && closeConviction >= 0.48 && volBoost >= 1.6)
        : (bullCross || dipReclaim) && volBoost >= 1.15 && rsi < 78;

      if (breakoutConfirm && cashSol >= 0.25) {
        const sizeSol = Math.min(cashSol * 0.25, 2.0);
        cashSol -= sizeSol;
        pos = {
          entryIndex: i,
          entryPriceSol: c.c,
          peakPriceSol: c.c,
          costBasisSol: sizeSol,
          remainingFrac: 1,
          realizedSol: 0,
          tp1Done: false,
          tp2Done: false,
        };
        markers.push({ index: i, side: 'buy', label: `${strat.shortName} Entry @ $${c.c.toFixed(5)}` });
      }
    } else {
      pos.peakPriceSol = Math.max(pos.peakPriceSol, c.h, c.c);
      const mult = c.c / pos.entryPriceSol;
      if (mult > bestMult) bestMult = mult;
      const exitSig = evaluatePositionExit(pos, c.c, strategyId);
      if (exitSig) {
        const sellFrac = exitSig.sellFrac >= 0.99 ? pos.remainingFrac : Math.min(pos.remainingFrac, exitSig.sellFrac);
        const proceedsSol = pos.costBasisSol * sellFrac * mult * 0.99; // 1% fee+slippage model
        cashSol += proceedsSol;
        pos.realizedSol += proceedsSol;
        pos.remainingFrac -= sellFrac;
        if (exitSig.action === 'TP1') pos.tp1Done = true;
        if (exitSig.action === 'TP2') pos.tp2Done = true;
        markers.push({
          index: i,
          side: 'sell',
          kind: exitSig.gainPct >= 0 ? 'profit' : 'stop',
          label: `${exitSig.action}: ${exitSig.gainPct >= 0 ? '+' : ''}${exitSig.gainPct.toFixed(0)}%`,
        });
        if (pos.remainingFrac <= 0.02 || exitSig.action === 'SELL_ALL' || exitSig.action === 'TRAIL_STOP' || exitSig.action === 'BREAKEVEN') {
          closedTrades += 1;
          if (pos.realizedSol >= pos.costBasisSol) wins += 1;
          lastExitIndex = i;
          pos = null;
        }
      }
    }

    const markEquity = cashSol + (pos ? pos.costBasisSol * pos.remainingFrac * (c.c / pos.entryPriceSol) : 0);
    if (markEquity > peakEquity) peakEquity = markEquity;
    const dd = peakEquity > 0 ? ((peakEquity - markEquity) / peakEquity) * 100 : 0;
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;
  }

  // Mark-to-market any open moonbag on final candle
  if (pos) {
    const lastPrice = candles[candles.length - 1].c;
    const remSol = pos.costBasisSol * pos.remainingFrac * (lastPrice / pos.entryPriceSol);
    cashSol += remSol;
    pos.realizedSol += remSol;
    closedTrades += 1;
    if (pos.realizedSol >= pos.costBasisSol) wins += 1;
  }

  const netSol = cashSol - initialSol;
  return {
    strategyId,
    name: strat.shortName,
    trades: closedTrades,
    wins,
    winRate: closedTrades ? Number(((wins / closedTrades) * 100).toFixed(1)) : 0,
    netSol: Number(netSol.toFixed(3)),
    roiPct: Number(((netSol / initialSol) * 100).toFixed(1)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(1)),
    bestTradeMult: Number(bestMult.toFixed(2)),
    markers: markers.slice(-6),
  };
}

module.exports = {
  STRATEGIES,
  getStrategy,
  listStrategies,
  computeEmaArray,
  computeRsi,
  scoreTokenOpportunity,
  evaluatePositionExit,
  backtestStrategyOnCandles,
};
