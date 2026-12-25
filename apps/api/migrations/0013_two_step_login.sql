-- Two-step login for the admin panel: a code from an authenticator app (RFC 6238) after the password.
ALTER TABLE users ADD COLUMN totp_enc TEXT;           -- the app's secret, encrypted; set = two-step login is on
ALTER TABLE users ADD COLUMN totp_on_at INTEGER;
ALTER TABLE users ADD COLUMN totp_last_step INTEGER;  -- the last 30-second step used: a code works once
ALTER TABLE users ADD COLUMN totp_pending TEXT;       -- during set-up: the new secret, encrypted, until its first code is entered
ALTER TABLE users ADD COLUMN totp_pending_at INTEGER;

-- one-time codes for a lost phone; only a keyed hash is kept
CREATE TABLE recovery_codes (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at INTEGER,
  PRIMARY KEY (user_id, code_hash)
);

-- the password was right, the code is still to come (the token itself is only in the cookie)
CREATE TABLE login_challenges (
  id_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_login_challenges_user ON login_challenges(user_id);
