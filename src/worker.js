'use strict';

const { parentPort, workerData } = require('worker_threads');
const { Wallet, ECDSA } = require('xahau');

const BATCH_SIZE = workerData.batchSize || 500;
// Optional rest (ms) between batches to cap heat / keep the system responsive.
const THROTTLE_MS = workerData.throttleMs || 0;

function generateBatch() {
  const batch = new Array(BATCH_SIZE);
  for (let i = 0; i < BATCH_SIZE; i++) {
    const wallet = Wallet.generate(ECDSA.ed25519);
    batch[i] = [wallet.classicAddress, wallet.seed];
  }
  parentPort.postMessage(batch);
}

// Ping-pong protocol: the main thread requests a batch, the worker generates it
// and sends it back. This way batches never pile up in memory if SQLite falls behind.
parentPort.on('message', (msg) => {
  if (msg === 'stop') {
    process.exit(0);
  }
  if (THROTTLE_MS > 0) {
    // Let the CPU idle between batches so it never runs at 100% sustained.
    setTimeout(generateBatch, THROTTLE_MS);
  } else {
    generateBatch();
  }
});
