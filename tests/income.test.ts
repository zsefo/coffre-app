import { describe, expect, it } from 'vitest'
import { buildIncome, completeMonths, incomeSource, regularIncome, type MoneyRow } from '../worker/income'

const row = (booked_at: string, euros: number, label: string, category_id: string | null): MoneyRow => ({
  booked_at,
  amount_cents: Math.round(euros * 100),
  merchant: null,
  label,
  category_id,
})

const INCOME = new Set(['revenus'])
const EXPENSE = new Set(['courses', 'restos', 'autres'])

const ROWS: MoneyRow[] = [
  // Août, septembre, octobre : CAF + virements du père ; un cadeau ponctuel en septembre
  row('2026-08-05', 199, 'Paiement envoyé par CAF des Bouches-du-Rhône', 'revenus'),
  row('2026-08-10', 300, 'Virement de : JEAN PAUL DUPONT', 'revenus'),
  row('2026-08-12', -150, 'Lidl', 'courses'),
  row('2026-09-05', 199, 'CAF', 'revenus'),
  row('2026-09-08', 300, 'M JEAN DUPONT', 'revenus'),
  row('2026-09-20', 40, 'Virement de : TANTE MARIE', 'revenus'),
  row('2026-09-21', -200, 'Uber Eats', 'restos'),
  row('2026-10-05', 199, 'CAF', 'revenus'),
  row('2026-10-09', 150, 'Virement de : Jean Dupont', 'revenus'),
  row('2026-10-23', 150, 'Virement de : Jean Dupont', 'revenus'),
  row('2026-10-25', -100, 'Retrait', null),
  // Novembre (mois en cours)
  row('2026-11-05', 199, 'CAF', 'revenus'),
  row('2026-11-07', 50, 'Virement de : JEAN DUPONT', 'revenus'),
  row('2026-11-08', -20, 'À EUR Épargne', 'virements'),
  row('2026-11-09', -30, 'Lidl', 'courses'),
]

describe('incomeSource', () => {
  it('reconnaît la même personne quel que soit le libellé', () => {
    const keys = ['Virement de : JEAN PAUL DUPONT', 'M JEAN DUPONT', 'Paiement envoyé par Jean Dupont'].map(
      (l) => incomeSource(null, l).key,
    )
    expect(new Set(keys)).toEqual(new Set(['jean dupont']))
    expect(incomeSource(null, 'Virement de : JEAN PAUL DUPONT').name).toBe('Jean Dupont')
  })

  it('reconnaît les organismes', () => {
    expect(incomeSource(null, 'Paiement envoyé par CAF des Bouches-du-Rhône')).toEqual({ key: 'caf', name: 'CAF' })
    expect(incomeSource(null, 'CPAM 13').key).toBe('cpam')
    expect(incomeSource(null, 'Gratification de stage ACME').key).toBe('travail')
  })
})

describe('revenus réguliers', () => {
  it('prend les 3 derniers mois complets avec des opérations', () => {
    expect(completeMonths(ROWS, '2026-11')).toEqual(['2026-10', '2026-09', '2026-08'])
  })

  it('ne garde que les sources présentes au moins 2 mois sur 3', () => {
    const r = regularIncome(ROWS, INCOME, '2026-11')
    expect([...r.regular.keys()].sort()).toEqual(['caf', 'jean dupont'])
    expect(r.regular.get('caf')).toBe(19900)
    expect(r.regular.get('jean dupont')).toBe(30000)
    expect(r.total).toBe(49900)
  })
})

describe('buildIncome', () => {
  it('résume le mois : sources, solde, historique et opérations', () => {
    const s = buildIncome({ month: '2026-11', rows: ROWS, incomeCats: INCOME, expenseCats: EXPENSE, plannedCents: 51600 })
    expect(s.total_cents).toBe(24900)
    // L'épargne (virements internes) ne compte pas comme une dépense
    expect(s.expense_cents).toBe(3000)
    expect(s.balance_cents).toBe(21900)
    expect(s.sources.map((x) => [x.name, x.total_cents, x.regular])).toEqual([
      ['CAF', 19900, true],
      ['Jean Dupont', 5000, true],
    ])
    expect(s.sources[0].share).toBeCloseTo(0.8, 1)
    expect(s.history.map((h) => h.month)).toEqual(['2026-08', '2026-09', '2026-10', '2026-11'])
    expect(s.history[1]).toEqual({ month: '2026-09', income_cents: 53900, expense_cents: 20000 })
    // Une opération sans catégorie compte dans « Autres »
    expect(s.history[2].expense_cents).toBe(10000)
    expect(s.transactions).toHaveLength(2)
  })
})
