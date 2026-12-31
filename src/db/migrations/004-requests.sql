-- Times are milliseconds since 1970.
CREATE TABLE requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
  external_id INTEGER NOT NULL, -- TMDB id of a movie, TVDB id of a show
  title TEXT NOT NULL,
  year INTEGER,
  poster TEXT,
  seasons TEXT, -- JSON array of season numbers; null for a movie
  requested_by TEXT NOT NULL, -- a username, kept when the account is deleted
  requested_at INTEGER NOT NULL,
  asked_at INTEGER NOT NULL, -- requested_at, or when seasons were last added
  added INTEGER NOT NULL DEFAULT 0, -- in the app and monitored, with all seasons asked for
  app_id INTEGER, -- the movie's or show's id in Radarr or Sonarr
  -- where it stands while not Available: unreleased, missing (to be searched), covered (downloading) or imported
  phase TEXT NOT NULL DEFAULT 'missing' CHECK (phase IN ('unreleased', 'missing', 'covered', 'imported')),
  releases_on TEXT,
  available_at INTEGER,
  next_search_at INTEGER DEFAULT 0, -- null: no search planned
  searched_at INTEGER,
  search_note TEXT, -- the commonest reasons releases were turned down
  empty_searches INTEGER NOT NULL DEFAULT 0,
  failed_searches INTEGER NOT NULL DEFAULT 0,
  plex_tries INTEGER NOT NULL DEFAULT 0,
  plex_tried_at INTEGER,
  removing INTEGER NOT NULL DEFAULT 0,
  UNIQUE (media_type, external_id)
);

CREATE TABLE downloads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id INTEGER NOT NULL REFERENCES requests (id) ON DELETE CASCADE,
  -- grabbing: sent to the app, not confirmed yet. removing: to be blocklisted and swapped.
  -- refused: the app or the indexer would not hand it over.
  state TEXT NOT NULL CHECK (state IN ('grabbing', 'active', 'removing', 'imported', 'dead', 'refused')),
  hash TEXT, -- the app's downloadId in capitals: the torrent's hash, or SABnzbd's id
  protocol TEXT NOT NULL DEFAULT 'torrent',
  guid TEXT,
  title TEXT NOT NULL,
  indexer TEXT,
  size INTEGER NOT NULL DEFAULT 0,
  quality TEXT,
  items TEXT NOT NULL, -- JSON array: the movie id or episode ids it brings
  grabbed_at INTEGER NOT NULL,
  seen_at INTEGER, -- last read from qBittorrent
  absent_since INTEGER,
  torrent_state TEXT,
  has_metadata INTEGER NOT NULL DEFAULT 0,
  bytes INTEGER NOT NULL DEFAULT 0,
  progress REAL NOT NULL DEFAULT 0,
  moved_at INTEGER,
  idle_ms INTEGER NOT NULL DEFAULT 0, -- time without progress that Arrmy watched, while it could have moved
  seeders INTEGER NOT NULL DEFAULT 0,
  best_seeders INTEGER NOT NULL DEFAULT 0,
  best_peers INTEGER NOT NULL DEFAULT 0,
  finished_at INTEGER,
  import_tries INTEGER NOT NULL DEFAULT 0,
  import_tried_at INTEGER,
  removing_at INTEGER,
  forced INTEGER NOT NULL DEFAULT 0, -- the Admin or the Doctarr wants it gone, dead or not
  blocklisted INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  ended_at INTEGER
);
CREATE INDEX downloads_request ON downloads (request_id);
CREATE INDEX downloads_state ON downloads (state);

CREATE TABLE download_samples (
  download_id INTEGER NOT NULL REFERENCES downloads (id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  speed INTEGER NOT NULL,
  seeders INTEGER NOT NULL,
  peers INTEGER NOT NULL
);
CREATE INDEX download_samples_download ON download_samples (download_id);

-- The Request Log. label is safe for a Requester; detail is for the Admin only.
CREATE TABLE request_steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id INTEGER NOT NULL REFERENCES requests (id) ON DELETE CASCADE,
  download_id INTEGER REFERENCES downloads (id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  detail TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX request_steps_request ON request_steps (request_id);

CREATE TABLE problems (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  request_id INTEGER REFERENCES requests (id) ON DELETE SET NULL,
  summary TEXT NOT NULL,
  detail TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'doctarr', 'needs-admin', 'resolved')),
  opened_at INTEGER NOT NULL,
  resolved_at INTEGER,
  resolution TEXT
);
CREATE UNIQUE INDEX one_open_problem ON problems (kind, ifnull(request_id, 0)) WHERE status <> 'resolved';
