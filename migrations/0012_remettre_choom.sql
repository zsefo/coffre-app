-- Fin du test du 07/12/2026 : on remet Choom et tout ce qui avait été mis de côté par 0011.
-- Remet la catégorie, ses opérations (si elles sont toujours dans « Autres »), ses règles,
-- les notes et mots du jour de l'assistant et les conversations, puis efface les sauvegardes.
INSERT OR IGNORE INTO categories SELECT * FROM sauvegarde_test_categories;
UPDATE transactions
  SET category_id = (SELECT s.category_id FROM sauvegarde_test_operations s WHERE s.id = transactions.id)
  WHERE id IN (SELECT id FROM sauvegarde_test_operations) AND category_id = 'autres';
INSERT OR IGNORE INTO rules SELECT * FROM sauvegarde_test_regles;
INSERT OR IGNORE INTO assistant_notes SELECT * FROM sauvegarde_test_notes;
INSERT OR IGNORE INTO assistant_daily SELECT * FROM sauvegarde_test_mots;
INSERT OR IGNORE INTO assistant_conversations SELECT * FROM sauvegarde_test_conversations;
INSERT OR IGNORE INTO assistant_messages SELECT * FROM sauvegarde_test_messages;
DROP TABLE sauvegarde_test_categories;
DROP TABLE sauvegarde_test_operations;
DROP TABLE sauvegarde_test_regles;
DROP TABLE sauvegarde_test_notes;
DROP TABLE sauvegarde_test_mots;
DROP TABLE sauvegarde_test_conversations;
DROP TABLE sauvegarde_test_messages;
