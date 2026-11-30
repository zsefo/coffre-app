import { motion } from 'motion/react'
import { useState } from 'react'
import { ChevronDown, CircleCheck, Lightbulb, PiggyBank, TriangleAlert } from 'lucide-react'
import type { Category, CategoryInsights, CategorySummary, ShareItem, Tip, Transaction } from '../../shared/types'
import { EvolutionChart, Legend, ModeToggle, describe, useEvoMode } from '../components/Evolution'
import { MerchantIcon } from '../components/MerchantIcon'
import { Panel, StackedBar, shade } from '../components/Panel'
import { Ring } from '../components/Ring'
import { TxRow } from '../components/TxRow'
import { CategoryIcon } from '../lib/icons'
import { api, ApiError, useData } from '../lib/api'
import { euros, eurosRound, monthShort } from '../lib/format'

const pct = (x: number) => `${Math.round(x * 100)} %`
const times = (n: number) => `${n} fois`

export function CategoryDetail({
  cat,
  month,
  byId,
  onOpenTx,
  onBudgetSaved,
}: {
  cat: CategorySummary
  month: string
  byId: Map<string, Category>
  onOpenTx: (tx: Transaction) => void
  onBudgetSaved: () => void
}) {
  const { data: txs } = useData(() => api.transactions(month, { category: cat.id }), [month, cat.id])
  const { data: ins } = useData(() => api.insights(cat.id, month), [month, cat.id, cat.budget_cents])
  const { data: evo } = useData(() => api.evolution(month), [month, cat.budget_cents, cat.spent_cents])
  const [mode, setMode] = useEvoMode()
  const hasBudget = cat.budget_cents > 0
  const left = cat.budget_cents - cat.spent_cents

  return (
    <div>
      <div className="flex flex-col items-center pb-5">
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

      {evo && (
        <section className="mb-3 rounded-[var(--radius-sm)] bg-surface-2 p-4">
          <div className="flex items-center justify-between gap-3">
            <h4 className="font-display text-base font-bold">Évolution</h4>
            <ModeToggle mode={mode} month={month} onChange={setMode} onPanel />
          </div>
          <p className="mt-1 text-sm text-muted">{describe(evo, mode, cat.id)}</p>
          <div className="mt-3">
            <Legend evo={evo} mode={mode} categoryId={cat.id} color={cat.color} />
          </div>
          <div className="mt-2">
            <EvolutionChart evo={evo} mode={mode} categoryId={cat.id} color={cat.color} surface="var(--surface-2)" height={180} />
          </div>
        </section>
      )}

      {ins && (
        <motion.div
          className="space-y-3"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
        >
          {ins.merchants.length > 0 && <Breakdown ins={ins} color={cat.color} icon={cat.icon} />}
          {ins.food && <FoodSplit food={ins.food} />}
          {ins.tips.length > 0 && <Tips tips={ins.tips} />}
          {ins.recommended && <Recommended ins={ins} cat={cat} color={cat.color} onSaved={onBudgetSaved} />}
        </motion.div>
      )}

      <h4 className="font-display mt-6 mb-1 px-1 text-base font-bold">Opérations</h4>
      <div className="-mx-2">
        {txs?.map((tx) => (
          <TxRow key={tx.id} tx={tx} category={byId.get(tx.category_id ?? 'autres')} onClick={() => onOpenTx(tx)} />
        ))}
        {txs?.length === 0 && <p className="py-6 text-center text-muted">Aucune dépense ce mois-ci.</p>}
      </div>
    </div>
  )
}

