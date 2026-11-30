/** Réglages des notifications : appareils abonnés, choix des notifications, notification de test. */
import { Hono } from 'hono'
import type { NotifPrefs, NotifType, PushDevice, PushStatus } from '../shared/types'
import type { Env } from './index'
import { DEFAULT_PREFS, deliver, ensureVapid, loadConfig, putConfig, readPrefs } from './notify'

export const push = new Hono<{ Bindings: Env }>()

/** « iPhone », « PC (Chrome) »… pour s'y retrouver dans la liste des appareils. */
export function deviceLabel(ua: string): string {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua)) return 'iPad'
  if (/Android/.test(ua)) return browser ? `Android (${browser})` : 'Android'
  const os = /Windows/.test(ua) ? 'PC' : /Macintosh|Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Appareil'
  return browser ? `${os} (${browser})` : os
}

/** Les services de push sont en https ; en développement local, http://localhost est accepté pour les essais. */
export function validEndpoint(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 1000) return null
  try {
    const u = new URL(raw)
    if (u.protocol === 'https:') return u.toString()
    if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return u.toString()
  } catch {
    // adresse invalide
  }
  return null
}

const B64URL = /^[A-Za-z0-9_-]+={0,2}$/

push.get('/', async (c) => {
  const db = c.env.DB
  const vapid = await ensureVapid(db, new URL(c.req.url).origin)
  const cfg = await loadConfig(db)
  const { results } = await db
    .prepare('SELECT endpoint, label, created_at, last_ok_at, last_error FROM push_devices ORDER BY created_at')
    .all<PushDevice>()
  const status: PushStatus = { public_key: vapid.public_key, prefs: readPrefs(cfg.prefs), devices: results }
  return c.json(status)
})

push.post('/subscribe', async (c) => {
  type Body = { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
  const body = await c.req.json<Body>().catch(() => ({}) as Body)
  const endpoint = validEndpoint(body.endpoint)
  const p256dh = body.keys?.p256dh
  const auth = body.keys?.auth
  if (!endpoint || typeof p256dh !== 'string' || typeof auth !== 'string' || !B64URL.test(p256dh) || !B64URL.test(auth) || p256dh.length > 200 || auth.length > 100) {
    return c.json({ error: "Abonnement invalide : réessaie depuis l'app." }, 400)
  }
  const db = c.env.DB
  await ensureVapid(db, new URL(c.req.url).origin)
  const first = !(await db.prepare('SELECT 1 FROM push_devices LIMIT 1').first())
  const stmts = [
    db
      .prepare(
        `INSERT INTO push_devices (endpoint, p256dh, auth, label) VALUES (?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label, last_error = NULL`,
      )
      .bind(endpoint, p256dh, auth, deviceLabel(c.req.header('user-agent') ?? '')),
  ]
  // Premier appareil : les opérations déjà là ne sont pas « nouvelles »
  if (first) stmts.push(...putConfig(db, { wm_income: undefined, wm_expense: undefined }))
  await db.batch(stmts)
  return c.json({ ok: true })
})

push.post('/unsubscribe', async (c) => {
  const body = await c.req.json<{ endpoint?: string }>().catch(() => ({}) as { endpoint?: string })
  if (body.endpoint) await c.env.DB.prepare('DELETE FROM push_devices WHERE endpoint = ?').bind(body.endpoint).run()
  return c.json({ ok: true })
})

push.put('/prefs', async (c) => {
  const body = await c.req.json<{ prefs?: Partial<NotifPrefs> }>().catch(() => ({}) as { prefs?: Partial<NotifPrefs> })
  const db = c.env.DB
  const prefs = readPrefs((await loadConfig(db)).prefs)
  for (const k of Object.keys(DEFAULT_PREFS) as NotifType[]) {
    if (typeof body.prefs?.[k] === 'boolean') prefs[k] = body.prefs[k]
  }
  await db.batch(putConfig(db, { prefs: JSON.stringify(prefs) }))
  return c.json({ prefs })
})

/** Notification d'essai, sur un appareil précis ou sur tous. */
push.post('/test', async (c) => {
  const body = await c.req.json<{ endpoint?: string }>().catch(() => ({}) as { endpoint?: string })
  const db = c.env.DB
  const vapid = await ensureVapid(db, new URL(c.req.url).origin)
  const r = await deliver(
    db,
    vapid,
    { title: 'Coffre', body: 'Les notifications marchent sur cet appareil.', tag: 'test', url: '/?tab=settings' },
    body.endpoint,
  )
  if (!r.devices) return c.json({ error: "Cet appareil n'est pas abonné." }, 404)
  if (!r.sent) return c.json({ error: `Le service de notifications a refusé l'envoi (${r.errors[0] ?? 'raison inconnue'}).` }, 502)
  return c.json({ ok: true })
})
