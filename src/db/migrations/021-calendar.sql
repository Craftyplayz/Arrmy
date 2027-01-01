-- The calendar feed's secret address: one per account. Times are milliseconds since 1970.
CREATE TABLE calendar_tokens (
  account_id INTEGER PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE,
  token_hash BLOB NOT NULL UNIQUE, -- SHA-256; the token itself is only in the address shown once
  created_at INTEGER NOT NULL
);
