# Xahau Account Generator

Mass generator of Xahau accounts (classic address + **ed25519** seed) using every core of your Mac (M2 included). Accounts are stored in **SQLite** (`accounts.db`) with their generation date, ready to be queried or imported from another project (e.g. a vanity-address marketplace site).

## Installation

```bash
npm install
```

## Generating accounts

```bash
npm run generate                       # generate non-stop until you press Ctrl+C
node src/generate.js --limit 1000000   # stop after 1M new accounts
node src/generate.js --workers 4       # use only 4 threads (keep the laptop responsive)
```

- **Pause**: `Ctrl+C` at any time. Each batch is saved in a transaction, so no data is ever lost.
- **Resume**: run the same command again; it keeps adding to the same database.
- Shows live speed (accounts/second) and the accumulated total.

## Targeted vanity search

When you want a specific pattern instead of (or in addition to) the random corpus:

```bash
node src/vanity.js Jose                # find an address starting with rJose (case-sensitive)
node src/vanity.js Jose --ci           # case-insensitive (much faster to hit)
node src/vanity.js Jose --contains     # pattern anywhere in the address
node src/vanity.js Jose --count 5      # keep hunting until 5 matches
node src/vanity.js Jose --workers 4    # limit threads
```

- Prints each match (address + seed) the moment it appears, with live attempts/sec and progress vs. the expected difficulty.
- **Every account generated during the hunt is also saved to the corpus**, so a vanity search always grows your database even when it doesn't hit.
- `Ctrl+C` pauses like the normal generator; rejects patterns with characters that can't exist in base58 (`0`, `O`, `I`, `l`).

## Querying the corpus

```bash
npm run stats                          # total accounts and date range

node src/search.js EKIS                # addresses starting with rEKIS
node src/search.js EKIS --ci           # case-insensitive
node src/search.js Jose --contains     # containing "Jose" anywhere
node src/search.js Jose --seeds        # also show the seed
```

## Merging databases from several machines

You can run the generator on as many machines as you want and merge everything into one database:

1. On the other machine, stop the generator with `Ctrl+C` (this closes the database cleanly, leaving a single `accounts.db` file).
2. Copy its `accounts.db` to the `imports/` folder of this project on the main machine (rename it however you like, e.g. `imports/macbook-air.db`).
3. Run:

```bash
npm run import                         # merges every .db file in imports/
node src/import.js /path/to/other.db   # or merge specific files
```

Duplicates are skipped automatically (the address is the primary key) and each account keeps its original generation date. Once merged, you can delete the files in `imports/`.

> If the script warns about a `-wal` file, the source database was copied while the generator was still running — stop it first and copy again.

## Database schema

```sql
CREATE TABLE accounts (
  address    TEXT PRIMARY KEY,  -- classic address (r...)
  seed       TEXT NOT NULL,     -- ed25519 seed (sEd...)
  created_at TEXT NOT NULL      -- ISO generation date
);
```

The marketplace site can open `accounts.db` directly in read-only mode (it uses WAL, so it can be read while the generator writes) or copy/sync it to another server. The path can be changed with the `XAHAU_DB` environment variable.

## Vanity probabilities (approximate)

Each extra character after the `r` divides the probability by ~58:

| Pattern length | 1 hit every ~ |
|---|---|
| 3 characters | 195,000 addresses |
| 4 characters | 11 million |
| 5 characters | 656 million |

## ⚠️ Security

`accounts.db` contains **private seeds**: whoever has the file controls the future accounts. It is excluded from git via `.gitignore`. Never upload it anywhere, keep encrypted backups, and restrict permissions (`chmod 600 accounts.db`).
