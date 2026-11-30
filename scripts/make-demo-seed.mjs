// Génère des opérations FICTIVES pour voir l'app avant de brancher Revolut.
// Usage : npm run db:seed-demo  (base locale uniquement)
let seed = 42
const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
const pick = (a) => a[Math.floor(rand() * a.length)]
const between = (lo, hi) => Math.round((lo + rand() * (hi - lo)) * 100)

const variable = [
  ['courses', ['Carrefour City', 'Lidl', 'Monoprix', 'Franprix'], 6, 40, 0.4],
  ['restos', ['Uber Eats', 'Uber Eats', "McDonald's", 'Starbucks', 'Le Petit Bistrot', 'Burger King', 'Deliveroo'], 6, 30, 0.3],
  ['transport', ['Uber', 'Lime', 'SNCF Connect'], 3, 45, 0.08],
  ['shopping', ['Amazon', 'Zara', 'Decathlon', 'Fnac'], 12, 65, 0.07],
  ['loisirs', ['UGC Ciné Cité', 'Steam', 'Fnac Spectacles'], 9, 35, 0.07],
  ['sante', ['Pharmacie du Centre'], 5, 22, 0.04],
  [null, ['Paiement divers'], 4, 20, 0.05],
]
const fixed = [
  [1, 'transport', 'Navigo', -8640],
  [2, 'abonnements', 'Spotify', -1112],
  [4, 'logement', 'Loyer', -62000],
  [5, 'revenus', 'CAF', 21000],
  [3, 'revenus', 'Salaire', 125000],
  [12, 'abonnements', 'Free Mobile', -1999],
  [15, 'logement', 'EDF', -4500],
  [20, 'abonnements', 'Basic-Fit', -2999],
]

const today = new Date()
const end = today.toISOString().slice(0, 10)
const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 2, 1))
const monthIndex = (d) => (d.getUTCFullYear() - start.getUTCFullYear()) * 12 + d.getUTCMonth() - start.getUTCMonth()
const rows = []
let n = 0
for (let d = new Date(start); d.toISOString().slice(0, 10) <= end; d.setUTCDate(d.getUTCDate() + 1)) {
  const iso = d.toISOString().slice(0, 10)
  const day = d.getUTCDate()
  for (const [fd, cat, merchant, cents] of fixed) if (fd === day) rows.push([iso, cat, merchant, cents])
  // Netflix augmente le dernier mois ; Deezer s'arrête après deux mois
  if (day === 8) rows.push([iso, 'abonnements', 'Netflix', monthIndex(d) < 2 ? -1349 : -1499])
  if (day === 3 && monthIndex(d) < 2) rows.push([iso, 'abonnements', 'Deezer', -1199])
  for (const [cat, merchants, lo, hi, p] of variable) if (rand() < p) rows.push([iso, cat, pick(merchants), -between(lo, hi)])
}

const q = (s) => (s === null ? 'NULL' : `'${String(s).replace(/'/g, "''")}'`)
const out = ["DELETE FROM transactions WHERE id LIKE 'demo-%';"]
for (const [iso, cat, merchant, cents] of rows) {
  n++
  const status = iso === end && n % 2 ? 'pending' : 'booked'
  out.push(
    `INSERT INTO transactions (id, booked_at, amount_cents, label, merchant, category_id, status) VALUES (${q(`demo-${n}`)}, ${q(iso)}, ${cents}, ${q(merchant.toUpperCase())}, ${q(merchant)}, ${q(cat)}, ${q(status)});`,
  )
}
const budgets = { courses: 250, restos: 150, transport: 120, abonnements: 80, shopping: 120, loisirs: 80, logement: 700, sante: 40, autres: 60 }
for (const [id, eur] of Object.entries(budgets)) out.push(`UPDATE categories SET budget_cents = ${eur * 100} WHERE id = '${id}';`)
out.push(`UPDATE settings SET value = '1' WHERE key = 'demo';`)
console.log(out.join('\n'))
