-- Times are milliseconds since 1970. problem_id points at problems (004).
CREATE TABLE doctarr_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  problem_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('investigation', 'reply')),
  model TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  session_id TEXT, -- the Claude Code conversation, to carry on when the Admin replies
  answer TEXT,
  error TEXT,
  solved INTEGER -- null until Arrmy has checked again
);
CREATE INDEX doctarr_runs_problem ON doctarr_runs (problem_id);
CREATE UNIQUE INDEX doctarr_one_run ON doctarr_runs ((1)) WHERE ended_at IS NULL;

CREATE TABLE doctarr_steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES doctarr_runs (id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('get', 'fix', 'denied')),
  command TEXT NOT NULL,
  ok INTEGER NOT NULL,
  result TEXT NOT NULL
);
CREATE INDEX doctarr_steps_run ON doctarr_steps (run_id);

-- The latest numbered release list of a Problem: what "number 4" means.
CREATE TABLE doctarr_releases (problem_id INTEGER PRIMARY KEY, at INTEGER NOT NULL, list TEXT NOT NULL);

-- Deletions the Doctarr proposed. Only the Admin's click moves one from pending to approved.
CREATE TABLE doctarr_asks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  problem_id INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('movie', 'show', 'torrent', 'request')),
  target TEXT NOT NULL,
  name TEXT NOT NULL, -- compared again before acting
  text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'cancelled')),
  queued INTEGER NOT NULL DEFAULT 0, -- its question is on the way to the thread, or there
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  outcome TEXT
);
CREATE INDEX doctarr_asks_problem ON doctarr_asks (problem_id);

CREATE TABLE discord_threads (
  problem_id INTEGER PRIMARY KEY,
  thread_id TEXT NOT NULL,
  cursor TEXT NOT NULL, -- the last message read
  closed INTEGER NOT NULL DEFAULT 0
);
-- Messages waiting to be posted, in order; gone once Discord has them.
CREATE TABLE discord_outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, problem_id INTEGER NOT NULL, content TEXT NOT NULL, ask_id INTEGER);
-- What the Admin wrote in a thread.
CREATE TABLE discord_replies (
  message_id TEXT PRIMARY KEY,
  problem_id INTEGER NOT NULL,
  at INTEGER NOT NULL,
  text TEXT NOT NULL,
  run_id INTEGER -- the run that answered it; 0 when it got none
);
