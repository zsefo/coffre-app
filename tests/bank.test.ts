import { execFileSync } from 'node:child_process'
import { createPublicKey, createVerify, generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { generateKeyAndCertificate, importPrivateKey, privateKeyDer } from '../shared/x509'
import { isOwnName, ownNames, planMerge } from '../worker/bank'
import { EbError, EnableBanking, makeJwt, mapTransactions, pickBalance, type EbTransaction } from '../worker/enablebanking'

const hasOpenssl = (() => {
  try {
    execFileSync('openssl', ['version'])
    return true
  } catch {
    return false
  }
})()

const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString())

describe('clé et certificat', () => {
  it.skipIf(!hasOpenssl)('fabrique un certificat auto-signé valide, avec la bonne clé publique', async () => {
    const k = await generateKeyAndCertificate('Coffre')
    const dir = mkdtempSync(join(tmpdir(), 'coffre-'))
    writeFileSync(join(dir, 'c.pem'), k.certificate)
    expect(execFileSync('openssl', ['verify', '-CAfile', join(dir, 'c.pem'), join(dir, 'c.pem')]).toString()).toMatch(/OK/)
    const text = execFileSync('openssl', ['x509', '-in', join(dir, 'c.pem'), '-noout', '-subject', '-text']).toString()
    expect(text).toMatch(/CN ?= ?Coffre/)
    expect(text).toMatch(/sha256WithRSAEncryption/)
    // La clé privée gardée correspond bien au certificat
    const pub = createPublicKey(k.certificate)
    const key = await importPrivateKey(privateKeyDer(k.private_key))
    const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode('test')))
    expect(createVerify('sha256').update('test').verify(pub, sig)).toBe(true)
  })

  it('accepte une clé PKCS#1 ou PKCS#8, même sans retours à la ligne', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    for (const type of ['pkcs1', 'pkcs8'] as const) {
      const pem = privateKey.export({ type, format: 'pem' }).toString().replace(/\n/g, ' ')
      const key = await importPrivateKey(privateKeyDer(pem))
      const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode('x')))
      expect(createVerify('sha256').update('x').verify(publicKey, sig)).toBe(true)
    }
  })

  it('signe des jetons JWT au format attendu par Enable Banking', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const key = await importPrivateKey(privateKeyDer(privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()))
    const jwt = await makeJwt('app-123', key, Date.UTC(2026, 10, 30, 12))
    const [h, p, s] = jwt.split('.')
    expect(decode(h)).toEqual({ typ: 'JWT', alg: 'RS256', kid: 'app-123' })
    expect(decode(p)).toEqual({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat: 1796040000, exp: 1796043600 })
    expect(createVerify('sha256').update(`${h}.${p}`).verify(publicKey, Buffer.from(s, 'base64url'))).toBe(true)
  })
})

const TX: EbTransaction[] = [
  {
    entry_reference: 'A1',
    transaction_amount: { amount: '21.90', currency: 'EUR' },
    credit_debit_indicator: 'DBIT',
    status: 'BOOK',
    booking_date: '2026-11-24',
    creditor: { name: 'Uber Eats' },
    remittance_information: ['Uber Eats'],
    merchant_category_code: '5812',
  },
  {
    entry_reference: 'A2',
    transaction_amount: { amount: '50.00', currency: 'EUR' },
    credit_debit_indicator: 'CRDT',
    status: 'BOOK',
    booking_date: '2026-11-23',
    debtor: { name: 'JEAN DUPONT' },
    debtor_account: { iban: 'FR7600000000000000000000000' },
    remittance_information: ['Virement de : JEAN DUPONT'],
  },
  {
    transaction_amount: { amount: '4.00', currency: 'EUR' },
    credit_debit_indicator: 'DBIT',
    status: 'PDNG',
    transaction_date: '2026-11-29',
    remittance_information: ['Chamas Tacos'],
  },
  {
    transaction_amount: { amount: '4.00', currency: 'EUR' },
    credit_debit_indicator: 'DBIT',
    status: 'PDNG',
    transaction_date: '2026-11-29',
    remittance_information: ['Chamas Tacos'],
  },
  { transaction_amount: { amount: '10.00', currency: 'USD' }, credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: '2026-11-20' },
  { transaction_amount: { amount: '9.00', currency: 'EUR' }, credit_debit_indicator: 'DBIT', status: 'RJCT', booking_date: '2026-11-20' },
  {
    transaction_amount: { amount: '20.00', currency: 'EUR' },
    credit_debit_indicator: 'DBIT',
    status: 'BOOK',
    booking_date: '2026-11-18',
    remittance_information: ['Cash withdrawal at Aix'],
  },
]

