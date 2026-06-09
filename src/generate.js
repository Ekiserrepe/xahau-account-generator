'use strict';

const os = require('os');
const path = require('path');
const { Worker } = require('worker_threads');
const { openDb, DB_PATH } = require('./db');

// --- Arguments ----------------------------------------------------------
// --limit N    stop after adding N new accounts (default: infinite)
// --workers N  number of threads (default: all cores)
function parseArgs() {
  const args = process.argv.slice(2);
  const opts = { limit: Infinity, workers: os.cpus().length };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--limit') opts.limit = Number(args[++i]);
    else if (args[i] === '--workers') opts.workers = Number(args[++i]);
  }
  return opts;
}

const { limit, workers: numWorkers } = parseArgs();
const BATCH_SIZE = 500;

const db = openDb();
const insertStmt = db.prepare(
  'INSERT OR IGNORE INTO accounts (address, seed, created_at) VALUES (?, ?, ?)'
);
const insertBatch = db.transaction((batch, createdAt) => {
  let added = 0;
  for (const [address, seed] of batch) {
    added += insertStmt.run(address, seed, createdAt).changes;
  }
  return added;
});

const startTotal = db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n;
let sessionAdded = 0;
let stopping = false;
const startTime = Date.now();
const workers = [];

console.log(`Database: ${DB_PATH}`);
console.log(`Accounts already stored: ${startTotal.toLocaleString()}`);
console.log(`Threads: ${numWorkers} | Batch: ${BATCH_SIZE} | Session limit: ${limit === Infinity ? 'unlimited' : limit.toLocaleString()}`);
console.log('Press Ctrl+C to pause (all data stays saved).\n');

for (let i = 0; i < numWorkers; i++) {
  const worker = new Worker(path.join(__dirname, 'worker.js'), {
    workerData: { batchSize: BATCH_SIZE },
  });
  worker.on('message', (batch) => {
    if (stopping) return;
    sessionAdded += insertBatch(batch, new Date().toISOString());
    if (sessionAdded >= limit) {
      shutdown('Limit reached');
    } else {
      worker.postMessage('next');
    }
  });
  worker.on('error', (err) => {
    console.error('Worker error:', err);
    shutdown('Worker error');
  });
  workers.push(worker);
  worker.postMessage('next');
}

const statsTimer = setInterval(() => {
  const elapsed = (Date.now() - startTime) / 1000;
  const rate = Math.round(sessionAdded / elapsed);
  process.stdout.write(
    `\rSession: ${sessionAdded.toLocaleString()} new | ${rate.toLocaleString()} accounts/s | DB total: ${(startTotal + sessionAdded).toLocaleString()}   `
  );
}, 1000);

function shutdown(reason) {
  if (stopping) return;
  stopping = true;
  clearInterval(statsTimer);
  for (const worker of workers) {
    worker.postMessage('stop');
    worker.unref();
  }
  db.close();
  const elapsed = (Date.now() - startTime) / 1000;
  console.log(`\n\n${reason}.`);
  console.log(`Generated ${sessionAdded.toLocaleString()} new accounts in ${elapsed.toFixed(1)}s (${Math.round(sessionAdded / elapsed).toLocaleString()}/s).`);
  console.log(`Total in database: ${(startTotal + sessionAdded).toLocaleString()}`);
  process.exit(0);
}

process.on('SIGINT', () => shutdown('Paused by user'));
process.on('SIGTERM', () => shutdown('Process terminated'));
