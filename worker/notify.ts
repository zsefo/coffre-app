/**
 * Quelles notifications envoyer, et quand. Tourne après chaque synchro planifiée (4 fois par jour)
 * et après une synchro faite pendant que Rem a l'app ouverte.
 *
 * - Budget presque dépassé (80 %) puis dépassé (100 %), par catégorie et pour le mois entier.
 * - Abonnement prélevé demain.
 * - Revenu reçu.
 * - Nouvelles dépenses (seulement en arrière-plan : quand l'app est ouverte, il les voit déjà).
 * - Bilan de la semaine, le dimanche soir.
 * - Accès Revolut à renouveler (7 jours avant) ou expiré.
 *
 * Chaque notification a une clé (ex. « budget:2026-11:courses:80 ») gardée dans push_sent : jamais deux fois la même.
 * Jamais la nuit (22 h à 8 h, heure de Paris) : elles partent à la première synchro du matin.
 */
import type { NotifPrefs, NotifType, Subscription } from '../shared/types'
import { eur } from './insights'
import { detectSubscriptions, merchantKey } from './subscriptions'
import { generateVapid, sendPush, type PushMessage, type Vapid } from './webpush'

export const DEFAULT_PREFS: NotifPrefs = {
  expenses: true,
  budget: true,
  subscription: true,
  income: true,
  weekly: true,
  bank: true,
}

export function readPrefs(raw: string | undefined): NotifPrefs {
  try {
    const saved = raw ? (JSON.parse(raw) as Partial<NotifPrefs>) : {}
    return Object.fromEntries(
      (Object.keys(DEFAULT_PREFS) as NotifType[]).map((k) => [k, typeof saved[k] === 'boolean' ? saved[k] : DEFAULT_PREFS[k]]),
    ) as NotifPrefs
  } catch {
    return { ...DEFAULT_PREFS }
  }
}

// ---------- Heure de Paris ----------

export interface ParisTime {
  /** AAAA-MM-JJ */
  date: string
  hour: number
  /** 0 = dimanche */
  weekday: number
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function parisTime(d: Date): ParisTime {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'Europe/Paris',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
      weekday: 'short',
    })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  )
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), weekday: WEEKDAYS.indexOf(parts.weekday) }
}

const DAY = 864e5
export const addDays = (date: string, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10)
const daysInMonth = (date: string) => {
  const [y, m] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}
const longDay = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' })

export const isQuiet = (t: ParisTime) => t.hour >= 22 || t.hour < 8

// ---------- Ce qu'il faut envoyer ----------

export interface BudgetLine {
  id: string
  name: string
  budget_cents: number
  /** Dépensé ce mois-ci (positif). */
  spent_cents: number
}

export interface MoneyLine {
  id: string
  amount_cents: number
  label: string
  merchant: string | null
  booked_at: string
  category_name?: string | null
}

export interface NotifInput {
  now: ParisTime
  /** true pour une synchro planifiée (Rem n'a pas forcément l'app ouverte). */
  background: boolean
  prefs: NotifPrefs
  /** Catégories de dépenses du mois en cours. */
  budgets: BudgetLine[]
  subscriptions: Subscription[]
  /** Revenus arrivés depuis le dernier passage. */
  newIncome: MoneyLine[]
  /** Dépenses arrivées depuis le dernier passage. */
  newExpenses: MoneyLine[]
  /** Dépenses des 14 derniers jours, pour le bilan du dimanche. */
  recentExpenses: MoneyLine[]
  bank: { connected: boolean; valid_until: string | null; expired: boolean }
  /** Clés déjà envoyées. */
  sent: Set<string>
}

export interface Planned {
  type: NotifType
  /** Clés à marquer comme envoyées avec ce message. */
  keys: string[]
  message: PushMessage
}

const nameOf = (r: MoneyLine) => r.merchant?.trim() || r.label

/** Empreinte d'une dépense : montant + commerçant + date, pour reconnaître la même dépense passée de « en attente » à « débitée ». */
export const expenseKey = (r: MoneyLine) => `exp:${-r.amount_cents}:${merchantKey(r.merchant, r.label)}:${r.booked_at}`

function alreadyNotified(r: MoneyLine, sent: Set<string>): boolean {
  const prefix = `exp:${-r.amount_cents}:${merchantKey(r.merchant, r.label)}:`
  const day = Date.parse(`${r.booked_at}T00:00:00Z`)
  for (const k of sent) {
    if (!k.startsWith(prefix)) continue
    const other = Date.parse(`${k.slice(prefix.length)}T00:00:00Z`)
    if (Math.abs(other - day) <= 4 * DAY) return true
  }
  return false
}

