'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { signSolanaTransaction } = require('./wallet');
const { fetchWalletChainState, auditMintSafety, sendSignedSolanaTx } = require('./rpc');

const SOL_MINT = 'So11111111111111111111111111111111111111112';

function getPaperStatePath() {
  return path.join(process.env.HOME || os.homedir(), '.hhr', 'trade-paper-state.json');
}

function createPaperPortfolio(startingSol = 15.0) {
  return {
    startingSol,
    solBalance: startingSol,
    realizedPnlSol: 0,
    totalTrades: 0,
    winningTrades: 0,
    positions: {}, // mint -> { mint, symbol, qty, entryPriceUsd, entryPriceSol, peakPriceSol, costBasisSol, tp1Done, tp2Done, realizedSol }
    history: [],
  };
}

function loadPaperPortfolio(startingSol = 15.0, customPath = null) {
  const filePath = customPath || getPaperStatePath();
  if (fs.existsSync(filePath)) {
    try {
      const saved = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (saved && typeof saved.solBalance === 'number' && saved.positions && typeof saved.positions === 'object') {
        return {
          startingSol: Number(saved.startingSol || startingSol),
          solBalance: Number(saved.solBalance),
          realizedPnlSol: Number(saved.realizedPnlSol || 0),
          totalTrades: Number(saved.totalTrades || 0),
          winningTrades: Number(saved.winningTrades || 0),
          positions: saved.positions,
          history: Array.isArray(saved.history) ? saved.history.slice(0, 60) : [],
        };
      }
    } catch (_) {}
  }
  return createPaperPortfolio(startingSol);
}

function savePaperPortfolio(paper, customPath = null) {
  const filePath = customPath || getPaperStatePath();
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    const tmp = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(paper, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, filePath);
  } catch (_) {}
}

function executePaperOrder({ side, solAmount, sellFrac = null, token, config, paper }) {
  if (!token || !token.mint || !(token.priceUsd > 0)) {
    return { ok: false, error: 'Missing valid token quote' };
  }
  const pxUsd = Number(token.priceUsd);
  const pxSol = Number(token.priceSol) > 0 ? Number(token.priceSol) : (pxUsd / 70);
  const slip = Math.max(0.002, (Number(config.slippagePct || 1.5) / 100) * 0.35);
  const feeSol = Number(config.priorityFeeSol || 0.0005);

  if (side === 'buy') {
    const spendSol = Math.min(Number(solAmount || 0.5), Number(config.maxTradeSol || 5.0));
    if (!(spendSol > 0)) return { ok: false, error: 'Order SOL amount must be positive' };
    if (paper.solBalance < spendSol + feeSol) {
      return { ok: false, error: `Insufficient Paper SOL balance (${paper.solBalance.toFixed(3)} SOL)` };
    }
    const execPxUsd = pxUsd * (1 + slip);
    const execPxSol = pxSol * (1 + slip);
    const qty = spendSol / execPxSol;

    paper.solBalance -= (spendSol + feeSol);
    paper.totalTrades += 1;

    const prev = paper.positions[token.mint];
    if (prev) {
      const totalQty = prev.qty + qty;
      const totalCost = prev.costBasisSol + spendSol;
      prev.qty = totalQty;
      prev.costBasisSol = totalCost;
      prev.entryPriceSol = totalCost / totalQty;
      prev.entryPriceUsd = (prev.entryPriceUsd * (totalQty - qty) + execPxUsd * qty) / totalQty;
      prev.peakPriceSol = Math.max(prev.peakPriceSol, execPxSol);
    } else {
      paper.positions[token.mint] = {
        mint: token.mint,
        symbol: token.symbol,
        qty,
        entryPriceUsd: execPxUsd,
        entryPriceSol: execPxSol,
        peakPriceSol: execPxSol,
        costBasisSol: spendSol,
        tp1Done: false,
        tp2Done: false,
        realizedSol: 0,
      };
    }

    const fill = {
      ok: true,
      mode: 'paper',
      side: 'buy',
      mint: token.mint,
      symbol: token.symbol,
      solAmount: Number(spendSol.toFixed(4)),
      tokensQty: qty,
      fillPriceUsd: execPxUsd,
      fillPriceSol: execPxSol,
      txSignature: `PAPER-BUY-${Date.now().toString(36).toUpperCase()}`,
      at: new Date().toISOString(),
    };
    paper.history.unshift(fill);
    if (paper.history.length > 60) paper.history.pop();
    return fill;
  }

  // SELL
  const pos = paper.positions[token.mint];
  if (!pos || !(pos.qty > 0)) {
    return { ok: false, error: `No Paper position held in ${token.symbol}` };
  }
  const execPxUsd = pxUsd * (1 - slip);
  const execPxSol = pxSol * (1 - slip);
  const frac = sellFrac != null
    ? Math.max(0.05, Math.min(1, Number(sellFrac)))
    : Math.max(0.05, Math.min(1, (Number(solAmount || pos.costBasisSol) / Math.max(1e-9, pos.qty * execPxSol))));

  const sellQty = pos.qty * frac;
  const grossSol = sellQty * execPxSol;
  const netSol = Math.max(0, grossSol - feeSol);
  const costSlice = pos.costBasisSol * frac;
  const pnlSol = netSol - costSlice;

  paper.solBalance += netSol;
  paper.realizedPnlSol += pnlSol;
  paper.totalTrades += 1;
  if (pnlSol >= 0) paper.winningTrades += 1;

  pos.qty -= sellQty;
  pos.costBasisSol -= costSlice;
  pos.realizedSol += netSol;
  if (pos.qty <= 1e-6 || frac >= 0.99) {
    delete paper.positions[token.mint];
  }

  const fill = {
    ok: true,
    mode: 'paper',
    side: 'sell',
    mint: token.mint,
    symbol: token.symbol,
    solAmount: Number(netSol.toFixed(4)),
    tokensQty: sellQty,
    fillPriceUsd: execPxUsd,
    fillPriceSol: execPxSol,
    pnlSol: Number(pnlSol.toFixed(4)),
    txSignature: `PAPER-SELL-${Date.now().toString(36).toUpperCase()}`,
    at: new Date().toISOString(),
  };
  paper.history.unshift(fill);
  if (paper.history.length > 60) paper.history.pop();
  return fill;
}

