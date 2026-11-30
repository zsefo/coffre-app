import { ChevronRight, Sparkles } from 'lucide-react'
import { api, useData } from '../lib/api'
import { openAssistant } from './Assistant'

/** Le mot du jour de l'assistant, en haut de l'accueil (ou une invitation à l'activer). */
export function DailyNote({ onSettings }: { onSettings: () => void }) {
  const { data } = useData(() => api.assistantToday(), [])
  if (!data) return null

  if (!data.configured) {
    return (
      <section className="card card-sm flex items-center gap-3 p-4 lg:col-span-2">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent/15 text-accent">
          <Sparkles size={19} />
        </span>
        <p className="min-w-0 flex-1 text-sm leading-snug">
          <span className="font-bold">Nouveau : ton assistant.</span>{' '}
          <span className="text-muted">Il connaît tes comptes, répond à tes questions et te conseille.</span>
        </p>
        <button onClick={onSettings} className="shrink-0 rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent">
          Activer
        </button>
      </section>
    )
  }
  if (!data.text) return null

  return (
    <section className="card card-sm p-4 lg:col-span-2">
      <div className="flex gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent/15 text-accent">
          <Sparkles size={19} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="label text-xs font-semibold text-muted">Le mot du jour</p>
          <p className="mt-0.5 leading-snug">{data.text}</p>
          <button
            onClick={() => openAssistant(`Tu peux m'en dire plus ? « ${data.text} »`)}
            className="mt-2 inline-flex items-center gap-0.5 text-sm font-semibold text-accent"
          >
            En parler <ChevronRight size={16} />
          </button>
        </div>
      </div>
    </section>
  )
}