const list = (names: string[], max = 3) =>
  names.length <= max ? names.join(', ') : `${names.slice(0, max).join(', ')} et ${names.length - max} autre${names.length - max > 1 ? 's' : ''}`

function budgetMessages(input: NotifInput): Planned[] {
  const { now, budgets, sent } = input
  const month = now.date.slice(0, 7)
  const daysLeft = daysInMonth(now.date) - Number(now.date.slice(8)) + 1
  const out: Planned[] = []
  const withBudget = budgets.filter((b) => b.budget_cents > 0)
  const total: BudgetLine = {
    id: 'total',
    name: 'Budget du mois',
    budget_cents: withBudget.reduce((s, b) => s + b.budget_cents, 0),
    spent_cents: budgets.reduce((s, b) => s + b.spent_cents, 0),
  }
  for (const b of [total, ...withBudget]) {
    if (b.budget_cents <= 0) continue
    const ratio = b.spent_cents / b.budget_cents
    const level = ratio >= 1 ? 100 : ratio >= 0.8 ? 80 : 0
    if (!level) continue
    const key = `budget:${month}:${b.id}:${level}`
    if (sent.has(key)) continue
    const keys = level === 100 ? [key, `budget:${month}:${b.id}:80`] : [key]
    const left = b.budget_cents - b.spent_cents
    const isTotal = b.id === 'total'
    const message: PushMessage =
      level === 100
        ? {
            title: isTotal ? 'Budget du mois dépassé' : `${b.name} : budget dépassé`,
            body: `${eur(b.spent_cents)} dépensés pour ${eur(b.budget_cents)} prévus${left < 0 ? ` (${eur(-left)} de plus)` : ''}.`,
            tag: `budget-${b.id}`,
            url: '/?tab=budget',
          }
        : {
            title: isTotal
              ? `Budget du mois : ${Math.floor(ratio * 100)} % utilisés`
              : `${b.name} : ${Math.floor(ratio * 100)} % du budget`,
            body: `Il te reste ${eur(left)}${daysLeft > 1 ? ` pour les ${daysLeft} derniers jours` : " jusqu'à ce soir"}.`,
            tag: `budget-${b.id}`,
            url: '/?tab=budget',
          }
    out.push({ type: 'budget', keys, message })
  }
  // Beaucoup d'un coup (au premier passage par exemple) : une seule notification qui résume
  if (out.length > 2) {
    const over = out.filter((p) => p.keys.length === 2).length
    const near = out.length - over
    const s = (n: number) => (n > 1 ? 's' : '')
    const title =
      over && near
        ? `${over} budget${s(over)} dépassé${s(over)}, ${near} presque atteint${s(near)}`
        : over
          ? `${over} budgets dépassés`
          : `${near} budgets presque atteints`
    return [
      {
        type: 'budget',
        keys: out.flatMap((p) => p.keys),
        message: {
          title,
          body: list(out.map((p) => p.message.title.split(' : ')[0])),
          tag: 'budget',
          url: '/?tab=budget',
        },
      },
    ]
  }
  return out
}

function subscriptionMessages(input: NotifInput): Planned[] {
  const tomorrow = addDays(input.now.date, 1)
  const due = input.subscriptions.filter((s) => s.active && s.next_date === tomorrow && !input.sent.has(`sub:${s.key}:${s.next_date}`))
  if (!due.length) return []
  const keys = due.map((s) => `sub:${s.key}:${s.next_date}`)
  if (due.length === 1) {
    const s = due[0]
    return [{ type: 'subscription', keys, message: { title: `${s.name} demain`, body: `${eur(s.amount_cents)} seront prélevés demain.`, tag: `sub-${s.key}`, url: '/?tab=subs' } }]
  }
  const sum = due.reduce((n, s) => n + s.amount_cents, 0)
  return [
    {
      type: 'subscription',
      keys,
      message: { title: `${due.length} prélèvements demain`, body: `${list(due.map((s) => s.name))} : ${eur(sum)} en tout.`, tag: 'subs', url: '/?tab=subs' },
    },
  ]
}

function incomeMessages(input: NotifInput): Planned[] {
  const rows = input.newIncome.filter((r) => r.amount_cents >= 1000 && !input.sent.has(`income:${r.id}`))
  if (!rows.length) return []
  const keys = rows.map((r) => `income:${r.id}`)
  if (rows.length <= 2) {
    return rows.map((r) => ({
      type: 'income' as const,
      keys: [`income:${r.id}`],
      message: { title: `Revenu reçu : ${nameOf(r)}`, body: `+${eur(r.amount_cents)} sur ton compte.`, tag: `income-${r.id}`, url: '/' },
    }))
  }
  const sum = rows.reduce((n, r) => n + r.amount_cents, 0)
  return [{ type: 'income', keys, message: { title: `${rows.length} revenus reçus`, body: `+${eur(sum)} : ${list(rows.map(nameOf))}.`, tag: 'income', url: '/' } }]
}

