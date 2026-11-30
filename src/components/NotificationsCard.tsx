import { Bell, BellOff, Monitor, Moon, RefreshCw, Send, Smartphone, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { NotifPrefs, NotifType, PushDevice } from '../../shared/types'
import { api, ApiError, useData } from '../lib/api'

const TYPES: { id: NotifType; title: string; hint: string }[] = [
  { id: 'budget', title: 'Budget presque dépassé', hint: 'À 80 % puis à 100 %, par catégorie et pour le mois' },
  { id: 'subscription', title: 'Abonnement demain', hint: "La veille d'un prélèvement" },
  { id: 'income', title: 'Revenu reçu', hint: 'CAF, salaire, virement reçu' },
  { id: 'expenses', title: 'Nouvelles dépenses', hint: "Après chaque synchro, regroupées, quand l'app est fermée" },
  { id: 'weekly', title: 'Bilan de la semaine', hint: 'Le dimanche soir' },
  { id: 'bank', title: 'Accès Revolut', hint: "7 jours avant la fin de l'accès, et s'il a expiré" },
]

type Support = 'ok' | 'ios-install' | 'unsupported'

function support(): Support {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent)
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
  if (ios && !standalone) return 'ios-install'
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return ios ? 'ios-install' : 'unsupported'
  return 'ok'
}

function keyBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/')
  const s = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))
  const out = new Uint8Array(new ArrayBuffer(s.length))
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return false
  const x = new Uint8Array(a)
  return x.length === b.length && x.every((v, i) => v === b[i])
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("L'app n'est pas encore prête : recharge la page et réessaie.")), 8000),
  )
  return Promise.race([navigator.serviceWorker.ready, timeout])
}

