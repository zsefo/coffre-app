-- Code d'accès à 8 chiffres (haché, jamais stocké en clair) et sessions par appareil
CREATE TABLE auth (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  pin_hash TEXT NOT NULL,
  pin_salt TEXT NOT NULL,
  iterations INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  user_agent TEXT
);

INSERT INTO settings (key, value) VALUES ('auth_failed', '0'), ('auth_locked_until', '');