function expenseMessages(input: NotifInput): Planned[] {
  const rows = input.newExpenses.filter((r) => r.amount_cents < 0 && !alreadyNotified(r, input.sent))
  if (!rows.length) return []
  const keys = rows.map(expenseKey)
  if (rows.length === 1) {
    const r = rows[0]
    return [
      {
        type: 'expenses',
        keys,
        message: {
          title: `${nameOf(r)} : ${eur(-r.amount_cents)}`,
          body: r.category_name ? `Rangé dans ${r.category_name}.` : 'Nouvelle dépense.',
          tag: 'expenses',
          url: '/?tab=tx',
        },
      },
    ]
  }
  const sorted = [...rows].sort((a, b) => a.amount_cents - b.amount_cents)
  const sum = rows.reduce((n, r) => n - r.amount_cents, 0)
  return [
    {
      type: 'expenses',
      keys,
      message: {
        title: `${rows.length} nouvelles dépenses : ${eur(sum)}`,
        body: list(sorted.map((r) => `${nameOf(r)} ${eur(-r.amount_cents)}`)),
        tag: 'expenses',
        url: '/?tab=tx',
      },
    },
  ]
}

/** Le dimanche à partir de 18 h : la semaine écoulée (lundi → dimanche) comparée à la précédente. */
function weeklyMessage(input: NotifInput): Planned[] {
  const { now, recentExpenses, budgets } = input
  if (!input.background || now.weekday !== 0 || now.hour < 18) return []
  const key = `weekly:${now.date}`
  if (input.sent.has(key)) return []
  const start = addDays(now.date, -6)
  const prevStart = addDays(now.date, -13)
  const week = recentExpenses.filter((r) => r.booked_at >= start && r.booked_at <= now.date)
  const prev = recentExpenses.filter((r) => r.booked_at >= prevStart && r.booked_at < start)
  const total = week.reduce((n, r) => n - r.amount_cents, 0)
  const prevTotal = prev.reduce((n, r) => n - r.amount_cents, 0)
  const byCat = new Map<string, number>()
  for (const r of week) byCat.set(r.category_name ?? 'Autres', (byCat.get(r.category_name ?? 'Autres') ?? 0) - r.amount_cents)
  const top = [...byCat].sort((a, b) => b[1] - a[1])[0]
  const parts: string[] = []
  if (top && total > 0) parts.push(`Surtout ${top[0]} (${eur(top[1])}).`)
  if (prevTotal > 0 && Math.abs(total - prevTotal) >= 500) {
    parts.push(total < prevTotal ? `${eur(prevTotal - total)} de moins que la semaine d'avant.` : `${eur(total - prevTotal)} de plus que la semaine d'avant.`)
  }
  const budget = budgets.reduce((n, b) => n + b.budget_cents, 0)
  const spent = budgets.reduce((n, b) => n + b.spent_cents, 0)
  if (budget > 0) parts.push(spent <= budget ? `Il te reste ${eur(budget - spent)} de budget ce mois-ci.` : `Budget du mois dépassé de ${eur(spent - budget)}.`)
  return [
    {
      type: 'weekly',
      keys: [key],
      message: {
        title: total > 0 ? `Ta semaine : ${eur(total)} dépensés` : 'Ta semaine : aucune dépense',
        body: parts.join(' ') || 'Rien à signaler.',
        tag: 'weekly',
        url: '/',
      },
    },
  ]
}

function bankMessages(input: NotifInput): Planned[] {
  const { bank, now, sent } = input
  if (!bank.connected) return []
  if (bank.expired) {
    const key = `bank:expired:${bank.valid_until ?? now.date.slice(0, 7)}`
    if (sent.has(key)) return []
    return [
      {
        type: 'bank',
        keys: [key],
        message: { title: "Revolut n'est plus synchronisé", body: "L'accès a expiré. Renouvelle-le depuis Réglages, ça prend une minute.", tag: 'bank', url: '/?tab=settings' },
      },
    ]
  }
  if (bank.valid_until && bank.valid_until.slice(0, 10) <= addDays(now.date, 7)) {
    const key = `bank:renew:${bank.valid_until.slice(0, 10)}`
    if (sent.has(key)) return []
    return [
      {
        type: 'bank',
        keys: [key],
        message: {
          title: 'Accès Revolut à renouveler',
          body: `Il expire le ${longDay(bank.valid_until.slice(0, 10))}. Renouvelle-le depuis Réglages, ça prend une minute.`,
          tag: 'bank',
          url: '/?tab=settings',
        },
      },
    ]
  }
  return []
}

