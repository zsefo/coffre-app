-- Notifications push : appareils abonnés, réglages (dont la clé VAPID, jamais renvoyée telle quelle) et notifications déjà envoyées
CREATE TABLE push_devices (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  label TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_ok_at TEXT,
  last_error TEXT
);

CREATE TABLE push_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Une ligne par notification envoyée (budget d'un mois, prélèvement d'une date…) pour ne jamais l'envoyer deux fois
CREATE TABLE push_sent (
  key TEXT PRIMARY KEY,
  sent_at TEXT NOT NULL DEFAULT (datetime('now'))
);