describe('mapTransactions', () => {
  it('convertit les opérations Enable Banking en opérations de l’app', async () => {
    const rows = await mapTransactions('acc-1', TX)
    expect(rows.map((r) => [r.booked_at, r.amount_cents, r.label, r.status, r.type])).toEqual([
      ['2026-11-24', -2190, 'Uber Eats', 'booked', 'CARD_PAYMENT'],
      ['2026-11-23', 5000, 'Virement de : JEAN DUPONT', 'booked', 'TRANSFER'],
      ['2026-11-29', -400, 'Chamas Tacos', 'pending', 'CARD_PAYMENT'],
      ['2026-11-29', -400, 'Chamas Tacos', 'pending', 'CARD_PAYMENT'],
      ['2026-11-18', -2000, 'Cash withdrawal at Aix', 'booked', 'ATM'],
    ])
    expect(rows[1].merchant).toBe('JEAN DUPONT')
    expect(rows[0].external_id).toMatch(/^eb-[0-9a-f]{24}$/)
    expect(rows[2].external_id).toMatch(/^ebp-/)
    // Deux achats identiques en attente gardent chacun leur identifiant, stable d'une synchro à l'autre
    expect(rows[2].external_id).not.toBe(rows[3].external_id)
    const again = await mapTransactions('acc-1', TX)
    expect(again.map((r) => r.external_id)).toEqual(rows.map((r) => r.external_id))
  })

  it('choisit le solde disponible', () => {
    expect(
      pickBalance([
        { balance_type: 'CLBD', balance_amount: { amount: '120.00', currency: 'EUR' } },
        { balance_type: 'ITAV', balance_amount: { amount: '98.50', currency: 'EUR' } },
      ]),
    ).toBe(9850)
    expect(pickBalance([])).toBeNull()
  })
})

