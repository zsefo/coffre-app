import { Hono, type MiddlewareHandler } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { Env } from './index'

const COOKIE = '__Host-coffre'
const SESSION_DAYS = 30
const ITERATIONS = 100_000 // maximum autorisé par Cloudflare Workers pour PBKDF2
const FREE_ATTEMPTS = 5
const BASE_LOCK_MIN = 15
const MAX_LOCK_MIN = 24 * 60

const enc = new TextEncoder()
const toHex = (buf: ArrayBuffer | Uint8Array) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
const fromHex = (hex: string) => new Uint8Array(hex.match(/.{2}/g)!.map((h) => parseInt(h, 16)))

async function hashPin(pin: string, salt: Uint8Array, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256)
  return toHex(bits)
}

async function sha256(text: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', enc.encode(text)))
}

/** Comparaison en temps constant, pour ne rien révéler par le temps de réponse. */
function safeEqual(a: string, b: string): boolean {
  const ab = enc.encode(a)
  const bb = enc.encode(b)
  if (ab.byteLength !== bb.byteLength) return false
  return crypto.subtle.timingSafeEqual(ab, bb)
}

const isPin = (v: unknown): v is string => typeof v === 'string' && /^\d{8}$/.test(v)

async function getSetting(db: D1Database, key: string): Promise<string> {
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>()
  return row?.value ?? ''
}
const setSetting = (db: D1Database, key: string, value: string) =>
  db
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .bind(key, value)

async function lockedUntil(db: D1Database): Promise<string | null> {
  const until = await getSetting(db, 'auth_locked_until')
  return until && Date.parse(until) > Date.now() ? until : null
}

async function startSession(c: Parameters<MiddlewareHandler<{ Bindings: Env }>>[0]) {
  const token = toHex(crypto.getRandomValues(new Uint8Array(32)))
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5)
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM sessions WHERE expires_at < datetime('now')"),
    c.env.DB.prepare('INSERT INTO sessions (token_hash, expires_at, user_agent) VALUES (?, ?, ?)').bind(
      await sha256(token),
      expires.toISOString().replace('T', ' ').slice(0, 19),
      (c.req.header('user-agent') ?? '').slice(0, 200),
    ),
  ])
  setCookie(c, COOKIE, token, {
    path: '/',
    secure: true,
    httpOnly: true,
    sameSite: 'Strict',
    maxAge: SESSION_DAYS * 86400,
  })
}

async function hasSession(c: Parameters<MiddlewareHandler<{ Bindings: Env }>>[0]): Promise<boolean> {
  const token = getCookie(c, COOKIE)
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return false
  const row = await c.env.DB.prepare(
    "SELECT 1 AS ok FROM sessions WHERE token_hash = ? AND expires_at > datetime('now')",
  )
    .bind(await sha256(token))
    .first()
  return !!row
}

/** Bloque toute l'API (hors /api/auth) sans session valide. */
export const requireSession: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  if (c.req.path.startsWith('/api/auth/')) return next()
  // Retour de Revolut : le cookie (SameSite=Strict) n'y est pas envoyé ; protégé par un « state » à usage unique
  if (c.req.path === '/api/bank/callback') return next()
  if (!(await hasSession(c))) return c.json({ error: 'non connecté' }, 401)
  return next()
}

export const auth = new Hono<{ Bindings: Env }>()

auth.get('/status', async (c) => {
  const configured = !!(await c.env.DB.prepare('SELECT 1 FROM auth WHERE id = 1').first())
  return c.json({
    configured,
    authenticated: configured && (await hasSession(c)),
    locked_until: await lockedUntil(c.env.DB),
  })
})

/** Création du code, une seule fois, avec la clé d'installation fournie au déploiement. */
auth.post('/setup', async (c) => {
  const { pin, token } = await c.req.json<{ pin?: unknown; token?: unknown }>()
  if (!c.env.SETUP_TOKEN) return c.json({ error: "Installation fermée : clé d'installation absente." }, 403)
  if (typeof token !== 'string' || !safeEqual(token, c.env.SETUP_TOKEN)) {
    return c.json({ error: "Clé d'installation incorrecte." }, 403)
  }
  if (!isPin(pin)) return c.json({ error: 'Le code doit faire exactement 8 chiffres.' }, 400)
  if (/^(\d)\1{7}$/.test(pin) || '0123456789012345678'.includes(pin) || '9876543210987654321'.includes(pin)) {
    return c.json({ error: 'Ce code est trop facile à deviner, choisis-en un autre.' }, 400)
  }
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const res = await c.env.DB.prepare(
    'INSERT INTO auth (id, pin_hash, pin_salt, iterations) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO NOTHING',
  )
    .bind(await hashPin(pin, salt, ITERATIONS), toHex(salt), ITERATIONS)
    .run()
  if (!res.meta.changes) return c.json({ error: 'Le code est déjà créé.' }, 409)
  await startSession(c)
  return c.json({ ok: true })
})

auth.post('/login', async (c) => {
  const db = c.env.DB
  const until = await lockedUntil(db)
  if (until) return c.json({ error: 'Trop d’essais ratés.', locked_until: until }, 429)

  const { pin } = await c.req.json<{ pin?: unknown }>()
  const row = await db
    .prepare('SELECT pin_hash, pin_salt, iterations FROM auth WHERE id = 1')
    .first<{ pin_hash: string; pin_salt: string; iterations: number }>()
  if (!row) return c.json({ error: "Le code n'est pas encore créé." }, 409)

  const ok = isPin(pin) && safeEqual(await hashPin(pin, fromHex(row.pin_salt), row.iterations), row.pin_hash)
  if (ok) {
    await db.batch([setSetting(db, 'auth_failed', '0'), setSetting(db, 'auth_locked_until', '')])
    await startSession(c)
    return c.json({ ok: true })
  }

  const failed = Number((await getSetting(db, 'auth_failed')) || 0) + 1
  const stmts = [setSetting(db, 'auth_failed', String(failed))]
  let lockIso: string | null = null
  if (failed >= FREE_ATTEMPTS) {
    // 15 min au 5e échec, puis le double à chaque nouvel échec, 24 h maximum
    const minutes = Math.min(BASE_LOCK_MIN * 2 ** (failed - FREE_ATTEMPTS), MAX_LOCK_MIN)
    lockIso = new Date(Date.now() + minutes * 60_000).toISOString()
    stmts.push(setSetting(db, 'auth_locked_until', lockIso))
  }
  await db.batch(stmts)
  return c.json(
    {
      error: 'Code incorrect.',
      remaining: Math.max(0, FREE_ATTEMPTS - failed),
      locked_until: lockIso,
    },
    lockIso ? 429 : 401,
  )
})

auth.post('/logout', async (c) => {
  const token = getCookie(c, COOKIE)
  if (token) await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run()
  deleteCookie(c, COOKIE, { path: '/', secure: true })
  return c.json({ ok: true })
})