/** Les notifications à envoyer maintenant, dans l'ordre. */
export function planNotifications(input: NotifInput): Planned[] {
  if (isQuiet(input.now)) return []
  const all = [
    ...bankMessages(input),
    ...budgetMessages(input),
    ...incomeMessages(input),
    ...(input.background ? expenseMessages(input) : []),
    ...subscriptionMessages(input),
    ...weeklyMessage(input),
  ]
  return all.filter((p) => input.prefs[p.type])
}

// ---------- Base de données et envoi ----------

type Config = Partial<{ vapid: string; prefs: string; origin: string; wm_income: string; wm_expense: string }>

export async function loadConfig(db: D1Database): Promise<Config> {
  const { results } = await db.prepare('SELECT key, value FROM push_config').all<{ key: string; value: string }>()
  return Object.fromEntries(results.map((r) => [r.key, r.value])) as Config
}

export function putConfig(db: D1Database, values: Config): D1PreparedStatement[] {
  return Object.entries(values).map(([k, v]) =>
    v === undefined
      ? db.prepare('DELETE FROM push_config WHERE key = ?').bind(k)
      : db
          .prepare('INSERT INTO push_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
          .bind(k, v),
  )
}

/** La clé VAPID, créée au premier besoin. `origin` sert d'adresse de contact pour les services de push. */
export async function ensureVapid(db: D1Database, origin?: string): Promise<Vapid> {
  const cfg = await loadConfig(db)
  if (cfg.vapid) {
    const v = JSON.parse(cfg.vapid) as Vapid
    if (origin && origin.startsWith('https://') && v.subject !== origin) {
      v.subject = origin
      await db.batch(putConfig(db, { vapid: JSON.stringify(v) }))
    }
    return v
  }
  const v = await generateVapid(origin?.startsWith('https://') ? origin : 'https://coffre.invalid')
  // Si deux requêtes créent une clé en même temps, la première gagne
  await db.prepare('INSERT OR IGNORE INTO push_config (key, value) VALUES (?, ?)').bind('vapid', JSON.stringify(v)).run()
  return JSON.parse((await loadConfig(db)).vapid!) as Vapid
}

interface DeviceRow {
  endpoint: string
  p256dh: string
  auth: string
}

/** Envoie un message à tous les appareils (ou à un seul) ; oublie ceux qui se sont désabonnés. */
export async function deliver(db: D1Database, vapid: Vapid, message: PushMessage, only?: string) {
  const { results } = await (only
    ? db.prepare('SELECT endpoint, p256dh, auth FROM push_devices WHERE endpoint = ?').bind(only)
    : db.prepare('SELECT endpoint, p256dh, auth FROM push_devices')
  ).all<DeviceRow>()
  let sent = 0
  const errors: string[] = []
  const updates: D1PreparedStatement[] = []
  for (const d of results) {
    const r = await sendPush(d, message, vapid)
    if (r.ok) {
      sent++
      updates.push(db.prepare(`UPDATE push_devices SET last_ok_at = datetime('now'), last_error = NULL WHERE endpoint = ?`).bind(d.endpoint))
    } else if (r.gone) {
      updates.push(db.prepare('DELETE FROM push_devices WHERE endpoint = ?').bind(d.endpoint))
    } else {
      const err = `${r.status || 'réseau'} ${r.error}`.trim().slice(0, 200)
      errors.push(err)
      updates.push(db.prepare('UPDATE push_devices SET last_error = ? WHERE endpoint = ?').bind(err, d.endpoint))
    }
  }
  if (updates.length) await db.batch(updates)
  return { devices: results.length, sent, errors }
}

const sqlNow = () => new Date().toISOString().replace('T', ' ').slice(0, 19)

/** Regarde s'il y a quelque chose à dire, et l'envoie. */
export async function runNotifications(db: D1Database, opts: { background: boolean; now?: Date }) {
  const now = parisTime(opts.now ?? new Date())
  const cfg = await loadConfig(db)
  const devices = await db.prepare('SELECT COUNT(*) AS n FROM push_devices').first<{ n: number }>()
  if (!devices?.n || !cfg.vapid) return { sent: 0, skipped: 'no_device' as const }
  if (isQuiet(now)) return { sent: 0, skipped: 'quiet' as const }

  const month = now.date.slice(0, 7)
  const from = `${month}-01`
  const recentFrom = addDays(now.date, -13)
  const newFrom = addDays(now.date, -5)
  const wmIncome = cfg.wm_income ?? null
  const wmExpense = cfg.wm_expense ?? null
  const [budgets, subsTx, hidden, newRows, recent, bankRows, sentRows, maxCreated] = await db.batch([
    db
      .prepare(
        `SELECT k.id, k.name, k.budget_cents, COALESCE(-SUM(t.amount_cents), 0) AS spent_cents
         FROM categories k
         LEFT JOIN transactions t ON t.category_id = k.id AND t.booked_at >= ? AND t.amount_cents < 0
         WHERE k.kind = 'expense' GROUP BY k.id`,
      )
      .bind(from),
    db.prepare(
      `SELECT booked_at, amount_cents, merchant, label, category_id FROM transactions
       WHERE amount_cents < 0 AND booked_at >= date('now', '-400 days')`,
    ),
    db.prepare(`SELECT merchant_key FROM subscription_overrides WHERE state = 'hidden'`),
    db
      .prepare(
        `SELECT t.id, t.amount_cents, t.label, t.merchant, t.booked_at, t.created_at, k.name AS category_name, k.kind
         FROM transactions t LEFT JOIN categories k ON k.id = t.category_id
         WHERE t.booked_at >= ? AND t.created_at > ?`,
      )
      .bind(newFrom, [wmIncome, wmExpense].filter(Boolean).sort()[0] ?? '9999'),
    db
      .prepare(
        `SELECT t.id, t.amount_cents, t.label, t.merchant, t.booked_at, k.name AS category_name
         FROM transactions t JOIN categories k ON k.id = t.category_id
         WHERE t.booked_at >= ? AND t.amount_cents < 0 AND k.kind = 'expense'`,
      )
      .bind(recentFrom),
    db.prepare(`SELECT key, value FROM bank WHERE key IN ('session_id', 'valid_until', 'last_error')`),
    db.prepare(`SELECT key FROM push_sent WHERE sent_at >= datetime('now', '-120 days')`),
    db.prepare('SELECT MAX(created_at) AS m FROM transactions'),
  ])

  type NewRow = MoneyLine & { created_at: string; kind: string | null }
  const fresh = newRows.results as unknown as NewRow[]
  const bank = Object.fromEntries((bankRows.results as { key: string; value: string }[]).map((r) => [r.key, r.value]))
  const subs = detectSubscriptions(
    subsTx.results as never,
    new Set((hidden.results as { merchant_key: string }[]).map((r) => r.merchant_key)),
    now.date,
  )
  const expired = !!bank.last_error?.startsWith('EXPIRED') || (!!bank.valid_until && Date.parse(bank.valid_until) < Date.now())

  const planned = planNotifications({
    now,
    background: opts.background,
    prefs: readPrefs(cfg.prefs),
    budgets: budgets.results as unknown as BudgetLine[],
    subscriptions: subs,
    newIncome: wmIncome ? fresh.filter((r) => r.kind === 'income' && r.amount_cents > 0 && r.created_at > wmIncome) : [],
    newExpenses: wmExpense ? fresh.filter((r) => r.kind === 'expense' && r.amount_cents < 0 && r.created_at > wmExpense) : [],
    recentExpenses: recent.results as unknown as MoneyLine[],
    bank: { connected: !!bank.session_id, valid_until: bank.valid_until ?? null, expired },
    sent: new Set((sentRows.results as { key: string }[]).map((r) => r.key)),
  })

  // On marque d'abord (deux passages en même temps n'enverront pas deux fois), puis on envoie
  const vapid = JSON.parse(cfg.vapid) as Vapid
  const mark = planned.flatMap((p) => p.keys).map((k) => db.prepare('INSERT OR IGNORE INTO push_sent (key) VALUES (?)').bind(k))
  // Les opérations vues jusqu'ici ne seront plus « nouvelles » (en premier passage : on part de maintenant)
  const latest = (maxCreated.results[0] as { m: string | null })?.m ?? sqlNow()
  const wm = putConfig(db, { wm_income: latest, wm_expense: latest })
  const cleanup = db.prepare(`DELETE FROM push_sent WHERE sent_at < datetime('now', '-150 days')`)
  await db.batch([...mark, ...wm, cleanup])

  let sent = 0
  for (const p of planned) sent += (await deliver(db, vapid, p.message)).sent
  return { sent, planned: planned.map((p) => p.message.title) }
}
