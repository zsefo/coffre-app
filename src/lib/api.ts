import { useCallback, useEffect, useState } from 'react'
import type {
  BankStatus,
  BudgetPlan,
  Category,
  CategoryInsights,
  Evolution,
  IncomeSummary,
  MonthSummary,
  NotifPrefs,
  PushStatus,
  Subscription,
  Transaction,
} from '../../shared/types'

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public body: Record<string, unknown>,
  ) {
    super(message)
  }
}

export interface AuthStatus {
  configured: boolean
  authenticated: boolean
  locked_until: string | null
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...init?.headers },
  })
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    // Session expirée ou absente : l'app revient à l'écran du code
    if (res.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('coffre:locked'))
    throw new ApiError(body.error ?? `Erreur ${res.status}`, res.status, body)
  }
  return res.json() as Promise<T>
}

export const api = {
  summary: (month: string) =>
    req<MonthSummary>(`/summary?month=${month}`).then((s) => ({
      ...s,
      // Le thème peut redéfinir la couleur de chaque catégorie (--cat-<id>)
      categories: s.categories.map((k) => ({ ...k, color: `var(--cat-${k.id}, ${k.color})` })),
    })),
  transactions: (month: string, opts: { category?: string; q?: string } = {}) => {
    const p = new URLSearchParams({ month })
    if (opts.category) p.set('category', opts.category)
    if (opts.q) p.set('q', opts.q)
    return req<Transaction[]>(`/transactions?${p}`)
  },
  categories: () => req<Category[]>('/categories'),
  setCategory: (id: string, category_id: string, remember: boolean) =>
    req<{ ok: true }>(`/transactions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ category_id, remember }),
    }),
  insights: (categoryId: string, month: string) =>
    req<CategoryInsights>(`/categories/${encodeURIComponent(categoryId)}/insights?month=${month}`),
  setBudget: (id: string, budget_cents: number) =>
    req<{ ok: true }>(`/categories/${encodeURIComponent(id)}/budget`, {
      method: 'PUT',
      body: JSON.stringify({ budget_cents }),
    }),
  setBudgets: (budgets: Record<string, number>) =>
    req<{ ok: true }>('/budgets', { method: 'PUT', body: JSON.stringify({ budgets }) }),
  income: (month: string) => req<IncomeSummary>(`/income?month=${month}`),
  evolution: (month: string) => req<Evolution>(`/evolution?month=${month}`),
  plan: () => req<BudgetPlan>('/plan'),
  settings: () => req<Record<string, string>>('/settings'),
  bank: () => req<BankStatus>('/bank'),
  bankSaveKey: (private_key: string, certificate?: string) =>
    req<{ ok: true }>('/bank/key', { method: 'POST', body: JSON.stringify({ private_key, certificate }) }),
  bankSetApp: (app_id: string) => req<{ ok: true }>('/bank/app', { method: 'PUT', body: JSON.stringify({ app_id }) }),
  bankConnect: () => req<{ url: string }>('/bank/connect', { method: 'POST' }),
  bankSync: (force = false) =>
    req<{ ok: boolean; skipped?: string; added?: number; linked?: number; removed?: number; error?: string }>(
      '/bank/sync',
      { method: 'POST', body: JSON.stringify({ force }) },
    ),
  bankDisconnect: () => req<{ ok: true }>('/bank/session', { method: 'DELETE' }),
  push: () => req<PushStatus>('/push'),
  pushSubscribe: (sub: PushSubscriptionJSON) =>
    req<{ ok: true }>('/push/subscribe', { method: 'POST', body: JSON.stringify(sub) }),
  pushUnsubscribe: (endpoint: string) =>
    req<{ ok: true }>('/push/unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint }) }),
  pushPrefs: (prefs: Partial<NotifPrefs>) =>
    req<{ prefs: NotifPrefs }>('/push/prefs', { method: 'PUT', body: JSON.stringify({ prefs }) }),
  pushTest: (endpoint?: string) => req<{ ok: true }>('/push/test', { method: 'POST', body: JSON.stringify({ endpoint }) }),
  importRevolut: (csv: string) =>
    req<{ imported: number; rows: number; skipped: number; from: string | null; to: string | null }>('/import/revolut', {
      method: 'POST',
      headers: { 'content-type': 'text/csv' },
      body: csv,
    }),
  setIncome: (income_cents: number) =>
    req<{ ok: true }>('/settings/income', { method: 'PUT', body: JSON.stringify({ income_cents }) }),
  subscriptions: () => req<Subscription[]>('/subscriptions'),
  hideSubscription: (key: string) =>
    req<{ ok: true }>(`/subscriptions/${encodeURIComponent(key)}/hide`, { method: 'POST' }),
  endSubscription: (key: string) =>
    req<{ ok: true }>(`/subscriptions/${encodeURIComponent(key)}/end`, { method: 'POST' }),
  resetSubscription: (key: string) =>
    req<{ ok: true }>(`/subscriptions/${encodeURIComponent(key)}`, { method: 'DELETE' }),
  addSubscription: (merchant: string | null, label: string) =>
    req<{ ok: true; key: string }>('/subscriptions', { method: 'POST', body: JSON.stringify({ merchant, label }) }),
  authStatus: () => req<AuthStatus>('/auth/status'),
  login: (pin: string) => req<{ ok: true }>('/auth/login', { method: 'POST', body: JSON.stringify({ pin }) }),
  setup: (pin: string, token: string) =>
    req<{ ok: true }>('/auth/setup', { method: 'POST', body: JSON.stringify({ pin, token }) }),
  logout: () => req<{ ok: true }>('/auth/logout', { method: 'POST' }),
}

/** Charge une donnée, la recharge quand `deps` change ou quand l'app revient au premier plan. */
export function useData<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(load, deps)

  const reload = useCallback(() => {
    run()
      .then((d) => {
        setData(d)
        setError(null)
      })
      .catch((e: Error) => setError(e.message))
  }, [run])

  useEffect(() => {
    reload()
    const onVisible = () => document.visibilityState === 'visible' && reload()
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [reload])

  return { data, error, reload }
}
