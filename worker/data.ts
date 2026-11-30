import type { Category, CategorySummary, MonthSummary, Subscription, Transaction } from '../shared/types'
import { buildEvolution } from './evolution'
import { buildIncome, type MoneyRow } from './income'
import { buildInsights, eur } from './insights'
import { parisTime } from './notify'
import { buildPlan } from './plan'
import { detectSubscriptions, loadOverrides } from './subscriptions'

/** Lecture des données de l'app, partagée par les routes de l'API et l'assistant. */

/** Bornes [début, fin) d'un mois AAAA-MM. */
export function monthRange(month: string): [string, string] {
  const [y, m] = month.split('-').map(Number)
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
  return [`${month}-01`, `${next}-01`]
}

export function currentMonth(): string {
  const now = new Date()
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

export const isMonth = (raw: unknown): raw is string => typeof raw === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw)

export function readMonth(raw: string | undefined): string {
  return isMonth(raw) ? raw : currentMonth()
}

export const TX_COLUMNS =
  'id, booked_at, amount_cents, currency, label, merchant, category_id, category_source, status'

/** Toutes les opérations de [from, to), entrées et sorties. */
export async function moneyRows(db: D1Database, from: string, to: string): Promise<MoneyRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, booked_at, amount_cents, currency, label, merchant, category_id, category_source, status
       FROM transactions WHERE booked_at >= ? AND booked_at < ? ORDER BY booked_at`,
    )
    .bind(from, to)
    .all<MoneyRow>()
  return results
}

export async function plannedIncome(db: D1Database): Promise<number | null> {
  const row = await db.prepare(`SELECT value FROM settings WHERE key = 'income_cents'`).first<{ value: string }>()
  const n = row ? Number(row.value) : NaN
  return Number.isFinite(n) && n > 0 ? n : null
}

/** Revenus de référence pour le budget : ceux réglés dans l'app, sinon ceux détectés (null si inconnus). */
export async function budgetIncome(db: D1Database): Promise<number | null> {
  const planned = await plannedIncome(db)
  if (planned) return planned
  const plan = await loadPlan(db, currentMonth())
  return plan.detected_income_cents > 0 ? plan.detected_income_cents : null
}

export type BudgetCheck =
  | { ok: true; total: number; current: number; income: number | null; before: Map<string, { name: string; budget: number }> }
  | { ok: false; reason: 'unknown_category'; id: string }
  | { ok: false; reason: 'over_income'; total: number; current: number; income: number; message: string }

/**
 * Vérifie de nouveaux budgets (catégorie → centimes) : le total des budgets ne doit jamais dépasser les
 * revenus. Une hausse doit donc être compensée par une baisse ailleurs ; baisser reste toujours possible,
 * même quand le total est déjà trop haut.
 */
export async function checkBudgets(db: D1Database, changes: Record<string, number>): Promise<BudgetCheck> {
  const [{ results }, income] = await Promise.all([
    db.prepare(`SELECT id, name, budget_cents FROM categories WHERE kind = 'expense'`).all<{ id: string; name: string; budget_cents: number }>(),
    budgetIncome(db),
  ])
  const before = new Map(results.map((k) => [k.id, { name: k.name, budget: k.budget_cents }]))
  for (const id of Object.keys(changes)) if (!before.has(id)) return { ok: false, reason: 'unknown_category', id }
  const current = results.reduce((s, k) => s + k.budget_cents, 0)
  const total = results.reduce((s, k) => s + (changes[k.id] ?? k.budget_cents), 0)
  if (income !== null && total > income && total > current) {
    return {
      ok: false,
      reason: 'over_income',
      total,
      current,
      income,
      message: `Ça ferait ${eur(total)} de budget pour ${eur(income)} de revenus. Baisse d'abord une autre catégorie d'au moins ${eur(total - Math.max(income, current))}.`,
    }
  }
  return { ok: true, total, current, income, before }
}

/** Applique de nouveaux budgets s'ils passent la vérification. */
export async function setBudgets(db: D1Database, changes: Record<string, number>): Promise<BudgetCheck> {
  const check = await checkBudgets(db, changes)
  if (!check.ok) return check
  await db.batch(
    Object.entries(changes).map(([id, cents]) =>
      db.prepare(`UPDATE categories SET budget_cents = ? WHERE id = ? AND kind = 'expense'`).bind(cents, id),
    ),
  )
  return check
}

/** Plan de budget réaliste pour `month`, à partir de l'année écoulée. */
export async function loadPlan(db: D1Database, month: string, rows?: MoneyRow[]) {
  const [cats, planned] = await Promise.all([
    db.prepare('SELECT id, name, kind, budget_cents FROM categories ORDER BY sort').all<Category>(),
    plannedIncome(db),
  ])
  const [from] = monthRange(shiftMonth(month, -12))
  const [to] = monthRange(month)
  const all = rows ?? (await moneyRows(db, from, to))
  return buildPlan({
    rows: all.filter((r) => r.booked_at < to),
    categories: cats.results.filter((k) => k.kind === 'expense'),
    incomeCats: new Set(cats.results.filter((k) => k.kind === 'income').map((k) => k.id)),
    month,
    plannedCents: planned,
  })
}

/** Le mois en un coup d'œil : dépensé et budget par catégorie, revenus, dernières opérations. */
export async function loadSummary(db: D1Database, month: string): Promise<MonthSummary> {
  const [from, to] = monthRange(month)
  const [cats, spent, income, recent, settings] = await db.batch([
    db.prepare('SELECT * FROM categories ORDER BY sort'),
    db
      .prepare(
        `SELECT COALESCE(category_id, 'autres') AS category_id, -SUM(amount_cents) AS spent_cents, COUNT(*) AS count
         FROM transactions WHERE booked_at >= ? AND booked_at < ? AND amount_cents < 0
         GROUP BY COALESCE(category_id, 'autres')`,
      )
      .bind(from, to),
    db
      .prepare(
        `SELECT COALESCE(SUM(t.amount_cents), 0) AS total FROM transactions t
         JOIN categories k ON k.id = t.category_id
         WHERE t.booked_at >= ? AND t.booked_at < ? AND k.kind = 'income'`,
      )
      .bind(from, to),
    db.prepare(`SELECT ${TX_COLUMNS} FROM transactions ORDER BY booked_at DESC, created_at DESC LIMIT 8`),
    db.prepare(`SELECT key, value FROM settings WHERE key IN ('demo', 'last_sync', 'income_cents')`),
  ])

  const spentBy = new Map(
    (spent.results as { category_id: string; spent_cents: number; count: number }[]).map((r) => [r.category_id, r]),
  )
  const categories: CategorySummary[] = (cats.results as unknown as Category[]).map((k) => ({
    ...k,
    spent_cents: spentBy.get(k.id)?.spent_cents ?? 0,
    count: spentBy.get(k.id)?.count ?? 0,
  }))
  const expenseCats = categories.filter((k) => k.kind === 'expense')
  const settingsMap = new Map((settings.results as { key: string; value: string }[]).map((r) => [r.key, r.value]))

  return {
    month,
    income_cents: (income.results[0] as { total: number }).total,
    expense_cents: expenseCats.reduce((s, k) => s + k.spent_cents, 0),
    budget_cents: expenseCats.reduce((s, k) => s + k.budget_cents, 0),
    planned_income_cents: settingsMap.has('income_cents') ? Number(settingsMap.get('income_cents')) : null,
    categories,
    recent: recent.results as unknown as Transaction[],
    demo: settingsMap.get('demo') === '1',
    last_sync: settingsMap.get('last_sync') ?? null,
  }
}

/** Opérations d'un mois, avec filtre par catégorie et recherche dans le libellé. */
export async function listTransactions(
  db: D1Database,
  month: string,
  opts: { category?: string; q?: string } = {},
): Promise<Transaction[]> {
  const [from, to] = monthRange(month)
  const q = opts.q?.trim().toLowerCase()
  let sql = `SELECT ${TX_COLUMNS} FROM transactions WHERE booked_at >= ? AND booked_at < ?`
  const params: (string | number)[] = [from, to]
  if (opts.category) {
    sql += opts.category === 'autres' ? ` AND (category_id = ? OR category_id IS NULL)` : ` AND category_id = ?`
    params.push(opts.category)
  }
  if (q) {
    sql += ` AND (LOWER(label) LIKE ? OR LOWER(COALESCE(merchant, '')) LIKE ?)`
    params.push(`%${q}%`, `%${q}%`)
  }
  sql += ' ORDER BY booked_at DESC, created_at DESC'
  const { results } = await db.prepare(sql).bind(...params).all<Transaction>()
  return results
}

/** Répartition d'une catégorie par poste et commerçant, conseils et budget conseillé (null si inconnue). */
export async function loadInsights(db: D1Database, id: string, month: string) {
  const cat = await db
    .prepare(`SELECT budget_cents FROM categories WHERE id = ? AND kind = 'expense'`)
    .bind(id)
    .first<{ budget_cents: number }>()
  if (!cat) return null
  const current = currentMonth()
  const [from] = monthRange(shiftMonth(month, -12))
  const [, to] = monthRange(month)
  const rows = await moneyRows(db, from, to)
  // Le plan regarde toujours les mois passés, même quand on consulte un ancien mois
  const plan = await loadPlan(db, current, month === current ? rows : undefined)
  const p = plan.categories.find((k) => k.id === id)
  const [recent] = monthRange(shiftMonth(month, -3))
  return buildInsights({
    categoryId: id,
    month,
    today: new Date().toISOString().slice(0, 10),
    budgetCents: cat.budget_cents,
    rows: rows.filter((r) => r.amount_cents < 0 && r.booked_at >= recent),
    plan: p ? { ...p, income_cents: plan.income_cents } : null,
  })
}

/** Tout ce qui est rentré dans le mois, par source, avec l'historique des 6 derniers mois. */
export async function loadIncome(db: D1Database, month: string) {
  const [from] = monthRange(shiftMonth(month, -12))
  const [, to] = monthRange(month)
  const [rows, cats, planned] = await Promise.all([
    moneyRows(db, from, to),
    db.prepare('SELECT id, kind FROM categories').all<{ id: string; kind: string }>(),
    plannedIncome(db),
  ])
  const ids = (kind: string) => new Set(cats.results.filter((k) => k.kind === kind).map((k) => k.id))
  return buildIncome({ month, rows, incomeCats: ids('income'), expenseCats: ids('expense'), plannedCents: planned })
}

/** Courbes : dépenses cumulées du mois avec la limite, 12 derniers mois avec les revenus, et par catégorie. */
export async function loadEvolution(db: D1Database, month: string) {
  const [from] = monthRange(shiftMonth(month, -12))
  const [, to] = monthRange(month)
  const [rows, cats] = await Promise.all([
    moneyRows(db, from, to),
    db.prepare('SELECT id, kind, budget_cents FROM categories').all<{ id: string; kind: string; budget_cents: number }>(),
  ])
  return buildEvolution({ month, today: parisTime(new Date()).date, rows, categories: cats.results })
}

export async function loadSubscriptions(db: D1Database): Promise<Subscription[]> {
  const [{ results }, overrides] = await Promise.all([
    db
      .prepare(
        `SELECT booked_at, amount_cents, merchant, label, category_id FROM transactions
         WHERE amount_cents < 0 AND booked_at >= date('now', '-400 days')`,
      )
      .all(),
    loadOverrides(db),
  ])
  const today = new Date().toISOString().slice(0, 10)
  return detectSubscriptions(results as never, overrides, today)
}

/** Change la catégorie d'une opération ; `remember` crée une règle pour ce commerçant. */
export async function setTransactionCategory(
  db: D1Database,
  id: string,
  categoryId: string,
  remember: boolean,
): Promise<'ok' | 'unknown_category' | 'not_found'> {
  const cat = await db.prepare('SELECT id FROM categories WHERE id = ?').bind(categoryId).first()
  if (!cat) return 'unknown_category'
  const tx = await db
    .prepare('SELECT merchant, label FROM transactions WHERE id = ?')
    .bind(id)
    .first<{ merchant: string | null; label: string }>()
  if (!tx) return 'not_found'

  const stmts = [
    db
      .prepare(
        `UPDATE transactions SET category_id = ?, category_source = 'manual', updated_at = datetime('now') WHERE id = ?`,
      )
      .bind(categoryId, id),
  ]
  if (remember) {
    const pattern = (tx.merchant ?? tx.label).toLowerCase()
    stmts.push(
      db
        .prepare(
          `INSERT INTO rules (pattern, category_id) VALUES (?, ?)
           ON CONFLICT(pattern) DO UPDATE SET category_id = excluded.category_id`,
        )
        .bind(pattern, categoryId),
      db
        .prepare(
          `UPDATE transactions SET category_id = ?, category_source = 'rule', updated_at = datetime('now')
           WHERE id != ? AND category_source != 'manual' AND LOWER(COALESCE(merchant, label)) = ?`,
        )
        .bind(categoryId, id, pattern),
    )
  }
  await db.batch(stmts)
  return 'ok'
}

export async function setOverride(db: D1Database, key: string, state: 'hidden' | 'ended' | 'forced', since: string | null = null) {
  await db
    .prepare(
      `INSERT INTO subscription_overrides (merchant_key, state, since) VALUES (?, ?, ?)
       ON CONFLICT(merchant_key) DO UPDATE SET state = excluded.state, since = excluded.since, updated_at = datetime('now')`,
    )
    .bind(key, state, since)
    .run()
}
