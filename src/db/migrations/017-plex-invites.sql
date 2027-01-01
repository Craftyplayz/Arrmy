-- The Plex Home invite Arrmy sent for a Requester. No row: never sent.
CREATE TABLE plex_invites (
  account_id INTEGER PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  reason TEXT -- why the last try failed; NULL: sent
);
