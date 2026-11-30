import { Hono } from 'hono'
import { secureHeaders } from 'hono/secure-headers'
import { LOGO_DOMAINS } from '../shared/brands'
import type { Category, CategorySummary, MonthSummary, Transaction } from '../shared/types'
import { auth, requireSession } from './auth'
import { bank, syncBank } from './bank'
import { autoCategory } from './categorize'
import { buildEvolution } from './evolution'
import { buildIncome, type MoneyRow } from './income'
import { buildInsights } from './insights'
import { parisTime, runNotifications } from './notify'
import { buildPlan } from './plan'
import { push } from './push'
import { CsvFormatError, parseRevolutCsv } from './revolut-csv'
import { detectSubscriptions, loadOverrides, merchantKey } from './subscriptions'

export interface Env {
  DB: D1Database
  /** Clé à usage unique pour créer le code d'accès au premier lancement. */
  SETUP_TOKEN?: string
}

const app = new Hono<{ Bindings: Env }>().basePath('/api')

app.use('*', secureHeaders())
app.use('*', async (c, next) => {
  await next()
  // Les logos peuvent rester en cache dans le navigateur ; tout le reste, jamais
  if (!c.req.path.startsWith('/api/logo/')) c.header('Cache-Control', 'no-store')
})
app.use('*', requireSession)
app.route('/auth', auth)
app.route('/bank', bank)
app.route('/push', push)

/** Bornes [début, fin) d'un mois AAAA-MM. */
function monthRange(month: string): [string, string] {
  const [y, m] = month.split('-').map(Number)
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
  return [`${month}-01`, `${next}-01`]
}

function currentMonth(): string {
  const now = new Date()
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

function readMonth(raw: string | undefined): string {
  return raw && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw : currentMonth()
}

const TX_COLUMNS =
  'id, booked_at, amount_cents, currency, label, merchant, category_id, category_source, status'

app.get('/summary', async (c) => {
  const month = readMonth(c.req.query('month'))
  const [from, to] = monthRange(month)
  const db = c.env.DB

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
    db
      .prepare(`SELECT ${TX_COLUMNS} FROM transactions ORDER BY booked_at DESC, created_at DESC LIMIT 8`),
    db.prepare(`SELECT key, value FROM settings WHERE key IN ('demo', 'last_sync', 'income_cents')`),
  ])

  const spentBy = new Map(
    (spent.results as { category_id: string; spent_cents: number; count: number }[]).map((r) => [
      r.category_id,
      r,
    ]),
  )
  const categories: CategorySummary[] = (cats.results as unknown as Category[]).map((k) => ({
    ...k,
    spent_cents: spentBy.get(k.id)?.spent_cents ?? 0,
    count: spentBy.get(k.id)?.count ?? 0,
  }))
  const expenseCats = categories.filter((k) => k.kind === 'expense')
  const settingsMap = new Map(
    (settings.results as { key: string; value: string }[]).map((r) => [r.key, r.value]),
  )

  const summary: MonthSummary = {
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
  return c.json(summary)
})

app.get('/transactions', async (c) => {
  const month = readMonth(c.req.query('month'))
  const [from, to] = monthRange(month)
  const category = c.req.query('category')
  const q = c.req.query('q')?.trim().toLowerCase()

  let sql = `SELECT ${TX_COLUMNS} FROM transactions WHERE booked_at >= ? AND booked_at < ?`
  const params: (string | number)[] = [from, to]
  if (category) {
    sql += category === 'autres' ? ` AND (category_id = ? OR category_id IS NULL)` : ` AND category_id = ?`
    params.push(category)
  }
  if (q) {
    sql += ` AND (LOWER(label) LIKE ? OR LOWER(COALESCE(merchant, '')) LIKE ?)`
    params.push(`%${q}%`, `%${q}%`)
  }
  sql += ' ORDER BY booked_at DESC, created_at DESC'
  const { results } = await c.env.DB.prepare(sql).bind(...params).all<Transaction>()
  return c.json(results)
})

