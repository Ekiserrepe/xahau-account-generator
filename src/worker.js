'use strict';
const { parentPort, workerData } = require('worker_threads');
const { randomBytes } = require('node:crypto');
const { encodeSeed } = require('xahau-address-codec');
const { deriveAddress, createMatcher } = require('./derive');
const batchSize = workerData.batchSize || 500;
const throttleMs = workerData.throttleMs || 0;
const isMatch = createMatcher(workerData.pattern, workerData.ci, workerData.contains);
let walletClass;
function generateBatch() {
  const matches = [];
  // Each candidate has 128 bits of CSPRNG entropy, obtained in one batch.
  const entropy = randomBytes(16 * batchSize);
  for (let i = 0; i < batchSize; i++) {
    const candidate = entropy.subarray(i * 16, (i + 1) * 16);
    const address = deriveAddress(candidate);
    if (!isMatch(address)) continue;
    const seed = encodeSeed(candidate, 'ed25519');
    // Independently verify every match with the SDK before saving it.
    walletClass ||= require('xahau').Wallet;
    if (walletClass.fromSeed(seed).classicAddress !== address) {
      throw new Error('Native derivation does not match the Xahau SDK');
    }
    matches.push([address, seed]);
  }
  parentPort.postMessage({ generated: batchSize, matches });
}
parentPort.on('message', (msg) => {
  if (msg === 'stop') process.exit(0);
  if (msg !== 'next') return;
  if (throttleMs > 0) setTimeout(generateBatch, throttleMs);
  else generateBatch();
});
