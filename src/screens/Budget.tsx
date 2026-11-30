import { useEffect, useState } from 'react'
import type { CategorySummary, MonthSummary } from '../../shared/types'
import { api } from '../lib/api'
import { eurosRound } from '../lib/format'
import { IconBubble } from '../lib/icons'

export function Budget({ summary, onSaved }: { summary: MonthSummary; onSaved: () => void }) {
  const cats = summary.categories.filter((k) => k.kind === 'expense')
  const total = cats.reduce((s, k) => s + k.budget_cents, 0)

  return (
    <div className="space-y-5">
      <section className="rounded-[28px] border border-line bg-surface p-6 text-center">
        <div className="text-sm font-medium text-muted">Budget mensuel total</div>
        <div className="num mt-1 text-4xl font-bold">{total > 0 ? eurosRound(total) : '—'}</div>
        <p className="mx-auto mt-3 max-w-sm text-sm text-muted">
          On fixera ces montants ensemble à partir de tes vraies dépenses, dès que Revolut sera connecté. Tu peux
          aussi les modifier ici à tout moment.
        </p>
      </section>

      <section className="rounded-[28px] border border-line bg-surface p-2">
        {cats.map((k) => (
          <BudgetRow key={k.id} cat={k} onSaved={onSaved} />
        ))}
      </section>
    </div>
  )
}

function BudgetRow({ cat, onSaved }: { cat: CategorySummary; onSaved: () => void }) {
  const [value, setValue] = useState(cat.budget_cents ? String(cat.budget_cents / 100) : '')
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')

  useEffect(() => {
    setValue(cat.budget_cents ? String(cat.budget_cents / 100) : '')
  }, [cat.budget_cents])

  async function commit() {
    const cents = Math.round(Number(value.replace(',', '.') || 0) * 100)
    if (!Number.isFinite(cents) || cents < 0) return setState('error')
    if (cents === cat.budget_cents) return
    setState('saving')
    try {
      await api.setBudget(cat.id, cents)
      setState('saved')
      onSaved()
      setTimeout(() => setState('idle'), 1500)
    } catch {
      setState('error')
    }
  }

  return (
    <div className="flex items-center gap-3 rounded-2xl px-2 py-2.5">
      <IconBubble icon={cat.icon} color={cat.color} />
      <div className="min-w-0 flex-1">
        <div className="truncate font-semibold">{cat.name}</div>
        <div className="num text-sm text-muted">
          Ce mois : {eurosRound(cat.spent_cents)}
          {state === 'saved' && <span className="text-good"> · enregistré</span>}
          {state === 'error' && <span className="text-bad"> · montant invalide</span>}
        </div>
      </div>
      <div className="relative">
        <input
          inputMode="decimal"
          value={value}
          placeholder="0"
          onChange={(e) => setValue(e.target.value.replace(/[^\d.,]/g, ''))}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          aria-label={`Budget ${cat.name}`}
          className="num h-11 w-28 rounded-xl border border-line bg-surface-2 pr-8 pl-3 text-right font-semibold outline-none focus:border-accent"
        />
        <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted">€</span>
      </div>
    </div>
  )
}
