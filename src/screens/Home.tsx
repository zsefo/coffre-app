import { motion } from 'motion/react'
import { useState } from 'react'
import type { Category, CategorySummary, MonthSummary, Transaction } from '../../shared/types'
import { Ring } from '../components/Ring'
import { TxRow } from '../components/TxRow'
import { CategoryIcon } from '../lib/icons'
import { daysLeft, euros, eurosRound } from '../lib/format'
import { Sheet } from '../components/Sheet'
import { api, useData } from '../lib/api'

export function Home({
  summary,
  onOpenTx,
  onSeeAll,
}: {
  summary: MonthSummary
  onOpenTx: (tx: Transaction) => void
  onSeeAll: () => void
}) {
  const [openCat, setOpenCat] = useState<CategorySummary | null>(null)
  const cats = summary.categories
  const byId = new Map<string, Category>(cats.map((k) => [k.id, k]))
  const expenseCats = cats.filter((k) => k.kind === 'expense')
  const hasBudget = summary.budget_cents > 0
  const left = summary.budget_cents - summary.expense_cents
  const days = daysLeft(summary.month)

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-6">
      {/* Cercle principal */}
      <section className="relative overflow-hidden rounded-[28px] border border-line bg-surface p-6 lg:sticky lg:top-8 lg:row-span-2 lg:self-start">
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
              <div className="text-sm font-medium text-muted">Dépensé</div>
              <div className="num text-[2.6rem] leading-tight font-bold">{eurosRound(summary.expense_cents)}</div>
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
            <Stat label="Revenus" value={eurosRound(summary.income_cents)} tone="good" />
          </div>
        </div>
      </section>

      {/* Cercles par catégorie */}
      <section>
        <h2 className="mb-3 px-1 text-lg font-bold">Par catégorie</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {expenseCats.map((k, i) => (
            <CategoryCard key={k.id} cat={k} index={i} onClick={() => setOpenCat(k)} />
          ))}
        </div>
      </section>

      {/* Dernières opérations */}
      <section className="rounded-[28px] border border-line bg-surface p-3">
        <div className="flex items-center justify-between px-2 pt-2 pb-1">
          <h2 className="text-lg font-bold">Dernières opérations</h2>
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

      <CategorySheet
        cat={openCat}
        month={summary.month}
        byId={byId}
        onClose={() => setOpenCat(null)}
        onOpenTx={onOpenTx}
      />
    </div>
  )
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'good' | 'bad' }) {
  return (
    <div className="rounded-2xl bg-surface-2 px-3 py-2.5 text-center">
      <div className="text-xs font-medium text-muted">{label}</div>
      <div className={`num mt-0.5 font-bold ${tone === 'good' ? 'text-good' : tone === 'bad' ? 'text-bad' : ''}`}>
        {value}
      </div>
    </div>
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
      className="flex items-center gap-3 rounded-3xl border border-line bg-surface p-3 text-left transition-colors hover:bg-surface-2"
    >
      <Ring value={ratio} size={54} stroke={6} color={cat.color} delay={0.15 + 0.04 * index}>
        <CategoryIcon icon={cat.icon} color={cat.color} size={19} />
      </Ring>
      <div className="min-w-0">
        <div className="truncate text-sm font-semibold">{cat.name}</div>
        <div className="num text-sm">
          <span className={over ? 'font-bold text-bad' : 'font-bold'}>{eurosRound(cat.spent_cents)}</span>
          {cat.budget_cents > 0 && <span className="text-muted"> / {eurosRound(cat.budget_cents)}</span>}
        </div>
      </div>
    </motion.button>
  )
}

function CategorySheet({
  cat,
  month,
  byId,
  onClose,
  onOpenTx,
}: {
  cat: CategorySummary | null
  month: string
  byId: Map<string, Category>
  onClose: () => void
  onOpenTx: (tx: Transaction) => void
}) {
  return (
    <Sheet open={!!cat} onClose={onClose}>
      {cat && <CategoryDetail cat={cat} month={month} byId={byId} onOpenTx={onOpenTx} />}
    </Sheet>
  )
}

function CategoryDetail({
  cat,
  month,
  byId,
  onOpenTx,
}: {
  cat: CategorySummary
  month: string
  byId: Map<string, Category>
  onOpenTx: (tx: Transaction) => void
}) {
  const { data } = useData(() => api.transactions(month, { category: cat.id }), [month, cat.id])
  const hasBudget = cat.budget_cents > 0
  const left = cat.budget_cents - cat.spent_cents
  return (
    <div>
      <div className="flex flex-col items-center pb-4">
        <Ring value={hasBudget ? cat.spent_cents / cat.budget_cents : 0.001} size={150} stroke={14} color={cat.color}>
          <CategoryIcon icon={cat.icon} color={cat.color} size={40} />
        </Ring>
        <h3 className="mt-4 text-xl font-bold">{cat.name}</h3>
        <div className="num mt-1 text-3xl font-bold">{euros(cat.spent_cents)}</div>
        <div className={`mt-1 text-sm ${hasBudget && left < 0 ? 'font-semibold text-bad' : 'text-muted'}`}>
          {!hasBudget
            ? 'Pas encore de budget'
            : left >= 0
              ? `Il reste ${euros(left)} sur ${euros(cat.budget_cents)}`
              : `Dépassé de ${euros(-left)}`}
        </div>
      </div>
      <div className="-mx-2">
        {data?.map((tx) => (
          <TxRow key={tx.id} tx={tx} category={byId.get(tx.category_id ?? 'autres')} onClick={() => onOpenTx(tx)} />
        ))}
        {data?.length === 0 && <p className="py-6 text-center text-muted">Aucune dépense ce mois-ci.</p>}
      </div>
    </div>
  )
}
