-- Editions: an audiobook Request that names a narrator. The same book can be asked for once per narrator, so narrator joins
-- the UNIQUE of requests, and SQLite cannot change that in place: rebuilt as in 008, with what points at it set aside.
CREATE TABLE requests_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv', 'audiobook', 'ebook')),
  -- title: one movie, show or book. The other two are books only.
  scope TEXT NOT NULL DEFAULT 'title' CHECK (scope IN ('title', 'series', 'author')),
  -- TMDB id of a movie, TVDB id of a show, OpenLibrary's number of a book or author, Hardcover's id of a series
  external_id INTEGER NOT NULL,
  -- of an audiobook asked for as an Edition; '' for any narrator. One per book of a series: request_books.narrator.
  narrator TEXT NOT NULL DEFAULT '' COLLATE NOCASE,
  title TEXT NOT NULL,
  year INTEGER,
  poster TEXT,
  seasons TEXT, -- JSON array of season numbers; null for anything but a show
  requested_by TEXT NOT NULL, -- a username, kept when the account is deleted
  requested_at INTEGER NOT NULL,
  asked_at INTEGER NOT NULL, -- requested_at, or when seasons or books were last added
  added INTEGER NOT NULL DEFAULT 0, -- in the app and monitored, with all seasons asked for
  app_id INTEGER, -- the movie's or show's id in Radarr or Sonarr
  -- where it stands while not Available: unreleased, missing (to be searched), covered (downloading) or imported
  phase TEXT NOT NULL DEFAULT 'missing' CHECK (phase IN ('unreleased', 'missing', 'covered', 'imported')),
  releases_on TEXT,
  available_at INTEGER,
  -- null: no search planned. Always null for books: each book has its own in request_books.
  next_search_at INTEGER DEFAULT 0,
  searched_at INTEGER,
  search_note TEXT, -- the commonest reasons releases were turned down
  empty_searches INTEGER NOT NULL DEFAULT 0,
  failed_searches INTEGER NOT NULL DEFAULT 0,
  plex_tries INTEGER NOT NULL DEFAULT 0,
  plex_tried_at INTEGER,
  removing INTEGER NOT NULL DEFAULT 0,
  UNIQUE (media_type, scope, external_id, narrator)
);
INSERT INTO requests_new (id, media_type, scope, external_id, title, year, poster, seasons, requested_by, requested_at, asked_at, added, app_id,
    phase, releases_on, available_at, next_search_at, searched_at, search_note, empty_searches, failed_searches, plex_tries, plex_tried_at, removing)
  SELECT id, media_type, scope, external_id, title, year, poster, seasons, requested_by, requested_at, asked_at, added, app_id,
    phase, releases_on, available_at, next_search_at, searched_at, search_note, empty_searches, failed_searches, plex_tries, plex_tried_at, removing
  FROM requests;
-- the ids of removed Requests are never used again
CREATE TEMP TABLE kept_seq AS SELECT seq FROM sqlite_sequence WHERE name = 'requests';
CREATE TEMP TABLE kept_downloads AS SELECT * FROM downloads;
CREATE TEMP TABLE kept_samples AS SELECT * FROM download_samples;
CREATE TEMP TABLE kept_steps AS SELECT * FROM request_steps;
CREATE TEMP TABLE kept_books AS SELECT * FROM request_books;
CREATE TEMP TABLE kept_uploads AS SELECT * FROM uploads;
CREATE TEMP TABLE kept_problems AS SELECT id, request_id FROM problems WHERE request_id IS NOT NULL;
DROP INDEX one_open_problem; -- for a moment no Problem belongs to a Request

DROP TABLE requests;
ALTER TABLE requests_new RENAME TO requests;

DELETE FROM sqlite_sequence WHERE name = 'requests';
INSERT INTO sqlite_sequence (name, seq) SELECT 'requests', seq FROM kept_seq;
INSERT INTO downloads SELECT * FROM kept_downloads;
INSERT INTO download_samples SELECT * FROM kept_samples;
INSERT INTO request_steps SELECT * FROM kept_steps;
INSERT INTO request_books SELECT * FROM kept_books;
INSERT INTO uploads SELECT * FROM kept_uploads;
UPDATE problems SET request_id = (SELECT request_id FROM kept_problems k WHERE k.id = problems.id) WHERE id IN (SELECT id FROM kept_problems);
CREATE UNIQUE INDEX one_open_problem ON problems (kind, ifnull(request_id, 0)) WHERE status <> 'resolved';
DROP TABLE kept_seq;
DROP TABLE kept_downloads;
DROP TABLE kept_samples;
DROP TABLE kept_steps;
DROP TABLE kept_books;
DROP TABLE kept_uploads;
DROP TABLE kept_problems;

ALTER TABLE request_books ADD COLUMN narrator TEXT; -- null: any, through LazyLibrarian
-- Of an Edition's download:
ALTER TABLE downloads ADD COLUMN files TEXT; -- JSON array: the torrent's files that are the book; null until they are chosen
ALTER TABLE downloads ADD COLUMN ours INTEGER NOT NULL DEFAULT 0; -- Arrmy put the torrent in qBittorrent, so it may take it out again
