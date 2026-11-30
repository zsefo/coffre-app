import { describe, expect, it } from 'vitest'
import { detectSubscriptions, merchantKey, type SubOverride } from '../worker/subscriptions'

type Row = Parameters<typeof detectSubscriptions>[0][number]
const tx = (booked_at: string, euros: number, merchant: string, category_id: string | null = null): Row => ({
  booked_at,
  amount_cents: Math.round(-euros * 100),
  merchant,
  label: merchant.toUpperCase(),
  category_id,
})

describe('merchantKey', () => {
  it('ignore la casse, les accents, les chiffres et les préfixes bancaires', () => {
    expect(merchantKey(null, 'PRLV SEPA NETFLIX.COM 123456')).toBe('netflix com')
    expect(merchantKey('Électricité EDF', 'x')).toBe('electricite edf')
  })
})

describe('detectSubscriptions', () => {
  const today = '2026-11-30'

  it('repère un abonnement mensuel, sa prochaine date et son coût', () => {
    const rows = [tx('2026-09-02', 11.12, 'Spotify'), tx('2026-10-02', 11.12, 'Spotify'), tx('2026-11-02', 11.12, 'Spotify')]
    const [s] = detectSubscriptions(rows, new Set(), today)
    expect(s).toMatchObject({ name: 'Spotify', cadence: 'monthly', amount_cents: 1112, next_date: '2026-12-02', active: true })
    expect(s.price_change_cents).toBeNull()
  })

  it('signale une hausse de prix', () => {
    const rows = [tx('2026-09-08', 13.49, 'Netflix'), tx('2026-10-08', 13.49, 'Netflix'), tx('2026-11-08', 14.99, 'Netflix')]
    const [s] = detectSubscriptions(rows, new Set(), today)
    expect(s.price_change_cents).toBe(150)
  })

  it('ignore les achats fréquents et irréguliers', () => {
    const rows = [
      tx('2026-11-01', 23.1, 'Lidl'),
      tx('2026-11-04', 41.0, 'Lidl'),
      tx('2026-11-12', 8.5, 'Lidl'),
      tx('2026-11-19', 31.2, 'Lidl'),
    ]
    expect(detectSubscriptions(rows, new Set(), today)).toEqual([])
  })

  it('exige des montants quasi identiques quand il n’y a que deux paiements', () => {
    const rows = [tx('2026-10-10', 20, 'Fnac'), tx('2026-11-10', 35, 'Fnac')]
    expect(detectSubscriptions(rows, new Set(), today)).toEqual([])
  })

  it('ne confond pas deux repas à un mois d’écart avec un abonnement', () => {
    const rows = [tx('2026-10-24', 27.91, 'Burger King', 'restos'), tx('2026-11-23', 27.5, 'Burger King', 'restos')]
    expect(detectSubscriptions(rows, new Set(), today)).toEqual([])
  })

  it('marque comme inactif ce qui n’a plus été prélevé', () => {
    const rows = [tx('2026-07-20', 29.99, 'Basic-Fit'), tx('2026-08-20', 29.99, 'Basic-Fit'), tx('2026-09-20', 29.99, 'Basic-Fit')]
    const [s] = detectSubscriptions(rows, new Set(), today)
    expect(s.active).toBe(false)
  })

  it('repère un abonnement annuel et respecte « ce n’est pas un abonnement »', () => {
    const rows = [tx('2025-03-01', 69.99, 'Amazon Prime'), tx('2026-03-01', 69.99, 'Amazon Prime')]
    expect(detectSubscriptions(rows, new Set(), today)[0]).toMatchObject({ cadence: 'yearly', next_date: '2027-03-01', monthly_cents: 583 })
    expect(detectSubscriptions(rows, new Set(['amazon prime']), today)).toEqual([])
  })

  it('ne compte pas les entrées d’argent', () => {
    const rows = [
      { ...tx('2026-10-05', 0, 'CAF'), amount_cents: 21000 },
      { ...tx('2026-11-05', 0, 'CAF'), amount_cents: 21000 },
    ]
    expect(detectSubscriptions(rows, new Set(), today)).toEqual([])
  })

  it('repère un service connu dès le premier paiement (n8n)', () => {
    const [s] = detectSubscriptions([tx('2026-11-01', 28.8, 'n8n', 'decrocho')], new Set(), today)
    expect(s).toMatchObject({
      name: 'n8n',
      source: 'known',
      cadence: 'monthly',
      next_date: '2026-12-01',
      active: true,
      variable: false,
      monthly_cents: 2880,
      category_id: 'decrocho',
    })
  })

  it('suit un service facturé à l’usage avec un coût moyen par mois', () => {
    const rows = [tx('2026-10-19', 1.11, 'Elevenlabs'), tx('2026-11-06', 5.57, 'Elevenlabs'), tx('2026-11-19', 6.68, 'Elevenlabs')]
    const [s] = detectSubscriptions(rows, new Set(), today)
    expect(s).toMatchObject({ source: 'known', variable: true, amount_cents: 668, active: true, price_change_cents: null })
    // 13,36 € en 42 jours, ramenés à un mois
    expect(s.monthly_cents).toBe(968)
  })

  it('ne prend pas un virement à une personne pour un service', () => {
    const rows = [tx('2026-11-03', 20, 'Virement à : Claude Martin')]
    expect(detectSubscriptions(rows, new Set(), today)).toEqual([])
  })

  it('« je l’ai arrêté » le retire des actifs jusqu’au prochain paiement', () => {
    const rows = [tx('2026-10-12', 18, 'Studyfetch', 'abonnements'), tx('2026-11-12', 18, 'Studyfetch', 'abonnements')]
    const ended = new Map<string, SubOverride>([['studyfetch', { state: 'ended', since: '2026-11-25' }]])
    expect(detectSubscriptions(rows, ended, today)[0]).toMatchObject({ active: false, ended_on: '2026-11-25' })
    const again = [...rows, tx('2026-12-12', 18, 'Studyfetch', 'abonnements')]
    expect(detectSubscriptions(again, ended, '2026-12-13')[0]).toMatchObject({ active: true, ended_on: null })
  })

  it('reconnaît les outils de Decrocho (Twilio, OVH…)', () => {
    const rows = [tx('2026-11-19', 18.07, 'twilio.com', 'decrocho'), tx('2026-10-17', 5.99, 'OVHcloud', 'decrocho')]
    const found = detectSubscriptions(rows, new Set(), today).map((s) => [s.name, s.source])
    expect(found).toHaveLength(2)
    expect(found).toEqual(expect.arrayContaining([['twilio.com', 'known'], ['OVHcloud', 'known']]))
  })

  it('ajoute à la main ce que la détection rate, et masque toujours', () => {
    const rows = [tx('2026-10-19', 18.07, 'Hetzner', 'decrocho')]
    expect(detectSubscriptions(rows, new Set(), today)).toEqual([])
    const forced = new Map<string, SubOverride>([['hetzner', { state: 'forced', since: null }]])
    expect(detectSubscriptions(rows, forced, '2026-11-15')[0]).toMatchObject({ name: 'Hetzner', source: 'manual', active: true })
    const hidden = new Map<string, SubOverride>([['n n', { state: 'hidden', since: null }]])
    expect(detectSubscriptions([tx('2026-11-01', 28.8, 'n8n')], hidden, today)).toEqual([])
  })

  it('considère comme arrêté un mensuel sans prélèvement depuis plus de 38 jours', () => {
    const rows = [tx('2026-09-20', 9.99, 'Deezer'), tx('2026-10-20', 9.99, 'Deezer')]
    expect(detectSubscriptions(rows, new Set(), '2026-11-27')[0].active).toBe(true)
    expect(detectSubscriptions(rows, new Set(), '2026-11-28')[0].active).toBe(false)
  })

  it('sépare l’abonnement des achats ponctuels chez le même service (Twilio)', () => {
    const rows = [
      tx('2026-08-03', 1.15, 'Twilio'),
      tx('2026-08-20', 20, 'Twilio'),
      tx('2026-09-03', 1.15, 'Twilio'),
      tx('2026-10-03', 1.15, 'Twilio'),
      tx('2026-10-11', 20, 'Twilio'),
      tx('2026-11-03', 1.15, 'Twilio'),
      tx('2026-11-21', 50, 'Twilio'),
    ]
    const [s] = detectSubscriptions(rows, new Set(), today)
    expect(s).toMatchObject({ amount_cents: 115, monthly_cents: 115, count: 4, next_date: '2026-12-03', variable: false, active: true })
    expect(s.extras).toEqual({ count: 3, total_cents: 9000 })
    expect(s.history[0]).toEqual({ date: '2026-11-21', amount_cents: 5000, extra: true })
    expect(s.history.filter((h) => !h.extra)).toHaveLength(4)
  })

  it('fait pareil pour un service inconnu : le mensuel d’Uber One au milieu des courses', () => {
    const rows = [
      tx('2026-09-05', 5.99, 'Uber'),
      tx('2026-09-12', 9.07, 'Uber'),
      tx('2026-09-27', 14.2, 'Uber'),
      tx('2026-10-05', 5.99, 'Uber'),
      tx('2026-10-15', 8.4, 'Uber'),
      tx('2026-11-05', 5.99, 'Uber'),
      tx('2026-11-06', 23.5, 'Uber'),
    ]
    const [s] = detectSubscriptions(rows, new Set(), today)
    expect(s).toMatchObject({ amount_cents: 599, count: 3, cadence: 'monthly', source: 'detected' })
    expect(s.extras.count).toBe(4)
  })

  it('garde dans l’abonnement une forte hausse de prix qui suit le rythme', () => {
    const rows = [tx('2026-08-10', 10, 'Gym Club'), tx('2026-09-10', 10, 'Gym Club'), tx('2026-10-10', 10, 'Gym Club'), tx('2026-11-10', 13, 'Gym Club')]
    const [s] = detectSubscriptions(rows, new Set(), today)
    expect(s).toMatchObject({ amount_cents: 1300, count: 4, price_change_cents: 300, active: true })
    expect(s.extras.count).toBe(0)
  })

  it('ne prend pas pour des abonnements les tickets de bus, les retraits ni les vieux paiements', () => {
    const bus = Array.from({ length: 8 }, (_, i) => tx(`2026-${String(9 + Math.floor(i / 4)).padStart(2, '0')}-${String(3 + (i % 4) * 7).padStart(2, '0')}`, 5.5, 'Métropole Mobilité', 'transport'))
    const extra = [tx('2026-09-15', 1.8, 'Métropole Mobilité', 'transport'), tx('2026-10-20', 2.4, 'Métropole Mobilité', 'transport')]
    const cash = [tx('2026-09-14', 20, "Retrait d'espèces à Gab"), tx('2026-10-14', 20, "Retrait d'espèces à Gab"), tx('2026-11-14', 20, "Retrait d'espèces à Gab")]
    const old = [tx('2026-01-10', 7.99, 'Vieux Service'), tx('2026-02-10', 7.99, 'Vieux Service'), tx('2026-03-10', 7.99, 'Vieux Service')]
    expect(detectSubscriptions([...bus, ...extra, ...cash, ...old], new Set(), today)).toEqual([])
  })
})
