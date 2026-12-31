-- The last successful read of each app's settings: JSON object of path -> shown value, or [shown value, HMAC] when part of it is hidden.
CREATE TABLE settings_snapshots (app TEXT PRIMARY KEY, data TEXT NOT NULL);

-- at is milliseconds since 1970. old_value is null for an added setting, new_value for a removed one.
CREATE TABLE settings_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  app TEXT NOT NULL,
  path TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT
);
CREATE INDEX settings_changes_at ON settings_changes (at);
