import type { CategoryInsights, MerchantShare, PlanCategory, ShareItem, Tip } from '../shared/types'
import { merchantKey } from './subscriptions'

export interface InsightRow {
  booked_at: string
  amount_cents: number
  merchant: string | null
  label: string
  category_id: string | null
}

interface Group {
  id: string
  name: string
}

/**
 * Postes reconnus dans certaines catégories, d'après le nom du commerçant
 * (clé normalisée : minuscules, sans accents). Le premier qui correspond gagne.
 */
const GROUPS: Record<string, { groups: (Group & { match: RegExp })[]; fallback: Group }> = {
  restos: {
    groups: [
      { id: 'livraison', name: 'Livraison', match: /\b(uber ?eats|deliveroo|just ?eat|frichti|foodcheri)\b/ },
      {
        id: 'fastfood',
        name: 'Fast-food',
        match: /\b(mc ?donald|mcdo|burger king|kfc|quick|subway|five guys|o ?tacos|domino|pizza hut|popeyes|chipotle|french tacos)/,
      },
      {
        id: 'cafes',
        name: 'Cafés & boulangeries',
        match: /\b(starbucks|columbus|cafe|coffee|boulangerie|paul|brioche doree|mie caline|marie blachere|pret a manger|patisserie)/,
      },
      { id: 'bars', name: 'Bars', match: /\b(bar|pub|biere|beer|brewdog)\b/ },
    ],
    fallback: { id: 'restaurants', name: 'Restaurants' },
  },
  courses: {
    groups: [
      {
        id: 'superettes',
        name: 'Supérettes',
        match: /\b(carrefour (city|express)|monoprix|monop|franprix|g ?20|u express|spar|vival|casino shop|proxi|coccinelle|daily monop)/,
      },
      { id: 'discount', name: 'Discount', match: /\b(lidl|aldi|netto|leader price)\b/ },
      {
        id: 'bio',
        name: 'Bio & surgelés',
        match: /\b(biocoop|naturalia|la vie claire|bio c bon|picard|grand frais)/,
      },
    ],
    fallback: { id: 'supermarches', name: 'Supermarchés' },
  },
  transport: {
    groups: [
      { id: 'vtc', name: 'VTC & taxi', match: /\b(uber|bolt|heetch|g ?7|free ?now|marcel|taxi)\b/ },
      {
        id: 'commun',
        name: 'Transports en commun',
        match: /\b(navigo|ratp|idf mobilites|ile de france mobilites|tcl|rtm|tisseo|tbm|ilevia|transpole)\b/,
      },
      { id: 'train', name: 'Train & car', match: /\b(sncf|ouigo|trainline|tgv|ter|eurostar|flixbus|blablacar)\b/ },
      { id: 'micro', name: 'Vélo & trottinette', match: /\b(lime|dott|tier|velib|voi|cityscoot|cooltra)\b/ },
      { id: 'carburant', name: 'Carburant', match: /\b(total|totalenergies|esso|bp|shell|avia|carburant)\b/ },
      {
        id: 'parking',
        name: 'Parking & péage',
        match: /\b(parking|indigo|saemes|onepark|peage|sanef|aprr|vinci autoroutes|ulys)\b/,
      },
    ],
    fallback: { id: 'autres', name: 'Autres' },
  },
}

/** Poste d'un commerçant dans sa catégorie, ou null si la catégorie n'a pas de postes. */
export function groupOf(categoryId: string, key: string): Group | null {
  const def = GROUPS[categoryId]
  if (!def) return null
  const g = def.groups.find((x) => x.match.test(key))
  return g ? { id: g.id, name: g.name } : def.fallback
}

/** Prix retenu pour un repas fait maison, pour chiffrer les économies. */
export const HOME_MEAL_CENTS = 500

/** Catégories où « au rythme actuel » a un sens (pas de gros prélèvement en début de mois). */
const PROJECTABLE = new Set(['courses', 'restos', 'shopping', 'loisirs', 'sante', 'autres'])
const FIXED = new Set(['logement', 'abonnements', 'transport', 'sante', 'choom', 'decrocho'])
const TRIMMABLE = new Set(['restos', 'shopping', 'loisirs', 'autres'])

