import { describe, expect, it } from 'vitest'
import { buildEvolution } from '../worker/evolution'

const categories = [
  { id: 'logement', kind: 'expense', budget_cents: 50000 },
  { id: 'courses', kind: 'expense', budget_cents: 20000 },
  { id: 'autres', kind: 'expense', budget_cents: 0 },
  { id: 'revenus', kind: 'income', budget_cents: 0 },
  { id: 'virements', kind: 'transfer', budget_cents: 0 },
]
const row = (booked_at: string, euros: number, category_id: string | null) => ({
  booked_at,
  amount_cents: Math.round(euros * 100),
  category_id,
  merchant: null,
  label: 'x',
})

// Chaque mois : loyer de 500 € le 1er, 10 € de courses par jour les 20 premiers jours, 800 € de revenus le 5
function month(m: string) {
  return [
    row(`${m}-01`, -500, 'logement'),
    row(`${m}-05`, 800, 'revenus'),
    ...Array.from({ length: 20 }, (_, i) => row(`${m}-${String(i + 1).padStart(2, '0')}`, -10, 'courses')),
  ]
}

describe('évolution', () => {
  const rows = [
    ...month('2026-08'),
    ...month('2026-09'),
    ...month('2026-10'),
    row('2026-10-15', -300, 'virements'),
    row('2026-10-16', 300, 'virements'),
    row('2026-11-01', -500, 'logement'),
    row('2026-11-02', -40, 'courses'),
    row('2026-11-03', -12.5, null),
    row('2026-11-05', 800, 'revenus'),
  ]
  const evo = buildEvolution({ month: '2026-11', today: '2026-11-04', rows, categories })

  it('cumule les dépenses jour par jour, sans les virements internes', () => {
    expect(evo.days).toBe(30)
    expect(evo.elapsed).toBe(4)
    expect(evo.total.daily).toEqual([50000, 54000, 55250, 55250])
    expect(evo.total.previous).toHaveLength(31)
    expect(evo.total.previous[30]).toBe(70000)
    expect(evo.total.budget_cents).toBe(70000)
    // Sans catégorie = « Autres »
    expect(evo.categories.find((k) => k.id === 'autres')!.daily).toEqual([0, 0, 1250, 1250])
  })

  it('donne les 12 derniers mois à partir du premier mois connu, avec les revenus', () => {
    expect(evo.months).toEqual(['2026-08', '2026-09', '2026-10', '2026-11'])
    expect(evo.total.months).toEqual([70000, 70000, 70000, 55250])
    expect(evo.income).toEqual([80000, 80000, 80000, 80000])
    expect(evo.partial).toBe(true)
    expect(evo.categories.find((k) => k.id === 'courses')!.months).toEqual([20000, 20000, 20000, 4000])
  })

  it('estime la fin du mois sans gonfler le loyer du 1er', () => {
    // 552,50 € dépensés + ce qui reste d'habitude après le 4 (16 jours × 10 €)
    expect(evo.total.forecast_cents).toBe(55250 + 16000)
  })

  it("sans historique, attend une semaine avant d'estimer", () => {
    const only = [row('2026-11-01', -100, 'courses'), row('2026-11-06', -40, 'courses')]
    expect(buildEvolution({ month: '2026-11', today: '2026-11-06', rows: only, categories }).total.forecast_cents).toBeNull()
    const later = buildEvolution({ month: '2026-11', today: '2026-11-10', rows: only, categories })
    expect(later.total.forecast_cents).toBe(42000)
    expect(later.total.previous).toEqual([])
    expect(later.months).toEqual(['2026-11'])
  })

  it('un mois passé est complet, sans estimation', () => {
    const oct = buildEvolution({ month: '2026-10', today: '2026-11-04', rows, categories })
    expect(oct.elapsed).toBe(31)
    expect(oct.total.daily).toHaveLength(31)
    expect(oct.partial).toBe(false)
    expect(oct.total.forecast_cents).toBeNull()
  })
})
