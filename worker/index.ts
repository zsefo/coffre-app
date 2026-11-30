import { Hono } from 'hono'
import { secureHeaders } from 'hono/secure-headers'
import { LOGO_DOMAINS } from '../shared/brands'
import type { Category } from '../shared/types'
import { auth, requireSession } from './auth'
import { bank, syncBank } from './bank'
import { autoCategory } from './categorize'
import {
  currentMonth,
  listTransactions,
  loadEvolution,
  loadIncome,
  loadInsights,
  loadPlan,
  loadSubscriptions,
  loadSummary,
  readMonth,
} from './data'
import { runNotifications } from './notify'
import { push } from './push'
import { CsvFormatError, parseRevolutCsv } from './revolut-csv'
import { merchantKey } from './subscriptions'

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

app.get('/summary', async (c) => c.json(await loadSummary(c.env.DB, readMonth(c.req.query('month')))))

app.get('/transactions', async (c) =>
  c.json(
    await listTransactions(c.env.DB, readMonth(c.req.query('month')), {
      category: c.req.query('category'),
      q: c.req.query('q'),
    }),
  ),
)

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

/** Répartition d'une catégorie par poste et commerçant, conseils et budget conseillé. */
app.get('/categories/:id/insights', async (c) => {
  const ins = await loadInsights(c.env.DB, c.req.param('id'), readMonth(c.req.query('month')))
  return ins ? c.json(ins) : c.json({ error: 'catégorie inconnue' }, 404)
})

/** Tout ce qui est rentré dans le mois, par source, avec l'historique des 6 derniers mois. */
app.get('/income', async (c) => c.json(await loadIncome(c.env.DB, readMonth(c.req.query('month')))))

/** Courbes : dépenses cumulées du mois avec la limite, 12 derniers mois avec les revenus, et par catégorie. */
app.get('/evolution', async (c) => c.json(await loadEvolution(c.env.DB, readMonth(c.req.query('month')))))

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

app.get('/subscriptions', async (c) => c.json(await loadSubscriptions(c.env.DB)))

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
