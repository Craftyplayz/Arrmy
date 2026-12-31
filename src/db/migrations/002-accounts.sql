-- AUTOINCREMENT: a deleted account's id is never given to a new person.
CREATE TABLE accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'requester')),
  password_hash TEXT NOT NULL
);
CREATE UNIQUE INDEX one_admin ON accounts (role) WHERE role = 'admin';

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_account ON sessions (account_id);

-- One row per failed try (or try in progress) and bucket; see bucketsFor in src/lib/auth/rules.ts.
CREATE TABLE sign_in_attempts (bucket TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX sign_in_attempts_bucket ON sign_in_attempts (bucket, at);
CREATE INDEX sign_in_attempts_at ON sign_in_attempts (at);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT
);
