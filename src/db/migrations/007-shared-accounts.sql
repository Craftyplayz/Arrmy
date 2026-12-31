-- The account of the same name in Audiobookshelf and Kavita. No row: never tried.
CREATE TABLE shared_accounts (
  account_id INTEGER NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  app TEXT NOT NULL CHECK (app IN ('audiobookshelf', 'kavita')),
  -- existed: someone else's work, never touched
  state TEXT NOT NULL CHECK (state IN ('made', 'existed', 'not-made')),
  app_user_id TEXT, -- only for a user Arrmy created there; also set when its creation did not finish
  reason TEXT, -- why it was not made, or why its last password change failed
  PRIMARY KEY (account_id, app)
);
