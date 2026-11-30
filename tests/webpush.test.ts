import { describe, expect, it } from 'vitest'
import { b64url, encryptPayload, fromB64url, generateVapid, vapidHeader } from '../worker/webpush'

/** Clé privée P-256 à partir de d (32 octets) et de la clé publique non compressée (65 octets). */
async function ecdhPrivate(d: string, pub: string): Promise<CryptoKey> {
  const raw = fromB64url(pub)
  const jwk = { kty: 'EC', crv: 'P-256', d, x: b64url(raw.slice(1, 33)), y: b64url(raw.slice(33, 65)), ext: true }
  return crypto.subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: string | Uint8Array, bytes: number) {
  const key = await crypto.subtle.importKey('raw', new Uint8Array(ikm), 'HKDF', false, ['deriveBits'])
  const i = typeof info === 'string' ? new TextEncoder().encode(info) : info
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(salt), info: new Uint8Array(i) }, key, bytes * 8))
}

/** Déchiffrement côté appareil, écrit à part pour vérifier l'aller-retour. */
async function decrypt(body: Uint8Array, uaPrivate: CryptoKey, uaPublic: Uint8Array, auth: Uint8Array): Promise<string> {
  const salt = body.slice(0, 16)
  const idlen = body[20]
  const asPublic = body.slice(21, 21 + idlen)
  const asKey = await crypto.subtle.importKey('raw', new Uint8Array(asPublic), { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, uaPrivate, 256))
  const info = new Uint8Array([...new TextEncoder().encode('WebPush: info\0'), ...uaPublic, ...asPublic])
  const ikm = await hkdf(auth, ecdh, info, 32)
  const cek = await hkdf(salt, ikm, 'Content-Encoding: aes128gcm\0', 16)
  const nonce = await hkdf(salt, ikm, 'Content-Encoding: nonce\0', 12)
  const aes = await crypto.subtle.importKey('raw', new Uint8Array(cek), 'AES-GCM', false, ['decrypt'])
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(nonce) }, aes, new Uint8Array(body.slice(21 + idlen))))
  expect(plain[plain.length - 1]).toBe(2)
  return new TextDecoder().decode(plain.slice(0, -1))
}

// RFC 8291, annexe A
const RFC = {
  plaintext: 'When I grow up, I want to be a watermelon',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  result:
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
}

describe('chiffrement Web Push (RFC 8291)', () => {
  it('donne exactement le résultat du vecteur de test de la RFC', async () => {
    const body = await encryptPayload(
      new TextEncoder().encode(RFC.plaintext),
      { p256dh: RFC.uaPublic, auth: RFC.auth },
      { privateKey: await ecdhPrivate(RFC.asPrivate, RFC.asPublic), publicRaw: fromB64url(RFC.asPublic) },
      fromB64url(RFC.salt),
    )
    expect(b64url(body)).toBe(RFC.result)
  })

  it("se déchiffre côté appareil avec des clés tirées au hasard", async () => {
    const ua = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair
    const uaPublic = new Uint8Array((await crypto.subtle.exportKey('raw', ua.publicKey)) as ArrayBuffer)
    const auth = crypto.getRandomValues(new Uint8Array(16))
    const msg = JSON.stringify({ title: 'Courses : budget dépassé', body: '135 € sur 120 € prévus' })
    const body = await encryptPayload(new TextEncoder().encode(msg), { p256dh: b64url(uaPublic), auth: b64url(auth) })
    expect(await decrypt(body, ua.privateKey, uaPublic, auth)).toBe(msg)
  })
})

describe('VAPID', () => {
  it('signe un jeton ES256 vérifiable, pour le bon service, valable 1 h', async () => {
    const vapid = await generateVapid('https://coffre.example')
    const now = Date.UTC(2026, 10, 30, 12)
    const header = await vapidHeader('https://web.push.apple.com/QGf8x/abc?x=1', vapid, now)
    const m = /^vapid t=([^,]+), k=(.+)$/.exec(header)
    expect(m).not.toBeNull()
    const [jwt, k] = [m![1], m![2]]
    expect(k).toBe(vapid.public_key)
    expect(fromB64url(k)).toHaveLength(65)
    const [h, p, s] = jwt.split('.')
    expect(JSON.parse(new TextDecoder().decode(fromB64url(h)))).toEqual({ typ: 'JWT', alg: 'ES256' })
    expect(JSON.parse(new TextDecoder().decode(fromB64url(p)))).toEqual({
      aud: 'https://web.push.apple.com',
      exp: now / 1000 + 3600,
      sub: 'https://coffre.example',
    })
    const pub = await crypto.subtle.importKey('raw', new Uint8Array(fromB64url(k)), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, new Uint8Array(fromB64url(s)), new TextEncoder().encode(`${h}.${p}`))
    expect(ok).toBe(true)
  })
})
