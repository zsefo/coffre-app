/**
 * Connexion à Revolut via Enable Banking : configuration, autorisation (180 jours) et synchro.
 * La synchro tourne 4 fois par jour (cron) et à l'ouverture de l'app (au plus toutes les 15 minutes).
 */
import { Hono } from 'hono'
import type { BankStatus } from '../shared/types'
import { importPrivateKey, privateKeyDer } from '../shared/x509'
import { autoCategory } from './categorize'
import { EbError, EnableBanking, mapTransactions, pickBalance, type BankRow } from './enablebanking'
import type { Env } from './index'
import { runNotifications } from './notify'

type State = Partial<{
  app_id: string
  private_key: string
  certificate: string
  session_id: string
  valid_until: string
  accounts: string
  auth_state: string
  last_sync: string
  last_error: string
  last_error_at: string
  balance_cents: string
}>

const DAY = 864e5
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10)

async function loadState(db: D1Database): Promise<State> {
  const { results } = await db.prepare('SELECT key, value FROM bank').all<{ key: string; value: string }>()
  return Object.fromEntries(results.map((r) => [r.key, r.value])) as State
}

function put(db: D1Database, values: State): D1PreparedStatement[] {
  return Object.entries(values).map(([k, v]) =>
    v === undefined || v === null
      ? db.prepare('DELETE FROM bank WHERE key = ?').bind(k)
      : db
          .prepare(
            `INSERT INTO bank (key, value) VALUES (?, ?)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
          )
          .bind(k, v),
  )
}

async function client(s: State): Promise<EnableBanking | null> {
  if (!s.app_id || !s.private_key) return null
  return new EnableBanking(s.app_id, await importPrivateKey(privateKeyDer(s.private_key)))
}

interface Account {
  uid: string
  name: string | null
  currency: string
  iban_end: string | null
}

const accountsOf = (s: State): Account[] => {
  try {
    return s.accounts ? (JSON.parse(s.accounts) as Account[]) : []
  } catch {
    return []
  }
}

/** Ce qui est envoyé à la banque quand Rem est devant l'app (sinon la synchro compte comme « en arrière-plan »). */
export function psuHeaders(req: Request): Record<string, string> {
  const h: Record<string, string> = {}
  const ip = req.headers.get('cf-connecting-ip')
  const ua = req.headers.get('user-agent')
  if (ip) h['Psu-Ip-Address'] = ip
  if (ua) h['Psu-User-Agent'] = ua.slice(0, 300)
  return h
}

// ---------- Synchro ----------

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

interface Existing {
  id: string
  external_id: string | null
  booked_at: string
  amount_cents: number
  label: string
  merchant?: string | null
  category_id: string | null
  category_source: string
  status: string
}

export interface MergePlan {
  insert: (BankRow & { category_id: string | null; category_source: 'auto' | 'rule' | 'manual' })[]
  /** Opérations importées en CSV reconnues : elles prennent l'identifiant de la banque. */
  link: { id: string; external_id: string; status: 'booked' | 'pending' }[]
  status: { id: string; status: 'booked' | 'pending' }[]
  /** Opérations « en attente » qui ne le sont plus (passées ou annulées). */
  remove: string[]
  /** Opérations déjà là qui sont en fait des virements vers soi-même : elles passent en « Virements internes ». */
  internal: string[]
}

/** Nom réduit à ses mots, triés, sans « vers » / « de » devant : « To REMI Moisenier » → « moisenier remi ». */
function nameWords(s: string | null | undefined): string[] {
  const words = norm(s ?? '')
    .replace(/^(transfer (to|from)|virement (a|de|vers|recu de)|paiement envoye (a|par)|payment (to|from)|to|from|vers|de)\s+/, '')
    .split(' ')
    .filter((w) => w.length > 1)
  return [...new Set(words)].sort()
}

/**
 * Noms du titulaire : celui du compte chez la banque, et celui qui apparaît de son côté sur les
 * opérations (le payeur d'un débit, le bénéficiaire d'un crédit). Ce dernier ne compte que s'il revient
 * face à au moins deux interlocuteurs différents, pour ne jamais prendre un commerçant pour le titulaire.
 */
export function ownNames(accountNames: (string | null)[], rows: BankRow[]): string[][] {
  const found = new Map<string, string[]>()
  for (const n of accountNames) {
    const w = nameWords(n)
    if (w.length >= 2) found.set(w.join(' '), w)
  }
  const facing = new Map<string, { words: string[]; parties: Set<string> }>()
  for (const r of rows) {
    const raw = r.raw as { creditor?: string | null; debtor?: string | null }
    const credit = r.amount_cents > 0
    const w = nameWords(credit ? raw.creditor : raw.debtor)
    const party = nameWords((credit ? raw.debtor : raw.creditor) ?? r.label).join(' ')
    if (w.length < 2 || !party || party === w.join(' ')) continue
    const f = facing.get(w.join(' ')) ?? { words: w, parties: new Set<string>() }
    f.parties.add(party)
    facing.set(w.join(' '), f)
  }
  for (const [k, f] of facing) if (f.parties.size >= 2) found.set(k, f.words)
  return [...found.values()]
}

/** Vrai si ce nom est celui du titulaire (mêmes mots, dans n'importe quel ordre, un prénom en plus ou en moins). */
export function isOwnName(name: string | null | undefined, own: string[][]): boolean {
  const w = nameWords(name)
  if (w.length < 2) return false
  return own.some((o) => {
    const [small, big] = w.length <= o.length ? [w, o] : [o, w]
    return small.length >= 2 && small.every((x) => big.includes(x))
  })
}

const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY

/**
 * Décide quoi faire de chaque opération reçue : rien (déjà là), la relier à une opération
 * importée en CSV (même montant, à 3 jours près), ou l'ajouter. Les opérations en attente
 * qui ont disparu sont retirées ; leur catégorie choisie à la main passe à l'opération définitive.
 */
export function planMerge(input: {
  incoming: BankRow[]
  existing: Existing[]
  /** Date à partir de laquelle la banque a tout renvoyé. */
  since: string
  rules: Map<string, string>
  /** Noms du titulaire (voir ownNames) : un virement vers soi-même n'est ni une dépense ni un revenu. */
  own?: string[][]
}): MergePlan {
  const { incoming, existing, since, rules, own = [] } = input
  const toSelf = (r: { label: string; merchant?: string | null }) => isOwnName(r.merchant, own) || isOwnName(r.label, own)
  const byExt = new Map(existing.filter((e) => e.external_id).map((e) => [e.external_id!, e]))
  const csv = existing.filter((e) => e.external_id?.startsWith('rcsv-'))
  const claimed = new Set<string>()
  const plan: MergePlan = { insert: [], link: [], status: [], remove: [], internal: [] }

  // Opérations en attente qui ont disparu
  const pendingNow = new Set(incoming.filter((r) => r.status === 'pending').map((r) => r.external_id))
  const gone = existing.filter((e) => e.external_id?.startsWith('ebp-') && e.booked_at >= since && !pendingNow.has(e.external_id))
  plan.remove = gone.map((e) => e.id)
  const manual = gone.filter((e) => e.category_source === 'manual' && e.category_id)

  for (const r of incoming) {
    const known = byExt.get(r.external_id)
    if (known) {
      if (known.status !== r.status) plan.status.push({ id: known.id, status: r.status })
      continue
    }
    const label = norm(r.label)
    const match = csv
      .filter((e) => !claimed.has(e.id) && e.amount_cents === r.amount_cents && days(e.booked_at, r.booked_at) <= 3)
      .sort(
        (a, b) =>
          Number(norm(b.label) === label) - Number(norm(a.label) === label) ||
          days(a.booked_at, r.booked_at) - days(b.booked_at, r.booked_at),
      )[0]
    if (match) {
      claimed.add(match.id)
      plan.link.push({ id: match.id, external_id: r.external_id, status: r.status })
      continue
    }
    const carried = manual.find(
      (e) => e.amount_cents === r.amount_cents && norm(e.label) === label && days(e.booked_at, r.booked_at) <= 7,
    )
    if (carried) {
      manual.splice(manual.indexOf(carried), 1)
      plan.insert.push({ ...r, category_id: carried.category_id, category_source: 'manual' })
      continue
    }
    const rule = rules.get(r.label.toLowerCase()) ?? (r.merchant ? rules.get(r.merchant.toLowerCase()) : undefined)
    const auto = toSelf(r)
      ? 'virements'
      : (autoCategory({ merchant: null, label: r.label, amount_cents: r.amount_cents, type: r.type }) ??
        (r.merchant ? autoCategory({ merchant: r.merchant, label: r.label, amount_cents: r.amount_cents, type: r.type }) : null))
    plan.insert.push({ ...r, category_id: rule ?? auto, category_source: rule ? 'rule' : 'auto' })
  }

  // Déjà enregistrées avant qu'on sache que c'était un virement vers soi-même (le choix fait à la main ou par règle reste)
  const removed = new Set(plan.remove)
  plan.internal = existing
    .filter((e) => e.category_source === 'auto' && e.category_id !== 'virements' && !removed.has(e.id) && toSelf(e))
    .map((e) => e.id)
  return plan
}

export interface SyncResult {
  ok: boolean
  skipped?: 'not_connected' | 'recent' | 'rate_limited'
  added?: number
  linked?: number
  removed?: number
  error?: string
}

/** Va chercher les opérations chez Enable Banking et les range dans la base. */
export async function syncBank(
  db: D1Database,
  opts: { psu?: Record<string, string>; initial?: boolean; force?: boolean } = {},
): Promise<SyncResult> {
  const s = await loadState(db)
  const eb = await client(s)
  const accounts = accountsOf(s).filter((a) => a.currency === 'EUR')
  if (!eb || !s.session_id || !accounts.length) return { ok: false, skipped: 'not_connected' }
  const now = Date.now()
  if (!opts.force && !opts.initial && s.last_sync && now - Date.parse(s.last_sync) < 15 * 60_000) {
    return { ok: true, skipped: 'recent' }
  }
  if (!opts.force && s.last_error?.startsWith('ASPSP_RATE_LIMIT') && s.last_error_at && now - Date.parse(s.last_error_at) < 6 * 3600_000) {
    return { ok: false, skipped: 'rate_limited' }
  }

  // Première fois : tout l'historique possible ; ensuite, une semaine de recouvrement
  const since = opts.initial || !s.last_sync ? isoDay(now - 730 * DAY) : isoDay(Date.parse(s.last_sync) - 7 * DAY)
  try {
    const incoming: BankRow[] = []
    let balance: number | null = null
    for (const a of accounts) {
      const txs = await eb.transactions(a.uid, {
        dateFrom: since,
        strategy: opts.initial || !s.last_sync ? 'longest' : 'default',
        psu: opts.psu,
      })
      incoming.push(...(await mapTransactions(a.uid, txs)))
      if (balance === null) {
        balance = await eb
          .balances(a.uid, opts.psu)
          .then((b) => pickBalance(b.balances ?? []))
          .catch(() => null)
      }
    }
    const from = incoming.reduce((m, r) => (r.booked_at < m ? r.booked_at : m), since)
    const [ex, ru, demo] = await db.batch([
      db
        .prepare(
          `SELECT id, external_id, booked_at, amount_cents, label, merchant, category_id, category_source, status
           FROM transactions WHERE booked_at >= ?`,
        )
        .bind(isoDay(Date.parse(from) - 4 * DAY)),
      db.prepare('SELECT pattern, category_id FROM rules'),
      db.prepare(`SELECT value FROM settings WHERE key = 'demo'`),
    ])
    const plan = planMerge({
      incoming,
      existing: ex.results as unknown as Existing[],
      since,
      rules: new Map((ru.results as { pattern: string; category_id: string }[]).map((r) => [r.pattern, r.category_id])),
      own: ownNames(accountsOf(s).map((a) => a.name), incoming),
    })

    const stmts: D1PreparedStatement[] = []
    if ((demo.results[0] as { value: string } | undefined)?.value === '1') {
      stmts.push(
        db.prepare(`DELETE FROM transactions WHERE id LIKE 'demo-%'`),
        db.prepare(`UPDATE settings SET value = '0' WHERE key = 'demo'`),
      )
    }
    for (const id of plan.remove) stmts.push(db.prepare('DELETE FROM transactions WHERE id = ?').bind(id))
    for (const l of plan.link) {
      stmts.push(
        db
          .prepare(`UPDATE transactions SET external_id = ?, status = ?, updated_at = datetime('now') WHERE id = ?`)
          .bind(l.external_id, l.status, l.id),
      )
    }
    for (const id of plan.internal) {
      stmts.push(
        db
          .prepare(`UPDATE transactions SET category_id = 'virements', updated_at = datetime('now') WHERE id = ? AND category_source = 'auto'`)
          .bind(id),
      )
    }
    for (const u of plan.status) {
      stmts.push(db.prepare(`UPDATE transactions SET status = ?, updated_at = datetime('now') WHERE id = ?`).bind(u.status, u.id))
    }
    for (const r of plan.insert) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO transactions (id, external_id, account_id, booked_at, amount_cents, currency, label, merchant, category_id, category_source, status, raw_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(external_id) DO NOTHING`,
          )
          .bind(
            r.external_id,
            r.external_id,
            'revolut',
            r.booked_at,
            r.amount_cents,
            r.currency,
            r.label,
            r.merchant ?? r.label,
            r.category_id,
            r.category_source,
            r.status,
            JSON.stringify(r.raw),
          ),
      )
    }
    const stamp = new Date().toISOString()
    stmts.push(
      ...put(db, {
        last_sync: stamp,
        last_error: undefined,
        last_error_at: undefined,
        balance_cents: balance === null ? s.balance_cents : String(balance),
      }),
      db
        .prepare(`INSERT INTO settings (key, value) VALUES ('last_sync', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
        .bind(stamp),
    )
    for (let i = 0; i < stmts.length; i += 100) await db.batch(stmts.slice(i, i + 100))
    return { ok: true, added: plan.insert.length, linked: plan.link.length, removed: plan.remove.length }
  } catch (e) {
    const msg = e instanceof EbError ? `${e.code}: ${e.message}` : e instanceof Error ? e.message : String(e)
    const expired = e instanceof EbError && (e.status === 401 || /EXPIRED|SESSION|CONSENT|UNAUTHORI/i.test(e.code))
    await db.batch(
      put(db, {
        last_error: expired ? `EXPIRED: ${msg}` : msg,
        last_error_at: new Date().toISOString(),
      }),
    )
    return { ok: false, error: msg }
  }
}

// ---------- Routes /api/bank ----------

export const bank = new Hono<{ Bindings: Env }>()

const callbackUrl = (req: Request) => `${new URL(req.url).origin}/api/bank/callback`

bank.get('/', async (c) => {
  const s = await loadState(c.env.DB)
  const status: BankStatus = {
    has_key: !!s.private_key,
    has_certificate: !!s.certificate,
    app_id: s.app_id ?? null,
    connected: !!s.session_id,
    valid_until: s.valid_until ?? null,
    accounts: accountsOf(s).map((a) => ({ name: a.name, currency: a.currency, iban_end: a.iban_end })),
    last_sync: s.last_sync ?? null,
    last_error: s.last_error ?? null,
    expired: !!s.last_error?.startsWith('EXPIRED') || (!!s.valid_until && Date.parse(s.valid_until) < Date.now()),
    balance_cents: s.balance_cents ? Number(s.balance_cents) : null,
    redirect_url: callbackUrl(c.req.raw),
  }
  return c.json(status)
})

/** Enregistre la clé privée (générée dans le navigateur, ou fichier .pem d'Enable Banking). */
bank.post('/key', async (c) => {
  type Body = { private_key?: string; certificate?: string }
  const body = await c.req.json<Body>().catch(() => ({}) as Body)
  const text = String(body.private_key ?? '')
  if (text.length < 100 || text.length > 10_000) return c.json({ error: 'Clé privée invalide.' }, 400)
  try {
    await importPrivateKey(privateKeyDer(text))
  } catch {
    return c.json({ error: "Ce fichier n'est pas une clé privée RSA." }, 400)
  }
  const cert = typeof body.certificate === 'string' && /BEGIN CERTIFICATE/.test(body.certificate) ? body.certificate : undefined
  await c.env.DB.batch(put(c.env.DB, { private_key: text, certificate: cert }))
  return c.json({ ok: true })
})

bank.get('/certificate', async (c) => {
  const s = await loadState(c.env.DB)
  if (!s.certificate) return c.json({ error: 'pas de certificat' }, 404)
  return new Response(s.certificate, {
    headers: {
      'content-type': 'application/x-pem-file',
      'content-disposition': 'attachment; filename="coffre-enablebanking.crt"',
    },
  })
})

bank.put('/app', async (c) => {
  const body = await c.req.json<{ app_id?: string }>().catch(() => ({}) as { app_id?: string })
  const id = String(body.app_id ?? '').trim()
  if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) return c.json({ error: "Cet identifiant ne ressemble pas à celui d'Enable Banking." }, 400)
  await c.env.DB.batch(put(c.env.DB, { app_id: id }))
  return c.json({ ok: true })
})

/** Démarre l'autorisation chez Revolut : renvoie l'adresse où envoyer Rem. */
bank.post('/connect', async (c) => {
  const db = c.env.DB
  const s = await loadState(db)
  const eb = await client(s)
  if (!eb) return c.json({ error: "Ajoute d'abord la clé et l'identifiant de l'application." }, 400)
  try {
    // Revolut, et la durée maximale d'accès qu'il accepte (en général 180 jours)
    let aspsp = { name: 'Revolut', country: 'FR' }
    let maxSeconds = 180 * 86400
    for (const country of ['FR', 'LT']) {
      const list = await eb.aspsps(country).catch(() => null)
      const found = list?.aspsps.find((a) => /^revolut$/i.test(a.name)) ?? list?.aspsps.find((a) => /revolut/i.test(a.name))
      if (found) {
        aspsp = { name: found.name, country: found.country }
        if (found.maximum_consent_validity) maxSeconds = Math.min(maxSeconds, found.maximum_consent_validity)
        break
      }
    }
    const validUntil = new Date(Date.now() + (maxSeconds - 3600) * 1000).toISOString()
    const state = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('')
    const r = await eb.startAuth({ aspsp, validUntil, state, redirectUrl: callbackUrl(c.req.raw) })
    await db.batch(put(db, { auth_state: JSON.stringify({ state, exp: Date.now() + 20 * 60_000, valid_until: validUntil }) }))
    return c.json({ url: r.url })
  } catch (e) {
    console.error('connexion Enable Banking', e)
    const msg =
      e instanceof EbError
        ? `${e.message} (${e.code})`
        : `Enable Banking ne répond pas (${e instanceof Error ? e.message : String(e)}).`
    return c.json({ error: msg }, 502)
  }
})

/**
 * Retour de Revolut (sans session : le cookie n'est pas envoyé sur une redirection depuis un autre site).
 * Protégé par le `state` à usage unique créé juste avant.
 */
bank.get('/callback', async (c) => {
  const db = c.env.DB
  const back = (q: string) => c.redirect(`/?bank=${q}`, 302)
  const s = await loadState(db)
  let saved: { state: string; exp: number; valid_until?: string } | null = null
  try {
    saved = s.auth_state ? JSON.parse(s.auth_state) : null
  } catch {
    saved = null
  }
  const state = c.req.query('state') ?? ''
  if (!saved || !state || state !== saved.state || Date.now() > saved.exp) return back('expired')
  await db.batch(put(db, { auth_state: undefined }))
  if (c.req.query('error')) return back(c.req.query('error') === 'access_denied' ? 'denied' : 'error')
  const code = c.req.query('code')
  const eb = await client(s)
  if (!code || !eb) return back('error')
  try {
    const session = await eb.createSession(code)
    const accounts: Account[] = (session.accounts ?? []).map((a) => ({
      uid: a.uid,
      name: a.name ?? null,
      currency: a.currency ?? 'EUR',
      iban_end: a.account_id?.iban ? a.account_id.iban.replace(/\s/g, '').slice(-4) : null,
    }))
    if (!accounts.length) return back('no_account')
    // L'ancienne session, s'il y en avait une, n'est plus utile
    if (s.session_id && s.session_id !== session.session_id) await eb.deleteSession(s.session_id).catch(() => null)
    await db.batch(
      put(db, {
        session_id: session.session_id,
        accounts: JSON.stringify(accounts),
        valid_until: session.access?.valid_until ?? saved.valid_until,
        last_error: undefined,
        last_error_at: undefined,
      }),
    )
  } catch (e) {
    console.error('retour Enable Banking', e)
    const msg = e instanceof EbError ? `${e.code}: ${e.message}` : e instanceof Error ? e.message : String(e)
    await db.batch(put(db, { last_error: `Connexion : ${msg}`, last_error_at: new Date().toISOString() }))
    return back('error')
  }
  // Juste après l'autorisation, la banque donne le plus d'historique possible
  const first = await syncBank(db, { initial: true, psu: psuHeaders(c.req.raw) })
  if (first.ok) afterSync(c.executionCtx, db)
  return back(first.ok ? 'ok' : 'sync_error')
})

/** Après une synchro faite app ouverte : budget dépassé, revenu reçu… (sans attendre pour répondre). */
function afterSync(ctx: { waitUntil(p: Promise<unknown>): void }, db: D1Database) {
  ctx.waitUntil(runNotifications(db, { background: false }).catch((e) => console.error('notifications', e)))
}

bank.post('/sync', async (c) => {
  const body = await c.req.json<{ force?: boolean }>().catch(() => ({}) as { force?: boolean })
  const r = await syncBank(c.env.DB, { psu: psuHeaders(c.req.raw), force: !!body.force })
  if (r.added || r.linked || r.removed) afterSync(c.executionCtx, c.env.DB)
  return c.json(r)
})

bank.delete('/session', async (c) => {
  const db = c.env.DB
  const s = await loadState(db)
  const eb = await client(s)
  if (eb && s.session_id) await eb.deleteSession(s.session_id).catch(() => null)
  await db.batch(put(db, { session_id: undefined, accounts: undefined, valid_until: undefined, last_error: undefined }))
  return c.json({ ok: true })
})
