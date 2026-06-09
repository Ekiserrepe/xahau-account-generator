'use strict';

// Merges accounts.db files generated on other machines into the main database.
//
//   node src/import.js                     → import every .db file found in imports/
//   node src/import.js /path/to/other.db   → import one or more specific files
//
// Workflow: stop the generator on the other machine with Ctrl+C (clean close,
// no -wal file left behind), copy its accounts.db here, drop it into imports/
// and run this script. Duplicates are skipped automatically (address is the
// PRIMARY KEY) and the original created_at of each account is preserved.

const fs = require('fs');
const path = require('path');
const { openDb, DB_PATH } = require('./db');

const IMPORTS_DIR = path.join(__dirname, '..', 'imports');

function resolveSources() {
  const args = process.argv.slice(2);
  if (args.length > 0) {
    return args.map((p) => path.resolve(p));
  }
  if (!fs.existsSync(IMPORTS_DIR)) {
    fs.mkdirSync(IMPORTS_DIR);
    console.log(`Created ${IMPORTS_DIR} — drop .db files from other machines there and run again.`);
    process.exit(0);
  }
  return fs
    .readdirSync(IMPORTS_DIR)
    .filter((f) => f.endsWith('.db'))
    .map((f) => path.join(IMPORTS_DIR, f));
}

const sources = resolveSources();
if (sources.length === 0) {
  console.log(`No .db files found in ${IMPORTS_DIR}. Nothing to import.`);
  process.exit(0);
}

const db = openDb();
const startTotal = db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n;
console.log(`Main database: ${DB_PATH} (${startTotal.toLocaleString()} accounts)\n`);

let grandAdded = 0;
for (const source of sources) {
  if (path.resolve(source) === path.resolve(DB_PATH)) {
    console.log(`Skipping ${source}: it is the main database itself.`);
    continue;
  }
  if (!fs.existsSync(source)) {
    console.error(`Skipping ${source}: file not found.`);
    continue;
  }
  if (fs.existsSync(`${source}-wal`)) {
    console.error(`Skipping ${source}: a -wal file exists next to it. Stop the generator on the source machine (Ctrl+C) and copy the .db again.`);
    continue;
  }

  try {
    db.prepare('ATTACH DATABASE ? AS src').run(source);
    const srcCount = db.prepare('SELECT COUNT(*) AS n FROM src.accounts').get().n;
    const { changes } = db
      .prepare('INSERT OR IGNORE INTO accounts (address, seed, created_at) SELECT address, seed, created_at FROM src.accounts')
      .run();
    db.prepare('DETACH DATABASE src').run();
    grandAdded += changes;
    console.log(`${path.basename(source)}: ${srcCount.toLocaleString()} accounts → ${changes.toLocaleString()} new, ${(srcCount - changes).toLocaleString()} duplicates skipped.`);
  } catch (err) {
    console.error(`Skipping ${source}: ${err.message}`);
    try { db.prepare('DETACH DATABASE src').run(); } catch (_) { /* not attached */ }
  }
}

const endTotal = db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n;
db.close();
console.log(`\nImported ${grandAdded.toLocaleString()} new accounts. Database total: ${endTotal.toLocaleString()}.`);
console.log('You can now delete the imported files from imports/.');
