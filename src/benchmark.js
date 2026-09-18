'use strict';
// Uses the real worker pipeline without opening or writing a database.
const { Worker } = require('node:worker_threads');
const path = require('node:path');
const os = require('node:os');
const seconds = Number(process.env.BENCH_SECONDS || 10);
const counts = process.argv.slice(2).map(Number);
if (!counts.length) counts.push(...new Set([6, 12, os.cpus().length]));
if (!Number.isFinite(seconds) || seconds <= 0 || counts.some(n => !Number.isInteger(n) || n < 1 || n > os.cpus().length * 4)) {
  throw new Error('Use positive integer worker counts (up to 4x cores) and positive BENCH_SECONDS');
}
async function measure(count) {
  const workers = [];
  try {
    await Promise.all(Array.from({ length: count }, () => new Promise((resolve, reject) => {
      const worker = new Worker(path.join(__dirname, 'worker.js'), {
        workerData: { batchSize: 500, pattern: 'zzzzzzzzzzzzzzzzzzzz' },
      });
      workers.push(worker);
      worker.on('error', reject);
      worker.once('message', resolve);
      worker.postMessage('next');
    })));
    const start = performance.now();
    let attempts = 0;
    await Promise.all(workers.map(worker => new Promise((resolve, reject) => {
      worker.on('error', reject);
      worker.on('message', batch => {
        attempts += batch.generated;
        if (performance.now() - start >= seconds * 1000) resolve();
        else worker.postMessage('next');
      });
      worker.postMessage('next');
    })));
    console.log(`${count} workers: ${Math.round(attempts * 1000 / (performance.now() - start)).toLocaleString()} addresses/s`);
  } finally {
    await Promise.all(workers.map(w => w.terminate()));
  }
}
(async () => {
  console.log(`${process.arch} | ${os.cpus()[0].model} | ${seconds}s per configuration, after warmup`);
  for (const count of counts) await measure(count);
})().catch(err => { console.error(err); process.exitCode = 1; });
