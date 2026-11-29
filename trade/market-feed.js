'use strict';

const { isValidSolanaAddress } = require('./base58');

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const PALETTE_COLORS = ['#4C6EF5', '#FF922B', '#12B886', '#7950F2', '#0CA678', '#F76707', '#228BE6', '#845EF7'];

async function fetchJsonSafe(url, timeoutMs = 4500) {
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': 'hhr-trade/1.4', accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function colorForSymbol(sym) {
  let h = 0;
  for (let i = 0; i < sym.length; i += 1) h = (h * 31 + sym.charCodeAt(i)) >>> 0;
  return PALETTE_COLORS[h % PALETTE_COLORS.length];
}

function normalizeDexPair(pair, sourceHint = 'dexscreener') {
  if (!pair || pair.chainId !== 'solana' || !pair.baseToken || !pair.baseToken.address) return null;
  const mint = String(pair.baseToken.address);
  if (mint === SOL_MINT) return null;
  const rawSym = String(pair.baseToken.symbol || mint.slice(0, 5)).replace(/^\$+/, '');
  const symbol = `$${rawSym}`;
  const priceUsd = Number(pair.priceUsd || 0);
  const priceSol = Number(pair.priceNative || 0);
  const m5 = (pair.txns && pair.txns.m5) || {};
  const h1 = (pair.txns && pair.txns.h1) || {};
  const vol = pair.volume || {};
  const chg = pair.priceChange || {};
  const mcap = Number(pair.marketCap || pair.fdv || 0);
  const liqUsd = Number((pair.liquidity && pair.liquidity.usd) || 0);
  const buys5m = Number(m5.buys || 0);
  const sells5m = Number(m5.sells || 0);
  const buys1h = Number(h1.buys || 0);
  const sells1h = Number(h1.sells || 0);
  const vol5mUsd = Number(vol.m5 || 0);
  const vol1hUsd = Number(vol.h1 || 0);
  const vol24hUsd = Number(vol.h24 || 0);
  const isPump = mint.endsWith('pump') || String(pair.dexId || '').toLowerCase().includes('pump');
  const curvePct = pair.dexId === 'pumpswap' || pair.dexId === 'raydium'
    ? 100
    : Math.max(5, Math.min(99, Math.round((mcap / 69000) * 100)));

  return {
    mint,
    symbol,
    name: String(pair.baseToken.name || rawSym),
    pairAddress: String(pair.pairAddress || ''),
    dexId: String(pair.dexId || 'solana'),
    priceUsd,
    priceSol,
    change5m: Number(chg.m5 || 0),
    change1h: Number(chg.h1 || 0),
    change24h: Number(chg.h24 || 0),
    vol5mUsd,
    vol1hUsd,
    vol24hUsd,
    buys5m,
    sells5m,
    buys1h,
    sells1h,
    liquidityUsd: liqUsd,
    marketCapUsd: mcap,
    bondingCurvePct: curvePct,
    complete: curvePct >= 100 || pair.dexId === 'pumpswap' || pair.dexId === 'raydium',
    isPumpFun: isPump,
    createdAt: Number(pair.pairCreatedAt || 0),
    source: sourceHint,
    color: colorForSymbol(symbol),
  };
}

function normalizePumpCoin(coin, solUsdPrice = 150) {
  if (!coin || !coin.mint) return null;
  const mint = String(coin.mint);
  const rawSym = String(coin.symbol || mint.slice(0, 5)).replace(/^\$+/, '');
  const symbol = `$${rawSym}`;
  const mcapUsd = Number(coin.usd_market_cap || coin.market_cap_usd || (Number(coin.market_cap || 0) * solUsdPrice) || 0);
  const totalSupply = Number(coin.total_supply || 1e15) / 1e6;
  const priceUsd = totalSupply > 0 ? mcapUsd / totalSupply : 0;
  const priceSol = solUsdPrice > 0 ? priceUsd / solUsdPrice : 0;
  const complete = Boolean(coin.complete);
  const curvePct = complete ? 100 : Math.max(8, Math.min(99, Math.round((mcapUsd / 69000) * 100)));
  const createdMs = Number(coin.created_timestamp || 0);
  const ageMin = createdMs > 0 ? Math.max(1, Math.round((Date.now() - createdMs) / 60000)) : 30;
  const liqUsd = Number(coin.canonical_pool_liquidity_usd || 0);

  return {
    mint,
    symbol,
    name: String(coin.name || rawSym),
    pairAddress: String(coin.pool_address || coin.raydium_pool || coin.bonding_curve || ''),
    dexId: complete ? 'pumpswap' : 'pump.fun',
    priceUsd,
    priceSol,
    change5m: 0,
    change1h: 0,
    change24h: 0,
    vol5mUsd: 0,
    vol1hUsd: 0,
    vol24hUsd: 0,
    buys5m: 0,
    sells5m: 0,
    buys1h: 0,
    sells1h: 0,
    liquidityUsd: liqUsd,
    marketCapUsd: mcapUsd,
    bondingCurvePct: curvePct,
    complete,
    isPumpFun: true,
    createdAt: createdMs,
    ageMin,
    replies: Number(coin.reply_count || 0),
    source: 'pump.fun',
    color: colorForSymbol(symbol),
  };
}

