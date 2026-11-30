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
