import { motion } from 'motion/react'
import { useState } from 'react'
import type { Category, CategorySummary, MonthSummary, Subscription, Transaction } from '../../shared/types'
import { Ring } from '../components/Ring'
import { TxRow } from '../components/TxRow'
import { CategoryIcon } from '../lib/icons'
import { daysLeft, daysUntil, euros, eurosRound, monthLabel, whenLabel } from '../lib/format'
import { ChevronRight, Repeat } from 'lucide-react'
import { Sheet } from '../components/Sheet'
import { api, useData } from '../lib/api'
import { CategoryPie } from '../components/CategoryPie'
import { DailyNote } from '../components/DailyNote'
import { EvolutionCard } from '../components/Evolution'
import { CategoryDetail } from './CategoryDetail'
import { IncomeDetail } from './IncomeDetail'

export function Home({
  summary,
  onOpenTx,
  onSeeAll,
  onSubs,
  onBudgetSaved,
  onAssistantSettings,
}: {
  summary: MonthSummary
  onOpenTx: (tx: Transaction) => void
  onSeeAll: () => void
  onSubs: () => void
  onBudgetSaved: () => void
  onAssistantSettings: () => void
}) {
  const { data: subs } = useData(() => api.subscriptions(), [summary.month])
  const [openCatId, setOpenCat] = useState<string | null>(null)
  const [incomeOpen, setIncomeOpen] = useState(false)
  const cats = summary.categories
  // Relu dans le résumé pour suivre un changement de budget fait depuis la fiche
  const openCat = cats.find((k) => k.id === openCatId) ?? null
  const byId = new Map<string, Category>(cats.map((k) => [k.id, k]))
  // Une catégorie sans budget ni dépense ce mois-ci (ex. Logement sans loyer) n'encombre pas l'accueil
  const allExpense = cats.filter((k) => k.kind === 'expense')
  const anyBudget = allExpense.some((k) => k.budget_cents > 0)
  const expenseCats = anyBudget ? allExpense.filter((k) => k.budget_cents > 0 || k.spent_cents > 0) : allExpense
  const hasBudget = summary.budget_cents > 0
  const left = summary.budget_cents - summary.expense_cents
  const days = daysLeft(summary.month)

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-6">
      <DailyNote onSettings={onAssistantSettings} />
      {/* Cercle principal */}
      <section className="relative overflow-hidden card p-6 lg:sticky lg:top-8 lg:row-span-2 lg:self-start">
        <div
          className="pointer-events-none absolute -top-24 left-1/2 h-64 w-64 -translate-x-1/2 rounded-full blur-3xl"
          style={{ background: 'var(--glow)' }}
        />
        <div className="relative flex flex-col items-center">
          <Ring
            value={hasBudget ? summary.expense_cents / summary.budget_cents : 0.001}
            size={232}
            stroke={18}
            color={['var(--accent)', 'var(--accent-2)']}
          >
            <div className="text-center">
              <div className="label text-sm font-medium text-muted">Dépensé</div>
              <div className="num font-display text-[2.6rem] leading-tight font-bold">{eurosRound(summary.expense_cents)}</div>
              <div className="text-sm text-muted">
                {hasBudget ? `sur ${eurosRound(summary.budget_cents)}` : 'budget à définir'}
              </div>
            </div>
          </Ring>
          <div className="mt-6 grid w-full grid-cols-3 gap-2">
            <Stat
              label={left >= 0 ? 'Reste' : 'Dépassé'}
              value={hasBudget ? eurosRound(Math.abs(left)) : '—'}
              tone={hasBudget && left < 0 ? 'bad' : undefined}
            />
            <Stat
              label="Par jour"
              value={hasBudget && left > 0 && days > 0 ? eurosRound(left / days) : '—'}
            />
            <Stat label="Revenus" value={eurosRound(summary.income_cents)} tone="good" onClick={() => setIncomeOpen(true)} />
          </div>
          {subs && subs.some((s) => s.active) && <SubsTeaser subs={subs} onClick={onSubs} />}
        </div>
      </section>

      {/* Cercles par catégorie */}
      <section>
        <h2 className="font-display mb-3 px-1 text-lg font-bold">Par catégorie</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {expenseCats.map((k, i) => (
            <CategoryCard key={k.id} cat={k} index={i} onClick={() => setOpenCat(k.id)} />
          ))}
        </div>
      </section>

      {/* Courbes : dépenses, limite, revenus, et par catégorie */}
      <EvolutionCard summary={summary} onOpenCat={setOpenCat} />

      {/* Camembert de toutes les dépenses */}
      <CategoryPie
        categories={cats}
        monthName={monthLabel(summary.month).split(' ')[0].toLowerCase()}
        onOpen={setOpenCat}
      />

      {/* Dernières opérations */}
      <section className="card p-3">
        <div className="flex items-center justify-between px-2 pt-2 pb-1">
          <h2 className="font-display text-lg font-bold">Dernières opérations</h2>
          <button onClick={onSeeAll} className="text-sm font-semibold text-accent">
            Tout voir
          </button>
        </div>
        {summary.recent.length === 0 ? (
          <p className="px-2 py-6 text-center text-muted">
            Aucune opération pour l'instant. Elles arriveront dès que Revolut sera connecté.
          </p>
        ) : (
          summary.recent.map((tx) => (
            <TxRow key={tx.id} tx={tx} category={byId.get(tx.category_id ?? 'autres')} onClick={() => onOpenTx(tx)} />
          ))
        )}
      </section>

      <Sheet open={incomeOpen} onClose={() => setIncomeOpen(false)}>
        {incomeOpen && <IncomeDetail month={summary.month} byId={byId} onOpenTx={onOpenTx} />}
      </Sheet>

      <Sheet open={!!openCat} onClose={() => setOpenCat(null)}>
        {openCat && (
          <CategoryDetail
            cat={openCat}
            month={summary.month}
            byId={byId}
            onOpenTx={onOpenTx}
            onBudgetSaved={onBudgetSaved}
          />
        )}
      </Sheet>
    </div>
  )
}