async function fetchSolUsdPrice() {
  const data = await fetchJsonSafe(`https://api.dexscreener.com/latest/dex/tokens/${SOL_MINT}`, 3500);
  if (data && Array.isArray(data.pairs) && data.pairs.length) {
    const usdPair = data.pairs.find((p) => p.quoteToken && /USDC|USDT/.test(p.quoteToken.symbol || '')) || data.pairs[0];
    const px = Number(usdPair && usdPair.priceUsd);
    if (px > 10 && px < 2000) return px;
  }
  return 175;
}

async function fetchLiveMarketSnapshot() {
  const [solUsdPrice, boostsRaw, pumpHotRaw, pumpRecentRaw, dexSearchRaw] = await Promise.all([
    fetchSolUsdPrice(),
    fetchJsonSafe('https://api.dexscreener.com/token-boosts/top/v1', 4500),
    fetchJsonSafe('https://frontend-api-v3.pump.fun/coins?offset=0&limit=12&sort=market_cap&order=DESC&complete=false&includeNsfw=false', 4500),
    fetchJsonSafe('https://frontend-api-v3.pump.fun/coins?offset=0&limit=10&sort=last_trade_timestamp&order=DESC&includeNsfw=false', 4500),
    fetchJsonSafe('https://api.dexscreener.com/latest/dex/search?q=pumpswap', 4500),
  ]);

  const boostedMints = Array.isArray(boostsRaw)
    ? boostsRaw.filter((b) => b && b.chainId === 'solana' && b.tokenAddress).slice(0, 14).map((b) => b.tokenAddress)
    : [];
  const pumpMints = [
    ...(Array.isArray(pumpHotRaw) ? pumpHotRaw.map((c) => c && c.mint) : []),
    ...(Array.isArray(pumpRecentRaw) ? pumpRecentRaw.map((c) => c && c.mint) : []),
  ].filter(Boolean);

  const uniqueBatchMints = Array.from(new Set([...boostedMints, ...pumpMints])).slice(0, 28);
  let dexBatchPairs = [];
  if (uniqueBatchMints.length) {
    const dt = await fetchJsonSafe(`https://api.dexscreener.com/tokens/v1/solana/${uniqueBatchMints.join(',')}`, 4500);
    if (Array.isArray(dt)) dexBatchPairs = dt;
  }

  const byMint = new Map();
  const upsert = (tok) => {
    if (!tok || !tok.mint || tok.priceUsd <= 0) return;
    const prev = byMint.get(tok.mint);
    if (!prev || (tok.vol24hUsd > prev.vol24hUsd) || (tok.source.startsWith('dexscreener') && !prev.source.startsWith('dexscreener'))) {
      byMint.set(tok.mint, tok);
    }
  };

  for (const p of dexBatchPairs) upsert(normalizeDexPair(p, 'dexscreener-boost'));
  if (dexSearchRaw && Array.isArray(dexSearchRaw.pairs)) {
    for (const p of dexSearchRaw.pairs.slice(0, 16)) upsert(normalizeDexPair(p, 'dexscreener-pumpswap'));
  }

  const graduating = [];
  if (Array.isArray(pumpHotRaw)) {
    for (const c of pumpHotRaw) {
      const n = normalizePumpCoin(c, solUsdPrice);
      if (n) {
        const enriched = byMint.get(n.mint);
        const merged = enriched ? { ...enriched, bondingCurvePct: n.bondingCurvePct, complete: n.complete, isPumpFun: true, replies: n.replies } : n;
        byMint.set(n.mint, merged);
        graduating.push(merged);
      }
    }
  }
  if (Array.isArray(pumpRecentRaw)) {
    for (const c of pumpRecentRaw) {
      const n = normalizePumpCoin(c, solUsdPrice);
      if (n && !byMint.has(n.mint)) byMint.set(n.mint, n);
    }
  }

  const all = Array.from(byMint.values());
  const radar = all
    .slice()
    .sort((a, b) => (b.vol5mUsd + b.buys5m * 300) - (a.vol5mUsd + a.buys5m * 300))
    .slice(0, 10);

  const pumpfun = (graduating.length ? graduating : all.filter((t) => t.isPumpFun))
    .slice()
    .sort((a, b) => b.bondingCurvePct - a.bondingCurvePct)
    .slice(0, 8);

  return {
    ok: all.length > 0,
    solUsdPrice,
    fetchedAt: new Date().toISOString(),
    tokens: all,
    radar,
    pumpfun,
  };
}

