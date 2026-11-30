import { motion } from 'motion/react'
import { useState } from 'react'
import { ArrowDownLeft } from 'lucide-react'
import { brandOf } from '../../shared/brands'
import type { Category, IncomeSource, IncomeSummary, Transaction } from '../../shared/types'
import { Initials, MerchantIcon } from '../components/MerchantIcon'
import { Panel, StackedBar } from '../components/Panel'
import { TxRow } from '../components/TxRow'
import { api, useData } from '../lib/api'
import { eurosRound, monthLabel, monthShort } from '../lib/format'

const GOOD = 'var(--good)'
const SPENT = 'var(--accent)'
const pct = (x: number) => `${Math.round(x * 100)} %`
const greens = (i: number) => `color-mix(in oklab, var(--good) ${[100, 70, 48, 32, 22][Math.min(i, 4)]}%, var(--surface-2))`

/** Tout ce qui est rentré dans le mois : par source, comparé aux dépenses, et les opérations. */
export function IncomeDetail({
  month,
  byId,
  onOpenTx,
}: {
  month: string
  byId: Map<string, Category>
  onOpenTx: (tx: Transaction) => void
}) {
  const { data } = useData(() => api.income(month), [month])
  const monthName = monthLabel(month).split(' ')[0].toLowerCase()

  return (
    <div>
      <div className="flex flex-col items-center pb-5 text-center">
        <span className="grid h-16 w-16 place-items-center rounded-full bg-good/15 text-good">
          <ArrowDownLeft size={30} strokeWidth={2.2} />
        </span>
        <h3 className="mt-3 text-xl font-bold">Revenus de {monthName}</h3>
        <div className="num mt-1 text-3xl font-bold text-good">{data ? eurosRound(data.total_cents) : '…'}</div>
        {data && data.regular_cents > 0 && (
          <div className="mt-1 text-sm text-muted">
            D'habitude, <span className="num font-semibold text-ink">{eurosRound(data.regular_cents)}</span> réguliers
            par mois
          </div>
        )}
      </div>

      {data && (
        <motion.div
          className="space-y-3"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
        >
          <div className="grid grid-cols-3 gap-2">
            <Mini label="Rentré" value={eurosRound(data.total_cents)} tone="good" />
            <Mini label="Dépensé" value={eurosRound(data.expense_cents)} />
            <Mini
              label="Solde"
              value={`${data.balance_cents >= 0 ? '+' : '−'}${eurosRound(Math.abs(data.balance_cents))}`}
              tone={data.balance_cents >= 0 ? 'good' : 'bad'}
            />
          </div>

          {data.sources.length > 0 && <Sources data={data} />}
          {data.history.length >= 2 && <History data={data} />}
        </motion.div>
      )}

      <h4 className="font-display mt-6 mb-1 px-1 text-base font-bold">Opérations</h4>
      <div className="-mx-2">
        {data?.transactions.map((tx) => (
          <TxRow key={tx.id} tx={tx} category={byId.get(tx.category_id ?? 'revenus')} onClick={() => onOpenTx(tx)} />
        ))}
        {data?.transactions.length === 0 && (
          <p className="py-6 text-center text-muted">Rien n'est encore rentré ce mois-ci.</p>
        )}
      </div>
    </div>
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

/** Les organismes ont un logo ; une personne a ses initiales. */
const INSTITUTIONS = new Set(['caf', 'cpam', 'francetravail'])

function SourceIcon({ source }: { source: IncomeSource }) {
  if (INSTITUTIONS.has(source.key) && brandOf(source.name)) return <MerchantIcon name={source.name} icon="arrow-down-left" color={GOOD} size={36} />
  return <Initials name={source.name} color={GOOD} size={36} />
}

/** D'où vient l'argent du mois. */
function Sources({ data }: { data: IncomeSummary }) {
  const count = data.sources.reduce((s, x) => s + x.count, 0)
  return (
    <Panel title="D'où vient l'argent" aside={`${count} versement${count > 1 ? 's' : ''}`}>
      <StackedBar
        items={data.sources.map((s) => ({ ...s, spent_cents: s.total_cents }))}
        colorOf={(_, i) => greens(i)}
      />
      <ul className="mt-3 -mx-1 space-y-0.5">
        {data.sources.map((s, i) => (
          <li key={s.key} className="flex items-center gap-3 px-1 py-1.5">
            <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: greens(i) }} />
            <SourceIcon source={s} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{s.name}</span>
              <span className="block truncate text-xs text-muted">
                {s.count} versement{s.count > 1 ? 's' : ''} ·{' '}
                {s.regular && s.monthly_cents ? `régulier, ~${eurosRound(s.monthly_cents)}/mois` : 'ponctuel'}
              </span>
            </span>
            <span className="shrink-0 text-right">
              <span className="num block text-sm font-bold">{eurosRound(s.total_cents)}</span>
              <span className="block text-xs text-muted">{pct(s.share)}</span>
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

/** Rentré et dépensé, mois par mois : touche un mois pour voir les chiffres. */
function History({ data }: { data: IncomeSummary }) {
  const [sel, setSel] = useState(data.history.length - 1)
  const H = 96
  const max = Math.max(1, ...data.history.flatMap((h) => [h.income_cents, h.expense_cents]))
  const past = data.history.slice(0, -1)
  const avgIn = past.length ? past.reduce((s, h) => s + h.income_cents, 0) / past.length : 0
  const avgOut = past.length ? past.reduce((s, h) => s + h.expense_cents, 0) / past.length : 0
  const h = data.history[sel]
  const diff = h.income_cents - h.expense_cents

  return (
    <Panel title="Mois par mois">
      <div className="mb-3 flex gap-4 text-xs text-muted">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: GOOD }} /> Rentré
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: SPENT }} /> Dépensé
        </span>
      </div>
      <div className="flex items-end justify-between gap-1" style={{ height: H + 20 }}>
        {data.history.map((m, i) => (
          <button
            key={m.month}
            type="button"
            onClick={() => setSel(i)}
            onPointerEnter={(e) => e.pointerType === 'mouse' && setSel(i)}
            aria-label={`${monthLabel(m.month)} : ${eurosRound(m.income_cents)} rentrés, ${eurosRound(m.expense_cents)} dépensés`}
            className={`flex h-full flex-1 flex-col items-center justify-end gap-1 rounded-lg px-0.5 pt-1 transition-colors ${i === sel ? 'bg-surface' : ''}`}
          >
            <span className="flex w-full items-end justify-center gap-[2px]">
              {[m.income_cents, m.expense_cents].map((v, j) => (
                <motion.span
                  key={j}
                  className="block w-[42%] max-w-4 rounded-t-[4px]"
                  style={{ background: j === 0 ? GOOD : SPENT, opacity: i === sel ? 1 : 0.55 }}
                  initial={{ height: 0 }}
                  animate={{ height: Math.max(2, (v / max) * H) }}
                  transition={{ duration: 0.5, delay: 0.04 * i }}
                />
              ))}
            </span>
            <span className={`text-[10px] leading-none ${i === sel ? 'font-semibold text-ink' : 'text-muted'}`}>
              {monthShort(m.month)}
            </span>
          </button>
        ))}
      </div>
      <p className="mt-3 text-[13px] leading-snug text-muted">
        <span className="font-semibold text-ink">{monthLabel(h.month)}</span> :{' '}
        <span className="num">{eurosRound(h.income_cents)}</span> rentrés,{' '}
        <span className="num">{eurosRound(h.expense_cents)}</span> dépensés
        {h.income_cents > 0 || h.expense_cents > 0
          ? diff >= 0
            ? `, ${eurosRound(diff)} de reste.`
            : `, ${eurosRound(-diff)} de plus que ce qui est rentré.`
          : '.'}
        {past.length >= 2 &&
          ` En moyenne sur les mois d'avant : ${eurosRound(avgIn)} rentrés pour ${eurosRound(avgOut)} dépensés.`}
      </p>
    </Panel>
  )
}
