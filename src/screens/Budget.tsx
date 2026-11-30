import { motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { ArrowRight, ChevronDown, CircleCheck, Sparkles } from 'lucide-react'
import type { BudgetPlan, CategorySummary, MonthSummary, PlanKind } from '../../shared/types'
import { api, ApiError, useData } from '../lib/api'
import { eurosRound, monthShort } from '../lib/format'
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

      <PlanCard summary={summary} onSaved={onSaved} />

      <section className="card p-2">
        {cats.map((k) => (
          <BudgetRow key={k.id} cat={k} onSaved={onSaved} />
        ))}
      </section>
    </div>
  )
}

const KIND_LABEL: Record<PlanKind, string> = {
  fixe: 'Dépenses fixes',
  essentiel: "L'essentiel",
  envies: 'Envies',
}

/** Plan conseillé : à partir des revenus, des dépenses et de l'historique, avec un bouton pour l'appliquer. */
function PlanCard({ summary, onSaved }: { summary: MonthSummary; onSaved: () => void }) {
  const budgetsKey = summary.categories.map((k) => k.budget_cents).join(',')
  const { data: plan } = useData(() => api.plan(), [budgetsKey, summary.planned_income_cents])
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [showOneOffs, setShowOneOffs] = useState(false)
  if (!plan || plan.months.length === 0) return null

  const byId = new Map(summary.categories.map((k) => [k.id, k]))
  const changes = plan.categories.filter((p) => Math.abs(p.budget_cents - p.current_budget_cents) >= 100)
  const shown = plan.categories.filter((p) => p.budget_cents > 0 || p.typical_cents > 0)
  const kinds = (['fixe', 'essentiel', 'envies'] as PlanKind[]).filter((kind) => shown.some((p) => p.kind === kind))
  const period =
    plan.months.length === 1
      ? monthShort(plan.months[0])
      : `${monthShort(plan.months[plan.months.length - 1])} → ${monthShort(plan.months[0])}`

  async function apply(p: BudgetPlan) {
    setState('saving')
    setError(null)
    try {
      await api.setBudgets(Object.fromEntries(p.categories.map((k) => [k.id, k.budget_cents])))
      setState('saved')
      onSaved()
      setTimeout(() => setState('idle'), 2500)
    } catch (e) {
      setState('error')
      setError(e instanceof ApiError && e.status === 409 ? e.message : null)
    }
  }

  return (
    <section className="card p-5">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent/15 text-accent">
          <Sparkles size={19} />
        </span>
        <div className="min-w-0">
          <h2 className="font-display text-lg leading-tight font-bold">Plan conseillé</h2>
          <p className="text-sm text-muted">
            D'après tes revenus et tes dépenses ({period})
          </p>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2">
        <Mini label="Revenus" value={eurosRound(plan.income_cents)} />
        <Mini label="Plan" value={eurosRound(plan.plan_total_cents)} />
        <Mini
          label={plan.savings_cents >= 0 ? 'De côté' : 'Il manque'}
          value={eurosRound(Math.abs(plan.savings_cents))}
          tone={plan.savings_cents >= 0 ? 'good' : 'bad'}
        />
      </div>

      <ul className="mt-4 space-y-2">
        {plan.notes.map((n, i) => (
          <li key={i} className="flex gap-2 text-[13px] leading-snug">
            <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
            <span>{n}</span>
          </li>
        ))}
      </ul>

      <div className="mt-4 space-y-3">
        {kinds.map((kind) => (
          <div key={kind}>
            <div className="label mb-1 px-1 text-xs font-semibold text-muted">{KIND_LABEL[kind]}</div>
            <div className="rounded-2xl bg-surface-2 px-3 py-1">
              {shown
                .filter((p) => p.kind === kind)
                .map((p) => {
                  const k = byId.get(p.id)
                  const changed = Math.abs(p.budget_cents - p.current_budget_cents) >= 100
                  return (
                    <div key={p.id} className="flex items-center gap-2.5 py-2">
                      {k && <IconBubble icon={k.icon} color={k.color} size={30} />}
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold">{k?.name ?? p.id}</div>
                        <div className="num text-xs text-muted">
                          {p.typical_cents > 0 ? `d'habitude ${eurosRound(p.typical_cents)}` : 'pas de dépense récente'}
                        </div>
                      </div>
                      <div className="num flex shrink-0 items-center gap-1.5 text-sm">
                        {changed && (
                          <>
                            <span className="text-muted line-through">{eurosRound(p.current_budget_cents)}</span>
                            <ArrowRight size={13} className="text-muted" />
                          </>
                        )}
                        <span className="font-bold">{eurosRound(p.budget_cents)}</span>
                      </div>
                    </div>
                  )
                })}
            </div>
          </div>
        ))}
      </div>

      {plan.one_offs.length > 0 && (
        <div className="mt-3">
          <button
            onClick={() => setShowOneOffs(!showOneOffs)}
            className="flex w-full items-center justify-between px-1 py-1 text-left text-sm font-semibold text-muted"
          >
            {plan.one_offs.length} achat{plan.one_offs.length > 1 ? 's' : ''} ponctuel{plan.one_offs.length > 1 ? 's' : ''}{' '}
            mis à part
            <ChevronDown size={16} className={`transition-transform ${showOneOffs ? 'rotate-180' : ''}`} />
          </button>
          {showOneOffs && (
            <motion.ul initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} className="overflow-hidden px-1">
              {plan.one_offs.map((o, i) => (
                <li key={i} className="flex items-center justify-between gap-3 py-1 text-sm">
                  <span className="min-w-0 truncate">
                    {o.label} <span className="text-xs text-muted">· {monthShort(o.booked_at.slice(0, 7))}</span>
                  </span>
                  <span className="num shrink-0 font-semibold">{eurosRound(o.amount_cents)}</span>
                </li>
              ))}
            </motion.ul>
          )}
        </div>
      )}

      <div className="mt-4">
        {state === 'saved' || changes.length === 0 ? (
          <div className="flex items-center justify-center gap-2 text-sm font-semibold text-good">
            <CircleCheck size={16} /> {state === 'saved' ? 'Plan appliqué' : 'Tes budgets suivent déjà le plan'}
          </div>
        ) : (
          <button
            onClick={() => apply(plan)}
            disabled={state === 'saving'}
            className="w-full rounded-full bg-accent px-4 py-3 text-sm font-semibold text-on-accent transition-opacity disabled:opacity-60"
          >
            {state === 'error'
              ? 'Réessayer'
              : `Appliquer ce plan (${changes.length} budget${changes.length > 1 ? 's' : ''} changé${changes.length > 1 ? 's' : ''})`}
          </button>
        )}
        {error && <p className="mt-2 text-center text-sm font-medium text-bad">{error}</p>}
      </div>
    </section>
  )
}