async function searchLiveTokens(query) {
  const q = String(query || '').trim();
  if (!q) return [];
  if (isValidSolanaAddress(q)) {
    const [dexRaw, pumpRaw, solUsd] = await Promise.all([
      fetchJsonSafe(`https://api.dexscreener.com/tokens/v1/solana/${q}`, 4500),
      fetchJsonSafe(`https://frontend-api-v3.pump.fun/coins/${q}`, 4500),
      fetchSolUsdPrice(),
    ]);
    const out = [];
    if (Array.isArray(dexRaw)) {
      for (const p of dexRaw) {
        const n = normalizeDexPair(p, 'dexscreener-ca');
        if (n) out.push(n);
      }
    }
    if (!out.length && pumpRaw && pumpRaw.mint) {
      const n = normalizePumpCoin(pumpRaw, solUsd);
      if (n) out.push(n);
    }
    return out;
  }

  const searchRaw = await fetchJsonSafe(`https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(q)}`, 4500);
  const seen = new Set();
  const out = [];
  if (searchRaw && Array.isArray(searchRaw.pairs)) {
    for (const p of searchRaw.pairs) {
      const n = normalizeDexPair(p, 'dexscreener-search');
      if (n && !seen.has(n.mint)) {
        seen.add(n.mint);
        out.push(n);
      }
      if (out.length >= 12) break;
    }
  }
  return out;
}

function mapTimeframeToGecko(tf) {
  switch (String(tf || '5m')) {
    case '1m': return { path: 'minute', agg: 1 };
    case '15m': return { path: 'minute', agg: 15 };
    case '1h': return { path: 'hour', agg: 1 };
    case '4h': return { path: 'hour', agg: 4 };
    case '5m':
    default: return { path: 'minute', agg: 5 };
  }
}

const OHLCV_CACHE = new Map();
const OHLCV_TTL_MS = 20000;

async function fetchPoolOhlcv(pairAddress, timeframe = '5m', limit = 72) {
  if (!isValidSolanaAddress(pairAddress)) return [];
  const cacheKey = `${pairAddress}:${timeframe}:${limit}`;
  const cached = OHLCV_CACHE.get(cacheKey);
  if (cached && (Date.now() - cached.ts) < OHLCV_TTL_MS) {
    return cached.candles;
  }
  const { path: seg, agg } = mapTimeframeToGecko(timeframe);
  const url = `https://api.geckoterminal.com/api/v2/networks/solana/pools/${pairAddress}/ohlcv/${seg}?aggregate=${agg}&limit=${limit}`;
  const json = await fetchJsonSafe(url, 4500);
  const rawList = json && json.data && json.data.attributes && json.data.attributes.ohlcv_list;
  if (!Array.isArray(rawList) || !rawList.length) return [];

  // GeckoTerminal returns newest-first `[ts_sec, o, h, l, c, v]`; reverse to chronological oldest-first
  const candles = rawList
    .slice()
    .reverse()
    .map((row) => ({
      t: Number(row[0]) * 1000,
      o: Number(row[1]),
      h: Number(row[2]),
      l: Number(row[3]),
      c: Number(row[4]),
      v: Number(row[5]),
    }))
    .filter((c) => Number.isFinite(c.c) && c.c > 0);
  if (candles.length) {
    if (OHLCV_CACHE.size > 48) OHLCV_CACHE.clear();
    OHLCV_CACHE.set(cacheKey, { ts: Date.now(), candles });
  }
  return candles;
}

module.exports = {
  SOL_MINT,
  normalizeDexPair,
  normalizePumpCoin,
  fetchSolUsdPrice,
  fetchLiveMarketSnapshot,
  searchLiveTokens,
  fetchPoolOhlcv,
};