app.get('/categories', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT * FROM categories ORDER BY sort').all<Category>()
  return c.json(results)
})

/** Change la catégorie d'une opération ; `remember` crée une règle pour ce commerçant. */
app.patch('/transactions/:id', async (c) => {
  const id = c.req.param('id')
  const body = await c.req.json<{ category_id?: string; remember?: boolean }>()
  if (!body.category_id) return c.json({ error: 'category_id manquant' }, 400)
  const db = c.env.DB

  const cat = await db.prepare('SELECT id FROM categories WHERE id = ?').bind(body.category_id).first()
  if (!cat) return c.json({ error: 'catégorie inconnue' }, 400)
  const tx = await db
    .prepare('SELECT merchant, label FROM transactions WHERE id = ?')
    .bind(id)
    .first<{ merchant: string | null; label: string }>()
  if (!tx) return c.json({ error: 'opération introuvable' }, 404)

  const stmts = [
    db
      .prepare(
        `UPDATE transactions SET category_id = ?, category_source = 'manual', updated_at = datetime('now') WHERE id = ?`,
      )
      .bind(body.category_id, id),
  ]
  if (body.remember) {
    const pattern = (tx.merchant ?? tx.label).toLowerCase()
    stmts.push(
      db
        .prepare(
          `INSERT INTO rules (pattern, category_id) VALUES (?, ?)
           ON CONFLICT(pattern) DO UPDATE SET category_id = excluded.category_id`,
        )
        .bind(pattern, body.category_id),
      db
        .prepare(
          `UPDATE transactions SET category_id = ?, category_source = 'rule', updated_at = datetime('now')
           WHERE id != ? AND category_source != 'manual' AND LOWER(COALESCE(merchant, label)) = ?`,
        )
        .bind(body.category_id, id, pattern),
    )
  }
  await db.batch(stmts)
  return c.json({ ok: true })
})

