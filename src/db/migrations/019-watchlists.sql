-- Watchlists an account has linked. ref: the Trakt slug, the id of the Plex RSS feed (a secret), or '' for the owner's own.
CREATE TABLE watchlists (
  id INTEGER PRIMARY KEY AUTOINCREMENT, -- a new link is a new id, so a read of the old one writes nothing
  account_id INTEGER NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('trakt', 'plex', 'plex-own')),
  ref TEXT NOT NULL,
  baselined INTEGER NOT NULL DEFAULT 0, -- 1: what was on it at first is remembered, and what comes later is requested
  read_at INTEGER, -- the last read that worked
  error TEXT, -- in plain words; null when the last read worked
  UNIQUE (account_id, source)
);

-- Everything ever seen on a list. external_id: as in requests, TMDB of a movie, TVDB of a show.
CREATE TABLE watchlist_items (
  watchlist_id INTEGER NOT NULL REFERENCES watchlists (id) ON DELETE CASCADE,
  media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
  external_id INTEGER NOT NULL,
  seen_at INTEGER NOT NULL,
  requested INTEGER NOT NULL DEFAULT 0, -- 1: it made a Request
  PRIMARY KEY (watchlist_id, media_type, external_id)
);
