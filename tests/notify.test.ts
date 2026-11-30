import { describe, expect, it } from 'vitest'
import type { Subscription } from '../shared/types'
import { DEFAULT_PREFS, expenseKey, parisTime, planNotifications, readPrefs, type NotifInput } from '../worker/notify'
import { deviceLabel, validEndpoint } from '../worker/push'

const base = (over: Partial<NotifInput> = {}): NotifInput => ({
  now: { date: '2026-11-20', hour: 13, weekday: 5 },
  background: true,
  prefs: { ...DEFAULT_PREFS },
  budgets: [],
  subscriptions: [],
  newIncome: [],
  newExpenses: [],
  recentExpenses: [],
  bank: { connected: true, valid_until: '2027-05-20T10:00:00Z', expired: false },
  sent: new Set(),
  ...over,
})

const titles = (input: NotifInput) => planNotifications(input).map((p) => p.message.title)

const sub = (over: Partial<Subscription>): Subscription => ({
  key: 'netflix',
  name: 'Netflix',
  category_id: 'abonnements',
  cadence: 'monthly',
  amount_cents: 1349,
  monthly_cents: 1349,
  last_date: '2026-10-21',
  next_date: '2026-11-21',
  count: 5,
  active: true,
  price_change_cents: null,
  history: [],
  extras: { count: 0, total_cents: 0 },
  source: 'detected',
  variable: false,
  ended_on: null,
  ...over,
})

describe('heure de Paris', () => {
  it("suit l'heure d'hiver et d'été", () => {
    expect(parisTime(new Date('2026-11-30T22:30:00Z'))).toEqual({ date: '2026-11-30', hour: 23, weekday: 1 })
    expect(parisTime(new Date('2026-07-04T22:30:00Z'))).toEqual({ date: '2026-07-05', hour: 0, weekday: 0 })
  })
})

describe('budget', () => {
  const budgets = [
    { id: 'courses', name: 'Courses', budget_cents: 20000, spent_cents: 16400 },
    { id: 'restos', name: 'Restos & sorties', budget_cents: 6000, spent_cents: 7500 },
    { id: 'shopping', name: 'Shopping', budget_cents: 20000, spent_cents: 1000 },
  ]

  it('prévient à 80 % puis à 100 %, une seule fois chacun', () => {
    const plan = planNotifications(base({ budgets }))
    expect(plan.map((p) => p.message.title)).toEqual(['Courses : 82 % du budget', 'Restos & sorties : budget dépassé'])
    expect(plan[0].message.body).toMatch(/^Il te reste 36\s€ pour les 11 derniers jours\.$/)
    expect(plan[1].message.body).toMatch(/^75\s€ dépensés pour 60\s€ prévus \(15\s€ de plus\)\.$/)
    // À 100 %, le 80 % est aussi marqué : il ne partira pas plus tard
    expect(plan[1].keys).toEqual(['budget:2026-11:restos:100', 'budget:2026-11:restos:80'])
    const sent = new Set(plan.flatMap((p) => p.keys))
    expect(titles(base({ budgets, sent }))).toEqual([])
  })

  it('suit aussi le budget du mois entier', () => {
    const all = [
      { id: 'courses', name: 'Courses', budget_cents: 20000, spent_cents: 19000 },
      { id: 'autres', name: 'Autres', budget_cents: 0, spent_cents: 2500 },
    ]
    expect(titles(base({ budgets: all }))).toEqual(['Budget du mois dépassé', 'Courses : 95 % du budget'])
  })

  it('regroupe quand il y en a beaucoup d’un coup', () => {
    const many = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id.toUpperCase(), budget_cents: 1000, spent_cents: 1200 }))
    const plan = planNotifications(base({ budgets: many }))
    expect(plan).toHaveLength(1)
    expect(plan[0].message.title).toBe('5 budgets dépassés')
    const mixed = [...many.slice(0, 2), { id: 'e', name: 'E', budget_cents: 10000, spent_cents: 8500 }]
    expect(titles(base({ budgets: mixed }))).toEqual(['2 budgets dépassés, 2 presque atteints'])
    expect(plan[0].message.body).toBe('Budget du mois dépassé, A, B et 2 autres')
    expect(plan[0].keys).toHaveLength(10)
  })
})

describe('abonnements, revenus, dépenses', () => {
  it('prévient la veille d’un prélèvement', () => {
    expect(planNotifications(base({ subscriptions: [sub({})] }))[0].message).toMatchObject({
      title: 'Netflix demain',
      url: '/?tab=subs',
    })
    expect(titles(base({ subscriptions: [sub({ active: false })] }))).toEqual([])
    expect(titles(base({ subscriptions: [sub({ variable: true })] }))).toEqual([])
    expect(titles(base({ subscriptions: [sub({ next_date: '2026-11-25' })] }))).toEqual([])
    expect(titles(base({ subscriptions: [sub({}), sub({ key: 'spotify', name: 'Spotify', amount_cents: 1199 })] }))).toEqual([
      '2 prélèvements demain',
    ])
  })

  it('annonce un revenu reçu, pas les petits remboursements', () => {
    const newIncome = [
      { id: 't1', amount_cents: 24500, label: 'CAF', merchant: 'CAF', booked_at: '2026-11-20' },
      { id: 't2', amount_cents: 300, label: 'Lydia', merchant: null, booked_at: '2026-11-20' },
    ]
    const plan = planNotifications(base({ newIncome }))
    expect(plan.map((p) => p.message.title)).toEqual(['Revenu reçu : CAF'])
    expect(plan[0].message.body).toMatch(/^\+245\s€ sur ton compte\.$/)
  })

  it('regroupe les nouvelles dépenses, seulement en arrière-plan', () => {
    const newExpenses = [
      { id: 'a', amount_cents: -2340, label: 'Uber Eats', merchant: 'Uber Eats', booked_at: '2026-11-20', category_name: 'Restos & sorties' },
      { id: 'b', amount_cents: -3105, label: 'CARREFOUR', merchant: 'Carrefour', booked_at: '2026-11-20', category_name: 'Courses' },
    ]
    const plan = planNotifications(base({ newExpenses }))
    expect(plan[0].message.title).toMatch(/^2 nouvelles dépenses : 54,45\s€$/)
    expect(plan[0].message.body).toMatch(/^Carrefour 31,05\s€, Uber Eats 23,40\s€$/)
    expect(titles(base({ newExpenses, background: false }))).toEqual([])
  })

  it('ne renvoie pas une dépense passée de « en attente » à « débitée »', () => {
    const pending = { id: 'p', amount_cents: -2340, label: 'Uber Eats', merchant: 'Uber Eats', booked_at: '2026-11-18' }
    const booked = { ...pending, id: 'b', booked_at: '2026-11-20' }
    expect(titles(base({ newExpenses: [booked], sent: new Set([expenseKey(pending)]) }))).toEqual([])
    // Même montant au même endroit deux semaines plus tard : c'est une autre dépense
    expect(titles(base({ newExpenses: [{ ...booked, booked_at: '2026-12-02' }], sent: new Set([expenseKey(pending)]) }))).toHaveLength(1)
  })
})

