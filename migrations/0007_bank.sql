-- Connexion à Revolut via Enable Banking : clé de l'application, session (consentement de 180 jours),
-- état de la dernière synchro. À part des réglages : la clé privée ne doit jamais sortir de l'API.
CREATE TABLE bank (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