/** Où part l'argent : par poste (avec le détail des commerçants) ou par commerçant. */
function Breakdown({ ins, color, icon }: { ins: CategoryInsights; color: string; icon: string }) {
  const [open, setOpen] = useState<string | null>(null)
  const byGroup = ins.groups.length >= 2
  let items: ShareItem[] = byGroup ? ins.groups : ins.merchants
  if (!byGroup && items.length > 6) {
    const rest = items.slice(5)
    const spent = rest.reduce((s, x) => s + x.spent_cents, 0)
    items = [
      ...items.slice(0, 5),
      {
        key: '_rest',
        name: `${rest.length} autres`,
        spent_cents: spent,
        count: rest.reduce((s, x) => s + x.count, 0),
        share: spent / ins.spent_cents,
      },
    ]
  }
  const count = ins.merchants.reduce((s, m) => s + m.count, 0)

  return (
    <Panel title="Où part l'argent" aside={`${count} opération${count > 1 ? 's' : ''}`}>
      <StackedBar items={items} colorOf={(_, i) => shade(color, i)} />
      <ul className="mt-3 -mx-1">
        {items.map((it, i) => {
          const inside = byGroup ? ins.merchants.filter((m) => m.group === it.key) : []
          const expandable = inside.length > 1
          const isOpen = open === it.key
          const sub = byGroup
            ? inside.length === 1
              ? `${inside[0].name} · ${times(it.count)}`
              : `${inside.length} enseignes · ${times(it.count)}`
            : `${times(it.count)} · ${euros(Math.round(it.spent_cents / it.count))} en moyenne`
          return (
            <li key={it.key}>
              <button
                type="button"
                disabled={!expandable}
                onClick={() => setOpen(isOpen ? null : it.key)}
                className="flex w-full items-center gap-3 rounded-xl px-1 py-2 text-left enabled:hover:bg-surface"
              >
                <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: shade(color, i) }} />
                {!byGroup && it.key !== '_rest' && <MerchantIcon name={it.name} icon={icon} color={color} size={28} />}
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1 text-sm font-semibold">
                    <span className="truncate">{it.name}</span>
                    {expandable && (
                      <ChevronDown
                        size={15}
                        className={`shrink-0 text-muted transition-transform ${isOpen ? 'rotate-180' : ''}`}
                      />
                    )}
                  </span>
                  <span className="block truncate text-xs text-muted">{sub}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="num block text-sm font-bold">{eurosRound(it.spent_cents)}</span>
                  <span className="block text-xs text-muted">{pct(it.share)}</span>
                </span>
              </button>
              {isOpen && (
                <motion.ul
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  className="mb-1 ml-7 overflow-hidden border-l-2 pl-3"
                  style={{ borderColor: shade(color, i) }}
                >
                  {inside.map((m) => (
                    <li key={m.key} className="flex items-center justify-between gap-3 py-1.5 text-sm">
                      <span className="flex min-w-0 items-center gap-2">
                        <MerchantIcon name={m.name} icon={icon} color={color} size={24} />
                        <span className="min-w-0 truncate">
                          {m.name} <span className="text-xs text-muted">· {times(m.count)}</span>
                        </span>
                      </span>
                      <span className="num shrink-0 font-semibold">{eurosRound(m.spent_cents)}</span>
                    </li>
                  ))}
                </motion.ul>
              )}
            </li>
          )
        })}
      </ul>
    </Panel>
  )
}

const FOOD_COLORS: Record<string, string> = {
  courses: 'var(--cat-courses, #6b8f47)',
  livraison: 'var(--cat-restos, #c2562f)',
  restaurants: 'color-mix(in oklab, var(--cat-restos, #c2562f) 55%, var(--surface-2))',
  fastfood: 'var(--accent-2)',
  cafes: 'color-mix(in oklab, var(--accent-2) 50%, var(--surface-2))',
}

/** Courses et restos réunis : ce que coûte le fait de manger. */
function FoodSplit({ food }: { food: NonNullable<CategoryInsights['food']> }) {
  const courses = food.parts.find((p) => p.key === 'courses')
  const delivery = food.parts.find((p) => p.key === 'livraison')
  const outside = 1 - (courses?.share ?? 0)
  return (
    <Panel title="Pour manger, ce mois-ci" aside={eurosRound(food.total_cents)}>
      <StackedBar items={food.parts} colorOf={(it) => FOOD_COLORS[it.key] ?? 'var(--muted)'} />
      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2">
        {food.parts.map((p) => (
          <div key={p.key} className="flex min-w-0 items-center gap-2 text-sm">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: FOOD_COLORS[p.key] }} />
            <span className="min-w-0 flex-1 truncate">{p.name}</span>
            <span className="num shrink-0 font-semibold">{pct(p.share)}</span>
          </div>
        ))}
      </div>
      <p className="mt-3 text-[13px] leading-snug text-muted">
        {courses
          ? `${pct(outside)} de ton budget repas part hors des courses.`
          : 'Tout ton budget repas part hors des courses.'}
        {delivery &&
          ` La livraison à elle seule en représente ${pct(delivery.share)} (${delivery.count} commande${delivery.count > 1 ? 's' : ''}).`}
      </p>
    </Panel>
  )
}

