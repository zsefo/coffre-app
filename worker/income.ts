import type { IncomeSource, IncomeSummary, Transaction } from '../shared/types'

export interface MoneyRow {
  id?: string
  booked_at: string
  amount_cents: number
  merchant: string | null
  label: string
  category_id: string | null
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1)

/**
 * Qui a envoyé l'argent : « Virement de : JEAN PAUL DUPONT » et « M JEAN DUPONT »
 * donnent la même source (« Jean Dupont »), la CAF est reconnue quel que soit le libellé.
 */
export function incomeSource(merchant: string | null, label: string): { key: string; name: string } {
  const raw = norm(merchant ?? label)
    .replace(/^(virement de|virement recu de|paiement envoye par|payment from|transfer from|de)\b ?/, '')
    .replace(/^(m|mr|mme|mlle|monsieur|madame|mademoiselle)\b ?/, '')
    .trim()
  if (/\bcaf\b|allocations? familiales/.test(raw)) return { key: 'caf', name: 'CAF' }
  if (/\b(cpam|ameli|assurance maladie)\b/.test(raw)) return { key: 'cpam', name: 'Assurance maladie' }
  if (/\b(salaire|paie|stage|gratification)\b/.test(raw)) return { key: 'travail', name: 'Salaire / stage' }
  if (/\bfrance travail|pole emploi\b/.test(raw)) return { key: 'francetravail', name: 'France Travail' }
  const words = raw.split(' ').filter(Boolean)
  // Nom de personne (que des mots) : prénom + nom de famille
  if (words.length >= 2 && words.every((w) => /^[a-z]+$/.test(w))) {
    const short = [words[0], words[words.length - 1]]
    return { key: short.join(' '), name: short.map(cap).join(' ') }
  }
  return { key: raw || 'inconnu', name: words.map(cap).join(' ') || 'Inconnu' }
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

/** Mois complets (avant `month`) où il y a des opérations, du plus récent au plus ancien, `n` au plus. */
export function completeMonths(rows: { booked_at: string }[], month: string, n = 3): string[] {
  const active = new Set(rows.map((r) => r.booked_at.slice(0, 7)))
  const out: string[] = []
  for (let d = -1; d >= -12 && out.length < n; d--) {
    const m = shiftMonth(month, d)
    if (active.has(m)) out.push(m)
  }
  return out
}

/**
 * Revenus réguliers : les sources qui ont versé de l'argent au moins 2 des 3 derniers mois complets,
 * ramenées à leur moyenne mensuelle sur ces mois.
 */
export function regularIncome(rows: MoneyRow[], incomeCats: Set<string>, month: string) {
  const months = completeMonths(rows, month)
  const per = new Map<string, { name: string; byMonth: Map<string, number> }>()
  for (const r of rows) {
    if (r.amount_cents <= 0 || !incomeCats.has(r.category_id ?? '')) continue
    const m = r.booked_at.slice(0, 7)
    if (!months.includes(m)) continue
    const s = incomeSource(r.merchant, r.label)
    const e = per.get(s.key) ?? { name: s.name, byMonth: new Map() }
    e.byMonth.set(m, (e.byMonth.get(m) ?? 0) + r.amount_cents)
    per.set(s.key, e)
  }
  const regular = new Map<string, number>()
  for (const [key, e] of per) {
    if (e.byMonth.size >= Math.min(2, months.length)) {
      const total = [...e.byMonth.values()].reduce((a, b) => a + b, 0)
      regular.set(key, Math.round(total / months.length))
    }
  }
  return { months, regular, total: [...regular.values()].reduce((a, b) => a + b, 0) }
}

export function buildIncome(input: {
  month: string
  rows: MoneyRow[]
  incomeCats: Set<string>
  expenseCats: Set<string>
  plannedCents: number | null
}): IncomeSummary {
  const { month, rows, incomeCats, expenseCats } = input
  const isIncome = (r: MoneyRow) => r.amount_cents > 0 && incomeCats.has(r.category_id ?? '')
  const isExpense = (r: MoneyRow) => r.amount_cents < 0 && expenseCats.has(r.category_id ?? 'autres')
  const inMonth = (r: MoneyRow, m: string) => r.booked_at.startsWith(m)

  const reg = regularIncome(rows, incomeCats, month)
  const monthRows = rows.filter((r) => inMonth(r, month) && isIncome(r))
  const bySource = new Map<string, IncomeSource>()
  for (const r of monthRows) {
    const s = incomeSource(r.merchant, r.label)
    const e = bySource.get(s.key) ?? {
      key: s.key,
      name: s.name,
      total_cents: 0,
      count: 0,
      regular: reg.regular.has(s.key),
      monthly_cents: reg.regular.get(s.key) ?? null,
      share: 0,
    }
    e.total_cents += r.amount_cents
    e.count++
    bySource.set(s.key, e)
  }
  const total = monthRows.reduce((s, r) => s + r.amount_cents, 0)
  const sources = [...bySource.values()]
    .map((s) => ({ ...s, share: total > 0 ? s.total_cents / total : 0 }))
    .sort((a, b) => b.total_cents - a.total_cents)

  const active = new Set(rows.map((r) => r.booked_at.slice(0, 7)))
  const history = [-5, -4, -3, -2, -1, 0]
    .map((d) => shiftMonth(month, d))
    .filter((m) => m === month || active.has(m))
    .map((m) => ({
      month: m,
      income_cents: rows.filter((r) => inMonth(r, m) && isIncome(r)).reduce((s, r) => s + r.amount_cents, 0),
      expense_cents: -rows.filter((r) => inMonth(r, m) && isExpense(r)).reduce((s, r) => s + r.amount_cents, 0),
    }))
  const expense = history[history.length - 1].expense_cents

  return {
    month,
    total_cents: total,
    expense_cents: expense,
    balance_cents: total - expense,
    planned_cents: input.plannedCents,
    regular_cents: reg.total,
    sources,
    history,
    transactions: monthRows
      .sort((a, b) => b.booked_at.localeCompare(a.booked_at))
      .map((r) => r as unknown as Transaction),
  }
}
