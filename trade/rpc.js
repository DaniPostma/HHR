'use strict';

const { isValidSolanaAddress } = require('./base58');

const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

async function rpcCall(rpcUrl, method, params = [], timeoutMs = 5000) {
  const t0 = Date.now();
  const res = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const pingMs = Date.now() - t0;
  if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
  const json = await res.json();
  if (json && json.error) throw new Error(json.error.message || JSON.stringify(json.error));
  return { result: json ? json.result : null, pingMs };
}

async function fetchWalletChainState(rpcUrl, ownerPubkey) {
  if (!isValidSolanaAddress(ownerPubkey)) {
    return { ok: false, error: 'Invalid Solana public key', solBalance: 0, pingMs: 0, tokens: [] };
  }
  const [slotRes, balRes, splRes, spl22Res] = await Promise.allSettled([
    rpcCall(rpcUrl, 'getSlot', [], 4500),
    rpcCall(rpcUrl, 'getBalance', [ownerPubkey, { commitment: 'confirmed' }], 4500),
    rpcCall(rpcUrl, 'getTokenAccountsByOwner', [ownerPubkey, { programId: TOKEN_PROGRAM }, { encoding: 'jsonParsed' }], 5000),
    rpcCall(rpcUrl, 'getTokenAccountsByOwner', [ownerPubkey, { programId: TOKEN_2022_PROGRAM }, { encoding: 'jsonParsed' }], 5000),
  ]);

  const pingMs = balRes.status === 'fulfilled'
    ? balRes.value.pingMs
    : (slotRes.status === 'fulfilled' ? slotRes.value.pingMs : 0);
  const slot = slotRes.status === 'fulfilled' ? Number(slotRes.value.result || 0) : 0;
  const lamports = balRes.status === 'fulfilled' && balRes.value.result
    ? Number(balRes.value.result.value || 0)
    : 0;

  const holdings = [];
  for (const r of [splRes, spl22Res]) {
    if (r.status !== 'fulfilled' || !r.value.result || !Array.isArray(r.value.result.value)) continue;
    for (const acc of r.value.result.value) {
      const info = acc && acc.account && acc.account.data && acc.account.data.parsed && acc.account.data.parsed.info;
      if (!info || !info.tokenAmount) continue;
      const uiAmount = Number(info.tokenAmount.uiAmount || 0);
      if (uiAmount <= 0) continue;
      holdings.push({
        mint: String(info.mint || ''),
        amountRaw: String(info.tokenAmount.amount || '0'),
        decimals: Number(info.tokenAmount.decimals || 6),
        uiAmount,
      });
    }
  }

  return {
    ok: balRes.status === 'fulfilled' || slotRes.status === 'fulfilled',
    slot,
    pingMs,
    solBalance: lamports / 1e9,
    lamports,
    tokens: holdings,
  };
}

async function auditMintSafety(rpcUrl, mintAddress) {
  if (!isValidSolanaAddress(mintAddress)) {
    return { ok: false, safeScore: 0, mintRevoked: false, freezeRevoked: false, top5Pct: 100, flags: ['Invalid Mint'] };
  }
  try {
    const [acctRes, largestRes] = await Promise.allSettled([
      rpcCall(rpcUrl, 'getAccountInfo', [mintAddress, { encoding: 'jsonParsed' }], 4000),
      rpcCall(rpcUrl, 'getTokenLargestAccounts', [mintAddress], 4000),
    ]);
    const info = acctRes.status === 'fulfilled'
      ? acctRes.value.result && acctRes.value.result.value && acctRes.value.result.value.data
        && acctRes.value.result.value.data.parsed && acctRes.value.result.value.data.parsed.info
      : null;
    if (!info) {
      return { ok: false, safeScore: 45, mintRevoked: false, freezeRevoked: false, top5Pct: 0, flags: ['Mint Unindexed'] };
    }
    const mintRevoked = info.mintAuthority === null;
    const freezeRevoked = info.freezeAuthority === null;
    const supply = Number(info.supply || 0);
    let top5Pct = 0;
    if (supply > 0 && largestRes.status === 'fulfilled' && largestRes.value.result && Array.isArray(largestRes.value.result.value)) {
      const top5Sum = largestRes.value.result.value.slice(0, 5).reduce((s, a) => s + Number(a.amount || 0), 0);
      top5Pct = Number(((top5Sum / supply) * 100).toFixed(1));
    }

    const flags = [];
    let score = 100;
    if (!mintRevoked) { score -= 35; flags.push('Mint Authority Active'); }
    if (!freezeRevoked) { score -= 45; flags.push('Freeze Authority Active'); }
    if (top5Pct > 55) { score -= 20; flags.push(`High Top-5 (${top5Pct}%)`); }
    if (!flags.length) flags.push('Mint & Freeze Revoked');

    return {
      ok: true,
      decimals: Number(info.decimals || 6),
      safeScore: Math.max(0, score),
      mintRevoked,
      freezeRevoked,
      top5Pct,
      flags,
    };
  } catch (err) {
    return { ok: false, safeScore: 50, mintRevoked: false, freezeRevoked: false, top5Pct: 0, flags: [err.message] };
  }
}

async function sendSignedSolanaTx(rpcUrl, signedBase64, options = {}) {
  const skipPreflight = options.skipPreflight !== false;
  const { result, pingMs } = await rpcCall(rpcUrl, 'sendTransaction', [
    signedBase64,
    { encoding: 'base64', skipPreflight, preflightCommitment: 'processed', maxRetries: 3 },
  ], 9000);
  return { signature: String(result || ''), pingMs };
}

module.exports = {
  rpcCall,
  fetchWalletChainState,
  auditMintSafety,
  sendSignedSolanaTx,
};
