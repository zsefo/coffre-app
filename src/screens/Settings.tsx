import { Bell, Check, Clock, FileUp, Landmark, LogOut, Palette, ShieldCheck, Smartphone } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { api, ApiError } from '../lib/api'
import { shortDay } from '../lib/format'
import { applyTheme, THEMES, type ThemeId } from '../lib/theme'
import type { MonthSummary } from '../../shared/types'

export function Settings({
  summary,
  onLogout,
  onImported,
}: {
  summary: MonthSummary
  onLogout: () => void
  onImported: () => void
}) {
  return (
    <div className="space-y-3">
      <Card
        icon={<Landmark size={20} />}
        title="Revolut"
        badge={summary.last_sync ? 'Connecté' : 'Pas encore connecté'}
        badgeTone={summary.last_sync ? 'good' : undefined}
      >
        {summary.last_sync
          ? `Dernière synchro : ${new Date(summary.last_sync).toLocaleString('fr-FR')}`
          : 'Prochaine étape : relier ton compte en lecture seule via Enable Banking.'}
      </Card>
      <ImportCard onImported={onImported} />
      <ThemePicker />
      <Card icon={<Clock size={20} />} title="Synchronisation">
        4 fois par jour (9 h, 13 h, 19 h et 23 h) et à chaque ouverture de l'app.
      </Card>
      <Card icon={<Bell size={20} />} title="Notifications" badge="Bientôt">
        Nouvelle dépense, budget à 80 % et 100 %, bilan de la semaine.
      </Card>
      <Card icon={<ShieldCheck size={20} />} title="Sécurité">
        Code à 8 chiffres, demandé une fois par appareil puis mémorisé 30 jours. Après 5 essais ratés, l'accès
        est bloqué 15 minutes, puis de plus en plus longtemps.
      </Card>
      <Card icon={<Smartphone size={20} />} title="Installer sur l'iPhone">
        Dans Safari, touche le bouton Partager puis « Sur l'écran d'accueil ». Coffre s'ouvrira alors en plein écran
        comme une vraie app.
      </Card>
      <button
        onClick={onLogout}
        className="flex w-full items-center justify-center gap-2 card card-sm p-4 font-semibold text-bad hover:bg-surface-2"
      >
        <LogOut size={18} /> Verrouiller cet appareil
      </button>
      {summary.demo && (
        <p className="px-2 pt-2 text-center text-xs text-muted">
          Les montants affichés sont des données de démonstration.
        </p>
      )}
    </div>
  )
}

function Card({
  icon,
  title,
  badge,
  badgeTone,
  children,
}: {
  icon: ReactNode
  title: string
  badge?: string
  badgeTone?: 'good'
  children: ReactNode
}) {
  return (
    <section className="flex gap-4 card card-sm p-4">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-surface-2 text-accent">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-bold">{title}</h3>
          {badge && (
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                badgeTone === 'good' ? 'bg-good/15 text-good' : 'bg-surface-2 text-muted'
              }`}
            >
              {badge}
            </span>
          )}
        </div>
        <p className="mt-1 text-sm text-muted">{children}</p>
      </div>
    </section>
  )
}

const SWATCHES: Record<ThemeId, [string, string, string]> = {
  nuit: ['#0b0b10', '#8b7bff', '#5eead4'],
  aurora: ['#2a1250', '#ff7ad9', '#7cc7ff'],
  papier: ['#f3ede3', '#c2562f', '#e0a24a'],
  neon: ['#000000', '#c6ff3d', '#3dffd0'],
}

function ThemePicker() {
  const [current, setCurrent] = useState(
    () => (document.documentElement.dataset.theme as ThemeId | undefined) ?? 'papier',
  )
  return (
    <section className="card card-sm p-4">
      <div className="flex items-center gap-4">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-surface-2 text-accent">
          <Palette size={20} />
        </span>
        <h3 className="font-bold">Apparence</h3>
      </div>
      <div className="mt-3 grid grid-cols-4 gap-2">
        {THEMES.map((t) => {
          const [bg, a, b] = SWATCHES[t.id]
          const active = current === t.id
          return (
            <button
              key={t.id}
              onClick={() => {
                applyTheme(t.id)
                setCurrent(t.id)
              }}
              className={`flex flex-col items-center gap-1.5 rounded-2xl border p-2 text-xs font-semibold ${
                active ? 'border-accent' : 'border-line'
              }`}
            >
              <span className="relative grid h-11 w-full place-items-center rounded-xl" style={{ background: bg }}>
                <span
                  className="h-6 w-6 rounded-full"
                  style={{ background: `conic-gradient(${a}, ${b}, ${a})`, mask: 'radial-gradient(circle, transparent 45%, #000 47%)', WebkitMask: 'radial-gradient(circle, transparent 45%, #000 47%)' }}
                />
                {active && <Check size={14} className="absolute top-1 right-1 text-accent" strokeWidth={3} />}
              </span>
              {t.name}
            </button>
          )
        })}
      </div>
    </section>
  )
}

/** Import d'un relevé Revolut (CSV) pour avoir l'historique sans attendre la connexion bancaire. */
function ImportCard({ onImported }: { onImported: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [state, setState] = useState<{ kind: 'idle' | 'busy' | 'done' | 'error'; text?: string }>({ kind: 'idle' })

  async function onFile(file: File | undefined) {
    if (!file) return
    setState({ kind: 'busy' })
    try {
      const r = await api.importRevolut(await file.text())
      const period = r.from && r.to ? ` (du ${shortDay(r.from)} au ${shortDay(r.to)})` : ''
      setState({
        kind: 'done',
        text:
          r.imported > 0
            ? `${r.imported} opération${r.imported > 1 ? 's' : ''} ajoutée${r.imported > 1 ? 's' : ''}${period}.`
            : `Rien de nouveau : ces opérations étaient déjà là${period}.`,
      })
      onImported()
    } catch (e) {
      setState({ kind: 'error', text: e instanceof ApiError ? e.message : "L'import a échoué." })
    } finally {
      if (input.current) input.current.value = ''
    }
  }

  return (
    <section className="card card-sm p-4">
      <div className="flex gap-4">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent/15 text-accent">
          <FileUp size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="font-semibold">Importer un relevé Revolut</div>
          <p className="mt-0.5 text-sm text-muted">
            {'Dans Revolut : touche ton compte, puis «\u00a0…\u00a0» et «\u00a0Relevé\u00a0», format Excel (CSV). Chaque opération est classée automatiquement, et réimporter le même relevé ne crée pas de doublons.'}
          </p>
        </div>
      </div>
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={(e) => onFile(e.target.files?.[0])}
      />
      <button
        onClick={() => input.current?.click()}
        disabled={state.kind === 'busy'}
        className="mt-3 w-full rounded-full bg-accent px-4 py-2.5 text-sm font-semibold text-on-accent disabled:opacity-60"
      >
        {state.kind === 'busy' ? 'Import en cours…' : 'Choisir le fichier'}
      </button>
      {state.text && (
        <p className={`mt-2 text-center text-sm ${state.kind === 'error' ? 'text-bad' : 'text-good'}`}>{state.text}</p>
      )}
    </section>
  )
}