describe('planMerge', () => {
  const row = (over: Partial<Parameters<typeof planMerge>[0]['incoming'][0]>) => ({
    external_id: 'eb-x',
    booked_at: '2026-11-24',
    amount_cents: -2190,
    currency: 'EUR',
    label: 'Uber Eats',
    merchant: 'Uber Eats',
    type: 'CARD_PAYMENT',
    status: 'booked' as const,
    raw: {},
    ...over,
  })
  const ex = (over: Record<string, unknown>) => ({
    id: 'x',
    external_id: null,
    booked_at: '2026-11-24',
    amount_cents: -2190,
    label: 'Uber Eats',
    category_id: 'restos',
    category_source: 'auto',
    status: 'booked',
    ...over,
  })

  it('relie une opération déjà importée en CSV au lieu de la doubler', () => {
    const plan = planMerge({
      incoming: [row({ external_id: 'eb-1', booked_at: '2026-11-25' })],
      existing: [
        ex({ id: 'rcsv-a', external_id: 'rcsv-a', booked_at: '2026-11-21', label: 'Uber Eats' }),
        ex({ id: 'rcsv-b', external_id: 'rcsv-b', booked_at: '2026-11-24', label: 'UBER EATS' }),
        ex({ id: 'rcsv-c', external_id: 'rcsv-c', booked_at: '2026-11-25', amount_cents: -2000 }),
      ],
      since: '2026-11-01',
      rules: new Map(),
    })
    expect(plan.link).toEqual([{ id: 'rcsv-b', external_id: 'eb-1', status: 'booked' }])
    expect(plan.insert).toEqual([])
  })

  it('ne touche pas à ce qui est déjà là, et met à jour le statut', () => {
    const plan = planMerge({
      incoming: [row({ external_id: 'eb-1' })],
      existing: [ex({ id: 'eb-1', external_id: 'eb-1', status: 'pending' })],
      since: '2026-11-01',
      rules: new Map(),
    })
    expect(plan.insert).toEqual([])
    expect(plan.status).toEqual([{ id: 'eb-1', status: 'booked' }])
  })

  it('retire les opérations en attente disparues et garde la catégorie choisie à la main', () => {
    const plan = planMerge({
      incoming: [row({ external_id: 'eb-2', label: 'Chamas Tacos', merchant: null, amount_cents: -400, booked_at: '2026-11-30' })],
      existing: [
        ex({ id: 'ebp-1', external_id: 'ebp-1', label: 'Chamas Tacos', amount_cents: -400, booked_at: '2026-11-29', status: 'pending', category_id: 'restos', category_source: 'manual' }),
        ex({ id: 'ebp-old', external_id: 'ebp-old', booked_at: '2026-10-01', status: 'pending' }),
      ],
      since: '2026-11-20',
      rules: new Map(),
    })
    expect(plan.remove).toEqual(['ebp-1'])
    expect(plan.insert).toHaveLength(1)
    expect(plan.insert[0]).toMatchObject({ external_id: 'eb-2', category_id: 'restos', category_source: 'manual' })
  })

  it('classe les nouvelles opérations : règles de Rem d’abord, sinon classement automatique', () => {
    const plan = planMerge({
      incoming: [
        row({ external_id: 'eb-3', label: 'Lidl', merchant: 'LIDL' }),
        row({ external_id: 'eb-4', label: 'Boulangerie Ange', merchant: null }),
        row({ external_id: 'eb-5', label: 'Virement de : JEAN DUPONT', merchant: 'JEAN DUPONT', amount_cents: 5000, type: 'TRANSFER' }),
      ],
      existing: [],
      since: '2026-11-01',
      rules: new Map([['boulangerie ange', 'restos']]),
    })
    expect(plan.insert.map((r) => [r.external_id, r.category_id, r.category_source])).toEqual([
      ['eb-3', 'courses', 'auto'],
      ['eb-4', 'restos', 'rule'],
      ['eb-5', 'revenus', 'auto'],
    ])
  })

  it('range un virement vers soi-même dans « Virements internes », dans les deux sens', () => {
    const own = [['moisenier', 'remi']]
    const plan = planMerge({
      incoming: [
        row({ external_id: 'eb-out', label: 'Remi Moisenier', merchant: 'Remi Moisenier', amount_cents: -10242, type: 'TRANSFER' }),
        row({ external_id: 'eb-in', label: 'REMI MOISENIER', merchant: 'REMI MOISENIER', amount_cents: 10242, type: 'TRANSFER' }),
        row({ external_id: 'eb-papa', label: 'Paie', merchant: 'Sylvain MOISENIER', amount_cents: 10000, type: 'TRANSFER' }),
      ],
      existing: [],
      since: '2026-11-20',
      rules: new Map(),
      own,
    })
    expect(plan.insert.map((r) => [r.external_id, r.category_id])).toEqual([
      ['eb-out', 'virements'],
      ['eb-in', 'virements'],
      ['eb-papa', 'revenus'],
    ])
  })

  it('reclasse une opération déjà enregistrée, sans toucher aux choix faits à la main ou par règle', () => {
    const own = [['moisenier', 'remi']]
    const plan = planMerge({
      incoming: [],
      existing: [
        ex({ id: 'a', external_id: 'eb-a', label: 'Remi Moisenier', merchant: 'Remi Moisenier', category_id: null }),
        ex({ id: 'b', external_id: 'eb-b', label: 'To REMI MOISENIER', merchant: null, category_id: null }),
        ex({ id: 'c', external_id: 'eb-c', label: 'Remi Moisenier', category_id: 'autres', category_source: 'manual' }),
        ex({ id: 'd', external_id: 'eb-d', label: 'Remi Moisenier', category_id: 'shopping', category_source: 'rule' }),
        ex({ id: 'e', external_id: 'eb-e', label: 'Remi Moisenier', category_id: 'virements' }),
        ex({ id: 'f', external_id: 'eb-f', label: 'Machou', merchant: 'Machou', category_id: null }),
      ],
      since: '2026-11-20',
      rules: new Map(),
      own,
    })
    expect(plan.internal).toEqual(['a', 'b'])
  })

  it('une règle choisie par Rem passe avant', () => {
    const plan = planMerge({
      incoming: [row({ external_id: 'eb-1', label: 'Remi Moisenier', merchant: 'Remi Moisenier', amount_cents: -5000 })],
      existing: [],
      since: '2026-11-20',
      rules: new Map([['remi moisenier', 'autres']]),
      own: [['moisenier', 'remi']],
    })
    expect(plan.insert[0]).toMatchObject({ category_id: 'autres', category_source: 'rule' })
  })
})

