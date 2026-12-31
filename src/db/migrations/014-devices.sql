-- A reading device that takes an account's finished files: one per account. Times are milliseconds since 1970.
CREATE TABLE devices (
  account_id INTEGER PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash BLOB NOT NULL, -- SHA-256; the token itself is only ever on the device
  created_at INTEGER NOT NULL,
  seen_at INTEGER
);

CREATE TABLE device_codes (
  account_id INTEGER PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE,
  prefix TEXT NOT NULL, -- the first characters, so a wrong try counts against the code it was meant for
  code_hash BLOB NOT NULL,
  expires_at INTEGER NOT NULL,
  wrong_tries INTEGER NOT NULL DEFAULT 0
);

ALTER TABLE accounts ADD COLUMN send_to_device INTEGER NOT NULL DEFAULT 1;

-- Files a device was told of, by an id that says nothing.
CREATE TABLE device_files (
  id TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  path TEXT NOT NULL, -- below the kind's library folder
  -- SET NULL, so the delivered mark outlives the Request, and a rebuild of requests; the next sync fills it in again
  request_id INTEGER REFERENCES requests (id) ON DELETE SET NULL,
  delivered_at INTEGER,
  UNIQUE (account_id, kind, path)
);
CREATE INDEX device_files_request ON device_files (request_id);
