/**
 * Notifications Web Push, sans service tiers : uniquement WebCrypto.
 * - VAPID (RFC 8292) : un jeton ES256 prouve aux services de push (Apple, Google, Mozilla) que c'est bien Coffre.
 * - Chiffrement du contenu (RFC 8291, « aes128gcm ») : seul l'appareil abonné peut lire la notification.
 */

export interface PushKeys {
  /** Clé publique de l'appareil (P-256, 65 octets), en base64url. */
  p256dh: string
  /** Secret d'authentification de l'appareil (16 octets), en base64url. */
  auth: string
}

export interface PushTarget extends PushKeys {
  endpoint: string
}

export interface Vapid {
  /** Clé publique non compressée (65 octets), en base64url : c'est l'« applicationServerKey » côté navigateur. */
  public_key: string
  /** Clé privée au format JWK (JSON). */
  private_jwk: string
  /** Adresse https (ou mailto:) donnée aux services de push pour nous joindre. */
  subject: string
}

const enc = new TextEncoder()

export function b64url(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromB64url(text: string): Uint8Array {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '')
  const s = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

// ---------- VAPID ----------

export async function generateVapid(subject: string): Promise<Vapid> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
  const pub = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer)
  const jwk = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey
  return { public_key: b64url(pub), private_jwk: JSON.stringify(jwk), subject }
}

/** En-tête Authorization « vapid t=…, k=… » pour un service de push donné (valable 1 h). */
export async function vapidHeader(endpoint: string, vapid: Vapid, now = Date.now()): Promise<string> {
  const key = await crypto.subtle.importKey('jwk', JSON.parse(vapid.private_jwk), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const part = (o: unknown) => b64url(enc.encode(JSON.stringify(o)))
  const head = part({ typ: 'JWT', alg: 'ES256' })
  const body = part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 3600, sub: vapid.subject })
  // WebCrypto donne directement la signature au format r||s attendu par ES256
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${head}.${body}`)))
  return `vapid t=${head}.${body}.${b64url(sig)}, k=${vapid.public_key}`
}

// ---------- Chiffrement (RFC 8291) ----------

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new Uint8Array(ikm), 'HKDF', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(salt), info: new Uint8Array(info) },
    key,
    bytes * 8,
  )
  return new Uint8Array(bits)
}

/**
 * Chiffre `payload` pour un appareil. `ephemeral` et `salt` ne servent qu'aux tests (vecteurs de la RFC) :
 * en temps normal, ils sont tirés au hasard à chaque envoi.
 */
export async function encryptPayload(
  payload: Uint8Array,
  keys: PushKeys,
  ephemeral?: { privateKey: CryptoKey; publicRaw: Uint8Array },
  salt: Uint8Array = crypto.getRandomValues(new Uint8Array(16)),
): Promise<Uint8Array> {
  const uaPublic = fromB64url(keys.p256dh)
  const authSecret = fromB64url(keys.auth)
  let as = ephemeral
  if (!as) {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair
    as = { privateKey: pair.privateKey, publicRaw: new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer) }
  }
  const uaKey = await crypto.subtle.importKey('raw', new Uint8Array(uaPublic), { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  // « public » est le nom standard (les types Workers l'appellent « $public »)
  const params = { name: 'ECDH', public: uaKey } as unknown as SubtleCryptoDeriveKeyAlgorithm
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits(params, as.privateKey, 256))

  const ikm = await hkdf(authSecret, ecdh, concat(enc.encode('WebPush: info\0'), uaPublic, as.publicRaw), 32)
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12)

  const aes = await crypto.subtle.importKey('raw', new Uint8Array(cek), 'AES-GCM', false, ['encrypt'])
  // Un seul enregistrement : le contenu suivi du délimiteur 0x02 (dernier enregistrement), sans remplissage
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: new Uint8Array(nonce) }, aes, new Uint8Array(concat(payload, new Uint8Array([2])))),
  )
  const header = new Uint8Array(21)
  header.set(salt, 0)
  new DataView(header.buffer).setUint32(16, 4096)
  header[20] = as.publicRaw.length
  return concat(header, as.publicRaw, cipher)
}

// ---------- Envoi ----------

export interface PushMessage {
  title: string
  body: string
  /** Une notification avec le même tag remplace la précédente sur l'appareil. */
  tag?: string
  /** Page à ouvrir quand on touche la notification. */
  url?: string
}

export type SendResult = { ok: true } | { ok: false; gone: boolean; status: number; error: string }

export async function sendPush(
  target: PushTarget,
  message: PushMessage,
  vapid: Vapid,
  opts: { ttl?: number; urgency?: 'low' | 'normal' | 'high' } = {},
): Promise<SendResult> {
  try {
    const body = await encryptPayload(enc.encode(JSON.stringify(message)), target)
    const res = await fetch(target.endpoint, {
      method: 'POST',
      headers: {
        authorization: await vapidHeader(target.endpoint, vapid),
        'content-encoding': 'aes128gcm',
        'content-type': 'application/octet-stream',
        ttl: String(opts.ttl ?? 86400),
        urgency: opts.urgency ?? 'normal',
      },
      body,
    })
    if (res.ok) return { ok: true }
    const text = (await res.text().catch(() => '')).slice(0, 200)
    // 404 / 410 : l'appareil s'est désabonné (ou l'abonnement a expiré)
    return { ok: false, gone: res.status === 404 || res.status === 410, status: res.status, error: text || res.statusText }
  } catch (e) {
    return { ok: false, gone: false, status: 0, error: e instanceof Error ? e.message : String(e) }
  }
}