/** Toutes les opérations de [from, to), entrées et sorties. */
async function moneyRows(db: D1Database, from: string, to: string): Promise<MoneyRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, booked_at, amount_cents, currency, label, merchant, category_id, category_source, status
       FROM transactions WHERE booked_at >= ? AND booked_at < ? ORDER BY booked_at`,
    )
    .bind(from, to)
    .all<MoneyRow>()
  return results
}

async function plannedIncome(db: D1Database): Promise<number | null> {
  const row = await db.prepare(`SELECT value FROM settings WHERE key = 'income_cents'`).first<{ value: string }>()
  const n = row ? Number(row.value) : NaN
  return Number.isFinite(n) && n > 0 ? n : null
}

/** Plan de budget réaliste pour `month`, à partir de l'année écoulée. */
async function loadPlan(db: D1Database, month: string, rows?: MoneyRow[]) {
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

/** Répartition d'une catégorie par poste et commerçant, conseils et budget conseillé. */
app.get('/categories/:id/insights', async (c) => {
  const id = c.req.param('id')
  const month = readMonth(c.req.query('month'))
  const db = c.env.DB
  const cat = await db
    .prepare(`SELECT budget_cents FROM categories WHERE id = ? AND kind = 'expense'`)
    .bind(id)
    .first<{ budget_cents: number }>()
  if (!cat) return c.json({ error: 'catégorie inconnue' }, 404)
  const current = currentMonth()
  const [from] = monthRange(shiftMonth(month, -12))
  const [, to] = monthRange(month)
  const rows = await moneyRows(db, from, to)
  // Le plan regarde toujours les mois passés, même quand on consulte un ancien mois
  const plan = await loadPlan(db, current, month === current ? rows : undefined)
  const p = plan.categories.find((k) => k.id === id)
  const [recent] = monthRange(shiftMonth(month, -3))
  return c.json(
    buildInsights({
      categoryId: id,
      month,
      today: new Date().toISOString().slice(0, 10),
      budgetCents: cat.budget_cents,
      rows: rows.filter((r) => r.amount_cents < 0 && r.booked_at >= recent),
      plan: p ? { ...p, income_cents: plan.income_cents } : null,
    }),
  )
})

/** Tout ce qui est rentré dans le mois, par source, avec l'historique des 6 derniers mois. */
app.get('/income', async (c) => {
  const month = readMonth(c.req.query('month'))
  const db = c.env.DB
  const [from] = monthRange(shiftMonth(month, -12))
  const [, to] = monthRange(month)
  const [rows, cats, planned] = await Promise.all([
    moneyRows(db, from, to),
    db.prepare('SELECT id, kind FROM categories').all<{ id: string; kind: string }>(),
    plannedIncome(db),
  ])
  const ids = (kind: string) => new Set(cats.results.filter((k) => k.kind === kind).map((k) => k.id))
  return c.json(buildIncome({ month, rows, incomeCats: ids('income'), expenseCats: ids('expense'), plannedCents: planned }))
})

/** Courbes : dépenses cumulées du mois avec la limite, 12 derniers mois avec les revenus, et par catégorie. */
app.get('/evolution', async (c) => {
  const month = readMonth(c.req.query('month'))
  const db = c.env.DB
  const [from] = monthRange(shiftMonth(month, -12))
  const [, to] = monthRange(month)
  const [rows, cats] = await Promise.all([
    moneyRows(db, from, to),
    db.prepare('SELECT id, kind, budget_cents FROM categories').all<{ id: string; kind: string; budget_cents: number }>(),
  ])
  return c.json(buildEvolution({ month, today: parisTime(new Date()).date, rows, categories: cats.results }))
})

/** Plan de budget conseillé, à partir des revenus, des dépenses et de l'historique. */
app.get('/plan', async (c) => c.json(await loadPlan(c.env.DB, currentMonth())))

/** Applique plusieurs budgets d'un coup (le plan conseillé). */
app.put('/budgets', async (c) => {
  const body = await c.req.json<{ budgets?: Record<string, number> }>().catch(() => ({}) as { budgets?: undefined })
  const entries = Object.entries(body.budgets ?? {})
  if (!entries.length || entries.length > 50) return c.json({ error: 'aucun budget' }, 400)
  const db = c.env.DB
  const stmts = []
  for (const [id, raw] of entries) {
    const cents = Math.round(Number(raw))
    if (!Number.isFinite(cents) || cents < 0 || cents > 100_000_00) return c.json({ error: 'montant invalide' }, 400)
    stmts.push(db.prepare(`UPDATE categories SET budget_cents = ? WHERE id = ? AND kind = 'expense'`).bind(cents, id))
  }
  await db.batch(stmts)
  return c.json({ ok: true })
})

app.put('/categories/:id/budget', async (c) => {
  const body = await c.req.json<{ budget_cents?: number }>()
  const cents = Math.round(Number(body.budget_cents))
  if (!Number.isFinite(cents) || cents < 0 || cents > 100_000_00) {
    return c.json({ error: 'montant invalide' }, 400)
  }
  const res = await c.env.DB.prepare('UPDATE categories SET budget_cents = ? WHERE id = ?')
    .bind(cents, c.req.param('id'))
    .run()
  if (!res.meta.changes) return c.json({ error: 'catégorie inconnue' }, 404)
  return c.json({ ok: true })
})

/** Revenus prévus chaque mois. */
app.put('/settings/income', async (c) => {
  const body = await c.req.json<{ income_cents?: number }>()
  const cents = Math.round(Number(body.income_cents))
  if (!Number.isFinite(cents) || cents < 0 || cents > 100_000_00) {
    return c.json({ error: 'montant invalide' }, 400)
  }
  await c.env.DB.prepare(
    `INSERT INTO settings (key, value) VALUES ('income_cents', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  )
    .bind(String(cents))
    .run()
  return c.json({ ok: true })
})

