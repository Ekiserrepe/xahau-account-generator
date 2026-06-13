'use strict';

// Targeted vanity search: brute-forces accounts until the pattern is found.
// Only matching vanity accounts are stored in the corpus.
//
//   node src/vanity.js Jose                → find an address starting with rJose (case-sensitive)
//   node src/vanity.js Jose --ci           → case-insensitive (much faster to hit)
//   node src/vanity.js Jose --contains     → pattern anywhere in the address
//   node src/vanity.js Jose --count 5      → keep going until 5 matches (default 1)
//
// Compute device / power control:
//   --device cpu|gpu|all   which device to use (default: cpu)
//   --cpu 50               use ~50% of CPU power (caps the number of threads)
//   --workers 4            exact number of CPU threads (overrides --cpu)
//   --throttle 5           rest 5 ms between batches per thread (less heat)
//
// Ctrl+C pauses at any time; everything generated so far stays saved.

const os = require('os');
const path = require('path');
const { Worker } = require('worker_threads');
const { openDb, DB_PATH } = require('./db');
const { detectGpus } = require('./gpu');

// Base58 alphabet used by Xahau/XRPL addresses (no 0, O, I, l)
const BASE58 = 'rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz';

const TOTAL_CORES = os.cpus().length;

function parseArgs() {
  const args = process.argv.slice(2);
  const opts = {
    pattern: null,
    ci: false,
    contains: false,
    count: 1,
    device: 'cpu',
    cpuPercent: 100,
    workers: null,
    throttle: 0,
  };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--ci') opts.ci = true;
    else if (args[i] === '--contains') opts.contains = true;
    else if (args[i] === '--count') opts.count = Number(args[++i]);
    else if (args[i] === '--device') opts.device = String(args[++i]).toLowerCase();
    else if (args[i] === '--cpu') opts.cpuPercent = Number(args[++i]);
    else if (args[i] === '--workers') opts.workers = Number(args[++i]);
    else if (args[i] === '--throttle') opts.throttle = Number(args[++i]);
    else if (!args[i].startsWith('--')) opts.pattern = args[i];
  }
  return opts;
}

const opts = parseArgs();
const { pattern, ci, contains, count } = opts;

if (!pattern) {
  console.error('Usage: node src/vanity.js <pattern> [--ci] [--contains] [--count N]');
  console.error('                              [--device cpu|gpu|all] [--cpu PERCENT] [--workers N] [--throttle MS]');
  process.exit(1);
}

if (!['cpu', 'gpu', 'all'].includes(opts.device)) {
  console.error(`Invalid --device "${opts.device}". Use cpu, gpu or all.`);
  process.exit(1);
}

const invalidChars = [...pattern].filter((c) => !BASE58.includes(c) && !(ci && BASE58.includes(c.toLowerCase())) && !(ci && BASE58.includes(c.toUpperCase())));
if (invalidChars.length > 0) {
  console.error(`Impossible pattern: "${invalidChars.join('')}" can never appear in a base58 address (0, O, I and l do not exist).`);
  process.exit(1);
}

// --- Decide how much CPU power to use -----------------------------------
// Priority: explicit --workers wins; otherwise derive the thread count from
// the requested --cpu percentage of the available cores.
function resolveWorkerCount() {
  if (opts.workers != null) {
    if (!Number.isFinite(opts.workers) || opts.workers < 1) {
      console.error('--workers must be a positive integer.');
      process.exit(1);
    }
    return Math.min(Math.floor(opts.workers), TOTAL_CORES * 4);
  }
  let pct = opts.cpuPercent;
  if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
    console.error('--cpu must be a percentage between 1 and 100.');
    process.exit(1);
  }
  return Math.max(1, Math.round((TOTAL_CORES * pct) / 100));
}

const throttleMs = Number.isFinite(opts.throttle) && opts.throttle > 0 ? opts.throttle : 0;
const gpus = detectGpus();

// GPU compute is not bundled: the ed25519 + address derivation runs on the CPU
// regardless of device, so we always need at least the CPU engine running.
const useCpu = opts.device === 'cpu' || opts.device === 'all' || opts.device === 'gpu';
const numWorkers = useCpu ? resolveWorkerCount() : 1;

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

// --- Device report ------------------------------------------------------
if (gpus.length > 0) {
  console.log(`Detected GPU(s): ${gpus.map((g) => `${g.name} [${g.vendor}]`).join(', ')}`);
} else {
  console.log('Detected GPU(s): none');
}
if (opts.device === 'gpu' || opts.device === 'all') {
  console.log('Note: native GPU acceleration for ed25519 vanity is not bundled in this build.');
  console.log('      The search runs on optimized multi-core CPU; the GPU report above is informational.');
}
const powerNote = opts.workers != null ? `${numWorkers} thread(s)` : `~${opts.cpuPercent}% CPU (${numWorkers}/${TOTAL_CORES} cores)`;
console.log(`CPU engine: ${powerNote}${throttleMs ? ` | throttle ${throttleMs}ms/batch` : ''}`);
console.log('Only matching vanity accounts are saved to the corpus.');
console.log('Press Ctrl+C to pause (all data stays saved).\n');

for (let i = 0; i < numWorkers; i++) {
  const worker = new Worker(path.join(__dirname, 'worker.js'), {
    workerData: { batchSize: BATCH_SIZE, throttleMs },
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
