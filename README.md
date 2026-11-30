# Coffre

App perso de suivi des dépenses : cercles de budget par catégorie, opérations Revolut synchronisées automatiquement, notifications, assistant qui répond aux questions sur les données. Web app installable (PWA) sur iPhone et PC.

## Stack

- **Interface** : React + TypeScript, Tailwind CSS, Motion (animations), PWA (`vite-plugin-pwa`)
- **Serveur** : Cloudflare Workers (Hono), base Cloudflare D1, tâches planifiées (4 synchros par jour)
- **Accès** : code à 8 chiffres (haché PBKDF2), session par appareil de 30 jours, blocage progressif après 5 essais ratés
- **Banque** : Revolut en lecture seule via Enable Banking (open banking DSP2)
- **Assistant** : Claude (API Messages, `@anthropic-ai/sdk`), clé collée dans Réglages et gardée dans D1, plafond de dépense par mois

## Lancer en local

```bash
npm install
npm run db:migrate:local      # crée la base locale
npm run db:seed-demo          # optionnel : opérations FICTIVES pour voir l'app
echo "SETUP_TOKEN=dev-setup" > .dev.vars
npm run dev                   # http://localhost:5173/?setup=dev-setup
```

Pour essayer l'assistant sans clé ni coût : lancer le faux serveur Claude (`node scripts/fake-claude.cjs`), ajouter `ANTHROPIC_BASE_URL=http://127.0.0.1:9666` dans `.dev.vars` (jamais en production), relancer `npm run dev` et coller n'importe quelle clé `sk-ant-…` dans Réglages.

Au premier lancement, l'app demande de choisir le code à 8 chiffres. La création n'est possible qu'avec la clé d'installation (`SETUP_TOKEN`), passée dans l'adresse (`?setup=...`).

## Mise en ligne (Cloudflare Workers Builds)

Dans le tableau de bord Cloudflare : **Workers & Pages → Créer → Importer un dépôt** → `coffre-app`.

- Commande de build : `npm run build`
- Commande de déploiement : `npm run deploy:ci` (déploie, puis applique les migrations de la base)
- Variable secrète à ajouter : `SETUP_TOKEN` (une longue valeur aléatoire, utilisée une seule fois)

La base D1 `coffre` est créée automatiquement au premier déploiement.

## Structure

```
src/          interface (écrans, composants)
worker/       API et authentification (Cloudflare Worker)
shared/       types communs
migrations/   schéma de la base D1
scripts/      icônes, données de démonstration
```
