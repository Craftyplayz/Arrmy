-- 1: a TV Request that also gets the seasons that come out later.
ALTER TABLE requests ADD COLUMN follow INTEGER NOT NULL DEFAULT 0;