function Mini({ label, value, tone }: { label: string; value: string; tone?: 'good' | 'bad' }) {
  return (
    <div className="rounded-2xl bg-surface-2 px-2 py-2.5 text-center">
      <div className="label text-xs font-medium text-muted">{label}</div>
      <div className={`num mt-0.5 font-bold ${tone === 'good' ? 'text-good' : tone === 'bad' ? 'text-bad' : ''}`}>
        {value}
      </div>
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
  /** Hausse refusée parce qu'elle ferait dépasser les revenus. */
  const [refused, setRefused] = useState<string | null>(null)

  useEffect(() => {
    setValue(cat.budget_cents ? String(cat.budget_cents / 100) : '')
  }, [cat.budget_cents])

  async function commit() {
    const cents = Math.round(Number(value.replace(',', '.') || 0) * 100)
    if (!Number.isFinite(cents) || cents < 0) return setState('error')
    if (cents === cat.budget_cents) return
    setState('saving')
    setRefused(null)
    try {
      await api.setBudget(cat.id, cents)
      setState('saved')
      onSaved()
      setTimeout(() => setState('idle'), 1500)
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setRefused(e.message)
        setValue(cat.budget_cents ? String(cat.budget_cents / 100) : '')
        setState('idle')
      } else setState('error')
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
        {refused && <p className="mt-0.5 text-[13px] leading-snug font-medium text-bad">{refused}</p>}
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
