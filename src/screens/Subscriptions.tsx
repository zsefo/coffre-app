import { TrendingUp } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { Category, Subscription } from '../../shared/types'
import { Sheet } from '../components/Sheet'
import { api, useData } from '../lib/api'
import { cadenceLabel, cadenceShortLabel, daysUntil, euros, eurosRound, onDay, shortDay, whenLabel } from '../lib/format'
import { MerchantIcon } from '../components/MerchantIcon'

export function Subscriptions({ categories }: { categories: Category[] }) {
  const { data, error, reload } = useData(() => api.subscriptions(), [])
  const [open, setOpen] = useState<Subscription | null>(null)
  const byId = useMemo(() => new Map(categories.map((k) => [k.id, k])), [categories])

  if (error) return <p className="text-bad">{error}</p>
  if (!data) return null

  const active = data.filter((s) => s.active)
  const ended = data.filter((s) => s.ended_on)
  const stopped = data.filter((s) => !s.active && !s.ended_on)
  // Loyer, énergie… : des charges fixes plutôt que des abonnements. Les outils de Decrocho sont comptés à part.
  const isBill = (s: Subscription) => s.category_id === 'logement'
  const isPro = (s: Subscription) => s.category_id === 'decrocho'
  const subsOnly = active.filter((s) => !isBill(s) && !isPro(s))
  const bills = active.filter(isBill)
  const pro = active.filter(isPro)
  const monthly = subsOnly.reduce((t, s) => t + s.monthly_cents, 0)
  const billsMonthly = bills.reduce((t, s) => t + s.monthly_cents, 0)
  const proMonthly = pro.reduce((t, s) => t + s.monthly_cents, 0)
  const upcoming = active
    .filter((s) => !s.variable && daysUntil(s.next_date) >= 0 && daysUntil(s.next_date) <= 30)
    .sort((a, b) => a.next_date.localeCompare(b.next_date))
  const raises = active.filter((s) => (s.price_change_cents ?? 0) > 0)

  if (data.length === 0) {
    return (
      <div className="card p-8 text-center text-muted">
        Aucun abonnement repéré pour l'instant. Ils apparaîtront ici automatiquement dès qu'un même prélèvement
        reviendra régulièrement. Pour en ajouter un tout de suite, ouvre une de ses opérations et touche « C'est un
        abonnement ».
      </div>
    )
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:items-start">
      <div className="space-y-5">
        <section className="card p-6 text-center">
          <div className="label text-sm font-medium text-muted">Tes abonnements te coûtent</div>
          <div className="num font-display mt-1 text-5xl font-bold">{eurosRound(monthly)}</div>
          <div className="mt-1 text-muted">
            par mois, soit <b className="num text-ink">{eurosRound(monthly * 12)}</b> par an
          </div>
          <div className="mt-3 text-sm text-muted">
            {subsOnly.length} abonnement{subsOnly.length > 1 ? 's' : ''} actif{subsOnly.length > 1 ? 's' : ''}
            {bills.length > 0 && (
              <>
                {' '}
                · plus <b className="num text-ink">{eurosRound(billsMonthly)}</b> de charges fixes
              </>
            )}
            {pro.length > 0 && (
              <>
                {' '}
                · et <b className="num text-ink">{eurosRound(proMonthly)}</b> pour Decrocho
              </>
            )}
          </div>
        </section>

        {raises.map((s) => (
          <button
            key={s.key}
            onClick={() => setOpen(s)}
            className="card card-sm flex w-full items-center gap-3 p-4 text-left"
            style={{ borderColor: 'color-mix(in srgb, var(--bad) 45%, transparent)' }}
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-bad/15 text-bad">
              <TrendingUp size={20} />
            </span>
            <span className="text-sm">
              <b>{s.name}</b> a augmenté de <b className="num">{euros(s.price_change_cents!)}</b> : tu paies
              maintenant <b className="num">{euros(s.amount_cents)}</b>.
            </span>
          </button>
        ))}

        {upcoming.length > 0 && (
          <section className="card p-3">
            <h2 className="font-display px-2 pt-2 pb-1 text-lg font-bold">Prélèvements à venir (30 jours)</h2>
            {upcoming.map((s) => (
              <button
                key={s.key}
                onClick={() => setOpen(s)}
                className="flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 text-left hover:bg-surface-2"
              >
                <DateChip iso={s.next_date} />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{s.name}</div>
                  <div className="text-sm text-muted">{whenLabel(s.next_date)}</div>
                </div>
                <div className="num font-semibold">{euros(s.amount_cents)}</div>
              </button>
            ))}
            <div className="flex justify-between border-t border-line px-2 pt-3 pb-1 text-sm text-muted">
              <span>Total à venir</span>
              <span className="num font-semibold text-ink">
                {euros(upcoming.reduce((t, s) => t + s.amount_cents, 0))}
              </span>
            </div>
          </section>
        )}
      </div>

      <div className="space-y-5">
        {subsOnly.length > 0 && <SubList title="Abonnements" subs={subsOnly} byId={byId} onOpen={setOpen} />}
        {pro.length > 0 && (
          <SubList
            title="Pour Decrocho"
            hint={`Les outils du projet : ${eurosRound(proMonthly)} par mois, ${eurosRound(proMonthly * 12)} par an.`}
            subs={pro}
            byId={byId}
            onOpen={setOpen}
          />
        )}
        {bills.length > 0 && (
          <SubList title="Charges fixes" hint="Loyer, énergie…" subs={bills} byId={byId} onOpen={setOpen} />
        )}
        {stopped.length > 0 && (
          <SubList
            title="Peut-être arrêtés"
            hint="Plus de prélèvement depuis un moment : touche-en un pour confirmer."
            subs={stopped}
            byId={byId}
            onOpen={setOpen}
            dim
          />
        )}
        {ended.length > 0 && (
          <SubList
            title="Arrêtés"
            hint="Ils reviennent tout seuls s'ils sont de nouveau prélevés."
            subs={ended}
            byId={byId}
            onOpen={setOpen}
            dim
          />
        )}
        <p className="px-2 text-center text-sm text-muted">
          Il en manque un ? Ouvre une de ses opérations et touche « C'est un abonnement ».
        </p>
      </div>

      <Sheet open={!!open} onClose={() => setOpen(null)}>
        {open && (
          <SubDetail
            sub={open}
            category={byId.get(open.category_id ?? 'autres')}
            onAction={async (action) => {
              if (action === 'hide') await api.hideSubscription(open.key)
              else if (action === 'end') await api.endSubscription(open.key)
              else await api.resetSubscription(open.key)
              setOpen(null)
              reload()
            }}
          />
        )}
      </Sheet>
    </div>
  )
}

