import { useEffect, useState } from 'react'
import type { CategorySummary, MonthSummary } from '../../shared/types'
import { api } from '../lib/api'
import { eurosRound } from '../lib/format'
import { IconBubble } from '../lib/icons'

export function Budget({ summary, onSaved }: { summary: MonthSummary; onSaved: () => void }) {
  const cats = summary.categories.filter((k) => k.kind === 'expense')
  const total = cats.reduce((s, k) => s + k.budget_cents, 0)
  const income = summary.planned_income_cents
  const saved = income !== null && total > 0 ? income - total : null

  return (
    <div className="space-y-5">
      <section className="card p-6">
        <div className="text-center">
          <div className="label text-sm font-medium text-muted">Budget mensuel</div>
          <div className="num font-display mt-1 text-4xl font-bold">{total > 0 ? eurosRound(total) : '—'}</div>
          <div className="text-sm text-muted">de dépenses prévues</div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-2">
          <div className="rounded-2xl bg-surface-2 px-3 py-2.5 text-center">
            <div className="label text-xs font-medium text-muted">Revenus prévus</div>
            <IncomeInput value={income} onSaved={onSaved} />
          </div>
          <div className="rounded-2xl bg-surface-2 px-3 py-2.5 text-center">
            <div className="label text-xs font-medium text-muted">
              {saved === null || saved >= 0 ? 'Mis de côté' : 'Il manque'}
            </div>
            <div className={`num mt-0.5 text-lg font-bold ${saved !== null && saved < 0 ? 'text-bad' : 'text-good'}`}>
              {saved === null ? '—' : eurosRound(Math.abs(saved))}
            </div>
          </div>
        </div>

        {income !== null && income > 0 && total > 0 && (
          <div className="mt-4">
            <div className="flex h-2.5 overflow-hidden rounded-full bg-track">
              <div className="h-full bg-accent" style={{ width: `${Math.min(100, (total / income) * 100)}%` }} />
              {saved !== null && saved > 0 && <div className="h-full bg-good" style={{ width: `${(saved / income) * 100}%` }} />}
            </div>
            <div className="mt-1.5 flex justify-between text-xs text-muted">
              <span>Dépenses {Math.round((total / income) * 100)} %</span>
              {saved !== null && saved > 0 && <span>Épargne {Math.round((saved / income) * 100)} %</span>}
            </div>
          </div>
        )}

        <p className="mx-auto mt-4 max-w-sm text-center text-sm text-muted">
          {total === 0
            ? 'On fixera les montants ensemble à partir de tes vraies dépenses. Tu pourras ensuite les changer ici à tout moment.'
            : saved !== null && saved < 0
              ? `Ton budget dépasse tes revenus de ${eurosRound(-saved)} : baisse une catégorie pour retomber à l'équilibre.`
              : 'Change un montant ici et tout se recalcule : les cercles, ce qui reste par jour et ce que tu mets de côté.'}
        </p>
      </section>

      <section className="card p-2">
        {cats.map((k) => (
          <BudgetRow key={k.id} cat={k} onSaved={onSaved} />
        ))}
      </section>
    </div>
  )
}

function IncomeInput({ value, onSaved }: { value: number | null; onSaved: () => void }) {
  const [text, setText] = useState(value ? String(value / 100) : '')
  const [error, setError] = useState(false)
  useEffect(() => setText(value ? String(value / 100) : ''), [value])

  async function commit() {
    const cents = Math.round(Number(text.replace(',', '.') || 0) * 100)
    if (!Number.isFinite(cents) || cents < 0) return setError(true)
    setError(false)
    if (cents === value) return
    try {
      await api.setIncome(cents)
      onSaved()
    } catch {
      setError(true)
    }
  }

  return (
    <div className="relative mx-auto mt-0.5 w-24">
      <input
        inputMode="decimal"
        value={text}
        placeholder="0"
        onChange={(e) => setText(e.target.value.replace(/[^\d.,]/g, ''))}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        aria-label="Revenus prévus par mois"
        className={`num w-full rounded-lg border bg-transparent py-0.5 pr-5 text-right text-lg font-bold outline-none focus:border-accent ${error ? 'border-bad' : 'border-transparent hover:border-line'}`}
      />
      <span className="pointer-events-none absolute top-1/2 right-0 -translate-y-1/2 text-lg font-bold">€</span>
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