const TONE: Record<Tip['tone'], { icon: typeof Lightbulb; color: string }> = {
  warn: { icon: TriangleAlert, color: 'var(--bad)' },
  good: { icon: CircleCheck, color: 'var(--good)' },
  info: { icon: Lightbulb, color: 'var(--accent-2)' },
}

function Tips({ tips }: { tips: Tip[] }) {
  return (
    <Panel title="Conseils">
      <ul className="space-y-3.5">
        {tips.map((t) => {
          const { icon: Icon, color } = TONE[t.tone]
          return (
            <li key={t.id} className="flex gap-3">
              <span
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full"
                style={{ background: `color-mix(in srgb, ${color} 15%, transparent)`, color }}
              >
                <Icon size={16} strokeWidth={2.2} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold leading-snug">{t.title}</div>
                <p className="mt-0.5 text-[13px] leading-snug text-muted">{t.text}</p>
                {!!t.saving_cents && t.saving_cents > 0 && (
                  <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-good/12 px-2 py-0.5 text-xs font-semibold text-good">
                    <PiggyBank size={13} /> ≈ {eurosRound(t.saving_cents)} d'économie
                  </span>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </Panel>
  )
}

/** Budget conseillé, avec l'historique des derniers mois en petites barres. */
function Recommended({
  ins,
  cat,
  color,
  onSaved,
}: {
  ins: CategoryInsights
  cat: CategorySummary
  color: string
  onSaved: () => void
}) {
  const rec = ins.recommended!
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const close = Math.abs(rec.budget_cents - cat.budget_cents) < 500
  const max = Math.max(rec.budget_cents, cat.budget_cents, ...ins.history.map((h) => h.spent_cents), 1)
  const H = 64

  const apply = async () => {
    setSaving(true)
    setRefused(null)
    try {
      await api.setBudget(cat.id, rec.budget_cents)
      setSaved(true)
      onSaved()
    } catch (e) {
      // Hausse refusée : elle ferait dépasser les revenus
      setRefused(e instanceof ApiError ? e.message : 'Le budget n’a pas été enregistré.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Panel title="Budget conseillé">
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="num font-display text-3xl font-bold">
            {eurosRound(rec.budget_cents)}
            <span className="ml-1 font-sans text-sm font-medium text-muted">/mois</span>
          </div>
          <p className="mt-1 text-[13px] leading-snug text-muted">{rec.reason}</p>
        </div>
        <div className="relative flex shrink-0 items-end gap-1.5" style={{ height: H + 18 }}>
          <div
            className="pointer-events-none absolute right-0 left-0 border-t-2 border-dashed"
            style={{ bottom: 18 + (rec.budget_cents / max) * H, borderColor: 'var(--ink)', opacity: 0.35 }}
          />
          {ins.history.map((h, i) => {
            const current = i === ins.history.length - 1
            return (
              <div key={h.month} className="flex w-7 flex-col items-center gap-1">
                <motion.div
                  className="w-full rounded-md"
                  style={{ background: current ? color : `color-mix(in oklab, ${color} 35%, var(--surface-2))` }}
                  initial={{ height: 0 }}
                  animate={{ height: Math.max(3, (h.spent_cents / max) * H) }}
                  transition={{ duration: 0.5, delay: 0.06 * i }}
                />
                <span className="text-[10px] leading-none text-muted">{monthShort(h.month)}</span>
              </div>
            )
          })}
        </div>
      </div>
      <div className="mt-3">
        {saved ? (
          <div className="flex items-center gap-2 text-sm font-semibold text-good">
            <CircleCheck size={16} /> Budget mis à jour
          </div>
        ) : close ? (
          <div className="flex items-center gap-2 text-sm text-muted">
            <CircleCheck size={16} className="text-good" /> Ton budget actuel est déjà bien calé.
          </div>
        ) : (
          <button
            onClick={apply}
            disabled={saving}
            className="w-full rounded-full bg-accent px-4 py-2.5 text-sm font-semibold text-on-accent transition-opacity disabled:opacity-60"
          >
            {cat.budget_cents > 0
              ? `Passer de ${eurosRound(cat.budget_cents)} à ${eurosRound(rec.budget_cents)}`
              : `Utiliser ce budget`}
          </button>
        )}
        {refused && <p className="mt-2 text-sm leading-snug font-medium text-bad">{refused}</p>}
      </div>
    </Panel>
  )
}
