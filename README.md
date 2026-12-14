# Xahau Account Generator

Targeted Xahau vanity account generator using native Ed25519 CPU derivation and worker threads, including Apple Silicon. Only matching accounts are stored in SQLite (`accounts.db`).

## Installation

```bash
npm install
```

## Targeted vanity search

Search for a prefix after the address's initial `r`, or for a pattern anywhere in the address:

```bash
node src/vanity.js Jose                # find an address starting with rJose (case-sensitive)
node src/vanity.js Jose --ci           # case-insensitive (much faster to hit)
node src/vanity.js Jose --contains     # pattern anywhere in the address
node src/vanity.js Jose --count 5      # keep hunting until 5 matches
node src/vanity.js Jose --workers 4    # limit threads
```

- Prints each match (address + seed) the moment it appears, with live attempts/sec and progress vs. the expected difficulty.
- Only matching accounts are saved. Each match is independently re-derived with the Xahau SDK before saving.
- `Ctrl+C` stops the search and keeps saved matches. Running the command again starts a fresh random search. Patterns with characters that cannot occur in base58 are rejected (with `--ci`, a valid alternative case is accepted).

### Example: addresses starting with `rBadger`

Use `Badger` as the pattern; the initial `r` is added automatically for prefix searches. On the tested M5 Pro, start with 6 workers:

```bash
npm run vanity -- Badger --workers 6            # exact prefix: rBadger
npm run vanity -- Badger --workers 6 --ci       # any letter case, e.g. rBADGER
npm run vanity -- Badger --workers 6 --count 5  # find 5 exact-prefix matches
```

Run one command according to your preference. By default, the search stops after one match and saves its address and seed in `accounts.db`. `--ci` accepts more matches and reduces the expected search time; it does not increase the number of candidates generated per second. A six-character prefix can still take a long time, and no completion time is guaranteed.

## CPU performance

Workers derive public keys with Node's native crypto implementation, filter addresses locally, and encode seeds only for matches. Random entropy comes from the system CSPRNG in batches. The main thread receives only matches and attempt counters.

All detected CPU cores are used by default. `--workers N` sets the thread count; `--cpu 50` selects approximately half the cores, rather than enforcing a CPU usage percentage. `--throttle 5` adds a 5 ms rest between batches. `--device gpu` and `--device all` still use CPU: no GPU compute backend is bundled.

Compare worker counts without writing any accounts or seeds:

```bash
npm run benchmark -- 6 12 18
BENCH_SECONDS=30 npm run benchmark -- 6 12 18
npm test
```

The benchmark runs the actual worker pipeline, warms each worker up, and reports aggregate addresses/second. The default duration is 10 seconds per configuration. Compare sustained runs under similar temperature and system load; results do not scale linearly with core count.

On the development M5 Pro (18 cores, Node 24 ARM64), short 10-second runs measured roughly 95–107k addresses/s with 6 workers versus 59–61k with 18. Start with `node src/vanity.js Jose --workers 6` on similar hardware, and use longer benchmarks to tune your machine.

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

The first character after the `r` is not uniform. Characters early in the base58 alphabet (`r p s h n a f 3 9 w B U D N E G H J K L M 4 P`) each lead about 1 in 23 addresses; `Q` about 1 in 66; every other character about 1 in 1,330, because it only appears on rarer, shorter addresses. Each further character divides the probability by 58:

| Pattern length | Starts with a common character | Starts with a rare character |
|---|---|---|
| 3 characters | 77,000 addresses | 4.5 million |
| 4 characters | 4.5 million | 260 million |
| 5 characters | 260 million | 15 billion |

So `rBadger` costs the same as `rXahau`, despite being one character longer. The generator prints the exact estimate for your pattern when it starts.

## ⚠️ Security

`accounts.db` contains **private seeds**: whoever has the file controls the future accounts. It is excluded from git via `.gitignore`. Never upload it anywhere, keep encrypted backups, and restrict permissions (`chmod 600 accounts.db`).
