import { Check, Copy, Download, ExternalLink, KeyRound, Landmark, RefreshCw } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import type { BankStatus } from '../../shared/types'
import { generateKeyAndCertificate } from '../../shared/x509'
import { api, ApiError, useData } from '../lib/api'
import { eurosRound } from '../lib/format'

const CP_URL = 'https://enablebanking.com/cp/applications'
const CERT_NAME = 'coffre-enablebanking.crt'

function saveFile(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/x-pem-file' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const ago = (iso: string) => {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  if (min < 1) return "à l'instant"
  if (min < 60) return `il y a ${min} min`
  const h = Math.round(min / 60)
  if (h < 24) return `il y a ${h} h`
  return new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
}
const longDate = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })

/** Connexion à Revolut : configuration guidée, puis état de la synchro. */
export function BankCard({ onSynced }: { onSynced: () => void }) {
  const { data: st, reload } = useData(() => api.bank(), [])
  if (!st) return <section className="card card-sm h-24 p-4" />
  return st.connected ? (
    <Connected st={st} reload={reload} onSynced={onSynced} />
  ) : (
    <Setup st={st} reload={reload} />
  )
}

function Header({ badge, tone }: { badge: string; tone?: 'good' | 'warn' }) {
  return (
    <div className="flex items-center gap-4">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent/15 text-accent">
        <Landmark size={20} />
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <h3 className="font-bold">Revolut</h3>
        <span
          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
            tone === 'good' ? 'bg-good/15 text-good' : tone === 'warn' ? 'bg-bad/12 text-bad' : 'bg-surface-2 text-muted'
          }`}
        >
          {badge}
        </span>
      </div>
    </div>
  )
}

function Connected({ st, reload, onSynced }: { st: BankStatus; reload: () => void; onSynced: () => void }) {
  const [busy, setBusy] = useState<'sync' | 'renew' | 'off' | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [confirmOff, setConfirmOff] = useState(false)
  const daysLeft = st.valid_until ? Math.floor((Date.parse(st.valid_until) - Date.now()) / 864e5) : null
  const renew = st.expired || (daysLeft !== null && daysLeft <= 14)
  const acc = st.accounts[0]

  async function sync() {
    setBusy('sync')
    setMsg(null)
    try {
      const r = await api.bankSync(true)
      if (r.ok) {
        const n = (r.added ?? 0) + (r.linked ?? 0)
        setMsg(r.added ? `${r.added} nouvelle${r.added > 1 ? 's' : ''} opération${r.added > 1 ? 's' : ''}.` : n ? 'À jour.' : 'Rien de nouveau.')
        onSynced()
      } else setMsg(r.error ?? 'La synchro a échoué.')
      reload()
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : 'La synchro a échoué.')
    } finally {
      setBusy(null)
    }
  }

  async function connect() {
    setBusy('renew')
    try {
      window.location.href = (await api.bankConnect()).url
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : 'Enable Banking ne répond pas.')
      setBusy(null)
    }
  }

  async function off() {
    if (!confirmOff) return setConfirmOff(true)
    setBusy('off')
    await api.bankDisconnect().catch(() => null)
    setBusy(null)
    reload()
  }

  return (
    <section className="card card-sm p-4">
      <Header badge={renew ? 'À renouveler' : 'Connecté'} tone={renew ? 'warn' : 'good'} />
      <dl className="mt-3 space-y-1.5 text-sm">
        {acc && (
          <Row label="Compte">
            {acc.name ?? 'Compte courant'}
            {acc.iban_end && <span className="text-muted"> ··{acc.iban_end}</span>}
          </Row>
        )}
        {st.balance_cents !== null && <Row label="Solde">{eurosRound(st.balance_cents)}</Row>}
        <Row label="Dernière synchro">{st.last_sync ? ago(st.last_sync) : 'pas encore'}</Row>
        {st.valid_until && (
          <Row label="Accès valable">
            <span className={renew ? 'font-semibold text-bad' : ''}>
              {daysLeft !== null && daysLeft < 0 ? 'expiré' : `jusqu'au ${longDate(st.valid_until)}`}
            </span>
          </Row>
        )}
      </dl>
      {renew && (
        <p className="mt-3 text-sm text-muted">
          Revolut demande de renouveler l'accès tous les 180 jours. Ça prend 30 secondes : touche le bouton et
          valide dans l'app Revolut.
        </p>
      )}
      {st.last_error && !st.last_error.startsWith('EXPIRED') && (
        <p className="mt-2 text-xs text-bad">Dernier souci : {st.last_error}</p>
      )}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          onClick={sync}
          disabled={!!busy}
          className="flex items-center justify-center gap-1.5 rounded-full bg-surface-2 px-3 py-2.5 text-sm font-semibold disabled:opacity-60"
        >
          <RefreshCw size={15} className={busy === 'sync' ? 'animate-spin' : ''} /> Synchroniser
        </button>
        <button
          onClick={renew ? connect : off}
          disabled={!!busy}
          className={`rounded-full px-3 py-2.5 text-sm font-semibold disabled:opacity-60 ${
            renew ? 'bg-accent text-on-accent' : confirmOff ? 'bg-bad/12 text-bad' : 'bg-surface-2 text-muted'
          }`}
        >
          {renew ? 'Renouveler' : confirmOff ? 'Sûr ? Déconnecter' : 'Déconnecter'}
        </button>
      </div>
      {msg && <p className="mt-2 text-center text-sm text-muted">{msg}</p>}
    </section>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 truncate text-right font-semibold">{children}</dd>
    </div>
  )
}

