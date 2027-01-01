-- What the Media Server knows an Available Request or book by, for its "Open in" link: see src/lib/requests/openinrules.ts.
ALTER TABLE requests ADD COLUMN shown_as TEXT;
ALTER TABLE request_books ADD COLUMN shown_as TEXT;
