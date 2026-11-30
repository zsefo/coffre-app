import type { Cadence, Subscription } from '../shared/types'

interface Row {
  booked_at: string
  amount_cents: number
  merchant: string | null
  label: string
  category_id: string | null
}

const CADENCES: { cadence: Cadence; days: number; min: number; max: number }[] = [
  { cadence: 'weekly', days: 7, min: 5, max: 9 },
  { cadence: 'monthly', days: 30.44, min: 25, max: 36 },
  { cadence: 'quarterly', days: 91.3, min: 80, max: 100 },
  { cadence: 'yearly', days: 365.25, min: 340, max: 390 },
]

/** Clé stable d'un commerçant : minuscules, sans chiffres ni préfixes bancaires. */
export function merchantKey(merchant: string | null, label: string): string {
  return (merchant ?? label)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/^(prlv sepa|prelevement|paiement cb|carte|cb)\s+/, '')
    .replace(/[0-9*#/.,:-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const DAY = 864e5
const toDays = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / DAY
const fromDays = (d: number) => new Date(Math.round(d) * DAY).toISOString().slice(0, 10)

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Prochaine date : même jour le mois suivant pour un mensuel, sinon intervalle fixe. */
function nextDate(last: string, cadence: Cadence, days: number): string {
  if (cadence === 'monthly' || cadence === 'quarterly' || cadence === 'yearly') {
    const months = cadence === 'monthly' ? 1 : cadence === 'quarterly' ? 3 : 12
    const [y, m, d] = last.split('-').map(Number)
    const lastDay = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate()
    return new Date(Date.UTC(y, m - 1 + months, Math.min(d, lastDay))).toISOString().slice(0, 10)
  }
  return fromDays(toDays(last) + days)
}

/**
 * Repère les dépenses récurrentes : même commerçant, intervalles réguliers
 * (hebdo, mensuel, trimestriel, annuel) et montants proches.
 */
export function detectSubscriptions(rows: Row[], hidden: Set<string>, today: string): Subscription[] {
  const groups = new Map<string, Row[]>()
  for (const r of rows) {
    if (r.amount_cents >= 0) continue
    const key = merchantKey(r.merchant, r.label)
    if (!key || hidden.has(key)) continue
    groups.set(key, [...(groups.get(key) ?? []), r])
  }

  const subs: Subscription[] = []
  for (const [key, list] of groups) {
    if (list.length < 2) continue
    list.sort((a, b) => a.booked_at.localeCompare(b.booked_at))
    const gaps = list.slice(1).map((r, i) => toDays(r.booked_at) - toDays(list[i].booked_at))
    const gap = median(gaps)
    const match = CADENCES.find((c) => gap >= c.min && gap <= c.max)
    if (!match) continue
    // Au moins 75 % des intervalles doivent coller au rythme
    if (gaps.filter((g) => g >= match.min && g <= match.max).length / gaps.length < 0.75) continue

    const amounts = list.map((r) => -r.amount_cents)
    const recent = amounts.slice(-3)
    const lo = Math.min(...recent)
    const hi = Math.max(...recent)
    const isSubCategory = list.some((r) => r.category_id === 'abonnements')
    // Montants proches : ±25 %. Avec seulement deux paiements hors catégorie Abonnements,
    // il faut le même montant (±0,5 %), sinon deux achats au même endroit à un mois d'écart suffiraient.
    const tolerance = list.length === 2 && !isSubCategory ? 1.005 : 1.25
    if (hi > lo * tolerance) continue

    const last = list[list.length - 1]
    const prev = list[list.length - 2]
    const amount = -last.amount_cents
    const change = amount - -prev.amount_cents
    const sinceLast = toDays(today) - toDays(last.booked_at)

    subs.push({
      key,
      name: last.merchant ?? last.label,
      category_id: last.category_id,
      cadence: match.cadence,
      amount_cents: amount,
      monthly_cents: Math.round((amount * 30.44) / match.days),
      last_date: last.booked_at,
      next_date: nextDate(last.booked_at, match.cadence, match.days),
      count: list.length,
      active: sinceLast <= match.days * 1.6,
      price_change_cents: Math.abs(change) > Math.max(1, -prev.amount_cents * 0.01) ? change : null,
      history: list
        .slice(-12)
        .reverse()
        .map((r) => ({ date: r.booked_at, amount_cents: -r.amount_cents })),
    })
  }
  return subs.sort((a, b) => Number(b.active) - Number(a.active) || a.next_date.localeCompare(b.next_date))
}
