-- Deux catégories à part pour Rem (sa chatte et son projet) et ses revenus prévus.
-- Les montants de budget seront fixés ensemble à partir de ses vraies dépenses.
-- Revenus prévus : CAF 199 € + son père ~217 € (50 €/semaine) + 100 € = ~516 €/mois.
INSERT OR IGNORE INTO categories (id, name, icon, color, kind, sort) VALUES
  ('choom',    'Choom',    'cat',    '#f0a868', 'expense', 5),
  ('decrocho', 'Decrocho', 'rocket', '#818cf8', 'expense', 6);

UPDATE categories SET sort = CASE id
  WHEN 'courses' THEN 1 WHEN 'restos' THEN 2 WHEN 'transport' THEN 3 WHEN 'abonnements' THEN 4
  WHEN 'choom' THEN 5 WHEN 'decrocho' THEN 6 WHEN 'shopping' THEN 7 WHEN 'loisirs' THEN 8
  WHEN 'logement' THEN 9 WHEN 'sante' THEN 10 WHEN 'autres' THEN 11
  WHEN 'revenus' THEN 12 WHEN 'virements' THEN 13 ELSE sort END;

INSERT OR IGNORE INTO settings (key, value) VALUES ('income_cents', '51600');
