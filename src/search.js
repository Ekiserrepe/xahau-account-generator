'use strict';

// Searches for vanities in the already generated corpus.
//
//   node src/search.js EKIS                → addresses starting with rEKIS (case-sensitive)
//   node src/search.js EKIS --ci           → case-insensitive
//   node src/search.js Jose --contains     → containing "Jose" anywhere
//   node src/search.js Jose --limit 50     → max 50 results (default 20)
//   node src/search.js Jose --seeds        → include the seed in the output (careful!)

const { openDb } = require('./db');

function parseArgs() {
  const args = process.argv.slice(2);
  const opts = { pattern: null, ci: false, contains: false, limit: 20, seeds: false };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--ci') opts.ci = true;
    else if (args[i] === '--contains') opts.contains = true;
    else if (args[i] === '--seeds') opts.seeds = true;
    else if (args[i] === '--limit') opts.limit = Number(args[++i]);
    else if (!args[i].startsWith('--')) opts.pattern = args[i];
  }
  return opts;
}

const { pattern, ci, contains, limit, seeds } = parseArgs();
if (!pattern) {
  console.error('Usage: node src/search.js <pattern> [--ci] [--contains] [--limit N] [--seeds]');
  process.exit(1);
}

const db = openDb();
let rows;
if (ci) {
  // LIKE in SQLite is case-insensitive for ASCII
  const like = contains ? `%${pattern}%` : `r${pattern}%`;
  rows = db
    .prepare('SELECT address, seed, created_at FROM accounts WHERE address LIKE ? LIMIT ?')
    .all(like, limit);
} else {
  // GLOB is case-sensitive and uses the PRIMARY KEY index for prefix searches
  const glob = contains ? `*${pattern}*` : `r${pattern}*`;
  rows = db
    .prepare('SELECT address, seed, created_at FROM accounts WHERE address GLOB ? LIMIT ?')
    .all(glob, limit);
}
db.close();

if (rows.length === 0) {
  console.log(`No results for "${pattern}".`);
  process.exit(0);
}

console.log(`${rows.length} result(s) for "${pattern}":\n`);
for (const row of rows) {
  const seedCol = seeds ? `  ${row.seed}` : '';
  console.log(`${row.address}${seedCol}  (${row.created_at})`);
}
