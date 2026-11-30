import type { Evolution, EvolutionSeries } from '../shared/types'
import { completeMonths, shiftMonth, type MoneyRow } from './income'

export interface EvolutionCategory {
  id: string
  kind: string
  budget_cents: number
}

export const daysInMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

const cumulate = (perDay: number[]) => {
  let t = 0
  return perDay.map((v) => (t += v))
}

/**
 * Courbes de la page Évolution : dépenses cumulées du mois (et du mois d'avant), dépenses et revenus
 * des 12 derniers mois, la même chose par catégorie, et une estimation de la fin du mois.
 * Mêmes règles que le résumé : une dépense est une sortie d'une catégorie de dépenses (sans catégorie
 * = « Autres »), un revenu est une opération d'une catégorie de revenus ; les virements internes sont ignorés.
 */
export function buildEvolution({
  month,
  today,
  rows,
  categories,
}: {
  month: string
  today: string
  rows: MoneyRow[]
  categories: EvolutionCategory[]
}): Evolution {
  const kindOf = new Map(categories.map((k) => [k.id, k.kind]))
  const expenseCats = categories.filter((k) => k.kind === 'expense')
  const catOf = (r: MoneyRow) => r.category_id ?? 'autres'
  const isExpense = (r: MoneyRow) => r.amount_cents < 0 && kindOf.get(catOf(r)) === 'expense'
  const isIncome = (r: MoneyRow) => r.category_id !== null && kindOf.get(r.category_id) === 'income'

  const days = daysInMonth(month)
  const current = today.slice(0, 7)
  const elapsed = month === current ? Math.min(days, Number(today.slice(8, 10))) : month < current ? days : 0
  const prev = shiftMonth(month, -1)
  const prevDays = daysInMonth(prev)

  // Fenêtre de 12 mois, à partir du premier mois où il y a des opérations
  const first = rows.reduce((m, r) => (r.booked_at < m ? r.booked_at : m), `${month}-99`).slice(0, 7)
  const months: string[] = []
  for (let d = -11; d <= 0; d++) {
    const m = shiftMonth(month, d)
    if (m >= first) months.push(m)
  }
  if (months.length === 0) months.push(month)
  const monthIndex = new Map(months.map((m, i) => [m, i]))
  const hasPrev = rows.some((r) => r.booked_at.slice(0, 7) === prev)

  const blank = () => ({
    day: new Array<number>(days).fill(0),
    prevDay: new Array<number>(prevDays).fill(0),
    months: new Array<number>(months.length).fill(0),
  })
  const total = blank()
  const byCat = new Map(expenseCats.map((k) => [k.id, blank()]))
  const income = new Array<number>(months.length).fill(0)

  for (const r of rows) {
    const m = r.booked_at.slice(0, 7)
    const i = monthIndex.get(m)
    if (isIncome(r)) {
      if (i !== undefined) income[i] += r.amount_cents
      continue
    }
    if (!isExpense(r)) continue
    const v = -r.amount_cents
    const day = Number(r.booked_at.slice(8, 10)) - 1
    for (const s of [total, byCat.get(catOf(r))]) {
      if (!s) continue
      if (i !== undefined) s.months[i] += v
      if (m === month) s.day[day] += v
      else if (m === prev) s.prevDay[day] += v
    }
  }

  const series = (s: ReturnType<typeof blank>, budget: number): EvolutionSeries => ({
    budget_cents: budget,
    daily: cumulate(s.day).slice(0, elapsed),
    previous: hasPrev ? cumulate(s.prevDay) : [],
    months: s.months,
  })

  const budget = expenseCats.reduce((t, k) => t + k.budget_cents, 0)
  const totalSeries = series(total, budget)

  return {
    month,
    days,
    elapsed,
    months,
    partial: month === current && elapsed < days,
    income,
    total: { ...totalSeries, forecast_cents: forecast(rows, month, elapsed, days, totalSeries.daily, isExpense) },
    categories: expenseCats.map((k) => ({ id: k.id, ...series(byCat.get(k.id)!, k.budget_cents) })),
  }
}

/**
 * Fin de mois estimée : ce qui est déjà dépensé, plus ce qui reste d'habitude à dépenser après ce jour-là
 * (moyenne des 3 derniers mois complets). Ça tient compte du loyer et des prélèvements du début de mois,
 * qu'une simple règle de trois gonflerait. Sans historique, règle de trois à partir du 7e jour.
 */
function forecast(
  rows: MoneyRow[],
  month: string,
  elapsed: number,
  days: number,
  daily: number[],
  isExpense: (r: MoneyRow) => boolean,
): number | null {
  if (elapsed === 0 || elapsed >= days) return null
  const spent = daily[elapsed - 1] ?? 0
  const past = completeMonths(rows, month, 3)
  if (past.length === 0) return elapsed >= 7 ? Math.round((spent / elapsed) * days) : null
  let rest = 0
  for (const m of past) {
    for (const r of rows) {
      if (r.booked_at.slice(0, 7) === m && Number(r.booked_at.slice(8, 10)) > elapsed && isExpense(r)) rest -= r.amount_cents
    }
  }
  return spent + Math.round(rest / past.length)
}
