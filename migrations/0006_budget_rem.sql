-- Budget fixé avec Rem le 30/11/2026 à partir de son relevé réel (jan.–nov. 2026) : 515 €/mois.
-- Restos : 4 commandes Uber Eats par mois (~85 €) + snacks et boulangeries.
-- Seulement là où aucun budget n'a encore été mis à la main.
UPDATE categories SET budget_cents = CASE id
  WHEN 'courses' THEN 14000 WHEN 'restos' THEN 12000 WHEN 'abonnements' THEN 5000
  WHEN 'choom' THEN 4500 WHEN 'decrocho' THEN 4000 WHEN 'transport' THEN 3000
  WHEN 'shopping' THEN 3000 WHEN 'autres' THEN 3000 WHEN 'loisirs' THEN 2000
  WHEN 'sante' THEN 1000 ELSE budget_cents END
WHERE kind = 'expense' AND budget_cents = 0;
