'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { encodeBase58 } = require('./base58');

const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

function getHhrDir() {
  return path.join(process.env.HOME || os.homedir(), '.hhr');
}

function getWalletPath() {
  return path.join(getHhrDir(), 'trade-wallet.json');
}

function getConfigPath() {
  return path.join(getHhrDir(), 'trade-config.json');
}

function rawKeysFromKeyPair(publicKey, privateKey) {
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const pkcs8 = privateKey.export({ type: 'pkcs8', format: 'der' });
  const pub32 = Buffer.from(spki.subarray(spki.length - 32));
  const seed32 = Buffer.from(pkcs8.subarray(pkcs8.length - 32));
  const secret64 = Buffer.concat([seed32, pub32]);
  return {
    pub32,
    seed32,
    secret64,
    publicKeyB58: encodeBase58(pub32),
    pkcs8DerB64: pkcs8.toString('base64'),
  };
}

function privateKeyFromRecord(record) {
  if (record && record.pkcs8DerB64) {
    return crypto.createPrivateKey({
      key: Buffer.from(record.pkcs8DerB64, 'base64'),
      type: 'pkcs8',
      format: 'der',
    });
  }
  if (record && record.secret64B58) {
    const { decodeBase58 } = require('./base58');
    const sec = decodeBase58(record.secret64B58);
    const seed32 = sec.subarray(0, 32);
    const der = Buffer.concat([ED25519_PKCS8_PREFIX, seed32]);
    return crypto.createPrivateKey({ key: der, type: 'pkcs8', format: 'der' });
  }
  throw new Error('Wallet missing key material');
}

function loadOrCreateWallet(customPath = null) {
  const filePath = customPath || getWalletPath();
  if (fs.existsSync(filePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && parsed.publicKey && (parsed.pkcs8DerB64 || parsed.secret64B58)) {
        return { ...parsed, filePath, created: false };
      }
    } catch (_) {}
  }

  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const keys = rawKeysFromKeyPair(publicKey, privateKey);
  const record = {
    version: 1,
    chain: 'solana',
    publicKey: keys.publicKeyB58,
    pkcs8DerB64: keys.pkcs8DerB64,
    createdAt: new Date().toISOString(),
  };
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, filePath);
  return { ...record, filePath, created: true };
}

function exportSecretKeyBase58(walletRecord) {
  const privObj = privateKeyFromRecord(walletRecord);
  const pubObj = crypto.createPublicKey(privObj);
  const { secret64 } = rawKeysFromKeyPair(pubObj, privObj);
  return encodeBase58(secret64);
}

function readCompactU16(buf, offset = 0) {
  const b0 = buf[offset];
  if (b0 < 0x80) return { value: b0, size: 1 };
  const b1 = buf[offset + 1];
  if (b1 < 0x80) return { value: (b0 & 0x7f) | (b1 << 7), size: 2 };
  const b2 = buf[offset + 2];
  return { value: (b0 & 0x7f) | ((b1 & 0x7f) << 7) | (b2 << 14), size: 3 };
}

// Signs an unsigned serialized Solana Legacy or VersionedTransaction (v0) natively
// in slot 0 using Node Ed25519 crypto, verifying the produced signature before returning.
function signSolanaTransaction(txInput, walletRecord, signerIndex = 0) {
  const raw = Buffer.isBuffer(txInput) ? Buffer.from(txInput) : Buffer.from(String(txInput || ''), 'base64');
  if (raw.length < 70) throw new Error('Serialized Solana transaction too short');

  const { value: numSigs, size: lenBytes } = readCompactU16(raw, 0);
  if (numSigs < 1 || signerIndex >= numSigs) {
    throw new Error(`Invalid signature slot count (${numSigs})`);
  }
  const msgOffset = lenBytes + numSigs * 64;
  if (msgOffset >= raw.length) throw new Error('Malformed Solana transaction header');

  const messageBytes = raw.subarray(msgOffset);
  const privKey = privateKeyFromRecord(walletRecord);
  const pubKey = crypto.createPublicKey(privKey);
  const signature = crypto.sign(null, messageBytes, privKey);
  if (!crypto.verify(null, messageBytes, pubKey, signature)) {
    throw new Error('Local Ed25519 signature verification failed');
  }

  const signed = Buffer.from(raw);
  signature.copy(signed, lenBytes + signerIndex * 64);

  return {
    signedBase64: signed.toString('base64'),
    signedBuffer: signed,
    txSignature: encodeBase58(signature),
    numSignatures: numSigs,
  };
}

const DEFAULT_TRADE_CONFIG = Object.freeze({
  rpcUrl: process.env.HHR_SOLANA_RPC || 'https://api.mainnet-beta.solana.com',
  strategyId: 'fomo_velocity_breakout',
  executionMode: 'paper', // 'paper' | 'live'
  zeroPrompt: true,
  maxTradeSol: 1.5,
  slippagePct: 2.0,
  priorityFeeSol: 0.0005,
  priorityLabel: 'Ultra-High',
  paperStartingSol: 15.0,
});

function readTradeConfig(customPath = null) {
  const filePath = customPath || getConfigPath();
  let saved = {};
  if (fs.existsSync(filePath)) {
    try { saved = JSON.parse(fs.readFileSync(filePath, 'utf8')) || {}; } catch (_) {}
  }
  return {
    rpcUrl: typeof saved.rpcUrl === 'string' && /^https?:\/\//i.test(saved.rpcUrl) ? saved.rpcUrl.trim() : DEFAULT_TRADE_CONFIG.rpcUrl,
    strategyId: typeof saved.strategyId === 'string' && saved.strategyId ? saved.strategyId : DEFAULT_TRADE_CONFIG.strategyId,
    executionMode: saved.executionMode === 'live' ? 'live' : 'paper',
    zeroPrompt: typeof saved.zeroPrompt === 'boolean' ? saved.zeroPrompt : DEFAULT_TRADE_CONFIG.zeroPrompt,
    maxTradeSol: Number(saved.maxTradeSol) > 0 ? Number(saved.maxTradeSol) : DEFAULT_TRADE_CONFIG.maxTradeSol,
    slippagePct: Number(saved.slippagePct) > 0 ? Number(saved.slippagePct) : DEFAULT_TRADE_CONFIG.slippagePct,
    priorityFeeSol: Number(saved.priorityFeeSol) >= 0 ? Number(saved.priorityFeeSol) : DEFAULT_TRADE_CONFIG.priorityFeeSol,
    priorityLabel: typeof saved.priorityLabel === 'string' && saved.priorityLabel ? saved.priorityLabel : DEFAULT_TRADE_CONFIG.priorityLabel,
    paperStartingSol: Number(saved.paperStartingSol) > 0 ? Number(saved.paperStartingSol) : DEFAULT_TRADE_CONFIG.paperStartingSol,
  };
}

function writeTradeConfig(patch = {}, customPath = null) {
  const filePath = customPath || getConfigPath();
  const next = { ...readTradeConfig(filePath), ...patch };
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, filePath);
  return next;
}

module.exports = {
  getWalletPath,
  getConfigPath,
  loadOrCreateWallet,
  exportSecretKeyBase58,
  signSolanaTransaction,
  readTradeConfig,
  writeTradeConfig,
  DEFAULT_TRADE_CONFIG,
};
