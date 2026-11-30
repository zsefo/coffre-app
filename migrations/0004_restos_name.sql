-- Nom plus court pour tenir sur les cartes de l'accueil (seulement s'il n'a pas été changé)
UPDATE categories SET name = 'Restos' WHERE id = 'restos' AND name = 'Restos & sorties';
