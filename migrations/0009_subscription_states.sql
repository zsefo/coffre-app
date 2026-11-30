-- Abonnements : en plus de « ce n'est pas un abonnement » (hidden),
-- « je l'ai arrêté » (ended, avec la date) et « c'est un abonnement » (forced, ajouté à la main)
CREATE TABLE subscription_overrides_new (
  merchant_key TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK (state IN ('hidden', 'ended', 'forced')),
  since TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO subscription_overrides_new (merchant_key, state, updated_at)
  SELECT merchant_key, state, updated_at FROM subscription_overrides;
DROP TABLE subscription_overrides;
ALTER TABLE subscription_overrides_new RENAME TO subscription_overrides;