function DateChip({ iso }: { iso: string }) {
  const d = new Date(`${iso}T00:00:00Z`)
  return (
    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-surface-2 leading-none">
      <span className="text-center">
        <span className="num block text-base font-bold">{d.getUTCDate()}</span>
        <span className="block text-[10px] font-semibold text-muted uppercase">
          {new Intl.DateTimeFormat('fr-FR', { month: 'short', timeZone: 'UTC' }).format(d).replace('.', '')}
        </span>
      </span>
    </span>
  )
}

function SubList({
  title,
  hint,
  subs,
  byId,
  onOpen,
  dim,
}: {
  title: string
  hint?: string
  subs: Subscription[]
  byId: Map<string, Category>
  onOpen: (s: Subscription) => void
  dim?: boolean
}) {
  return (
    <section className={`card p-3 ${dim ? 'opacity-70' : ''}`}>
      <h2 className="font-display px-2 pt-2 text-lg font-bold">{title}</h2>
      {hint && <p className="px-2 text-sm text-muted">{hint}</p>}
      <div className="mt-1">
        {subs.map((s) => {
          const k = byId.get(s.category_id ?? 'autres')
          return (
            <button
              key={s.key}
              onClick={() => onOpen(s)}
              className="flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 text-left hover:bg-surface-2"
            >
              <MerchantIcon name={s.name} icon={k?.icon ?? 'repeat'} color={k?.color ?? 'var(--accent)'} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">{s.name}</div>
                <div className="truncate text-sm text-muted">
                  {s.variable ? "selon l'usage" : cadenceShortLabel(s.cadence)}
                  {s.ended_on
                    ? ` · arrêté ${onDay(s.ended_on)}`
                    : s.active && !s.variable
                      ? ` · ${whenLabel(s.next_date)}`
                      : ` · dernier ${onDay(s.last_date)}`}
                </div>
              </div>
              <div className="text-right">
                <div className="num font-semibold">{s.variable ? `≈ ${euros(s.monthly_cents)}` : euros(s.amount_cents)}</div>
                {(s.cadence !== 'monthly' || s.variable) && (
                  <div className="num text-xs text-muted">{s.variable ? 'par mois' : `${euros(s.monthly_cents)}/mois`}</div>
                )}
              </div>
            </button>
          )
        })}
      </div>
    </section>
  )
}