/** Les étapes, dans l'ordre : chacune se coche quand elle est faite. */
function Setup({ st, reload }: { st: BankStatus; reload: () => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [appId, setAppId] = useState(st.app_id ?? '')
  const [copied, setCopied] = useState(false)
  const file = useRef<HTMLInputElement>(null)

  async function run(id: string, fn: () => Promise<void>) {
    setBusy(id)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : 'Ça n’a pas marché.')
    } finally {
      setBusy(null)
    }
  }

  const createKey = () =>
    run('key', async () => {
      const k = await generateKeyAndCertificate('Coffre')
      await api.bankSaveKey(k.private_key, k.certificate)
      saveFile(CERT_NAME, k.certificate)
      reload()
    })

  const importKey = (f: File | undefined) =>
    f &&
    run('key', async () => {
      await api.bankSaveKey(await f.text())
      reload()
    })

  const saveApp = () =>
    run('app', async () => {
      await api.bankSetApp(appId.trim())
      reload()
    })

  const connect = () =>
    run('connect', async () => {
      window.location.href = (await api.bankConnect()).url
    })

  const copy = async () => {
    await navigator.clipboard?.writeText(st.redirect_url).catch(() => null)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <section className="card card-sm p-4">
      <Header badge="Pas encore connecté" />
      <p className="mt-2 text-sm text-muted">
        Une fois relié, tes opérations arrivent toutes seules, 4 fois par jour et à chaque ouverture de l'app.
        L'accès est en lecture seule, via Enable Banking.
      </p>

      <ol className="mt-4 space-y-4">
        <Step n={1} done={st.has_key} title="Créer ta clé de connexion">
          <p>
            Elle reste dans ton app. Tu ne télécharges que le certificat ({CERT_NAME}), qui ne contient rien de
            secret.
          </p>
          {!st.has_key ? (
            <>
              <Action onClick={createKey} busy={busy === 'key'} icon={<KeyRound size={15} />}>
                Créer la clé et télécharger le certificat
              </Action>
              <input
                ref={file}
                type="file"
                accept=".pem,.key,.txt"
                className="hidden"
                onChange={(e) => importKey(e.target.files?.[0])}
              />
              <button onClick={() => file.current?.click()} className="mt-2 text-xs font-semibold text-accent">
                J'ai déjà une clé privée Enable Banking (.pem)
              </button>
            </>
          ) : (
            st.has_certificate && (
              <a href="/api/bank/certificate" download={CERT_NAME} className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-accent">
                <Download size={13} /> Retélécharger le certificat
              </a>
            )
          )}
        </Step>

        <Step n={2} done={!!st.app_id} title="Créer l'application sur Enable Banking">
          <p>
            Choisis <b>Production</b>, donne-lui le nom « Coffre », dépose le certificat et colle cette adresse de
            retour :
          </p>
          <button
            onClick={copy}
            className="mt-1.5 flex w-full items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-left font-mono text-[11px]"
          >
            <span className="min-w-0 flex-1 break-all">{st.redirect_url}</span>
            {copied ? <Check size={14} className="shrink-0 text-good" /> : <Copy size={14} className="shrink-0 text-muted" />}
          </button>
          <a
            href={CP_URL}
            target="_blank"
            rel="noreferrer"
            className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-accent"
          >
            Ouvrir Enable Banking <ExternalLink size={12} />
          </a>
        </Step>

        <Step n={3} done={!!st.app_id} title="Coller l'identifiant de l'application">
          <p>Enable Banking te le donne une fois l'application créée.</p>
          <div className="mt-1.5 flex gap-2">
            <input
              value={appId}
              onChange={(e) => setAppId(e.target.value)}
              placeholder="ex. 1a2b3c4d-…"
              aria-label="Identifiant de l'application Enable Banking"
              className="min-w-0 flex-1 rounded-xl border border-line bg-surface-2 px-3 py-2 font-mono text-xs outline-none focus:border-accent"
            />
            <button
              onClick={saveApp}
              disabled={!appId.trim() || busy === 'app' || appId.trim() === st.app_id}
              className="rounded-xl bg-accent px-3 text-sm font-semibold text-on-accent disabled:opacity-50"
            >
              OK
            </button>
          </div>
        </Step>

        <Step n={4} title="L'activer avec ton compte">
          <p>
            Sur la page de l'application, touche « Activate by linking accounts » et connecte-toi à Revolut.
          </p>
        </Step>

        <Step n={5} title="Connecter Revolut">
          <Action onClick={connect} busy={busy === 'connect'} disabled={!st.has_key || !st.app_id} icon={<Landmark size={15} />}>
            Connecter mon compte Revolut
          </Action>
        </Step>
      </ol>
      {error && <p className="mt-3 text-center text-sm text-bad">{error}</p>}
      {!error && st.last_error && <p className="mt-3 text-center text-xs text-bad">Dernier souci : {st.last_error}</p>}
    </section>
  )
}

function Step({ n, done, title, children }: { n: number; done?: boolean; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span
        className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold ${
          done ? 'bg-good text-white' : 'bg-surface-2 text-muted'
        }`}
      >
        {done ? <Check size={13} strokeWidth={3} /> : n}
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <div className={`font-semibold ${done ? 'text-muted' : ''}`}>{title}</div>
        <div className="mt-0.5 text-[13px] leading-snug text-muted">{children}</div>
      </div>
    </li>
  )
}

function Action({
  onClick,
  busy,
  disabled,
  icon,
  children,
}: {
  onClick: () => void
  busy?: boolean
  disabled?: boolean
  icon: ReactNode
  children: ReactNode
}) {
  return (
    <button
      onClick={onClick}
      disabled={busy || disabled}
      className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-full bg-accent px-4 py-2.5 text-sm font-semibold text-on-accent disabled:opacity-50"
    >
      {busy ? <RefreshCw size={15} className="animate-spin" /> : icon} {children}
    </button>
  )
}