function Stat({
  label,
  value,
  tone,
  onClick,
}: {
  label: string
  value: string
  tone?: 'good' | 'bad'
  onClick?: () => void
}) {
  const body = (
    <>
      <div className="label flex items-center justify-center gap-0.5 text-xs font-medium text-muted">
        {label}
        {onClick && <ChevronRight size={12} className="-mr-1" />}
      </div>
      <div className={`num mt-0.5 font-bold ${tone === 'good' ? 'text-good' : tone === 'bad' ? 'text-bad' : ''}`}>
        {value}
      </div>
    </>
  )
  return onClick ? (
    <button
      onClick={onClick}
      className="rounded-2xl bg-surface-2 px-3 py-2.5 text-center transition-opacity hover:opacity-85"
    >
      {body}
    </button>
  ) : (
    <div className="rounded-2xl bg-surface-2 px-3 py-2.5 text-center">{body}</div>
  )
}

function CategoryCard({ cat, index, onClick }: { cat: CategorySummary; index: number; onClick: () => void }) {
  const ratio = cat.budget_cents > 0 ? cat.spent_cents / cat.budget_cents : cat.spent_cents > 0 ? 0.001 : 0
  const over = cat.budget_cents > 0 && cat.spent_cents > cat.budget_cents
  return (
    <motion.button
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.04 * index, duration: 0.4 }}
      whileTap={{ scale: 0.97 }}
      onClick={onClick}
      className="flex items-center gap-3 card card-sm p-3 text-left transition-colors hover:bg-surface-2"
    >
      <Ring value={ratio} size={54} stroke={6} color={cat.color} delay={0.15 + 0.04 * index}>
        <CategoryIcon icon={cat.icon} color={cat.color} size={19} />
      </Ring>
      <div className="min-w-0">
        <div className="truncate text-sm font-semibold">{cat.name}</div>
        <div className={`num leading-snug font-bold ${over ? 'text-bad' : ''}`}>{eurosRound(cat.spent_cents)}</div>
        <div className="num truncate text-xs text-muted">
          {cat.budget_cents > 0 ? `sur ${eurosRound(cat.budget_cents)}` : 'sans budget'}
        </div>
      </div>
    </motion.button>
  )
}

function SubsTeaser({ subs, onClick }: { subs: Subscription[]; onClick: () => void }) {
  const active = subs.filter((s) => s.active)
  const monthly = active.filter((s) => s.category_id !== 'logement').reduce((t, s) => t + s.monthly_cents, 0)
  const next = active
    .filter((s) => daysUntil(s.next_date) >= 0)
    .sort((a, b) => a.next_date.localeCompare(b.next_date))[0]
  return (
    <button
      onClick={onClick}
      className="mt-3 flex w-full items-center gap-3 rounded-2xl bg-surface-2 px-3 py-3 text-left transition-opacity hover:opacity-90"
    >
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent/15 text-accent">
        <Repeat size={18} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">
          Abonnements · <span className="num">{eurosRound(monthly)}</span>/mois
        </span>
        {next && (
          <span className="block truncate text-xs text-muted">
            Prochain : {next.name}, {whenLabel(next.next_date)} ({euros(next.amount_cents)})
          </span>
        )}
      </span>
      <ChevronRight size={18} className="text-muted" />
    </button>
  )
}