app.get('/settings', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT key, value FROM settings').all<{
    key: string
    value: string
  }>()
  return c.json(Object.fromEntries(results.map((r) => [r.key, r.value])))
})

app.get('/subscriptions', async (c) => {
  const db = c.env.DB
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
  return c.json(detectSubscriptions(results as never, overrides, today))
})

async function setOverride(db: D1Database, key: string, state: 'hidden' | 'ended' | 'forced', since: string | null = null) {
  await db
    .prepare(
      `INSERT INTO subscription_overrides (merchant_key, state, since) VALUES (?, ?, ?)
       ON CONFLICT(merchant_key) DO UPDATE SET state = excluded.state, since = excluded.since, updated_at = datetime('now')`,
    )
    .bind(key, state, since)
    .run()
}

/** « Ce n'est pas un abonnement » : retire ce commerçant de la liste. */
app.post('/subscriptions/:key/hide', async (c) => {
  await setOverride(c.env.DB, c.req.param('key'), 'hidden')
  return c.json({ ok: true })
})

/** « Je l'ai arrêté » : plus compté ni annoncé, jusqu'à ce qu'un nouveau paiement arrive. */
app.post('/subscriptions/:key/end', async (c) => {
  await setOverride(c.env.DB, c.req.param('key'), 'ended', new Date().toISOString().slice(0, 10))
  return c.json({ ok: true })
})

/** Annule un choix (arrêté, masqué ou ajouté à la main). */
app.delete('/subscriptions/:key', async (c) => {
  await c.env.DB.prepare('DELETE FROM subscription_overrides WHERE merchant_key = ?').bind(c.req.param('key')).run()
  return c.json({ ok: true })
})

/** « C'est un abonnement », depuis une opération que la détection n'a pas reconnue. */
app.post('/subscriptions', async (c) => {
  const body = await c.req.json<{ merchant?: string | null; label?: string }>().catch(() => ({}) as { merchant?: string; label?: string })
  const key = merchantKey(body.merchant ?? null, body.label ?? '')
  if (!key) return c.json({ error: 'Commerçant inconnu.' }, 400)
  await setOverride(c.env.DB, key, 'forced')
  return c.json({ ok: true, key })
})

/**
 * Import d'un relevé Revolut (CSV). Chaque opération est classée automatiquement
 * (règles de l'utilisateur d'abord). Réimporter le même relevé ne crée pas de doublons.
 * NB : la future synchro bancaire devra ignorer les opérations déjà importées ici
 * (même date, même montant, libellé proche).
 */
app.post('/import/revolut', async (c) => {
  const text = await c.req.text()
  if (text.length > 5_000_000) return c.json({ error: 'Fichier trop gros (5 Mo maximum).' }, 413)
  let parsed
  try {
    parsed = await parseRevolutCsv(text)
  } catch (e) {
    if (e instanceof CsvFormatError) return c.json({ error: e.message }, 400)
    throw e
  }
  const db = c.env.DB
  const [rules, demo, before] = await db.batch([
    db.prepare('SELECT pattern, category_id FROM rules'),
    db.prepare(`SELECT value FROM settings WHERE key = 'demo'`),
    db.prepare('SELECT COUNT(*) AS n FROM transactions'),
  ])
  const ruleMap = new Map((rules.results as { pattern: string; category_id: string }[]).map((r) => [r.pattern, r.category_id]))

  // Les vraies opérations remplacent les données de démonstration
  const stmts: D1PreparedStatement[] = []
  let removedDemo = 0
  if ((demo.results[0] as { value: string } | undefined)?.value === '1') {
    removedDemo = ((await db.prepare(`SELECT COUNT(*) AS n FROM transactions WHERE id LIKE 'demo-%'`).first<{ n: number }>())?.n) ?? 0
    stmts.push(
      db.prepare(`DELETE FROM transactions WHERE id LIKE 'demo-%'`),
      db.prepare(`UPDATE settings SET value = '0' WHERE key = 'demo'`),
    )
  }
  for (const r of parsed.rows) {
    const rule = ruleMap.get(r.label.toLowerCase())
    const category = rule ?? autoCategory({ merchant: r.label, label: r.label, amount_cents: r.amount_cents, type: r.type })
    stmts.push(
      db
        .prepare(
          `INSERT INTO transactions (id, external_id, booked_at, amount_cents, currency, label, merchant, category_id, category_source, status, raw_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(external_id) DO UPDATE SET status = excluded.status, updated_at = datetime('now')`,
        )
        .bind(
          r.external_id,
          r.external_id,
          r.booked_at,
          r.amount_cents,
          r.currency,
          r.label,
          r.label,
          category,
          rule ? 'rule' : 'auto',
          r.status,
          JSON.stringify(r.raw),
        ),
    )
  }
  for (let i = 0; i < stmts.length; i += 100) await db.batch(stmts.slice(i, i + 100))

  const after = await db.prepare('SELECT COUNT(*) AS n FROM transactions').first<{ n: number }>()
  const dates = parsed.rows.map((r) => r.booked_at).sort()
  return c.json({
    imported: (after?.n ?? 0) - ((before.results[0] as { n: number }).n - removedDemo),
    rows: parsed.rows.length,
    skipped: parsed.skipped,
    from: dates[0] ?? null,
    to: dates[dates.length - 1] ?? null,
  })
})

