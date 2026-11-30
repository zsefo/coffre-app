-- Catégories de dépenses et de revenus, avec le budget mensuel (en centimes)
CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  icon TEXT NOT NULL,
  color TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('expense', 'income', 'transfer')),
  sort INTEGER NOT NULL DEFAULT 0,
  budget_cents INTEGER NOT NULL DEFAULT 0
);

-- Opérations bancaires. amount_cents < 0 = argent qui sort.
CREATE TABLE transactions (
  id TEXT PRIMARY KEY,
  external_id TEXT UNIQUE,
  account_id TEXT,
  booked_at TEXT NOT NULL,            -- date AAAA-MM-JJ
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'EUR',
  label TEXT NOT NULL,                -- libellé brut de la banque
  merchant TEXT,                      -- nom lisible du commerçant
  category_id TEXT REFERENCES categories(id),
  category_source TEXT NOT NULL DEFAULT 'auto' CHECK (category_source IN ('auto', 'rule', 'manual')),
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'pending')),
  raw_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_tx_booked ON transactions (booked_at);
CREATE INDEX idx_tx_category ON transactions (category_id, booked_at);

-- Règles de classement : « si le commerçant contient X, mettre dans Y »
CREATE TABLE rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pattern TEXT NOT NULL UNIQUE,
  category_id TEXT NOT NULL REFERENCES categories(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Catégories de départ (les montants de budget seront fixés ensemble)
INSERT INTO categories (id, name, icon, color, kind, sort) VALUES
  ('courses',     'Courses',      'shopping-cart', '#34d399', 'expense', 1),
  ('restos',      'Restos & sorties', 'utensils',  '#fb923c', 'expense', 2),
  ('transport',   'Transport',    'train',         '#60a5fa', 'expense', 3),
  ('abonnements', 'Abonnements',  'repeat',        '#a78bfa', 'expense', 4),
  ('shopping',    'Shopping',     'shopping-bag',  '#f472b6', 'expense', 5),
  ('loisirs',     'Loisirs',      'sparkles',      '#facc15', 'expense', 6),
  ('logement',    'Logement',     'home',          '#22d3ee', 'expense', 7),
  ('sante',       'Santé',        'heart-pulse',   '#f87171', 'expense', 8),
  ('autres',      'Autres',       'circle-dashed', '#94a3b8', 'expense', 9),
  ('revenus',     'Revenus',      'arrow-down-left', '#4ade80', 'income', 10),
  ('virements',   'Virements internes', 'arrow-left-right', '#64748b', 'transfer', 11);

INSERT INTO settings (key, value) VALUES
  ('sync_hours', '9,13,19,23'),
  ('demo', '0');
