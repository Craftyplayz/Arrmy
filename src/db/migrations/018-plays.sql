-- Watch history, from Tautulli. Every movie and episode play is kept, also of titles with no Request (yet).
CREATE TABLE plays (
  row_id INTEGER PRIMARY KEY, -- Tautulli's history row
  request_id INTEGER REFERENCES requests (id) ON DELETE SET NULL,
  who TEXT NOT NULL, -- the Plex friendly name
  media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
  rating_key INTEGER NOT NULL, -- Plex's key of the movie or the show
  external_id INTEGER, -- TMDB id of the movie, TVDB id of the show; null: not looked up yet, 0: Tautulli named none
  season INTEGER,
  episode INTEGER,
  watched_at INTEGER NOT NULL,
  complete INTEGER NOT NULL
);
CREATE INDEX plays_title ON plays (media_type, rating_key);
CREATE INDEX plays_request ON plays (request_id);
