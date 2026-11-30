export type CategoryKind = 'expense' | 'income' | 'transfer'

export interface Category {
  id: string
  name: string
  icon: string
  color: string
  kind: CategoryKind
  sort: number
  budget_cents: number
}

export interface Transaction {
  id: string
  booked_at: string
  amount_cents: number
  currency: string
  label: string
  merchant: string | null
  category_id: string | null
  category_source: 'auto' | 'rule' | 'manual'
  status: 'booked' | 'pending'
}

export interface CategorySummary extends Category {
  spent_cents: number
  count: number
}

export interface MonthSummary {
  month: string
  income_cents: number
  expense_cents: number
  budget_cents: number
  categories: CategorySummary[]
  recent: Transaction[]
  demo: boolean
  last_sync: string | null
}

export type Cadence = 'weekly' | 'monthly' | 'quarterly' | 'yearly'

export interface Subscription {
  key: string
  name: string
  category_id: string | null
  cadence: Cadence
  /** Dernier montant prélevé (positif). */
  amount_cents: number
  /** Coût ramené au mois. */
  monthly_cents: number
  last_date: string
  next_date: string
  count: number
  /** false si aucun prélèvement depuis plus longtemps que prévu (résilié ?). */
  active: boolean
  /** Écart entre les deux derniers prélèvements, si le prix a changé. */
  price_change_cents: number | null
  history: { date: string; amount_cents: number }[]
}
