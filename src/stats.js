'use strict';

const { openDb, DB_PATH } = require('./db');

const db = openDb();
const total = db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n;
const range = db
  .prepare('SELECT MIN(created_at) AS first, MAX(created_at) AS last FROM accounts')
  .get();
db.close();

console.log(`Database: ${DB_PATH}`);
console.log(`Stored accounts: ${total.toLocaleString()}`);
if (total > 0) {
  console.log(`First generated: ${range.first}`);
  console.log(`Last generated:  ${range.last}`);
}