/** Types d'image acceptés pour un logo (pas de SVG : il pourrait contenir du script). */
const LOGO_TYPES = /^image\/(png|x-icon|vnd\.microsoft\.icon|jpeg|webp|gif)$/

/**
 * Logo d'une enseigne connue, récupéré une fois puis gardé en cache. Passer par le Worker évite
 * que le téléphone dise à Google ou DuckDuckGo chez qui tu dépenses.
 */
app.get('/logo/:domain', async (c) => {
  const domain = c.req.param('domain')
  if (!LOGO_DOMAINS.has(domain)) return c.json({ error: 'introuvable' }, 404)
  const cache = (caches as unknown as { default: Cache }).default
  const key = new Request(`https://logos.coffre/${domain}`)
  let hit = await cache.match(key)
  if (!hit) {
    const sources = [
      `https://www.google.com/s2/favicons?domain=${domain}&sz=128`,
      `https://icons.duckduckgo.com/ip3/${domain}.ico`,
    ]
    for (const url of sources) {
      try {
        const r = await fetch(url, { redirect: 'follow' })
        const type = (r.headers.get('content-type') ?? '').split(';')[0].trim()
        if (!r.ok || !LOGO_TYPES.test(type)) continue
        const body = await r.arrayBuffer()
        if (body.byteLength < 100 || body.byteLength > 200_000) continue
        hit = new Response(body, { headers: { 'content-type': type, 'cache-control': 'public, max-age=2592000' } })
        c.executionCtx.waitUntil(cache.put(key, hit.clone()))
        break
      } catch {
        // source suivante
      }
    }
    if (!hit) return c.json({ error: 'introuvable' }, 404)
  }
  return new Response(hit.body, {
    headers: {
      'content-type': hit.headers.get('content-type') ?? 'image/png',
      'cache-control': 'private, max-age=604800',
      'x-content-type-options': 'nosniff',
    },
  })
})

app.notFound((c) => c.json({ error: 'introuvable' }, 404))

export default {
  fetch: app.fetch,
  // Synchro planifiée avec Revolut (4 fois par jour, voir wrangler.jsonc), puis les notifications : en arrière-plan, sans Rem
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      syncBank(env.DB)
        .then((r) => console.log('synchro Revolut', JSON.stringify(r)))
        .catch((e) => console.error('synchro Revolut', e))
        .then(() => runNotifications(env.DB, { background: true }))
        .then((r) => console.log('notifications', JSON.stringify(r)))
        .catch((e) => console.error('notifications', e)),
    )
  },
} satisfies ExportedHandler<Env>
