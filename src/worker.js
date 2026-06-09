'use strict';

const { parentPort, workerData } = require('worker_threads');
const { Wallet, ECDSA } = require('xahau');

const BATCH_SIZE = workerData.batchSize || 500;

// Ping-pong protocol: the main thread requests a batch, the worker generates it
// and sends it back. This way batches never pile up in memory if SQLite falls behind.
parentPort.on('message', (msg) => {
  if (msg === 'stop') {
    process.exit(0);
  }
  const batch = new Array(BATCH_SIZE);
  for (let i = 0; i < BATCH_SIZE; i++) {
    const wallet = Wallet.generate(ECDSA.ed25519);
    batch[i] = [wallet.classicAddress, wallet.seed];
  }
  parentPort.postMessage(batch);
});
