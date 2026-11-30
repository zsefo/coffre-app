import { Search, X } from 'lucide-react'
import { useDeferredValue, useMemo, useState } from 'react'
import type { Category, Transaction } from '../../shared/types'
import { TxRow } from '../components/TxRow'
import { api, useData } from '../lib/api'
import { dayLabel, signedEuros } from '../lib/format'

export function Transactions({
  month,
  categories,
  version,
  onOpenTx,
}: {
  month: string
  categories: Category[]
  version: number
  onOpenTx: (tx: Transaction) => void
}) {
  const [q, setQ] = useState('')
  const [cat, setCat] = useState<string | null>(null)
  const query = useDeferredValue(q)
  const { data, error } = useData(
    () => api.transactions(month, { q: query, category: cat ?? undefined }),
    [month, query, cat, version],
  )
  const byId = useMemo(() => new Map(categories.map((k) => [k.id, k])), [categories])

  const groups = useMemo(() => {
    const m = new Map<string, Transaction[]>()
    for (const tx of data ?? []) m.set(tx.booked_at, [...(m.get(tx.booked_at) ?? []), tx])
    return [...m.entries()]
  }, [data])

  return (
    <div className="space-y-4">
      <div className="relative">
        <Search size={18} className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-muted" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Rechercher un commerçant"
          className="h-12 w-full rounded-2xl border border-line bg-surface pr-10 pl-11 outline-none placeholder:text-muted focus:border-accent"
        />
        {q && (
          <button
            aria-label="Effacer"
            onClick={() => setQ('')}
            className="absolute top-1/2 right-3 -translate-y-1/2 text-muted"
          >
            <X size={18} />
          </button>
        )}
      </div>

      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 lg:mx-0 lg:flex-wrap lg:px-0">
        <Chip active={cat === null} onClick={() => setCat(null)}>
          Tout
        </Chip>
        {categories.map((k) => (
          <Chip key={k.id} active={cat === k.id} color={k.color} onClick={() => setCat(cat === k.id ? null : k.id)}>
            {k.name}
          </Chip>
        ))}
      </div>

      {error && <p className="text-bad">{error}</p>}
      {data?.length === 0 && <p className="py-10 text-center text-muted">Aucune opération trouvée.</p>}

      {groups.map(([day, txs]) => {
        const total = txs.reduce((s, t) => s + t.amount_cents, 0)
        return (
          <section key={day}>
            <div className="flex items-baseline justify-between px-2 pb-1">
              <h3 className="text-sm font-semibold text-muted">{dayLabel(day)}</h3>
              <span className="num text-sm text-muted">{signedEuros(total)}</span>
            </div>
            <div className="rounded-3xl border border-line bg-surface p-1.5">
              {txs.map((tx) => (
                <TxRow
                  key={tx.id}
                  tx={tx}
                  category={byId.get(tx.category_id ?? 'autres')}
                  showDate={false}
                  onClick={() => onOpenTx(tx)}
                />
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}

function Chip({
  active,
  color,
  onClick,
  children,
}: {
  active: boolean
  color?: string
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      onClick={onClick}
      className={`flex h-9 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors ${
        active ? 'border-transparent bg-ink text-bg' : 'border-line bg-surface text-ink hover:bg-surface-2'
      }`}
    >
      {color && <span className="h-2 w-2 rounded-full" style={{ background: color }} />}
      {children}
    </button>
  )
}
