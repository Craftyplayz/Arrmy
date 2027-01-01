-- An ask can also be to replace a reported file with another release; SQLite changes a CHECK only by rebuilding the table.
CREATE TABLE doctarr_asks_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  problem_id INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('movie', 'show', 'torrent', 'request', 'replace')),
  target TEXT NOT NULL,
  name TEXT NOT NULL, -- compared again before acting
  text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'cancelled')),
  queued INTEGER NOT NULL DEFAULT 0, -- its question is on the way to the thread, or there
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  outcome TEXT
);
INSERT INTO doctarr_asks_new SELECT id, problem_id, action, target, name, text, status, queued, created_at, decided_at, outcome FROM doctarr_asks;
DROP TABLE doctarr_asks;
ALTER TABLE doctarr_asks_new RENAME TO doctarr_asks;
CREATE INDEX doctarr_asks_problem ON doctarr_asks (problem_id);
