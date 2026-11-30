import { describe, expect, it } from 'vitest'
import type { MoneyRow } from '../worker/income'
import { buildPlan } from '../worker/plan'

const CATS = [
  { id: 'courses', name: 'Courses', budget_cents: 0 },
  { id: 'restos', name: 'Restos', budget_cents: 0 },
  { id: 'abonnements', name: 'Abonnements', budget_cents: 0 },
  { id: 'shopping', name: 'Shopping', budget_cents: 0 },
  { id: 'autres', name: 'Autres', budget_cents: 0 },
]
const INCOME = new Set(['revenus'])
const MONTHS = ['2026-08', '2026-09', '2026-10']

/** Trois mois identiques : revenus, courses, restos, un abonnement, un peu de shopping. */
function rows(opts: { income: number; courses: number; restos: number; shopping: number }): MoneyRow[] {
  const out: MoneyRow[] = []
  const add = (m: string, d: number, euros: number, label: string, category_id: string) =>
    out.push({ booked_at: `${m}-${String(d).padStart(2, '0')}`, amount_cents: Math.round(euros * 100), merchant: null, label, category_id })
  for (const m of MONTHS) {
    add(m, 5, opts.income, 'CAF', 'revenus')
    for (let i = 0; i < 4; i++) add(m, 6 + i, -opts.courses / 4, 'Lidl', 'courses')
    for (let i = 0; i < 4; i++) add(m, 12 + i, -opts.restos / 4, 'Uber Eats', 'restos')
    add(m, 20, -25, 'SFR', 'abonnements')
    for (let i = 0; i < 3; i++) add(m, 21 + i, -opts.shopping / 3, 'Temu', 'shopping')
  }
  return out
}

describe('buildPlan', () => {
  it("garde l'habitude quand elle tient dans les revenus", () => {
    const p = buildPlan({ rows: rows({ income: 500, courses: 120, restos: 80, shopping: 30 }), categories: CATS, incomeCats: INCOME, month: '2026-11', plannedCents: null })
    expect(p.income_cents).toBe(50000)
    expect(p.income_source).toBe('detected')
    expect(p.months).toEqual(['2026-10', '2026-09', '2026-08'])
    const b = Object.fromEntries(p.categories.map((c) => [c.id, c.budget_cents]))
    expect(b).toMatchObject({ courses: 12000, restos: 8000, abonnements: 2500, shopping: 3000 })
    expect(p.savings_cents).toBe(50000 - p.plan_total_cents)
    expect(p.notes.some((n) => n.includes('mettre de côté'))).toBe(true)
  })

  it('réduit les envies pour tenir dans les revenus, sans toucher aux dépenses fixes', () => {
    const p = buildPlan({ rows: rows({ income: 300, courses: 120, restos: 100, shopping: 60 }), categories: CATS, incomeCats: INCOME, month: '2026-11', plannedCents: 28000 })
    const b = Object.fromEntries(p.categories.map((c) => [c.id, c.budget_cents]))
    expect(b.abonnements).toBe(2500)
    expect(b.courses).toBe(12000)
    expect(b.restos).toBeLessThan(10000)
    expect(b.shopping).toBeLessThan(6000)
    expect(p.plan_total_cents).toBeLessThanOrEqual(28000)
    expect(p.plan_total_cents).toBeGreaterThan(27000)
    expect(p.notes.some((n) => n.includes('le plan réduit surtout restos et shopping'))).toBe(true)
  })

  it('jamais sous la moitié de l’habitude : il dit plutôt ce qui manque', () => {
    const p = buildPlan({ rows: rows({ income: 200, courses: 120, restos: 100, shopping: 60 }), categories: CATS, incomeCats: INCOME, month: '2026-11', plannedCents: null })
    const b = Object.fromEntries(p.categories.map((c) => [c.id, c.budget_cents]))
    expect(b.abonnements).toBe(2500)
    expect(b.courses).toBeGreaterThanOrEqual(10500)
    expect(b.restos).toBeGreaterThanOrEqual(5000)
    expect(b.restos).toBeLessThan(10000)
    expect(b.shopping).toBeGreaterThanOrEqual(3000)
    // Même au minimum, ça ne rentre pas : le plan le dit au lieu de mettre les envies à 0
    expect(p.savings_cents).toBeLessThan(0)
    expect(p.notes.some((n) => n.includes('il manque'))).toBe(true)
  })

  it('prend les revenus réglés à la main et signale un écart avec ce que voit l’app', () => {
    const p = buildPlan({ rows: rows({ income: 300, courses: 120, restos: 100, shopping: 60 }), categories: CATS, incomeCats: INCOME, month: '2026-11', plannedCents: 40000 })
    expect(p.income_source).toBe('planned')
    expect(p.plan_total_cents).toBe(30500)
    expect(p.savings_cents).toBe(9500)
    expect(p.notes.some((n) => /L'app voit plutôt 300\s€/.test(n))).toBe(true)
  })

  it('respecte les budgets choisis et met à part les achats ponctuels', () => {
    const r = rows({ income: 500, courses: 120, restos: 80, shopping: 30 })
    r.push({ booked_at: '2026-09-15', amount_cents: -22800, merchant: 'IKEA', label: 'IKEA', category_id: 'shopping' })
    const cats = CATS.map((c) => (c.id === 'restos' ? { ...c, budget_cents: 6000 } : c.id === 'abonnements' ? { ...c, budget_cents: 1000 } : c))
    const p = buildPlan({ rows: r, categories: cats, incomeCats: INCOME, month: '2026-11', plannedCents: null })
    const b = Object.fromEntries(p.categories.map((c) => [c.id, c.budget_cents]))
    expect(p.one_offs.map((o) => o.label)).toEqual(['IKEA'])
    expect(b.shopping).toBe(3000)
    // Envie : le choix est gardé ; dépense fixe : au moins ce qu'elle coûte vraiment
    expect(b.restos).toBe(6000)
    expect(b.abonnements).toBe(2500)
    expect(p.notes.some((n) => n.startsWith('Abonnements te coûte'))).toBe(true)
  })
})
