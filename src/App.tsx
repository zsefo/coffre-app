import { AnimatePresence, motion } from 'motion/react'
import { ChartPie, House, ListOrdered, Repeat, Settings2, Sparkles } from 'lucide-react'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { Transaction } from '../shared/types'
import { AssistantButton, AssistantPanel } from './components/Assistant'
import { Logo } from './components/Logo'
import { MonthSwitcher } from './components/MonthSwitcher'
import { TxSheet } from './components/TxSheet'
import { api, useData, type AuthStatus } from './lib/api'
import { currentMonth } from './lib/format'
import { Budget } from './screens/Budget'
import { Home } from './screens/Home'
import { Lock } from './screens/Lock'
import { Settings } from './screens/Settings'
import { Subscriptions } from './screens/Subscriptions'
import { Transactions } from './screens/Transactions'

type Tab = 'home' | 'tx' | 'subs' | 'budget' | 'settings'

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'home', label: 'Accueil', icon: <House size={22} /> },
  { id: 'tx', label: 'Opérations', icon: <ListOrdered size={22} /> },
  { id: 'subs', label: 'Abonnements', icon: <Repeat size={22} /> },
  { id: 'budget', label: 'Budget', icon: <ChartPie size={22} /> },
  { id: 'settings', label: 'Réglages', icon: <Settings2 size={22} /> },
]

/** Messages au retour de Revolut (/?bank=…). */
const BANK_MESSAGES: Record<string, { text: string; good?: boolean }> = {
  ok: { text: 'Revolut est connecté : tes opérations arrivent.', good: true },
  denied: { text: 'Connexion annulée chez Revolut.' },
  expired: { text: 'Le lien a expiré : relance la connexion depuis Réglages.' },
  no_account: { text: "Revolut n'a partagé aucun compte. As-tu bien lié ton compte dans Enable Banking ?" },
  sync_error: { text: 'Revolut est connecté, mais la première synchro a échoué. Réessaie depuis Réglages.' },
  error: { text: 'La connexion a échoué. Réessaie dans un instant.' },
}

/** Paramètres d'arrivée : retour de Revolut (?bank=…) ou notification touchée (?tab=budget…). Lus une fois puis retirés. */
function startParams(): { bank: string | null; tab: Tab | null } {
  const q = new URLSearchParams(window.location.search)
  const bank = q.get('bank')
  const tab = q.get('tab')
  if (bank || tab) window.history.replaceState(null, '', window.location.pathname)
  return { bank, tab: TABS.some((t) => t.id === tab) ? (tab as Tab) : null }
}

const TITLES: Record<Tab, string> = {
  home: 'Salut Rem',
  tx: 'Opérations',
  subs: 'Abonnements',
  budget: 'Budget',
  settings: 'Réglages',
}

/** Vérifie la session : écran du code tant que l'appareil n'est pas déverrouillé. */
export default function App() {
  const [status, setStatus] = useState<AuthStatus | null>(null)
  const [error, setError] = useState(false)
  const check = useCallback(() => {
    api
      .authStatus()
      .then((s) => {
        setStatus(s)
        setError(false)
      })
      .catch(() => setError(true))
  }, [])

  useEffect(() => {
    check()
    const onLocked = () => check()
    window.addEventListener('coffre:locked', onLocked)
    return () => window.removeEventListener('coffre:locked', onLocked)
  }, [check])

  if (error && !status) {
    return (
      <div className="grid min-h-dvh place-items-center px-6 text-center">
        <div>
          <p className="font-semibold">Pas de connexion au serveur.</p>
          <button onClick={check} className="mt-4 rounded-full bg-accent px-5 py-2 font-semibold text-on-accent">
            Réessayer
          </button>
        </div>
      </div>
    )
  }
  if (!status) return <div className="min-h-dvh" />
  if (!status.authenticated) {
    return (
      <Lock
        key={status.configured ? 'login' : 'setup'}
        mode={status.configured ? 'login' : 'setup'}
        lockedUntil={status.locked_until}
        onUnlocked={check}
      />
    )
  }
  return <Main onLogout={() => api.logout().finally(check)} />
}

