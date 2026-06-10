'use strict';

// Targeted vanity search: brute-forces accounts until the pattern is found.
// Only matching vanity accounts are stored in the corpus.
//
//   node src/vanity.js Jose                → find an address starting with rJose (case-sensitive)
//   node src/vanity.js Jose --ci           → case-insensitive (much faster to hit)
//   node src/vanity.js Jose --contains     → pattern anywhere in the address
//   node src/vanity.js Jose --count 5      → keep going until 5 matches (default 1)
//   node src/vanity.js Jose --workers 4    → limit threads
//
// Ctrl+C pauses at any time; everything generated so far stays saved.

const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { Worker } = require('worker_threads');
const { openDb, DB_PATH } = require('./db');

// Base58 alphabet used by Xahau/XRPL addresses (no 0, O, I, l)
const BASE58 = 'rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz';

function detectNvidiaGpu() {
  if (process.platform !== 'win32') return null;

  const probes = [
    { cmd: 'nvidia-smi', args: ['--query-gpu=name', '--format=csv,noheader'] },
    { cmd: 'wmic', args: ['path', 'win32_VideoController', 'get', 'name'] },
  ];

  for (const probe of probes) {
    try {
      const output = execFileSync(probe.cmd, probe.args, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 2000,
      });
      const names = output
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !/^name$/i.test(line));
      const nvidia = names.filter((name) => /nvidia/i.test(name));
      if (nvidia.length > 0) return nvidia;
    } catch (err) {
      continue;
    }
  }

  return null;
}

function parseArgs() {
  const args = process.argv.slice(2);
  const opts = { pattern: null, ci: false, contains: false, count: 1, workers: os.cpus().length, workersProvided: false };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--ci') opts.ci = true;
    else if (args[i] === '--contains') opts.contains = true;
    else if (args[i] === '--count') opts.count = Number(args[++i]);
    else if (args[i] === '--workers') {
      opts.workers = Number(args[++i]);
      opts.workersProvided = true;
    } else if (!args[i].startsWith('--')) opts.pattern = args[i];
  }
  return opts;
}

const { pattern, ci, contains, count, workers: parsedWorkers, workersProvided } = parseArgs();
const gpuInfo = detectNvidiaGpu();
const numWorkers = gpuInfo && !workersProvided ? Math.max(1, os.cpus().length - 1) : parsedWorkers;
if (!pattern) {
  console.error('Usage: node src/vanity.js <pattern> [--ci] [--contains] [--count N] [--workers N]');
  process.exit(1);
}

const invalidChars = [...pattern].filter((c) => !BASE58.includes(c) && !(ci && BASE58.includes(c.toLowerCase())) && !(ci && BASE58.includes(c.toUpperCase())));
if (invalidChars.length > 0) {
  console.error(`Impossible pattern: "${invalidChars.join('')}" can never appear in a base58 address (0, O, I and l do not exist).`);
  process.exit(1);
}

// Rough difficulty estimate for a prefix: 58 options per character;
// case-insensitive halves the cost of each letter.
function expectedAttempts() {
  if (contains) return null; // depends on address length, skip the estimate
  let attempts = 1;
  for (const c of pattern) {
    attempts *= ci && /[a-zA-Z]/.test(c) ? 29 : 58;
  }
  return attempts;
}

const needle = ci ? pattern.toLowerCase() : pattern;
function isMatch(address) {
  const haystack = ci ? address.toLowerCase() : address;
  return contains ? haystack.includes(needle) : haystack.startsWith(`r${needle}`);
}

const BATCH_SIZE = 500;
const db = openDb();
const insertStmt = db.prepare(
  'INSERT OR IGNORE INTO accounts (address, seed, created_at) VALUES (?, ?, ?)'
);

let generated = 0;
let found = 0;
let stopping = false;
const startTime = Date.now();
const workers = [];

const estimate = expectedAttempts();
console.log(`Database: ${DB_PATH}`);
console.log(`Hunting for: ${contains ? `*${pattern}*` : `r${pattern}...`} ${ci ? '(case-insensitive)' : '(case-sensitive)'} | Matches wanted: ${count}`);
if (estimate) console.log(`Expected attempts per match: ~${estimate.toLocaleString()}`);
if (gpuInfo) {
  console.log(`Detected NVIDIA GPU: ${gpuInfo.join(', ')}`);
  console.log('Nota: este script usa CPU/worker threads, no aceleración GPU nativa en esta versión.');
  if (!workersProvided) {
    console.log(`Ajustando workers a ${numWorkers} para mantener el sistema Windows responsivo.`);
  }
}
console.log(`Threads: ${numWorkers} | Only matching vanity accounts are saved to the corpus.`);
console.log('Press Ctrl+C to pause (all data stays saved).\n');

for (let i = 0; i < numWorkers; i++) {
  const worker = new Worker(path.join(__dirname, 'worker.js'), {
    workerData: { batchSize: BATCH_SIZE },
  });
  worker.on('message', (batch) => {
    if (stopping) return;
    generated += batch.length;
    for (const [address, seed] of batch) {
      if (isMatch(address)) {
        found++;
        insertStmt.run(address, seed, new Date().toISOString());
        const elapsed = (Date.now() - startTime) / 1000;
        process.stdout.write('\r\x1b[2K');
        console.log(`MATCH ${found}/${count}  ${address}  ${seed}  (after ${generated.toLocaleString()} attempts, ${elapsed.toFixed(1)}s)`);
        if (found >= count) {
          shutdown('All matches found');
          return;
        }
      }
    }
    worker.postMessage('next');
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
  const rate = Math.round(generated / elapsed);
  const progress = estimate ? ` | ~${Math.round((generated / estimate) * 100)}% of expected` : '';
  process.stdout.write(
    `\rAttempts: ${generated.toLocaleString()} | ${rate.toLocaleString()}/s | Matches: ${found}/${count}${progress}   `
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
  console.log(`\n${reason}.`);
  console.log(`Matches found: ${found}/${count} after ${generated.toLocaleString()} attempts in ${elapsed.toFixed(1)}s.`);
  console.log('Only matching vanity accounts were saved to the database.');
  process.exit(0);
}

process.on('SIGINT', () => shutdown('Paused by user'));
process.on('SIGTERM', () => shutdown('Process terminated'));
