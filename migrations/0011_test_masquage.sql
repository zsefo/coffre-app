-- Test temporaire demandé par Rem le 07/12/2026 : la catégorie choom disparaît de l'app,
-- avec tout ce qui la cite (règles, notes et mots du jour de l'assistant, conversations).
-- Rien n'est perdu : tout est d'abord copié dans les tables sauvegarde_test_*, pour tout remettre ensuite.
-- Ses opérations passent dans « Autres » le temps du test.
CREATE TABLE sauvegarde_test_categories AS SELECT * FROM categories WHERE id = 'choom';
CREATE TABLE sauvegarde_test_operations AS SELECT id, category_id, category_source FROM transactions WHERE category_id = 'choom';
CREATE TABLE sauvegarde_test_regles AS SELECT * FROM rules WHERE category_id = 'choom' OR pattern LIKE '%choom%';
CREATE TABLE sauvegarde_test_notes AS SELECT * FROM assistant_notes WHERE text LIKE '%choom%';
CREATE TABLE sauvegarde_test_mots AS SELECT * FROM assistant_daily WHERE text LIKE '%choom%';
CREATE TABLE sauvegarde_test_conversations AS SELECT * FROM assistant_conversations
  WHERE id IN (SELECT conversation_id FROM assistant_messages WHERE content LIKE '%choom%');
CREATE TABLE sauvegarde_test_messages AS SELECT * FROM assistant_messages
  WHERE conversation_id IN (SELECT id FROM sauvegarde_test_conversations);

UPDATE transactions SET category_id = 'autres' WHERE category_id = 'choom';
DELETE FROM rules WHERE id IN (SELECT id FROM sauvegarde_test_regles);
DELETE FROM assistant_notes WHERE id IN (SELECT id FROM sauvegarde_test_notes);
DELETE FROM assistant_daily WHERE date IN (SELECT date FROM sauvegarde_test_mots);
DELETE FROM assistant_messages WHERE conversation_id IN (SELECT id FROM sauvegarde_test_conversations);
DELETE FROM assistant_conversations WHERE id IN (SELECT id FROM sauvegarde_test_conversations);
DELETE FROM categories WHERE id = 'choom';
