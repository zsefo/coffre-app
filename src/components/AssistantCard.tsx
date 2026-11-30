import { Bookmark, Check, ExternalLink, KeyRound, LoaderCircle, Sparkles, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AssistantModel, AssistantStatus } from '../../shared/types'
import { api, ApiError } from '../lib/api'

/** Coût estimé d'une question (quelques allers-retours, la partie fixe relue en cache). */
const MODELS: { id: AssistantModel; name: string; hint: string }[] = [
  { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5', hint: 'Recommandé : intelligent et pas cher. Environ 3 centimes par question.' },
  { id: 'claude-haiku-5-5', name: 'Haiku 5.5', hint: 'Le moins cher, un peu moins fin. Moins d’un centime par question.' },
  { id: 'claude-opus-5-5', name: 'Opus 5.5', hint: 'Le plus fin, deux fois plus cher que Sonnet.' },
]

const usd = (n: number) => `${n.toLocaleString('fr-FR', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })} $`

/** Réglages de l'assistant : clé Claude, modèle, plafond du mois, ce qu'il a retenu. */
export function AssistantCard() {
  const [st, setSt] = useState<AssistantStatus | null>(null)
  const [key, setKey] = useState('')
  const [editingKey, setEditingKey] = useState(false)
  const [cap, setCap] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ text: string; good?: boolean } | null>(null)

  useEffect(() => {
    api.assistant().then(setSt).catch(() => setMsg({ text: 'Impossible de charger les réglages de l’assistant.' }))
  }, [])
  useEffect(() => {
    if (st) setCap(String(st.cap_usd).replace('.', ','))
  }, [st?.cap_usd]) // eslint-disable-line react-hooks/exhaustive-deps

  async function run(kind: string, fn: () => Promise<AssistantStatus | void>, ok?: string) {
    setBusy(kind)
    setMsg(null)
    try {
      const next = await fn()
      if (next) setSt(next)
      if (ok) setMsg({ text: ok, good: true })
      return true
    } catch (e) {
      setMsg({ text: e instanceof ApiError || e instanceof Error ? e.message : 'Ça n’a pas marché.' })
      return false
    } finally {
      setBusy(null)
    }
  }

  const saveKey = async () => {
    const done = await run('key', () => api.assistantConfig({ api_key: key.trim() }), 'Clé vérifiée et enregistrée : ton assistant est prêt.')
    if (done) {
      setKey('')
      setEditingKey(false)
    }
  }
  const saveCap = () => {
    const n = Number(cap.replace(',', '.'))
    if (!Number.isFinite(n) || n < 0 || n > 100) return setMsg({ text: 'Plafond entre 0 et 100 $.' })
    run('cap', () => api.assistantConfig({ cap_usd: n }), 'Plafond enregistré.')
  }

  if (!st) return <section className="card card-sm h-24 p-4" />
  const capChanged = Number(cap.replace(',', '.')) !== st.cap_usd
  const share = st.cap_usd > 0 ? Math.min(1, st.month_cost_usd / st.cap_usd) : 1

  return (
    <section id="assistant" className="card card-sm scroll-mt-6 p-4">
      <div className="flex items-center gap-4">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent/15 text-accent">
          <Sparkles size={20} />
        </span>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <h3 className="font-bold">Assistant</h3>
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${st.configured ? 'bg-good/15 text-good' : 'bg-surface-2 text-muted'}`}>
            {st.configured ? 'Prêt' : 'Clé à ajouter'}
          </span>
        </div>
      </div>
      <p className="mt-2 text-sm text-muted">
        Il répond à tes questions avec tes vraies données, te conseille et propose des changements que tu valides. Il
        fonctionne avec Claude, payé à l'usage sur ton compte Anthropic.
      </p>

      {/* Clé */}
      {st.configured && !editingKey ? (
        <div className="mt-3 flex items-center gap-3 rounded-2xl bg-surface-2 px-3 py-2.5">
          <KeyRound size={17} className="shrink-0 text-muted" />
          <p className="min-w-0 flex-1 text-sm">
            Clé Claude enregistrée <span className="num-tab text-muted">({st.key_hint})</span>
          </p>
          <button onClick={() => setEditingKey(true)} className="text-sm font-semibold text-accent">
            Changer
          </button>
          <button
            onClick={() => run('remove', () => api.assistantRemoveKey(), 'Clé retirée.')}
            disabled={!!busy}
            className="text-sm font-semibold text-muted"
          >
            Retirer
          </button>
        </div>
      ) : (
        <div className="mt-3 rounded-2xl bg-surface-2 p-3">
          {!st.configured && (
            <ol className="mb-3 list-decimal space-y-1.5 pl-5 text-[13px] leading-snug marker:font-semibold marker:text-muted">
              <li>
                Crée un compte sur{' '}
                <a href="https://platform.claude.com" target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-semibold text-accent">
                  platform.claude.com <ExternalLink size={12} />
                </a>
                .
              </li>
              <li>Dans Billing, ajoute du crédit : 5 $ suffisent pour des mois.</li>
              <li>Dans API keys, crée une clé et copie-la (elle commence par « sk-ant- »).</li>
              <li>Colle-la ici. Elle reste sur ton serveur et n'est jamais réaffichée.</li>
            </ol>
          )}
          <div className="flex gap-2">
            <input
              type="password"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="sk-ant-…"
              autoComplete="off"
              spellCheck={false}
              aria-label="Clé Claude"
              className="min-w-0 flex-1 rounded-full border border-line bg-surface px-4 py-2 text-sm outline-none focus:border-accent"
            />
            <button
              onClick={saveKey}
              disabled={!key.trim() || !!busy}
              className="flex items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent disabled:opacity-50"
            >
              {busy === 'key' ? <LoaderCircle size={15} className="animate-spin" /> : <Check size={15} />} Enregistrer
            </button>
            {editingKey && (
              <button onClick={() => setEditingKey(false)} aria-label="Annuler" className="grid h-9 w-9 place-items-center rounded-full text-muted">
                <X size={17} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Modèle */}
      <fieldset className="mt-4">
        <legend className="text-sm font-bold">Modèle</legend>
        <div className="mt-2 space-y-1.5">
          {MODELS.map((m) => (
            <label
              key={m.id}
              className={`flex cursor-pointer items-start gap-3 rounded-2xl border px-3 py-2.5 ${st.model === m.id ? 'border-accent bg-accent/5' : 'border-line'}`}
            >
              <input
                type="radio"
                name="assistant-model"
                checked={st.model === m.id}
                onChange={() => run('model', () => api.assistantConfig({ model: m.id }))}
                className="mt-1 accent-[var(--accent)]"
              />
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{m.name}</span>
                <span className="block text-[13px] leading-snug text-muted">{m.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {/* Plafond */}
      <div className="mt-4">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-sm font-bold">Plafond par mois</p>
          <p className="num-tab text-sm text-muted">
            Ce mois : <span className="font-semibold text-ink">{usd(st.month_cost_usd)}</span> sur {usd(st.cap_usd)}
          </p>
        </div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--track)]" aria-hidden>
          <div className={`h-full rounded-full ${share >= 1 ? 'bg-bad' : 'bg-accent'}`} style={{ width: `${Math.max(share * 100, share > 0 ? 2 : 0)}%` }} />
        </div>
        <div className="mt-2 flex items-center gap-2">
          <div className="flex items-center rounded-full border border-line bg-surface pr-3 focus-within:border-accent">
            <input
              value={cap}
              onChange={(e) => setCap(e.target.value)}
              inputMode="decimal"
              aria-label="Plafond en dollars"
              className="num-tab w-20 bg-transparent py-2 pl-4 text-sm outline-none"
            />
            <span className="text-sm text-muted">$</span>
          </div>
          {capChanged && (
            <button
              onClick={saveCap}
              disabled={!!busy}
              className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent disabled:opacity-50"
            >
              Enregistrer
            </button>
          )}
        </div>
        <p className="mt-1.5 text-[13px] leading-snug text-muted">
          Une fois atteint, l'assistant se met en pause jusqu'au mois suivant. Tu peux aussi fixer une limite de dépense
          dans la console Anthropic (Limits).
        </p>
      </div>

      {/* Notes */}
      {st.notes.length > 0 && (
        <div className="mt-4">
          <p className="text-sm font-bold">Ce qu'il a retenu</p>
          <ul className="mt-2 space-y-1.5">
            {st.notes.map((n) => (
              <li key={n.id} className="flex items-start gap-2 rounded-2xl bg-surface-2 px-3 py-2 text-sm">
                <Bookmark size={14} className="mt-0.5 shrink-0 text-muted" />
                <span className="min-w-0 flex-1 leading-snug">{n.text}</span>
                <button
                  onClick={() =>
                    run('note', async () => {
                      await api.assistantForget(n.id)
                      return { ...st, notes: st.notes.filter((x) => x.id !== n.id) }
                    })
                  }
                  aria-label="Oublier"
                  className="text-muted hover:text-ink"
                >
                  <X size={15} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {msg && <p className={`mt-3 text-sm font-medium ${msg.good ? 'text-good' : 'text-bad'}`}>{msg.text}</p>}
    </section>
  )
}