const FOOD_NAMES: Record<string, string> = {
  courses: 'Courses',
  livraison: 'Livraison',
  restaurants: 'Restaurants',
  fastfood: 'Fast-food',
  cafes: 'Cafés',
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

const fmt0 = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
const fmt2 = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' })
/** Euros sans centimes au-delà de 100 €, avec en dessous. */
export const eur = (cents: number) =>
  Math.abs(cents) >= 10000 || cents % 100 === 0 ? fmt0.format(Math.round(cents / 100)) : fmt2.format(cents / 100)
const pct = (x: number) => `${Math.round(x * 100)} %`
const round10 = (cents: number) => Math.max(1000, Math.round(cents / 1000) * 1000)
const ceil10 = (cents: number) => Math.max(1000, Math.ceil(cents / 1000) * 1000)

/** Pourquoi le plan prévoit ce budget, en une phrase. */
function planReason(p: PlanCategory & { income_cents: number }): string {
  const habit = `D'habitude, tu y dépenses ${eur(Math.round(p.typical_cents / 100) * 100)} par mois (hors achats ponctuels)`
  if (p.typical_cents === 0) return `Le plan garde ${eur(p.budget_cents)} ici, en tenant compte de tes revenus.`
  if (p.kind === 'fixe') return `${habit}. Ce sont des dépenses fixes : le plan prévoit de quoi les couvrir.`
  if (p.kind === 'essentiel') return `${habit}. Le plan vise un peu moins, sans toucher à l'essentiel.`
  if (p.budget_cents < p.typical_cents * 0.95) {
    return `${habit}. Avec tes ${eur(p.income_cents)} de revenus et tes dépenses fixes, c'est ce que le plan peut laisser ici.`
  }
  return `${habit}. Ça rentre dans tes ${eur(p.income_cents)} de revenus avec le reste du plan.`
}

function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} et ${names[names.length - 1]}`
}

interface Bucket {
  key: string
  spent: number
  count: number
  names: Map<string, number>
  group: Group | null
}

function addTo(map: Map<string, Bucket>, key: string, row: InsightRow, group: Group | null) {
  let b = map.get(key)
  if (!b) map.set(key, (b = { key, spent: 0, count: 0, names: new Map(), group }))
  b.spent += -row.amount_cents
  b.count++
  const name = row.merchant ?? row.label
  b.names.set(name, (b.names.get(name) ?? 0) + 1)
}

/** Le nom le plus fréquent d'un commerçant (« Lidl » plutôt que « LIDL 1234 »). */
const bestName = (b: Bucket) => [...b.names.entries()].sort((a, c) => c[1] - a[1])[0][0]

function toShares<T extends ShareItem>(items: T[], total: number): T[] {
  return items
    .map((x) => ({ ...x, share: total > 0 ? x.spent_cents / total : 0 }))
    .sort((a, b) => b.spent_cents - a.spent_cents)
}

export function buildInsights(input: {
  categoryId: string
  month: string
  /** AAAA-MM-JJ */
  today: string
  budgetCents: number
  /** Toutes les dépenses des 3 mois précédents et du mois affiché, toutes catégories. */
  rows: InsightRow[]
  /** La ligne du plan de budget pour cette catégorie, avec les revenus retenus. */
  plan?: (PlanCategory & { income_cents: number }) | null
}): CategoryInsights {
  const { categoryId, month, today, budgetCents: budget } = input
  const catOf = (r: InsightRow) => r.category_id ?? 'autres'
  const rows = input.rows.filter((r) => r.amount_cents < 0)
  const catRows = rows.filter((r) => catOf(r) === categoryId)
  const monthRows = catRows.filter((r) => r.booked_at.startsWith(month))
  const spent = monthRows.reduce((s, r) => s - r.amount_cents, 0)

  // Commerçants et postes du mois
  const byMerchant = new Map<string, Bucket>()
  const byGroup = new Map<string, Bucket>()
  for (const r of monthRows) {
    const key = merchantKey(r.merchant, r.label) || 'inconnu'
    const group = groupOf(categoryId, key)
    addTo(byMerchant, key, r, group)
    if (group) addTo(byGroup, group.id, r, group)
  }
  const merchants: MerchantShare[] = toShares(
    [...byMerchant.values()].map((b) => ({
      key: b.key,
      name: bestName(b),
      spent_cents: b.spent,
      count: b.count,
      share: 0,
      group: b.group?.id ?? null,
    })),
    spent,
  )
  const groups: ShareItem[] = toShares(
    [...byGroup.values()].map((b) => ({
      key: b.key,
      name: b.group!.name,
      spent_cents: b.spent,
      count: b.count,
      share: 0,
    })),
    spent,
  )

  // Historique et moyenne des mois précédents (seulement ceux où il y a des opérations :
  // un mois d'avant le début des données ne compte pas comme 0 €)
  const activeMonths = new Set(rows.map((r) => r.booked_at.slice(0, 7)))
  const history = [-3, -2, -1, 0]
    .map((d) => shiftMonth(month, d))
    .filter((m) => m === month || activeMonths.has(m))
    .map((m) => ({
      month: m,
      spent_cents: catRows.filter((r) => r.booked_at.startsWith(m)).reduce((s, r) => s - r.amount_cents, 0),
    }))
  const previous = history.slice(0, -1)
  const average = previous.length
    ? Math.round(previous.reduce((s, h) => s + h.spent_cents, 0) / previous.length)
    : null

  // Rythme du mois en cours
  const isCurrent = today.slice(0, 7) === month
  const day = Number(today.slice(8, 10))
  const dim = daysInMonth(month)
  const projection =
    isCurrent && day >= 7 && spent > 0 && PROJECTABLE.has(categoryId) ? Math.round((spent / day) * dim) : null
  const daysRemaining = isCurrent ? dim - day + 1 : 0

  // Repas : courses + restos réunis
  let food: CategoryInsights['food'] = null
  if (categoryId === 'courses' || categoryId === 'restos') {
    const parts = new Map<string, Bucket>()
    for (const r of rows) {
      if (!r.booked_at.startsWith(month)) continue
      const c = catOf(r)
      if (c === 'courses') addTo(parts, 'courses', r, null)
      else if (c === 'restos') {
        const g = groupOf('restos', merchantKey(r.merchant, r.label))!
        if (g.id !== 'bars') addTo(parts, g.id, r, g)
      }
    }
    const total = [...parts.values()].reduce((s, b) => s + b.spent, 0)
    if (parts.size >= 2) {
      food = {
        total_cents: total,
        parts: toShares(
          [...parts.values()].map((b) => ({
            key: b.key,
            name: FOOD_NAMES[b.key] ?? b.key,
            spent_cents: b.spent,
            count: b.count,
            share: 0,
          })),
          total,
        ),
      }
    }
  }

  const tips: Tip[] = []
  const group = (id: string) => groups.find((g) => g.key === id)
  const namesIn = (id: string, n = 3) => merchants.filter((m) => m.group === id).slice(0, n).map((m) => m.name)

  // 1. Budget
  if (budget > 0 && spent > budget) {
    tips.push({
      id: 'budget',
      tone: 'warn',
      title: `Budget dépassé de ${eur(spent - budget)}`,
      text:
        average !== null && average > budget * 1.1
          ? `Ta moyenne est de ${eur(average)} : un budget de ${eur(budget)} est sans doute trop serré. Regarde le budget conseillé plus bas.`
          : isCurrent
            ? `Essaie de ne plus rien dépenser ici d'ici la fin du mois pour ne pas creuser l'écart.`
            : `Tu as dépensé ${eur(spent)} pour un budget de ${eur(budget)}.`,
    })
  } else if (projection !== null && budget > 0 && projection > budget * 1.05) {
    const perDay = Math.max(0, budget - spent) / daysRemaining
    tips.push({
      id: 'budget',
      tone: 'warn',
      title: `À ce rythme, tu finiras vers ${eur(projection)}`,
      text: `Ton budget est de ${eur(budget)}. Pour le tenir, vise ${eur(Math.floor(perDay))} max par jour jusqu'à la fin du mois.`,
    })
  } else if (projection !== null && budget > 0 && day >= 10 && projection <= budget * 0.9) {
    tips.push({
      id: 'budget',
      tone: 'good',
      title: 'Bien parti ce mois-ci',
      text: `À ce rythme, tu finiras vers ${eur(projection)}, sous ton budget de ${eur(budget)}.`,
    })
  } else if (!isCurrent && budget > 0 && spent > 0) {
    tips.push({
      id: 'budget',
      tone: 'good',
      title: 'Budget tenu',
      text: `${eur(spent)} sur ${eur(budget)} : il t'est resté ${eur(budget - spent)}.`,
    })
  }

  // 2. Par rapport à d'habitude
  const compared = isCurrent ? projection : spent
  if (compared !== null && average !== null && average > 0) {
    const diff = compared - average
    const when = isCurrent ? 'À ce rythme' : 'Ce mois-là'
    if (diff >= Math.max(1500, average * 0.2)) {
      tips.push({
        id: 'habitude',
        tone: 'warn',
        title: `${eur(diff)} de plus que d'habitude`,
        text: `${when}, ${eur(compared)} contre ${eur(average)} en moyenne les mois d'avant.`,
      })
    } else if (-diff >= Math.max(1500, average * 0.15)) {
      tips.push({
        id: 'habitude',
        tone: 'good',
        title: `${eur(-diff)} de moins que d'habitude`,
        text: `${when}, ${eur(compared)} contre ${eur(average)} en moyenne les mois d'avant. Bien joué.`,
      })
    }
  }

  // Part des revenus
  const plan = input.plan
  if (plan && plan.income_cents > 0 && plan.typical_cents > 0) {
    const share = plan.typical_cents / plan.income_cents
    if (share >= 0.08) {
      tips.push({
        id: 'revenus',
        tone: plan.kind === 'envies' && share >= 0.2 ? 'warn' : 'info',
        title: `${pct(share)} de tes revenus`,
        text:
          `Tu y mets ${eur(Math.round(plan.typical_cents / 100) * 100)} par mois en moyenne, sur ${eur(plan.income_cents)} de revenus.` +
          (plan.kind === 'envies' && share >= 0.2 ? ' C\'est une grosse part pour des dépenses qu\'on peut choisir.' : ''),
      })
    }
  }

  // 3. Conseils propres à la catégorie
  const delivery = group('livraison')
  if (delivery && delivery.count >= 2) {
    const names = namesIn('livraison')
    const avg = delivery.spent_cents / delivery.count
    const swaps = Math.floor(delivery.count / 2)
    const saving = Math.round((swaps * Math.max(0, avg - HOME_MEAL_CENTS)) / 100) * 100
    tips.push({
      id: 'livraison',
      tone: delivery.share >= 0.3 ? 'warn' : 'info',
      title: `${delivery.count} commandes ${names.length === 1 ? names[0] : 'en livraison'}`,
      text:
        `${eur(delivery.spent_cents)} au total, ${eur(Math.round(avg))} la commande en moyenne. ` +
        `En remplaçant ${swaps === 1 ? 'une commande' : `${swaps} commandes`} par un repas fait maison (environ ${eur(HOME_MEAL_CENTS)}), tu aurais gardé à peu près ${eur(saving)}.`,
      saving_cents: saving,
    })
  }
  const fastfood = group('fastfood')
  if (fastfood && fastfood.count >= 3) {
    tips.push({
      id: 'fastfood',
      tone: 'info',
      title: `${fastfood.count} passages au fast-food`,
      text: `${eur(fastfood.spent_cents)}, soit ${eur(Math.round(fastfood.spent_cents / fastfood.count))} par passage. Prévoir un repas à emporter pour les jours chargés évite d'y aller par réflexe.`,
    })
  }
  const cafes = group('cafes')
  if (cafes && cafes.count >= 5) {
    const monthly = isCurrent ? (cafes.spent_cents / day) * dim : cafes.spent_cents
    tips.push({
      id: 'cafes',
      tone: 'info',
      title: `${cafes.count} cafés et viennoiseries`,
      text: `${eur(cafes.spent_cents)} ce mois-ci : à ce rythme, ça fait environ ${eur(round10(monthly * 12))} sur un an.`,
    })
  }
  const superettes = group('superettes')
  if (superettes && superettes.share >= 0.35 && spent >= 3000) {
    const names = namesIn('superettes')
    const discount = namesIn('discount', 1)[0] ?? namesIn('supermarches', 1)[0]
    tips.push({
      id: 'superettes',
      tone: 'info',
      title: `Les supérettes : ${pct(superettes.share)} de tes courses`,
      text: `${listNames(names)} ${names.length > 1 ? 'sont en général plus chers' : 'est en général plus cher'} qu'un supermarché ou un discount. Garde-les pour l'appoint et fais la grosse course ${discount ? `chez ${discount}` : 'au supermarché'} : la note baisse vite.`,
    })
  }
  if (categoryId === 'courses' && monthRows.length >= 10 && spent / monthRows.length < 2500) {
    tips.push({
      id: 'paniers',
      tone: 'info',
      title: `${monthRows.length} passages en caisse`,
      text: `Panier moyen de ${eur(Math.round(spent / monthRows.length))}. Une grosse course par semaine, avec une liste, limite les achats d'impulsion.`,
    })
  }
  const top = merchants[0]
  if (
    tips.length < 2 &&
    !GROUPS[categoryId] &&
    !FIXED.has(categoryId) &&
    top &&
    merchants.length >= 2 &&
    top.share >= 0.5 &&
    monthRows.length >= 3
  ) {
    tips.push({
      id: 'principal',
      tone: 'info',
      title: `${top.name} : ${pct(top.share)} de la catégorie`,
      text: `${eur(top.spent_cents)} en ${top.count} fois. Si tu veux dépenser moins ici, c'est là que ça compte le plus.`,
    })
  }
  if (categoryId === 'abonnements') {
    tips.push({
      id: 'abonnements',
      tone: 'info',
      title: 'Fais le tri une fois par trimestre',
      text: "L'onglet Abonnements liste tout ce qui revient chaque mois et signale les hausses de prix.",
    })
  }

  // Budget conseillé
  let recommended: CategoryInsights['recommended'] = null
  let base = average
  let baseText =
    previous.length > 1
      ? `Ta moyenne sur ${previous.length} mois est de ${eur(base ?? 0)}`
      : `Le mois précédent, tu as dépensé ${eur(base ?? 0)}`
  if ((base === null || base === 0) && projection !== null && day >= 10) {
    base = projection
    baseText = `À ton rythme actuel, tu finiras vers ${eur(projection)}`
  }
  if (plan && plan.budget_cents > 0) {
    recommended = { budget_cents: plan.budget_cents, reason: planReason(plan) }
  } else if (base !== null && base > 0) {
    recommended = TRIMMABLE.has(categoryId)
      ? { budget_cents: round10(base * 0.9), reason: `${baseText}. Viser 10 % de moins, c'est faisable sans te priver.` }
      : FIXED.has(categoryId)
        ? { budget_cents: ceil10(base), reason: `Ce sont surtout des dépenses fixes. ${baseText}.` }
        : { budget_cents: round10(base), reason: `${baseText} : un budget réaliste à tenir dans la durée.` }
  }

  return {
    category_id: categoryId,
    month,
    spent_cents: spent,
    budget_cents: budget,
    groups,
    merchants,
    food,
    history,
    average_cents: average,
    projection_cents: projection,
    recommended,
    tips: tips.slice(0, 4),
  }
}
