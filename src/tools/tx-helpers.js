'use strict';

const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');

function txDataDir() {
  const configured = process.env.HHR_TX_DATA_DIR;
  return configured && String(configured).trim() ? path.resolve(String(configured)) : path.join(os.homedir(), '.hhr');
}

function createTxController(txFactory) {
  if (!txFactory) return null;
  try {
    const tx = txFactory.createTx(txDataDir());
    const txId = `tools-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
    if (typeof tx.begin === 'function') tx.begin(txId);
    return { tx, txId, owns: true, staged: [] };
  } catch (_) {
    return null;
  }
}

function stageForRollback(options, target) {
  const controller = options && options.txController;
  if (!controller || !controller.tx || typeof controller.tx.stage !== 'function') return;
  try {
    controller.tx.stage(controller.txId, target);
    if (!controller.staged.includes(target)) controller.staged.push(target);
  } catch (_) {}
}

async function rollbackTxController(controller) {
  if (!controller || !controller.tx || typeof controller.tx.rollback !== 'function' || !controller.staged.length) return;
  try { await controller.tx.rollback(controller.txId); } catch (_) {}
}

async function commitTxController(controller) {
  if (!controller || !controller.tx || typeof controller.tx.commit !== 'function') return;
  try {
    if (typeof controller.tx.verifyStaged === 'function') {
      const missing = controller.tx.verifyStaged(controller.txId);
      if (Array.isArray(missing) && missing.length) {
        await rollbackTxController(controller);
        return;
      }
    }
    controller.tx.commit(controller.txId);
  } catch (_) {}
}

module.exports = {
  txDataDir,
  createTxController,
  stageForRollback,
  commitTxController,
  rollbackTxController,
};