describe('EnableBanking', () => {
  it('suit les pages (continuation_key) et envoie un jeton signé', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const key = await importPrivateKey(privateKeyDer(privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()))
    const calls: { url: string; auth: string; psu?: string }[] = []
    const pages = [
      { transactions: [TX[0]], continuation_key: 'k2' },
      { transactions: [], continuation_key: 'k3' },
      { transactions: [TX[1]], continuation_key: null },
    ]
    const fake = (async (url: string, init: RequestInit) => {
      const h = init.headers as Record<string, string>
      calls.push({ url, auth: h.authorization, psu: h['Psu-Ip-Address'] })
      return new Response(JSON.stringify(pages[calls.length - 1]), { status: 200 })
    }) as unknown as typeof fetch
    const eb = new EnableBanking('app-1', key, fake)
    const txs = await eb.transactions('acc 1', { dateFrom: '2026-09-01', strategy: 'longest', psu: { 'Psu-Ip-Address': '1.2.3.4' } })
    expect(txs).toHaveLength(2)
    expect(calls.map((c) => c.url)).toEqual([
      'https://api.enablebanking.com/accounts/acc%201/transactions?date_from=2026-09-01&strategy=longest',
      'https://api.enablebanking.com/accounts/acc%201/transactions?date_from=2026-09-01&strategy=longest&continuation_key=k2',
      'https://api.enablebanking.com/accounts/acc%201/transactions?date_from=2026-09-01&strategy=longest&continuation_key=k3',
    ])
    expect(calls[0].auth).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/)
    expect(calls[0].psu).toBe('1.2.3.4')
  })

  it('remonte les erreurs avec leur code', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const key = await importPrivateKey(privateKeyDer(privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()))
    const fake = (async () =>
      new Response(JSON.stringify({ error: 'ASPSP_RATE_LIMIT_EXCEEDED', message: 'Too many requests' }), { status: 429 })) as unknown as typeof fetch
    const err = await new EnableBanking('app-1', key, fake).balances('a').catch((e) => e)
    expect(err).toBeInstanceOf(EbError)
    expect(err).toMatchObject({ status: 429, code: 'ASPSP_RATE_LIMIT_EXCEEDED', message: 'Too many requests' })
  })

  it('appelle le fetch global sans le rattacher au client (sinon « Illegal invocation » dans un Worker)', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const key = await importPrivateKey(privateKeyDer(privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()))
    const original = globalThis.fetch
    let self: unknown = 'pas appelé'
    globalThis.fetch = function (this: unknown) {
      self = this
      return Promise.resolve(new Response('{"aspsps":[]}'))
    } as typeof fetch
    try {
      await new EnableBanking('app-1', key).aspsps('FR')
    } finally {
      globalThis.fetch = original
    }
    expect(self === undefined || self === globalThis).toBe(true)
  })
})

describe('nom du titulaire', () => {
  const op = (amount_cents: number, creditor: string | null, debtor: string | null, label = 'x') => ({
    external_id: `eb-${Math.random()}`,
    booked_at: '2026-12-01',
    amount_cents,
    currency: 'EUR',
    label,
    merchant: amount_cents > 0 ? debtor : creditor,
    type: 'TRANSFER',
    status: 'booked' as const,
    raw: { creditor, debtor },
  })

  it('vient du compte, ou du côté du titulaire sur des opérations avec plusieurs interlocuteurs', () => {
    expect(ownNames(['Rémi Moisenier'], [])).toEqual([['moisenier', 'remi']])
    const rows = [
      op(-990, 'Intermarché', 'REMI MOISENIER'),
      op(10000, 'REMI MOISENIER', 'Sylvain MOISENIER'),
      // Un commerçant mal rangé côté payeur, face à lui seul : jamais pris pour le titulaire
      op(-590, 'Machou', 'Machou'),
      op(-1590, 'Uber Eats', 'Boutique X'),
    ]
    expect(ownNames([null], rows)).toEqual([['moisenier', 'remi']])
  })

  it('reconnaît le nom dans n’importe quel ordre, avec ou sans accents, mais pas un proche', () => {
    const own = [['moisenier', 'remi']]
    expect(isOwnName('Remi Moisenier', own)).toBe(true)
    expect(isOwnName('MOISENIER RÉMI', own)).toBe(true)
    expect(isOwnName('To Remi Moisenier', own)).toBe(true)
    expect(isOwnName('Remi Paul Moisenier', own)).toBe(true)
    expect(isOwnName('Sylvain MOISENIER', own)).toBe(false)
    expect(isOwnName('Remi', own)).toBe(false)
    expect(isOwnName('Remi Moisenier', [])).toBe(false)
  })
})
