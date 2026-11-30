-- Assistant : réglages (la clé Claude n'est jamais renvoyée par l'API), conversations,
-- actions validées ou refusées, coût du mois, notes retenues et mot du jour.
CREATE TABLE assistant_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE assistant_conversations (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Messages au format de l'API (blocs de contenu en JSON), ajoutés sans jamais être réécrits
CREATE TABLE assistant_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id TEXT NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX assistant_messages_conversation ON assistant_messages (conversation_id, id);

CREATE TABLE assistant_actions (
  tool_use_id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('accepted', 'declined')),
  decided_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Coût en millionièmes de dollar, par mois
CREATE TABLE assistant_usage (
  month TEXT PRIMARY KEY,
  cost_micro INTEGER NOT NULL DEFAULT 0,
  requests INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE assistant_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE assistant_daily (
  date TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