/** Notifications : activer sur cet appareil, choisir lesquelles, essayer. */
export function NotificationsCard() {
  const { data: st, reload } = useData(() => api.push(), [])
  const [prefs, setPrefs] = useState<NotifPrefs | null>(null)
  const [mine, setMine] = useState<string | null>(null)
  const [busy, setBusy] = useState<'on' | 'off' | 'test' | null>(null)
  const [msg, setMsg] = useState<{ text: string; good?: boolean } | null>(null)
  const [sup] = useState(support)
  const [perm, setPerm] = useState(() => ('Notification' in window ? Notification.permission : 'default'))

  useEffect(() => {
    if (st) setPrefs(st.prefs)
  }, [st])

  // L'abonnement de cet appareil, s'il y en a un
  useEffect(() => {
    if (sup !== 'ok') return
    navigator.serviceWorker.getRegistration().then((reg) =>
      reg?.pushManager
        .getSubscription()
        .then((s) => setMine(s?.endpoint ?? null))
        .catch(() => null),
    )
  }, [sup, st])

  const here = !!mine && !!st?.devices.some((d) => d.endpoint === mine)

  async function run(kind: 'on' | 'off' | 'test', fn: () => Promise<string | void>) {
    setBusy(kind)
    setMsg(null)
    try {
      const text = await fn()
      if (text) setMsg({ text, good: true })
    } catch (e) {
      setMsg({ text: e instanceof ApiError || e instanceof Error ? e.message : 'Ça n’a pas marché.' })
    } finally {
      setBusy(null)
      reload()
    }
  }

  const enable = () =>
    run('on', async () => {
      if (!st) return
      // Sur iPhone, la demande d'autorisation doit partir directement du toucher : c'est la première chose faite
      const p = await Notification.requestPermission()
      setPerm(p)
      if (p !== 'granted') throw new Error(p === 'denied' ? 'Notifications refusées pour Coffre.' : "Tu n'as pas encore autorisé les notifications.")
      const reg = await registration()
      const key = keyBytes(st.public_key)
      let sub = await reg.pushManager.getSubscription()
      if (sub && !sameKey(sub.options.applicationServerKey, key)) {
        await sub.unsubscribe()
        sub = null
      }
      sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
      await api.pushSubscribe(sub.toJSON())
      setMine(sub.endpoint)
      await api.pushTest(sub.endpoint)
      return 'Activé ! Une notification de test vient de partir.'
    })

  const disable = () =>
    run('off', async () => {
      const reg = await navigator.serviceWorker.getRegistration()
      const sub = await reg?.pushManager.getSubscription()
      if (sub) {
        await api.pushUnsubscribe(sub.endpoint)
        await sub.unsubscribe().catch(() => null)
      }
      setMine(null)
      return 'Notifications coupées sur cet appareil.'
    })

  const test = () =>
    run('test', async () => {
      await api.pushTest(mine ?? undefined)
      return 'Envoyée : elle arrive dans quelques secondes.'
    })

  async function toggle(id: NotifType) {
    if (!prefs) return
    const next = { ...prefs, [id]: !prefs[id] }
    setPrefs(next)
    try {
      setPrefs((await api.pushPrefs({ [id]: next[id] })).prefs)
    } catch {
      setPrefs(prefs)
      setMsg({ text: "Le réglage n'a pas été enregistré." })
    }
  }

  async function forget(d: PushDevice) {
    await api.pushUnsubscribe(d.endpoint).catch(() => null)
    if (d.endpoint === mine) setMine(null)
    reload()
  }

  if (!st || !prefs) return <section className="card card-sm h-24 p-4" />

  return (
    <section className="card card-sm p-4">
      <div className="flex items-center gap-4">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent/15 text-accent">
          <Bell size={20} />
        </span>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <h3 className="font-bold">Notifications</h3>
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
              here ? 'bg-good/15 text-good' : 'bg-surface-2 text-muted'
            }`}
          >
            {here ? 'Activées ici' : st.devices.length ? `Activées sur ${st.devices.length} appareil${st.devices.length > 1 ? 's' : ''}` : 'Pas encore activées'}
          </span>
        </div>
      </div>
      <p className="mt-2 text-sm text-muted">Coffre te prévient sur ton iPhone ou ton PC, même quand l'app est fermée.</p>

      {sup === 'ios-install' && (
        <p className="mt-3 rounded-2xl bg-surface-2 px-3 py-2.5 text-[13px] leading-snug">
          Sur iPhone, les notifications marchent quand Coffre est sur l'écran d'accueil : dans Safari, touche Partager puis
          « Sur l'écran d'accueil », ouvre Coffre depuis l'icône et reviens ici.
        </p>
      )}
      {sup === 'unsupported' && (
        <p className="mt-3 rounded-2xl bg-surface-2 px-3 py-2.5 text-[13px] leading-snug">
          Ce navigateur ne gère pas les notifications. Essaie avec Chrome, Edge ou Safari.
        </p>
      )}
      {sup === 'ok' && perm === 'denied' && !here && (
        <p className="mt-3 rounded-2xl bg-surface-2 px-3 py-2.5 text-[13px] leading-snug">
          Les notifications sont bloquées pour Coffre. Autorise-les dans les réglages du navigateur (le cadenas à gauche de
          l'adresse sur PC, Réglages → Notifications → Coffre sur iPhone), puis réessaie.
        </p>
      )}

      {sup === 'ok' &&
        (here ? (
          <div className="mt-3 flex gap-2">
            <button
              onClick={test}
              disabled={!!busy}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-accent px-4 py-2.5 text-sm font-semibold text-on-accent disabled:opacity-50"
            >
              {busy === 'test' ? <RefreshCw size={15} className="animate-spin" /> : <Send size={15} />} M'envoyer un test
            </button>
            <button
              onClick={disable}
              disabled={!!busy}
              aria-label="Couper les notifications sur cet appareil"
              className="flex items-center justify-center gap-1.5 rounded-full border border-line px-4 py-2.5 text-sm font-semibold text-muted disabled:opacity-50"
            >
              {busy === 'off' ? <RefreshCw size={15} className="animate-spin" /> : <BellOff size={15} />} Couper ici
            </button>
          </div>
        ) : (
          <button
            onClick={enable}
            disabled={!!busy}
            className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-full bg-accent px-4 py-2.5 text-sm font-semibold text-on-accent disabled:opacity-50"
          >
            {busy === 'on' ? <RefreshCw size={15} className="animate-spin" /> : <Bell size={15} />} Activer sur cet appareil
          </button>
        ))}
      {msg && <p className={`mt-2 text-center text-sm ${msg.good ? 'text-good' : 'text-bad'}`}>{msg.text}</p>}

      <ul className="mt-4 divide-y divide-line">
        {TYPES.map((t) => (
          <li key={t.id}>
            <button
              type="button"
              role="switch"
              aria-checked={prefs[t.id]}
              onClick={() => toggle(t.id)}
              className="flex w-full items-center gap-3 py-2.5 text-left"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">{t.title}</span>
                <span className="block text-xs text-muted">{t.hint}</span>
              </span>
              <span
                className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${prefs[t.id] ? 'bg-accent' : 'bg-surface-2 ring-1 ring-line ring-inset'}`}
              >
                <span
                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-[left] ${prefs[t.id] ? 'left-[18px]' : 'left-0.5'}`}
                />
              </span>
            </button>
          </li>
        ))}
      </ul>

      {st.devices.length > 0 && (
        <div className="mt-3">
          <div className="text-xs font-semibold text-muted">Appareils</div>
          <ul className="mt-1 space-y-1">
            {st.devices.map((d) => (
              <li key={d.endpoint} className="flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-sm">
                {/iPhone|iPad|Android/.test(d.label) ? <Smartphone size={15} className="text-muted" /> : <Monitor size={15} className="text-muted" />}
                <span className="min-w-0 flex-1 truncate">
                  {d.label}
                  {d.endpoint === mine && <span className="text-muted"> · cet appareil</span>}
                  {d.last_error && <span className="block truncate text-xs text-bad">Dernier envoi refusé : {d.last_error}</span>}
                </span>
                <button onClick={() => forget(d)} aria-label={`Retirer ${d.label}`} className="rounded-full p-1 text-muted hover:text-bad">
                  <X size={15} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="mt-3 flex items-center gap-1.5 text-xs text-muted">
        <Moon size={13} /> Jamais la nuit : entre 22 h et 8 h, elles attendent le matin.
      </p>
    </section>
  )
}
