import type { BudgetPlan, PlanCategory, PlanKind } from '../shared/types'
import { completeMonths, regularIncome, type MoneyRow } from './income'
import { eur as eurExact } from './insights'

/** Les notes parlent en euros ronds. */
const eur = (c: number) => eurExact(Math.round(c / 100) * 100)

/** Ce qu'on ne peut pas vraiment réduire, l'essentiel, et les envies (là où on peut couper). */
const KIND: Record<string, PlanKind> = {
  logement: 'fixe',
  abonnements: 'fixe',
  choom: 'fixe',
  decrocho: 'fixe',
  transport: 'fixe',
  sante: 'fixe',
  courses: 'essentiel',
}
export const planKind = (id: string): PlanKind => KIND[id] ?? 'envies'

/** Pas d'« achat ponctuel » dans ces catégories : tout y est récurrent. */
const NO_ONE_OFF = new Set(['abonnements', 'logement'])

const r5 = (c: number) => Math.max(0, Math.round(c / 500) * 500)
const c5 = (c: number) => Math.max(0, Math.ceil(c / 500) * 500)

function median(xs: number[]): number {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/**
 * Plan de budget réaliste, à partir des revenus, des dépenses des 3 derniers mois complets
 * (hors achats ponctuels) et des budgets déjà choisis :
 * - dépenses fixes : au moins ce qu'elles coûtent vraiment ;
 * - courses : au moins 90 % de l'habitude ;
 * - envies : le budget choisi (ou l'habitude), réduit à proportion s'il le faut pour tenir dans les revenus.
 */
export function buildPlan(input: {
  /** Opérations des derniers mois (toutes catégories, entrées et sorties). */
  rows: MoneyRow[]
  categories: { id: string; name: string; budget_cents: number }[]
  incomeCats: Set<string>
  /** Mois en cours, AAAA-MM. */
  month: string
  plannedCents: number | null
}): BudgetPlan {
  const { rows, categories, incomeCats, month, plannedCents } = input
  const months = completeMonths(rows, month)
  const n = Math.max(1, months.length)
  const catOf = (r: MoneyRow) => r.category_id ?? 'autres'
  const ids = new Set(categories.map((k) => k.id))
  const spent = rows.filter((r) => r.amount_cents < 0 && ids.has(catOf(r)) && months.includes(r.booked_at.slice(0, 7)))

  // Achats ponctuels : une dépense bien plus grosse que d'habitude dans sa catégorie
  const oneOffs: BudgetPlan['one_offs'] = []
  const typical = new Map<string, number>()
  for (const k of categories) {
    const own = spent.filter((r) => catOf(r) === k.id)
    const limit = Math.max(5000, 3 * median(own.map((r) => -r.amount_cents)))
    let total = 0
    for (const r of own) {
      if (!NO_ONE_OFF.has(k.id) && own.length >= 3 && -r.amount_cents > limit) {
        oneOffs.push({ label: r.merchant ?? r.label, amount_cents: -r.amount_cents, booked_at: r.booked_at, category_id: k.id })
      } else total -= r.amount_cents
    }
    typical.set(k.id, Math.round(total / n))
  }
  oneOffs.sort((a, b) => b.amount_cents - a.amount_cents)

  const detected = regularIncome(rows, incomeCats, month).total
  const income = plannedCents ?? detected

  // Ce que chaque catégorie demande (pref) et le minimum réaliste (floor)
  const floors = new Map<string, number>()
  const plan: PlanCategory[] = categories.map((k) => {
    const t = typical.get(k.id) ?? 0
    const kind = planKind(k.id)
    const chosen = k.budget_cents
    let floor: number
    let pref: number
    if (kind === 'fixe') {
      // Ce que ça coûte vraiment ; un budget choisi sans dépense en face (frais à venir) reste un souhait
      floor = c5(t)
      pref = Math.max(chosen, floor)
    } else if (kind === 'essentiel') {
      floor = r5(t * 0.9)
      pref = chosen > 0 ? Math.max(chosen, floor) : r5(t)
    } else {
      // Les envies peuvent baisser, mais pas disparaître : on garde au moins la moitié de l'habitude
      pref = chosen > 0 ? chosen : r5(t)
      floor = Math.min(pref, r5(t * 0.5))
    }
    floors.set(k.id, floor)
    return { id: k.id, kind, typical_cents: t, budget_cents: pref, current_budget_cents: chosen }
  })

  const total = () => plan.reduce((s, p) => s + p.budget_cents, 0)
  /** Réduit `list` d'au plus `amount`, à proportion de la marge de chacun au-dessus de son plancher. */
  const shrink = (list: PlanCategory[], amount: number) => {
    const room = (p: PlanCategory) => Math.max(0, p.budget_cents - (floors.get(p.id) ?? 0))
    const sum = list.reduce((s, p) => s + room(p), 0)
    if (amount <= 0 || sum <= 0) return
    const k = Math.min(1, amount / sum)
    for (const p of list) p.budget_cents = Math.max(floors.get(p.id) ?? 0, r5(p.budget_cents - room(p) * k))
  }
  const envies = plan.filter((p) => p.kind === 'envies')
  const over = income > 0 ? total() - income : 0
  if (over > 0) {
    // 1. les envies descendent vers leur plancher
    shrink(envies, over)
    // 2. puis la marge prévue sur les dépenses fixes et l'essentiel
    shrink(
      plan.filter((p) => p.kind !== 'envies'),
      total() - income,
    )
    // L'arrondi peut laisser quelques euros de trop : on les reprend sur la plus grosse envie
    const extra = total() - income
    const big = [...envies].sort((a, b) => b.budget_cents - a.budget_cents)[0]
    if (extra > 0 && extra < 1500 && big) big.budget_cents = Math.max(0, big.budget_cents - c5(extra))
  }

  const typicalTotal = plan.reduce((s, p) => s + p.typical_cents, 0)
  const planTotal = total()
  const savings = income - planTotal
  const flow = Math.round(
    rows
      .filter((r) => catOf(r) === 'virements' && months.includes(r.booked_at.slice(0, 7)))
      .reduce((s, r) => s + r.amount_cents, 0) / n,
  )

  // Ce que le plan veut dire, en clair
  const names = new Map(categories.map((k) => [k.id, k.name]))
  const name = (id: string) => names.get(id) ?? id
  const notes: string[] = []
  if (months.length) {
    notes.push(
      `Sur les ${n === 1 ? 'dernier mois' : `${n} derniers mois`}, tu dépenses en moyenne ${eur(typicalTotal)} par mois${oneOffs.length ? ' (hors achats ponctuels)' : ''}, pour ${eur(income)} de revenus${plannedCents !== null ? ' prévus' : ' réguliers'}.`,
    )
  }
  if (plannedCents !== null && detected > 0 && Math.abs(detected - plannedCents) > plannedCents * 0.1) {
    notes.push(`L'app voit plutôt ${eur(detected)} de revenus réguliers par mois (tu as indiqué ${eur(plannedCents)}).`)
  }
  if (flow > 1000) notes.push(`Ces derniers mois, tu as pris en moyenne ${eur(flow)} par mois sur ton épargne.`)
  else if (flow < -1000) notes.push(`Tu as mis en moyenne ${eur(-flow)} par mois de côté : bien joué.`)
  const underFixed = plan.filter((p) => p.kind !== 'envies' && p.current_budget_cents > 0 && p.budget_cents > p.current_budget_cents)
  for (const p of underFixed.slice(0, 2)) {
    notes.push(`${name(p.id)} te coûte en moyenne ${eur(p.typical_cents)} par mois : le plan prévoit ${eur(p.budget_cents)} au lieu de ${eur(p.current_budget_cents)}.`)
  }
  const cut = envies.filter((p) => p.budget_cents < (p.current_budget_cents || r5(p.typical_cents)))
  if (over > 0 && cut.length) {
    notes.push(`Pour tenir dans tes revenus, le plan réduit surtout ${listNames(cut.sort((a, b) => b.budget_cents - a.budget_cents).map((p) => name(p.id).toLowerCase()))}.`)
  }
  const tight = plan.filter((p) => p.kind === 'envies' && p.typical_cents - p.budget_cents >= 1500 && p.budget_cents < p.typical_cents * 0.75)
  for (const p of tight.slice(0, 2)) {
    notes.push(`${name(p.id)} : tu y dépenses d'habitude ${eur(p.typical_cents)}, tenir ${eur(p.budget_cents)} demandera un vrai effort.`)
  }
  if (savings >= 1000) notes.push(`Avec ce plan, il te reste ${eur(savings)} par mois à mettre de côté.`)
  else if (savings >= 0 && income > 0) notes.push(`Ce plan utilise tous tes revenus : rien de côté, mais pas de trou non plus.`)
  else if (savings < 0) notes.push(`Même en réduisant les envies au minimum raisonnable, il manque ${eur(-savings)} par mois : il faudrait revoir une dépense fixe ou trouver un peu plus de revenus.`)


  return {
    income_cents: income,
    income_source: plannedCents !== null ? 'planned' : 'detected',
    detected_income_cents: detected,
    months,
    typical_total_cents: typicalTotal,
    plan_total_cents: planTotal,
    savings_cents: savings,
    savings_flow_cents: flow,
    categories: plan,
    one_offs: oneOffs,
    notes,
  }
}

function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} et ${names[names.length - 1]}`
}
