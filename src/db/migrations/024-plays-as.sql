-- The name an account plays as in Plex, chosen by the Admin. NULL: none, and its plays are not shown.
ALTER TABLE accounts ADD COLUMN plays_as TEXT;
-- Seconds played without the pauses, from Tautulli. NULL: not read yet.
ALTER TABLE plays ADD COLUMN seconds INTEGER;
