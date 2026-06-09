'use strict';

const path = require('path');
const Database = require('better-sqlite3');

const DB_PATH = process.env.XAHAU_DB || path.join(__dirname, '..', 'accounts.db');

function openDb() {
  const db = new Database(DB_PATH);
  // WAL allows writing at full speed without blocking reads (e.g. the marketplace site)
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      address    TEXT PRIMARY KEY,
      seed       TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `);
  return db;
}

module.exports = { openDb, DB_PATH };
