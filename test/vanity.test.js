'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { Worker } = require('node:worker_threads');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Wallet } = require('xahau');
const { encodeSeed } = require('xahau-address-codec');
const { deriveAddress, createMatcher, expectedAttempts } = require('../src/derive');
test('native derivation matches SDK for boundary and random entropy', () => {
  for (const entropy of [Buffer.alloc(16), Buffer.alloc(16, 255), ...Array.from({length: 100}, () => randomBytes(16))]) {
    assert.equal(deriveAddress(entropy), Wallet.fromSeed(encodeSeed(entropy, 'ed25519')).classicAddress);
  }
  assert.throws(() => deriveAddress(Buffer.alloc(32)));
});
test('matcher preserves case and prefix/substring semantics', () => {
  assert.equal(createMatcher('Jose')('rJoseabc'), true);
  assert.equal(createMatcher('Jose')('rjoseabc'), false);
  assert.equal(createMatcher('Jose', true)('rjOSEabc'), true);
  assert.equal(createMatcher('Jose')('rabcJose'), false);
  assert.equal(createMatcher('Jose', false, true)('rabcJose'), true);
  assert.equal(createMatcher('Jose', true, true)('rabcJOSE'), true);
});
test('worker reports attempts and returns only verified matches', async () => {
  for (const pattern of ['r', 'zzzzzzzzzzzzzzzzzzzz']) {
    const worker = new Worker(path.resolve(__dirname, '../src/worker.js'), {
      workerData: { batchSize: 10, pattern, contains: true, throttleMs: 1 },
    });
    try {
      const batch = await new Promise((resolve, reject) => {
        worker.once('message', resolve); worker.once('error', reject); worker.postMessage('next');
      });
      assert.equal(batch.generated, 10);
      assert.equal(batch.matches.length, pattern === 'r' ? 10 : 0);
      for (const [address, seed] of batch.matches) assert.equal(Wallet.fromSeed(seed).classicAddress, address);
    } finally { await worker.terminate(); }
  }
});
test('CLI saves requested verified matches into isolated database', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'xahau-test-'));
  try {
    const dbPath = path.join(dir, 'accounts.db');
    const result = spawnSync(process.execPath, ['src/vanity.js', 'r', '--contains', '--count', '2', '--workers', '1'], {
      cwd: path.resolve(__dirname, '..'), env: { ...process.env, XAHAU_DB: dbPath }, timeout: 30000, encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    const db = require('better-sqlite3')(dbPath, { readonly: true });
    try {
      const rows = db.prepare('SELECT address, seed FROM accounts').all();
      assert.equal(rows.length, 2);
      for (const row of rows) assert.equal(Wallet.fromSeed(row.seed).classicAddress, row.address);
    } finally { db.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('difficulty estimate reflects the uneven first character', () => {
  const near = (value, target) => Math.abs(value - target) / target < 0.05;
  assert.ok(near(expectedAttempts('B'), 23.2), String(expectedAttempts('B')));
  assert.ok(expectedAttempts('X') > 1000);
  assert.ok(near(expectedAttempts('Ba') / expectedAttempts('B'), 58));
  assert.ok(expectedAttempts('Jose', true) < expectedAttempts('Jose'));
  assert.equal(expectedAttempts('r'), null);
});
test('CLI rejects invalid options instead of running forever', () => {
  for (const args of [['a', '--count', 'x'], ['a', '--count', '0'], ['a', '--contain'], ['a0']]) {
    const result = spawnSync(process.execPath, ['src/vanity.js', ...args], {
      cwd: path.resolve(__dirname, '..'), env: { ...process.env, XAHAU_DB: path.join(os.tmpdir(), 'xahau-unused.db') }, timeout: 30000, encoding: 'utf8',
    });
    assert.equal(result.status, 1, args.join(' '));
  }
});
