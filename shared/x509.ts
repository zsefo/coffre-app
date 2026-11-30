/**
 * Clé et certificat pour Enable Banking, fabriqués dans le navigateur (WebCrypto) :
 * - une paire de clés RSA 2048 ;
 * - un certificat X.509 auto-signé, à déposer chez Enable Banking (il ne contient que la clé publique).
 * La clé privée part ensuite vers le Worker, qui s'en sert pour signer ses requêtes.
 */

const ALG = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } as const

// ---------- DER minimal ----------

function len(n: number): number[] {
  if (n < 0x80) return [n]
  const bytes: number[] = []
  while (n > 0) {
    bytes.unshift(n & 0xff)
    n >>= 8
  }
  return [0x80 | bytes.length, ...bytes]
}
const tlv = (tag: number, body: number[] | Uint8Array) => [tag, ...len(body.length), ...body]
const seq = (...items: number[][]) => tlv(0x30, items.flat())
const set = (...items: number[][]) => tlv(0x31, items.flat())
const NULL = [0x05, 0x00]

function int(bytes: number[]): number[] {
  const b = [...bytes]
  while (b.length > 1 && b[0] === 0 && b[1] < 0x80) b.shift()
  if (b[0] >= 0x80) b.unshift(0)
  return tlv(0x02, b)
}

function oid(dotted: string): number[] {
  const [a, b, ...rest] = dotted.split('.').map(Number)
  const body = [40 * a + b]
  for (const n of rest) {
    const chunk = [n & 0x7f]
    let v = Math.floor(n / 128)
    while (v > 0) {
      chunk.unshift((v & 0x7f) | 0x80)
      v = Math.floor(v / 128)
    }
    body.push(...chunk)
  }
  return tlv(0x06, body)
}

const utf8 = (s: string) => tlv(0x0c, [...new TextEncoder().encode(s)])
function utcTime(d: Date): number[] {
  const p = (n: number) => String(n).padStart(2, '0')
  const s = `${p(d.getUTCFullYear() % 100)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`
  return tlv(0x17, [...new TextEncoder().encode(s)])
}

const SHA256_RSA = '1.2.840.113549.1.1.11'
const RSA = '1.2.840.113549.1.1.1'
const CN = '2.5.4.3'

// ---------- base64 / PEM ----------

export function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

export function fromBase64(b64: string): Uint8Array {
  const s = atob(b64.replace(/[^A-Za-z0-9+/=]/g, ''))
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

export function toPem(label: string, der: Uint8Array): string {
  const b64 = toBase64(der).replace(/(.{64})/g, '$1\n').trim()
  return `-----BEGIN ${label}-----\n${b64}\n-----END ${label}-----\n`
}

/**
 * Clé privée au format PKCS#8 (DER), à partir d'un fichier PEM (« PRIVATE KEY » ou « RSA PRIVATE KEY »)
 * ou de base64 brut. Les retours à la ligne perdus en copiant-collant ne gênent pas.
 */
export function privateKeyDer(text: string): Uint8Array {
  const pkcs1 = /BEGIN RSA PRIVATE KEY/.test(text)
  const der = fromBase64(text.replace(/-----(BEGIN|END)[^-]+-----/g, ''))
  if (!pkcs1) return der
  // PKCS#1 → PKCS#8 : on l'enveloppe avec l'identifiant de l'algorithme RSA
  return new Uint8Array(seq(int([0]), seq(oid(RSA), NULL), tlv(0x04, der)))
}

export async function importPrivateKey(der: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('pkcs8', new Uint8Array(der), ALG, false, ['sign'])
}

// ---------- Génération ----------

export interface GeneratedKey {
  /** Clé privée PKCS#8 en base64 (pour le Worker). */
  private_key: string
  /** Certificat auto-signé, au format PEM (pour Enable Banking). */
  certificate: string
}

export async function generateKeyAndCertificate(name = 'Coffre', now = new Date()): Promise<GeneratedKey> {
  const pair = (await crypto.subtle.generateKey(
    { ...ALG, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair
  const spki = new Uint8Array((await crypto.subtle.exportKey('spki', pair.publicKey)) as ArrayBuffer)
  const pkcs8 = new Uint8Array((await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer)
  const certificate = await selfSignedCertificate(pair.privateKey, spki, name, now)
  return { private_key: toBase64(pkcs8), certificate: toPem('CERTIFICATE', certificate) }
}

/** Certificat X.509 v3 auto-signé (SHA-256 + RSA), valable 10 ans. */
export async function selfSignedCertificate(
  privateKey: CryptoKey,
  spki: Uint8Array,
  name: string,
  now = new Date(),
): Promise<Uint8Array> {
  const serial = [...crypto.getRandomValues(new Uint8Array(16))]
  serial[0] &= 0x7f
  serial[0] |= 0x01
  const dn = seq(set(seq(oid(CN), utf8(name))))
  const notBefore = new Date(now.getTime() - 60_000)
  const notAfter = new Date(Date.UTC(now.getUTCFullYear() + 10, now.getUTCMonth(), now.getUTCDate()))
  const algo = seq(oid(SHA256_RSA), NULL)
  const tbs = seq(
    tlv(0xa0, int([2])),
    int(serial),
    algo,
    dn,
    seq(utcTime(notBefore), utcTime(notAfter)),
    dn,
    [...spki],
  )
  const signature = new Uint8Array(await crypto.subtle.sign(ALG, privateKey, new Uint8Array(tbs)))
  return new Uint8Array(seq(tbs, algo, tlv(0x03, [0, ...signature])))
}
