import { describe, expect, it } from 'vitest'
import { buildInsights, groupOf, type InsightRow } from '../worker/insights'

const tx = (booked_at: string, euros: number, merchant: string, category_id: string | null): InsightRow => ({
  booked_at,
  amount_cents: Math.round(-euros * 100),
  merchant,
  label: merchant.toUpperCase(),
  category_id,
})

const tipIds = (i: { tips: { id: string }[] }) => i.tips.map((t) => t.id)

describe('groupOf', () => {
  it('range chaque commerçant dans le bon poste', () => {
    expect(groupOf('restos', 'uber eats')?.id).toBe('livraison')
    expect(groupOf('restos', "mcdonald's")?.id).toBe('fastfood')
    expect(groupOf('restos', 'starbucks')?.id).toBe('cafes')
    expect(groupOf('restos', 'le petit bistrot')?.id).toBe('restaurants')
    expect(groupOf('courses', 'carrefour city')?.id).toBe('superettes')
    expect(groupOf('courses', 'carrefour market')?.id).toBe('supermarches')
    expect(groupOf('courses', 'lidl')?.id).toBe('discount')
    expect(groupOf('transport', 'uber')?.id).toBe('vtc')
    expect(groupOf('transport', 'navigo')?.id).toBe('commun')
    expect(groupOf('shopping', 'amazon')).toBeNull()
  })
})

