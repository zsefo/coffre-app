import { Check, Repeat } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Category, Transaction } from '../../shared/types'
import { api } from '../lib/api'
import { dayLabel, signedEuros } from '../lib/format'
import { CategoryIcon } from '../lib/icons'
import { Sheet } from './Sheet'

/** Détail d'une opération + changement de catégorie. */
export function TxSheet({
  tx,
  categories,
  onClose,
  onSaved,
}: {
  tx: Transaction | null
  categories: Category[]
  onClose: () => void
  onSaved: () => void
}) {
  const [choice, setChoice] = useState<string | null>(null)
  const [remember, setRemember] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [subAdded, setSubAdded] = useState(false)

  useEffect(() => {
    setChoice(tx?.category_id ?? null)
    setRemember(true)
    setError(null)
    setSubAdded(false)
  }, [tx])

  async function markSubscription() {
    if (!tx) return
    try {
      await api.addSubscription(tx.merchant, tx.label)
      setSubAdded(true)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const name = tx?.merchant ?? tx?.label ?? ''
  const changed = !!tx && choice !== null && choice !== tx.category_id

  async function save() {
    if (!tx || !choice) return
    setSaving(true)
    try {
      await api.setCategory(tx.id, choice, remember)
      onSaved()
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet open={!!tx} onClose={onClose}>
      {tx && (
        <div>
          <div className="pb-5 text-center">
            <div className="text-sm text-muted">{dayLabel(tx.booked_at)}</div>
            <div className={`num mt-1 text-4xl font-bold ${tx.amount_cents > 0 ? 'text-good' : ''}`}>
              {signedEuros(tx.amount_cents)}
            </div>
            <div className="mt-1 text-lg font-semibold">{name}</div>
            {tx.merchant && tx.label !== tx.merchant && <div className="text-sm text-muted">{tx.label}</div>}
            {tx.status === 'pending' && (
              <span className="mt-2 inline-block rounded-full bg-surface-2 px-3 py-1 text-xs font-semibold text-muted">
                En attente
              </span>
            )}
          </div>

          <h4 className="mb-2 text-sm font-semibold text-muted">Catégorie</h4>
          <div className="grid grid-cols-3 gap-2">
            {categories.map((k) => {
              const active = choice === k.id
              return (
                <button
                  key={k.id}
                  onClick={() => setChoice(k.id)}
                  className={`relative flex flex-col items-center gap-1.5 rounded-2xl border px-2 py-3 text-xs font-semibold transition-colors ${
                    active ? 'border-transparent' : 'border-line hover:bg-surface-2'
                  }`}
                  style={active ? { background: `color-mix(in srgb, ${k.color} 15%, transparent)`, boxShadow: `inset 0 0 0 2px ${k.color}` } : undefined}
                >
                  <CategoryIcon icon={k.icon} color={k.color} size={20} />
                  <span className="line-clamp-2 text-center leading-tight">{k.name}</span>
                  {active && (
                    <Check size={14} className="absolute top-2 right-2" color={k.color} strokeWidth={3} />
                  )}
                </button>
              )
            })}
          </div>

          {changed && (
            <label className="mt-4 flex cursor-pointer items-center gap-3 rounded-2xl bg-surface-2 p-3 text-sm">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
                className="h-5 w-5 accent-[var(--accent)]"
              />
              <span>
                Toujours classer <b>« {name} »</b> ici
              </span>
            </label>
          )}

          {error && <p className="mt-3 text-sm text-bad">{error}</p>}

          <button
            disabled={!changed || saving}
            onClick={save}
            className="mt-5 h-12 w-full rounded-2xl bg-accent font-bold text-on-accent transition-opacity disabled:opacity-30"
          >
            {saving ? 'Enregistrement…' : 'Enregistrer'}
          </button>

          {tx.amount_cents < 0 && (
            <button
              onClick={markSubscription}
              disabled={subAdded}
              className="mt-2 flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-line font-semibold text-muted hover:bg-surface-2 disabled:text-good"
            >
              {subAdded ? <Check size={17} strokeWidth={2.5} /> : <Repeat size={17} />}
              {subAdded ? 'Ajouté à tes abonnements' : "C'est un abonnement"}
            </button>
          )}
        </div>
      )}
    </Sheet>
  )
}