function SubDetail({
  sub,
  category,
  onAction,
}: {
  sub: Subscription
  category?: Category
  onAction: (action: 'hide' | 'end' | 'reset') => void
}) {
  const yearTotal = sub.history
    .filter((h) => !h.extra && daysUntil(h.date) > -365)
    .reduce((t, h) => t + h.amount_cents, 0)
  return (
    <div>
      <div className="flex flex-col items-center pb-5 text-center">
        <MerchantIcon name={sub.name} icon={category?.icon ?? 'repeat'} color={category?.color ?? 'var(--accent)'} size={64} />
        <h3 className="font-display mt-3 text-xl font-bold">{sub.name}</h3>
        <div className="num mt-1 text-3xl font-bold">{sub.variable ? `≈ ${euros(sub.monthly_cents)}` : euros(sub.amount_cents)}</div>
        <div className="text-sm text-muted">{sub.variable ? "par mois en moyenne, selon l'usage" : cadenceLabel(sub.cadence)}</div>
      </div>
      {sub.ended_on && (
        <p className="mb-3 rounded-2xl bg-surface-2 px-3 py-2.5 text-center text-sm">
          Arrêté {onDay(sub.ended_on)}. S'il est de nouveau prélevé, il reviendra tout seul dans tes abonnements.
        </p>
      )}
      {!sub.ended_on && sub.count === 1 && (
        <p className="mb-3 rounded-2xl bg-surface-2 px-3 py-2.5 text-center text-sm text-muted">
          Un seul paiement pour l'instant : on suppose qu'il revient chaque mois.
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Info
          label={sub.active && !sub.variable ? 'Prochain' : 'Dernier'}
          value={sub.active && !sub.variable ? whenLabel(sub.next_date) : shortDay(sub.last_date)}
        />
        <Info label="Sur 12 mois" value={euros(yearTotal)} />
      </div>
      {sub.extras.count > 0 && (
        <p className="mt-3 rounded-2xl bg-surface-2 px-3 py-2.5 text-center text-sm text-muted">
          En plus, {sub.extras.count} achat{sub.extras.count > 1 ? 's' : ''} ponctuel{sub.extras.count > 1 ? 's' : ''} chez{' '}
          {sub.name} sur 12 mois (<b className="num text-ink">{euros(sub.extras.total_cents)}</b>), pas compté
          {sub.extras.count > 1 ? 's' : ''} dans l'abonnement.
        </p>
      )}
      <h4 className="mt-5 mb-1 text-sm font-semibold text-muted">Historique</h4>
      <div>
        {sub.history.map((h, i) => {
          const prev = sub.history.slice(i + 1).find((x) => !x.extra)
          const up = !h.extra && !sub.variable && prev && h.amount_cents > prev.amount_cents
          return (
            <div key={`${h.date}-${i}`} className={`flex justify-between border-b border-line py-2.5 text-sm last:border-0 ${h.extra ? 'text-muted' : ''}`}>
              <span>
                {shortDay(h.date)}
                {h.extra && <span className="ml-2 rounded-full bg-surface-2 px-2 py-0.5 text-xs font-semibold">ponctuel</span>}
              </span>
              <span className={`num font-semibold ${up ? 'text-bad' : ''}`}>
                {up && '↑ '}
                {euros(h.amount_cents)}
              </span>
            </div>
          )
        })}
      </div>
      <div className="mt-5 space-y-2">
        {sub.ended_on ? (
          <SheetButton onClick={() => onAction('reset')}>Je ne l'ai pas arrêté</SheetButton>
        ) : (
          <SheetButton onClick={() => onAction('end')} strong>
            {sub.active ? "Je l'ai arrêté" : "Oui, je l'ai arrêté"}
          </SheetButton>
        )}
        {sub.source === 'manual' ? (
          <SheetButton onClick={() => onAction('reset')}>Retirer de mes abonnements</SheetButton>
        ) : (
          <SheetButton onClick={() => onAction('hide')}>Ce n'est pas un abonnement</SheetButton>
        )}
      </div>
    </div>
  )
}

function SheetButton({ onClick, strong, children }: { onClick: () => void; strong?: boolean; children: string }) {
  return (
    <button
      onClick={onClick}
      className={`h-12 w-full rounded-2xl border font-semibold hover:bg-surface-2 ${strong ? 'border-ink/25 text-ink' : 'border-line text-muted'}`}
    >
      {children}
    </button>
  )
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-surface-2 px-3 py-2.5 text-center">
      <div className="label text-xs text-muted">{label}</div>
      <div className="num mt-0.5 font-bold">{value}</div>
    </div>
  )
}