function Main({ onLogout }: { onLogout: () => void }) {
  const [start] = useState(startParams)
  const bankBack = start.bank
  const [toast, setToast] = useState(bankBack ? (BANK_MESSAGES[bankBack] ?? BANK_MESSAGES.error) : null)
  const [tab, setTabState] = useState<Tab>(start.tab ?? (bankBack && bankBack !== 'ok' ? 'settings' : 'home'))
  const setTab = (t: Tab) => {
    setTabState(t)
    window.scrollTo({ top: 0 })
  }
  const [month, setMonth] = useState(currentMonth)
  const [openTx, setOpenTx] = useState<Transaction | null>(null)
  const [version, setVersion] = useState(0)
  const { data: summary, error, reload } = useData(() => api.summary(month), [month, version])
  const bump = () => {
    setVersion((v) => v + 1)
    reload()
  }
  const categories = summary?.categories ?? []
  const [assistant, setAssistant] = useState<{ open: boolean; ask: string | null }>({ open: false, ask: null })
  const openSettingsAssistant = () => {
    setAssistant({ open: false, ask: null })
    setTab('settings')
    setTimeout(() => document.getElementById('assistant')?.scrollIntoView({ behavior: 'smooth' }), 350)
  }

  // L'assistant s'ouvre depuis n'importe quel écran (ex. « En parler » sous le mot du jour)
  useEffect(() => {
    const onOpen = (e: Event) => setAssistant({ open: true, ask: (e as CustomEvent<{ ask?: string }>).detail?.ask ?? null })
    window.addEventListener('coffre:assistant', onOpen)
    return () => window.removeEventListener('coffre:assistant', onOpen)
  }, [])

  // Synchro avec Revolut à l'ouverture et au retour dans l'app (le serveur en fait au plus une toutes les 15 min)
  useEffect(() => {
    const sync = () =>
      api
        .bankSync()
        .then((r) => (r.added || r.linked || r.removed) && bump())
        .catch(() => null)
    sync()
    const onVisible = () => document.visibilityState === 'visible' && sync()
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 7000)
    return () => clearTimeout(t)
  }, [toast])

  return (
    <div className="min-h-dvh lg:flex">
      {/* Barre latérale (grand écran) */}
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-line p-5 lg:flex">
        <div className="mb-8 flex items-center gap-3 px-2">
          <Logo size={36} />
          <span className="text-xl font-extrabold tracking-tight">Coffre</span>
        </div>
        <nav className="space-y-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex w-full items-center gap-3 rounded-2xl px-4 py-3 font-semibold transition-colors ${
                tab === t.id ? 'bg-surface-2 text-ink' : 'text-muted hover:bg-surface hover:text-ink'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </nav>
        <button
          onClick={() => setAssistant({ open: true, ask: null })}
          className="mt-6 flex w-full items-center gap-3 rounded-2xl bg-accent/12 px-4 py-3 font-semibold text-accent transition-colors hover:bg-accent/20"
        >
          <Sparkles size={22} />
          Assistant
        </button>
      </aside>

      <main className="mx-auto w-full max-w-6xl px-4 pt-safe pb-32 lg:px-10 lg:pt-8 lg:pb-12">
        <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="lg:hidden">
              <Logo size={34} />
            </span>
            <h1 className="text-2xl font-extrabold tracking-tight lg:text-3xl">{TITLES[tab]}</h1>
          </div>
          {(tab === 'home' || tab === 'tx') && <MonthSwitcher month={month} onChange={setMonth} />}
        </header>

        {summary?.demo && (
          <div className="mb-4 rounded-2xl border border-dashed border-line px-4 py-2 text-center text-xs font-medium text-muted">
            Données de démonstration : tes vraies opérations arriveront quand Revolut sera connecté.
          </div>
        )}

        {error && !summary && (
          <div className="card card-sm p-6 text-center">
            <p className="font-semibold">Impossible de charger les données.</p>
            <p className="mt-1 text-sm text-muted">{error}</p>
            <button onClick={reload} className="mt-4 rounded-full bg-accent px-5 py-2 font-semibold text-on-accent">
              Réessayer
            </button>
          </div>
        )}

        {summary && (
          <AnimatePresence mode="wait">
            <motion.div
              key={tab}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
            >
              {tab === 'home' && <Home
                  summary={summary}
                  onOpenTx={setOpenTx}
                  onSeeAll={() => setTab('tx')}
                  onSubs={() => setTab('subs')}
                  onBudgetSaved={bump}
                  onAssistantSettings={openSettingsAssistant}
                />}
              {tab === 'tx' && (
                <Transactions month={month} categories={categories} version={version} onOpenTx={setOpenTx} />
              )}
              {tab === 'subs' && <Subscriptions categories={categories} />}
              {tab === 'budget' && <Budget summary={summary} onSaved={bump} />}
              {tab === 'settings' && <Settings summary={summary} onLogout={onLogout} onImported={bump} />}
            </motion.div>
          </AnimatePresence>
        )}
      </main>

      {/* Barre d'onglets (mobile) */}
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-line bg-bg/80 backdrop-blur-xl lg:hidden">
        <div className="mx-auto flex max-w-md px-1 pt-2">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex min-w-0 flex-1 flex-col items-center gap-1 py-1 text-[10.5px] font-semibold transition-colors ${
                tab === t.id ? 'text-ink' : 'text-muted'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>
      </nav>

      <TxSheet tx={openTx} categories={categories} onClose={() => setOpenTx(null)} onSaved={bump} />

      {!assistant.open && <AssistantButton onClick={() => setAssistant({ open: true, ask: null })} />}
      <AssistantPanel
        open={assistant.open}
        ask={assistant.ask}
        onClose={() => setAssistant({ open: false, ask: null })}
        onChanged={bump}
        onSettings={openSettingsAssistant}
      />

      <AnimatePresence>
        {toast && (
          <motion.button
            onClick={() => setToast(null)}
            initial={{ opacity: 0, y: -16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -16 }}
            className={`fixed inset-x-4 top-[max(1rem,env(safe-area-inset-top))] z-[60] mx-auto max-w-md rounded-2xl px-4 py-3 text-center text-sm font-semibold shadow-lg ${
              toast.good ? 'bg-good text-white' : 'bg-ink text-bg'
            }`}
          >
            {toast.text}
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  )
}
