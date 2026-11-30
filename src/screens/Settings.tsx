import { Bell, Clock, Landmark, LogOut, ShieldCheck, Smartphone } from 'lucide-react'
import type { ReactNode } from 'react'
import type { MonthSummary } from '../../shared/types'

export function Settings({ summary, onLogout }: { summary: MonthSummary; onLogout: () => void }) {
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
        className="flex w-full items-center justify-center gap-2 rounded-3xl border border-line bg-surface p-4 font-semibold text-bad hover:bg-surface-2"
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
    <section className="flex gap-4 rounded-3xl border border-line bg-surface p-4">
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