describe('bilan, accès Revolut, réglages, nuit', () => {
  const recentExpenses = [
    { id: '1', amount_cents: -4800, label: 'Resto', merchant: null, booked_at: '2026-11-28', category_name: 'Restos & sorties' },
    { id: '2', amount_cents: -2200, label: 'Lidl', merchant: null, booked_at: '2026-11-25', category_name: 'Courses' },
    { id: '3', amount_cents: -9900, label: 'Zara', merchant: null, booked_at: '2026-11-20', category_name: 'Shopping' },
  ]
  const sunday = { date: '2026-11-29', hour: 19, weekday: 0 }

  it('fait le bilan le dimanche soir', () => {
    const plan = planNotifications(base({ now: sunday, recentExpenses, budgets: [{ id: 'c', name: 'C', budget_cents: 51500, spent_cents: 30000 }] }))
    expect(plan).toHaveLength(1)
    expect(plan[0].message.title).toMatch(/^Ta semaine : 70\s€ dépensés$/)
    expect(plan[0].message.body).toMatch(/^Surtout Restos & sorties \(48\s€\)\. 29\s€ de moins que la semaine d'avant\. Il te reste 215\s€ de budget ce mois-ci\.$/)
    expect(titles(base({ now: { ...sunday, hour: 13 }, recentExpenses }))).toEqual([])
    expect(titles(base({ now: sunday, recentExpenses, background: false }))).toEqual([])
  })

  it('prévient 7 jours avant la fin de l’accès Revolut, puis s’il a expiré', () => {
    expect(titles(base({ bank: { connected: true, valid_until: '2026-11-26T09:00:00Z', expired: false } }))).toEqual(['Accès Revolut à renouveler'])
    expect(planNotifications(base({ bank: { connected: true, valid_until: '2026-11-26T09:00:00Z', expired: false } }))[0].message.body).toBe(
      'Il expire le 26 novembre. Renouvelle-le depuis Réglages, ça prend une minute.',
    )
    expect(titles(base({ bank: { connected: true, valid_until: '2026-12-10T09:00:00Z', expired: false } }))).toEqual([])
    expect(titles(base({ bank: { connected: true, valid_until: '2026-11-19T09:00:00Z', expired: true } }))).toEqual(["Revolut n'est plus synchronisé"])
    expect(titles(base({ bank: { connected: false, valid_until: null, expired: false } }))).toEqual([])
  })

  it('respecte les choix de Rem et se tait la nuit', () => {
    const subscriptions = [sub({})]
    expect(titles(base({ subscriptions, prefs: { ...DEFAULT_PREFS, subscription: false } }))).toEqual([])
    expect(titles(base({ subscriptions, now: { date: '2026-11-20', hour: 23, weekday: 5 } }))).toEqual([])
    expect(titles(base({ subscriptions, now: { date: '2026-11-20', hour: 7, weekday: 5 } }))).toEqual([])
    expect(titles(base({ subscriptions, now: { date: '2026-11-20', hour: 8, weekday: 5 } }))).toEqual(['Netflix demain'])
  })

  it('lit les réglages enregistrés en gardant les valeurs par défaut', () => {
    expect(readPrefs('{"weekly":false,"oops":1}')).toEqual({ ...DEFAULT_PREFS, weekly: false })
    expect(readPrefs('pas du json')).toEqual(DEFAULT_PREFS)
    expect(readPrefs(undefined)).toEqual(DEFAULT_PREFS)
  })
})

describe('appareils', () => {
  it('nomme les appareils', () => {
    expect(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1')).toBe('iPhone')
    expect(deviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36')).toBe('PC (Chrome)')
    expect(deviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36 Edg/131.0')).toBe('PC (Edge)')
    expect(deviceLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15')).toBe('Mac (Safari)')
  })

  it("n'accepte que des adresses de service de push en https", () => {
    expect(validEndpoint('https://web.push.apple.com/QGf8x')).toBe('https://web.push.apple.com/QGf8x')
    expect(validEndpoint('http://evil.example/x')).toBeNull()
    expect(validEndpoint('http://localhost:9999/push/a')).toBe('http://localhost:9999/push/a')
    expect(validEndpoint('javascript:alert(1)')).toBeNull()
    expect(validEndpoint(42)).toBeNull()
  })
})