describe('buildInsights', () => {
  const restos = [
    tx('2026-11-02', 24, 'Uber Eats', 'restos'),
    tx('2026-11-06', 26, 'Uber Eats', 'restos'),
    tx('2026-11-12', 22, 'Uber Eats', 'restos'),
    tx('2026-11-19', 28, 'Uber Eats', 'restos'),
    tx('2026-11-08', 11, "McDonald's", 'restos'),
    tx('2026-11-15', 39, 'Le Petit Bistrot', 'restos'),
  ]
  const courses = [
    tx('2026-11-03', 45, 'Lidl', 'courses'),
    tx('2026-11-10', 18, 'Monoprix', 'courses'),
    tx('2026-11-17', 52, 'Lidl', 'courses'),
  ]

  it('donne la part de chaque poste et de chaque commerçant', () => {
    const i = buildInsights({ categoryId: 'restos', month: '2026-11', today: '2026-12-02', budgetCents: 0, rows: [...restos, ...courses] })
    expect(i.spent_cents).toBe(15000)
    expect(i.groups.map((g) => [g.key, g.count])).toEqual([
      ['livraison', 4],
      ['restaurants', 1],
      ['fastfood', 1],
    ])
    expect(i.groups[0].share).toBeCloseTo(100 / 150)
    expect(i.merchants[0]).toMatchObject({ name: 'Uber Eats', count: 4, group: 'livraison' })
  })

  it('compare courses et livraison dans ce qui sert à manger', () => {
    const i = buildInsights({ categoryId: 'courses', month: '2026-11', today: '2026-12-02', budgetCents: 0, rows: [...restos, ...courses] })
    expect(i.food?.total_cents).toBe(26500)
    expect(i.food?.parts.map((p) => p.key)).toEqual(['courses', 'livraison', 'restaurants', 'fastfood'])
    expect(i.food?.parts[0].share).toBeCloseTo(115 / 265)
  })

  it("chiffre l'économie si une commande sur deux devient un repas maison", () => {
    const i = buildInsights({ categoryId: 'restos', month: '2026-11', today: '2026-12-02', budgetCents: 0, rows: restos })
    const tip = i.tips.find((t) => t.id === 'livraison')!
    expect(tip.title).toBe('4 commandes Uber Eats')
    // 2 commandes × (25 € − 5 €)
    expect(tip.saving_cents).toBe(4000)
    expect(tip.tone).toBe('warn')
  })

  it('prévient quand le rythme du mois dépasse le budget', () => {
    const i = buildInsights({ categoryId: 'restos', month: '2026-11', today: '2026-11-20', budgetCents: 20000, rows: restos })
    expect(i.projection_cents).toBe(22500)
    expect(i.tips[0]).toMatchObject({ id: 'budget', tone: 'warn' })
    expect(i.tips[0].title).toContain('225')
    // 50 € restants sur 11 jours
    expect(i.tips[0].text).toContain('4,54')
  })

  it('pas de projection en début de mois ni pour les charges fixes', () => {
    const early = buildInsights({ categoryId: 'restos', month: '2026-11', today: '2026-11-04', budgetCents: 12000, rows: restos })
    expect(early.projection_cents).toBeNull()
    const navigo = [tx('2026-11-01', 86.4, 'Navigo', 'transport')]
    const fixed = buildInsights({ categoryId: 'transport', month: '2026-11', today: '2026-11-20', budgetCents: 9000, rows: navigo })
    expect(fixed.projection_cents).toBeNull()
  })

  it("compare à la moyenne des mois précédents et conseille un budget", () => {
    const rows = [
      tx('2026-08-10', 100, 'Le Petit Bistrot', 'restos'),
      tx('2026-09-10', 120, 'Le Petit Bistrot', 'restos'),
      tx('2026-10-10', 110, 'Le Petit Bistrot', 'restos'),
      ...restos,
    ]
    const i = buildInsights({ categoryId: 'restos', month: '2026-11', today: '2026-12-02', budgetCents: 0, rows })
    expect(i.average_cents).toBe(11000)
    expect(i.history.map((h) => h.spent_cents)).toEqual([10000, 12000, 11000, 15000])
    expect(tipIds(i)).toContain('habitude')
    // Restos : moyenne − 10 %, arrondie à 10 €
    expect(i.recommended?.budget_cents).toBe(10000)
    expect(i.recommended?.reason).toContain('moyenne sur 3 mois')
  })

  it("ne compte pas comme 0 € les mois d'avant le début des données", () => {
    const rows = [tx('2026-10-10', 80, 'Lidl', 'courses'), ...courses]
    const i = buildInsights({ categoryId: 'courses', month: '2026-11', today: '2026-12-02', budgetCents: 0, rows })
    expect(i.average_cents).toBe(8000)
    expect(i.history.map((h) => h.month)).toEqual(['2026-10', '2026-11'])
    expect(i.recommended?.budget_cents).toBe(8000)
    expect(i.recommended?.reason).toContain('Le mois précédent')
  })

  it('repère les supérettes et propose le discount pour la grosse course', () => {
    const rows = [
      tx('2026-11-03', 30, 'Monoprix', 'courses'),
      tx('2026-11-08', 25, 'Franprix', 'courses'),
      tx('2026-11-12', 40, 'Lidl', 'courses'),
    ]
    const i = buildInsights({ categoryId: 'courses', month: '2026-11', today: '2026-12-02', budgetCents: 0, rows })
    const tip = i.tips.find((t) => t.id === 'superettes')!
    expect(tip.title).toContain('58 %')
    expect(tip.text).toContain('Monoprix et Franprix sont')
    expect(tip.text).toContain('chez Lidl')
  })

  it('les opérations sans catégorie comptent dans « Autres »', () => {
    const rows = [tx('2026-11-03', 12, 'Paiement divers', null)]
    const i = buildInsights({ categoryId: 'autres', month: '2026-11', today: '2026-12-02', budgetCents: 0, rows })
    expect(i.spent_cents).toBe(1200)
    expect(i.groups).toEqual([])
  })

  it('prend le budget conseillé dans le plan, et parle de la part des revenus', () => {
    const i = buildInsights({
      categoryId: 'restos',
      month: '2026-11',
      today: '2026-12-02',
      budgetCents: 12000,
      rows: restos,
      plan: { id: 'restos', kind: 'envies', typical_cents: 15000, budget_cents: 10500, current_budget_cents: 12000, income_cents: 51600 },
    })
    expect(i.recommended?.budget_cents).toBe(10500)
    expect(i.recommended?.reason).toMatch(/revenus/)
    const tip = i.tips.find((t) => t.id === 'revenus')
    expect(tip?.title).toMatch(/^29\s%/)
    expect(tip?.tone).toBe('warn')
  })
})
