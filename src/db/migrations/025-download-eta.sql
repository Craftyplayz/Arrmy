-- Seconds qBittorrent says a download still takes. NULL: it gave none, or it was not seen.
ALTER TABLE downloads ADD COLUMN eta INTEGER;
