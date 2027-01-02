-- A Request's Problems are looked up at every reading of the Requests list, which scanned every Problem there ever was.
CREATE INDEX problems_request ON problems (request_id);
-- The newest speed sample of a download is looked up every 5 seconds, which read every sample of that download.
DROP INDEX download_samples_download;
CREATE INDEX download_samples_download ON download_samples (download_id, at);
