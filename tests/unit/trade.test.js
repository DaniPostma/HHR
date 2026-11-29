'use strict';

const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function runTradeTests() {
  const tuiRoot = path.join(__dirname, '..', '..');
  const binPath = path.join(tuiRoot, 'bin', 'hhr.js');

  // 1. CLI --trade --help & arg parsing
  const helpOut = execFileSync('node', [binPath, '--trade', '--help'], { cwd: tuiRoot, encoding: 'utf8' });
  assert.ok(helpOut.includes('--trade') && helpOut.includes('wallet') && helpOut.includes('backtest'));

  const { parseTradeArgs } = require('../../src/cli/launch-trade');
  const p1 = parseTradeArgs(['--trade', 'hub', '--compact']);
  assert.strictEqual(p1.view, 'hub');
  assert.strictEqual(p1.compact, true);
  const p2 = parseTradeArgs(['--trade', 'backtest', 'BONK']);
  assert.strictEqual(p2.subcmd, 'backtest');
  assert.strictEqual(p2.query, 'BONK');

  // 2. Base58 & QR Version 3-L SVG generator
  const { encodeBase58, decodeBase58, isValidSolanaAddress, shortenAddress } = require('../../trade/base58');
  const rand32 = crypto.randomBytes(32);
  const addr = encodeBase58(rand32);
  assert.ok(isValidSolanaAddress(addr));
  assert.deepStrictEqual(decodeBase58(addr), rand32);
  assert.strictEqual(isValidSolanaAddress('not-a-valid-address!'), false);
  assert.ok(shortenAddress(addr).includes('...'));

  const { encodeQrVersion3L, renderQrSvg } = require('../../trade/qr-svg');
  const qrMat = encodeQrVersion3L(addr);
  assert.strictEqual(qrMat.length, 29);
  const qrSvg = renderQrSvg(addr, 152);
  assert.ok(qrSvg.includes('<svg') && qrSvg.includes('<path d="M'));

  // 3. Wallet creation, persistence, key export & Solana VersionedTransaction signing
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hhr-trade-test-'));
  try {
    const walletPath = path.join(tmpDir, 'trade-wallet.json');
    const cfgPath = path.join(tmpDir, 'trade-config.json');
    const {
      loadOrCreateWallet,
      exportSecretKeyBase58,
      signSolanaTransaction,
      readTradeConfig,
      writeTradeConfig,
    } = require('../../trade/wallet');

    const w1 = loadOrCreateWallet(walletPath);
    assert.strictEqual(w1.created, true);
    assert.ok(isValidSolanaAddress(w1.publicKey));
    const w2 = loadOrCreateWallet(walletPath);
    assert.strictEqual(w2.created, false);
    assert.strictEqual(w2.publicKey, w1.publicKey);
    const secB58 = exportSecretKeyBase58(w1);
    assert.strictEqual(decodeBase58(secB58).length, 64);

    // Build mock serialized Solana v0 transaction: [1 sigCount, 64-byte empty sig, message...]
    const msg = Buffer.concat([Buffer.from([0x80, 1, 0, 1]), rand32, Buffer.alloc(40, 0x22)]);
    const unsigned = Buffer.concat([Buffer.from([1]), Buffer.alloc(64, 0), msg]);
    const signed = signSolanaTransaction(unsigned, w1, 0);
    assert.strictEqual(decodeBase58(signed.txSignature).length, 64);
    assert.ok(signed.signedBase64.length > 80);

    const cfgNext = writeTradeConfig({ executionMode: 'paper', maxTradeSol: 2.5, strategyId: 'dip_reclaim_scalper' }, cfgPath);
    assert.strictEqual(cfgNext.maxTradeSol, 2.5);
    assert.strictEqual(readTradeConfig(cfgPath).strategyId, 'dip_reclaim_scalper');

    // 4. Quantitative Strategy Scoring, Breakeven Ratchet, Moonbag Trailing, and Backtester
    const {
      listStrategies,
      scoreTokenOpportunity,
      evaluatePositionExit,
      backtestStrategyOnCandles,
    } = require('../../trade/strategy-engine');
    assert.strictEqual(listStrategies().length, 4);

    const bullToken = {
      mint: addr,
      symbol: '$TEST',
      priceUsd: 0.001,
      priceSol: 0.000015,
      change5m: 42,
      vol5mUsd: 48000,
      vol1hUsd: 120000,
      marketCapUsd: 240000,
      liquidityUsd: 45000,
      buys5m: 95,
      sells5m: 28,
      bondingCurvePct: 100,
      complete: true,
    };
    const evalRes = scoreTokenOpportunity(bullToken, 'fomo_velocity_breakout', { freezeRevoked: true, mintRevoked: true, top5Pct: 18 });
    assert.strictEqual(evalRes.signal, 'AI BUY SIGNAL');
    assert.ok(evalRes.score >= 70);

    const pos = { entryPriceSol: 0.00001, peakPriceSol: 0.000015, tp1Done: false, tp2Done: false };
    assert.strictEqual(evaluatePositionExit(pos, 0.0000145, 'fomo_velocity_breakout').action, 'TP1');
    assert.strictEqual(evaluatePositionExit({ entryPriceSol: 0.00001, peakPriceSol: 0.0000135, tp1Done: false }, 0.0000101, 'fomo_velocity_breakout').action, 'BREAKEVEN');
    assert.strictEqual(evaluatePositionExit({ entryPriceSol: 0.00001, peakPriceSol: 0.0001, tp1Done: true, tp2Done: true }, 0.000075, 'fomo_velocity_breakout').action, 'TRAIL_STOP');

    // Realistic consolidation + breakout ramp candles for deterministic backtester verification
    const rampCandles = [];
    let p = 0.001;
    for (let i = 0; i < 60; i += 1) {
      const o = p;
      const delta = i < 26 ? ((i % 2 === 0 ? 1 : -0.9) * 0.008) : 0.048;
      const c = Math.max(0.0005, o * (1 + delta));
      rampCandles.push({
        t: i * 300000,
        o,
        h: Math.max(o, c) * 1.01,
        l: Math.min(o, c) * 0.99,
        c,
        v: i >= 26 ? 65000 : 12000,
      });
      p = c;
    }
    const bt = backtestStrategyOnCandles(rampCandles, 'fomo_velocity_breakout', 10);
    assert.ok(bt.trades >= 1 && bt.netSol > 0, `Expected positive trend capture backtest, got ${JSON.stringify(bt)}`);

    // 5. Paper Execution Engine
    const { createPaperPortfolio, executePaperOrder } = require('../../trade/executor');
    const paper = createPaperPortfolio(10);
    const buyFill = executePaperOrder({
      side: 'buy',
      solAmount: 1.0,
      token: bullToken,
      config: { maxTradeSol: 5, slippagePct: 1.5, priorityFeeSol: 0.0005 },
      paper,
    });
    assert.strictEqual(buyFill.ok, true);
    assert.ok(paper.solBalance < 9.0);
    const sellFill = executePaperOrder({
      side: 'sell',
      sellFrac: 1,
      token: { ...bullToken, priceUsd: bullToken.priceUsd * 2, priceSol: bullToken.priceSol * 2 },
      config: { slippagePct: 1.5, priorityFeeSol: 0.0005 },
      paper,
    });
    assert.strictEqual(sellFill.ok, true);
    assert.ok(sellFill.pnlSol > 0.8 && paper.solBalance > 10.8);

    // 6. Native C++ addon + HTML bundle + inline JS syntax
    const { loadAddon } = require('../../trade/native/trade-host');
    const addon = loadAddon();
    const probe = addon.probe();
    assert.strictEqual(probe.ok, true);

    const html = addon.renderHtml();
    for (const token of [
      '#FFFFFF', '#F8F9FA', '#E9ECEF', '#4C6EF5', '#12B886', '#FF922B',
      'AUTONOMOUS AI TERMINAL • LIVE', '$FOMO_CAT', 'HHR-TRADER v1.4',
      'FOMO RADAR', 'PUMP.FUN POPULAR', 'BUY (SOL)', 'SELL (TOKEN)',
      'wallet-backdrop', 'Scan to Deposit SOL',
    ]) {
      assert.ok(html.includes(token), `Missing expected trade UI token: ${token}`);
    }
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    assert.strictEqual(scripts.length, 2);
    for (const s of scripts) new Function(s);

    // 7. Bridge session wiring test
    const emitted = [];
    const { createTradeBridgeSession } = require('../../trade/bridge');
    const session = createTradeBridgeSession((m) => emitted.push(m), {
      walletPath,
      configPath: cfgPath,
      disablePolling: true,
    });
    session.state.tokensByMint.set(bullToken.mint, bullToken);
    await session.executeOrder({ side: 'buy', solAmount: 0.5, token: bullToken });
    assert.ok(emitted.some((e) => e.op === 'order_result' && e.ok === true));
    session.dispose();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 8. CLI --trade --selftest
  const st = JSON.parse(execFileSync('node', [binPath, '--trade', '--selftest'], { cwd: tuiRoot, encoding: 'utf8' }));
  assert.strictEqual(st.ok, true);
  assert.strictEqual(st.mode, 'trade');

  return { ok: true };
}

module.exports = { runTradeTests };
