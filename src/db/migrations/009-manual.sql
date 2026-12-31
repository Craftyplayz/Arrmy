-- What the Admin gave a Request by hand: a magnet link or an uploaded file, followed as a download.
ALTER TABLE downloads ADD COLUMN manual TEXT CHECK (manual IN ('magnet', 'upload')); -- null: found by a search or an app
ALTER TABLE downloads ADD COLUMN path TEXT; -- where its files are, once they are to be imported
ALTER TABLE downloads ADD COLUMN command INTEGER; -- the import Radarr or Sonarr was asked for

-- Files on their way in, one per Request. The bytes are in <uploads>/<request id>/<id>/<name>.part.
CREATE TABLE uploads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id INTEGER NOT NULL UNIQUE REFERENCES requests (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  book_id INTEGER, -- of a series or author, which book it is
  started_at INTEGER NOT NULL
);
