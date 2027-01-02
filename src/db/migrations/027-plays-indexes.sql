-- "Last played" of a title (Leaving soon, the Admin page, the hourly match of plays to Requests) and one person's plays
-- (Your year) each read the whole table without these.
CREATE INDEX plays_external ON plays (media_type, external_id, watched_at);
CREATE INDEX plays_who ON plays (who, watched_at);