async function buildJupiterSwapTx({ userPublicKey, inputMint, outputMint, amountRaw, slippageBps, priorityLamports }) {
  const quoteUrl = `https://lite-api.jup.ag/swap/v1/quote?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amountRaw}&slippageBps=${slippageBps}`;
  const qRes = await fetch(quoteUrl, { signal: AbortSignal.timeout(5500) });
  if (!qRes.ok) throw new Error(`Jupiter quote HTTP ${qRes.status}`);
  const quoteResponse = await qRes.json();
  if (!quoteResponse || quoteResponse.error) {
    throw new Error((quoteResponse && quoteResponse.error) || 'Jupiter quote failed');
  }

  const swRes = await fetch('https://lite-api.jup.ag/swap/v1/swap', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      quoteResponse,
      userPublicKey,
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true,
      prioritizationFeeLamports: priorityLamports,
    }),
    signal: AbortSignal.timeout(6500),
  });
  if (!swRes.ok) throw new Error(`Jupiter swap build HTTP ${swRes.status}`);
  const swData = await swRes.json();
  if (!swData || !swData.swapTransaction) {
    throw new Error((swData && swData.error) || 'Missing Jupiter swapTransaction');
  }
  return { rawTx: Buffer.from(swData.swapTransaction, 'base64'), quoteResponse };
}

async function buildPumpPortalTx({ userPublicKey, side, mint, amount, denominatedInSol, slippagePct, priorityFeeSol }) {
  const res = await fetch('https://pumpportal.fun/api/trade-local', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      publicKey: userPublicKey,
      action: side,
      mint,
      denominatedInSol: denominatedInSol ? 'true' : 'false',
      amount,
      slippage: Math.max(1, Math.round(slippagePct * 2)),
      priorityFee: priorityFeeSol,
      pool: 'pump',
    }),
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw new Error(`PumpPortal build HTTP ${res.status}`);
  const ab = await res.arrayBuffer();
  return Buffer.from(ab);
}

