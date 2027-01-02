-- "Keep" on the Leaving soon page: it counts as a play from that moment, so the title leaves the list. One per Request, the newest. Times are milliseconds since 1970.
CREATE TABLE keeps (
  request_id INTEGER PRIMARY KEY REFERENCES requests (id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  at INTEGER NOT NULL
);
