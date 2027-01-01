-- Free space once a day, for "full in about N days". The day's first reading is kept.
CREATE TABLE disk_samples (
  day TEXT NOT NULL, -- 2027-01-01, UTC
  name TEXT NOT NULL, -- data or config
  free INTEGER NOT NULL,
  PRIMARY KEY (day, name)
);
