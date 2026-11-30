import { describe, expect, it } from 'vitest'
import { detectSubscriptions, merchantKey } from '../worker/subscriptions'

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
    const rows = [tx('2026-06-15', 29.99, 'Basic-Fit'), tx('2026-07-15', 29.99, 'Basic-Fit'), tx('2026-08-15', 29.99, 'Basic-Fit')]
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
})
