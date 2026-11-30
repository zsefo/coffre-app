-- Choix manuels sur la détection des abonnements (ex. « ce n'est pas un abonnement »)
CREATE TABLE subscription_overrides (
  merchant_key TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK (state IN ('hidden')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