async function executeLiveMainnetOrder({ side, solAmount, sellFrac = 1, token, config, wallet }) {
  if (!token || !token.mint) return { ok: false, error: 'Invalid token mint' };
  const chainState = await fetchWalletChainState(config.rpcUrl, wallet.publicKey);
  if (!chainState.ok) return { ok: false, error: 'Solana RPC unreachable' };

  if (side === 'buy') {
    const spendSol = Math.min(Number(solAmount || 0.25), Number(config.maxTradeSol || 2.0));
    if (chainState.solBalance < spendSol + 0.0025) {
      return {
        ok: false,
        error: `Insufficient On-Chain SOL (${chainState.solBalance.toFixed(4)} SOL). Deposit SOL to ${wallet.publicKey} first.`,
      };
    }
    const safety = await auditMintSafety(config.rpcUrl, token.mint);
    if (safety.ok && !safety.freezeRevoked) {
      return { ok: false, error: `Safety Blocked ${token.symbol}: Freeze Authority still enabled!` };
    }
    const lamportsIn = Math.max(100000, Math.round(spendSol * 1e9));
    const priorityLamports = Math.round(Number(config.priorityFeeSol || 0.0005) * 1e9);
    const slippageBps = Math.max(50, Math.round(Number(config.slippagePct || 2) * 100));

    let rawTx;
    if (token.isPumpFun && !token.complete) {
      rawTx = await buildPumpPortalTx({
        userPublicKey: wallet.publicKey,
        side: 'buy',
        mint: token.mint,
        amount: spendSol,
        denominatedInSol: true,
        slippagePct: config.slippagePct || 2,
        priorityFeeSol: config.priorityFeeSol || 0.0005,
      });
    } else {
      const built = await buildJupiterSwapTx({
        userPublicKey: wallet.publicKey,
        inputMint: SOL_MINT,
        outputMint: token.mint,
        amountRaw: String(lamportsIn),
        slippageBps,
        priorityLamports,
      });
      rawTx = built.rawTx;
    }

    const signed = signSolanaTransaction(rawTx, wallet, 0);
    const sent = await sendSignedSolanaTx(config.rpcUrl, signed.signedBase64, { skipPreflight: true });
    return {
      ok: true,
      mode: 'live',
      side: 'buy',
      mint: token.mint,
      symbol: token.symbol,
      solAmount: spendSol,
      fillPriceUsd: token.priceUsd,
      fillPriceSol: token.priceSol,
      txSignature: sent.signature,
      explorerUrl: `https://solscan.io/tx/${sent.signature}`,
      at: new Date().toISOString(),
    };
  }

  // LIVE SELL
  const held = chainState.tokens.find((t) => t.mint === token.mint);
  if (!held || !(Number(held.amountRaw) > 0)) {
    return { ok: false, error: `No on-chain ${token.symbol} token balance found in ${wallet.publicKey}` };
  }
  const rawSellAmount = String(Math.max(1, Math.floor(Number(held.amountRaw) * Math.min(1, Math.max(0.05, sellFrac)))));
  const priorityLamports = Math.round(Number(config.priorityFeeSol || 0.0005) * 1e9);
  const slippageBps = Math.max(50, Math.round(Number(config.slippagePct || 2) * 100));

  let rawTx;
  if (token.isPumpFun && !token.complete) {
    rawTx = await buildPumpPortalTx({
      userPublicKey: wallet.publicKey,
      side: 'sell',
      mint: token.mint,
      amount: Math.round(Math.min(100, Math.max(5, sellFrac * 100))) + '%',
      denominatedInSol: false,
      slippagePct: config.slippagePct || 2,
      priorityFeeSol: config.priorityFeeSol || 0.0005,
    });
  } else {
    const built = await buildJupiterSwapTx({
      userPublicKey: wallet.publicKey,
      inputMint: token.mint,
      outputMint: SOL_MINT,
      amountRaw: rawSellAmount,
      slippageBps,
      priorityLamports,
    });
    rawTx = built.rawTx;
  }

  const signed = signSolanaTransaction(rawTx, wallet, 0);
  const sent = await sendSignedSolanaTx(config.rpcUrl, signed.signedBase64, { skipPreflight: true });
  return {
    ok: true,
    mode: 'live',
    side: 'sell',
    mint: token.mint,
    symbol: token.symbol,
    solAmount: Number((held.uiAmount * sellFrac * (token.priceSol || 0)).toFixed(4)),
    fillPriceUsd: token.priceUsd,
    fillPriceSol: token.priceSol,
    txSignature: sent.signature,
    explorerUrl: `https://solscan.io/tx/${sent.signature}`,
    at: new Date().toISOString(),
  };
}

module.exports = {
  getPaperStatePath,
  createPaperPortfolio,
  loadPaperPortfolio,
  savePaperPortfolio,
  executePaperOrder,
  executeLiveMainnetOrder,
};
