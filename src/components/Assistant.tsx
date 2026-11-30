import { AnimatePresence, motion } from 'motion/react'
import { ArrowUp, Bookmark, Check, LoaderCircle, Settings2, Sparkles, SquarePen, X } from 'lucide-react'
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { AssistantAction, AssistantItem, AssistantStatus } from '../../shared/types'
import { api, ApiError } from '../lib/api'

/** Ouvre l'assistant depuis n'importe quel écran, avec éventuellement une question à poser tout de suite. */
export function openAssistant(ask?: string) {
  window.dispatchEvent(new CustomEvent('coffre:assistant', { detail: { ask } }))
}

const SUGGESTIONS = [
  'Où j’en suis ce mois-ci ?',
  'Où est-ce que je peux économiser ?',
  'Est-ce que je vais tenir mon budget ?',
  'Combien me coûtent mes abonnements ?',
  'Combien je dépense pour Decrocho ?',
]

// ---------- Texte de l'assistant (gras et listes, sans HTML) ----------

function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
      <strong key={i} className="font-bold">
        {part.slice(2, -2)}
      </strong>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  )
}

export function RichText({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  let list: { ordered: boolean; items: string[] } | null = null
  let para: string[] = []
  const flushPara = () => {
    if (para.length) blocks.push(<p key={blocks.length}>{inline(para.join(' '))}</p>)
    para = []
  }
  const flushList = () => {
    if (!list) return
    const Tag = list.ordered ? 'ol' : 'ul'
    blocks.push(
      <Tag key={blocks.length} className={`space-y-1 pl-5 ${list.ordered ? 'list-decimal' : 'list-disc'} marker:text-muted`}>
        {list.items.map((it, i) => (
          <li key={i}>{inline(it)}</li>
        ))}
      </Tag>,
    )
    list = null
  }
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    const bullet = /^[-•*]\s+(.*)$/.exec(line)
    const numbered = /^\d+[.)]\s+(.*)$/.exec(line)
    if (bullet || numbered) {
      flushPara()
      const ordered = !!numbered
      if (list && list.ordered !== ordered) flushList()
      list ??= { ordered, items: [] }
      list.items.push((bullet ?? numbered)![1])
    } else if (!line) {
      flushPara()
      flushList()
    } else {
      flushList()
      // Les titres markdown éventuels deviennent du texte en gras
      const heading = /^#{1,6}\s+(.*)$/.exec(line)
      para.push(heading ? `**${heading[1].replace(/\*\*/g, '')}**` : line)
    }
  }
  flushPara()
  flushList()
  return <div className="space-y-2.5">{blocks}</div>
}

// ---------- Propositions ----------

function ActionCard({ action, onDecided }: { action: AssistantAction; onDecided: (a: AssistantAction) => void }) {
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null)
  const [error, setError] = useState<string | null>(null)
  async function decide(accept: boolean) {
    setBusy(accept ? 'yes' : 'no')
    setError(null)
    try {
      const r = await api.assistantDecide(action.id, accept)
      onDecided({ ...action, status: r.status })
    } catch (e) {
      const status = e instanceof ApiError ? (e.body.status as AssistantAction['status'] | undefined) : undefined
      if (status) onDecided({ ...action, status })
      else setError(e instanceof Error ? e.message : 'Ça n’a pas marché.')
    } finally {
      setBusy(null)
    }
  }
  return (
    <div className="mt-3 rounded-2xl border border-line bg-surface p-3">
      <p className="text-[13px] font-semibold text-muted">Proposition</p>
      <p className="mt-0.5 font-bold leading-snug">{action.title}</p>
      {action.detail && <p className="mt-1 text-sm leading-snug text-muted">{action.detail}</p>}
      {action.status === 'pending' ? (
        <div className="mt-3 flex gap-2">
          <button
            onClick={() => decide(true)}
            disabled={!!busy}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent disabled:opacity-50"
          >
            {busy === 'yes' ? <LoaderCircle size={15} className="animate-spin" /> : <Check size={15} />} Valider
          </button>
          <button
            onClick={() => decide(false)}
            disabled={!!busy}
            className="rounded-full border border-line px-4 py-2 text-sm font-semibold text-muted disabled:opacity-50"
          >
            Non merci
          </button>
        </div>
      ) : (
        <p className={`mt-2 flex items-center gap-1.5 text-sm font-semibold ${action.status === 'accepted' ? 'text-good' : 'text-muted'}`}>
          {action.status === 'accepted' ? (
            <>
              <Check size={15} /> Fait
            </>
          ) : (
            'Laissé de côté'
          )}
        </p>
      )}
      {error && <p className="mt-2 text-sm text-bad">{error}</p>}
    </div>
  )
}

// ---------- Conversation ----------

interface Live {
  committed: string
  current: string
  tool: string | null
  actions: AssistantAction[]
  notes: string[]
}
const EMPTY_LIVE: Live = { committed: '', current: '', tool: null, actions: [], notes: [] }
const join = (a: string, b: string) => (a && b ? `${a}\n\n${b}` : a || b)

function Bubble({ item, onDecided }: { item: AssistantItem; onDecided: (a: AssistantAction) => void }) {
  if (item.role === 'user') {
    return (
      <div className="flex justify-end">
        <p className="max-w-[85%] whitespace-pre-wrap rounded-3xl rounded-br-lg bg-surface-2 px-4 py-2.5 leading-snug">{item.text}</p>
      </div>
    )
  }
  return (
    <div className="max-w-[95%] leading-relaxed">
      {item.text && <RichText text={item.text} />}
      {item.actions.map((a) => (
        <ActionCard key={a.id} action={a} onDecided={onDecided} />
      ))}
      {item.notes.map((n, i) => (
        <p key={i} className="mt-2 flex items-start gap-1.5 text-xs font-medium text-muted">
          <Bookmark size={13} className="mt-px shrink-0" /> Retenu : {n}
        </p>
      ))}
    </div>
  )
}

export function AssistantPanel({
  open,
  ask,
  onClose,
  onChanged,
  onSettings,
}: {
  open: boolean
  /** Question à poser dès l'ouverture. */
  ask: string | null
  onClose: () => void
  /** Une proposition validée a changé des données : l'app recharge ses écrans. */
  onChanged: () => void
  onSettings: () => void
}) {
  const [status, setStatus] = useState<AssistantStatus | null>(null)
  const [items, setItems] = useState<AssistantItem[]>([])
  const [live, setLive] = useState<Live | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [text, setText] = useState('')
  const scroller = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const asked = useRef<string | null>(null)
  const busy = live !== null

  const load = useCallback(async () => {
    const s = await api.assistant()
    setStatus(s)
    setItems(s.conversation?.items ?? [])
    return s
  }, [])

  const send = useCallback(
    async (question: string, fresh = false) => {
      const q = question.trim()
      if (!q) return
      setText('')
      setError(null)
      if (fresh) setItems([])
      setItems((list) => [...(fresh ? [] : list), { role: 'user', text: q }])
      let acc: Live = { ...EMPTY_LIVE }
      const update = (next: Live) => {
        acc = next
        setLive(next)
      }
      update(acc)
      let failed: string | null = null
      try {
        await api.assistantChat(
          q,
          (e) => {
            if (e.t === 'text') update({ ...acc, current: acc.current + e.d, tool: null })
            else if (e.t === 'tool') update({ ...acc, committed: join(acc.committed, acc.current), current: '', tool: e.label })
            else if (e.t === 'reset') update({ ...acc, current: '' })
            else if (e.t === 'action') update({ ...acc, actions: [...acc.actions, e.action] })
            else if (e.t === 'note') update({ ...acc, notes: [...acc.notes, e.text] })
            else if (e.t === 'error') failed = e.message
            else if (e.t === 'done') setStatus((s) => (s ? { ...s, month_cost_usd: e.month_cost_usd } : s))
          },
          { fresh },
        )
      } catch (e) {
        failed = e instanceof Error ? e.message : 'Pas de connexion.'
      }
      const reply = join(acc.committed, acc.current)
      setItems((list) =>
        reply || acc.actions.length || acc.notes.length
          ? [...list, { role: 'assistant', text: reply, actions: acc.actions, notes: acc.notes }]
          : list,
      )
      setLive(null)
      setError(failed)
      // La version enregistrée fait foi (propositions, notes)
      load().catch(() => null)
    },
    [load],
  )

  useEffect(() => {
    if (!open) return
    load()
      .then((s) => {
        if (ask && asked.current !== ask && s.configured) {
          asked.current = ask
          send(ask, true)
        }
      })
      .catch((e: Error) => setError(e.message))
    if (window.matchMedia('(min-width: 1024px)').matches) setTimeout(() => input.current?.focus(), 250)
  }, [open, ask, load, send])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [open, onClose])

  // Suit la réponse pendant qu'elle s'écrit
  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [items, live, error])

  // Zone de saisie qui grandit avec le texte
  useEffect(() => {
    const el = input.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }, [text])

  function decided(a: AssistantAction) {
    setItems((list) =>
      list.map((it) => (it.role === 'assistant' ? { ...it, actions: it.actions.map((x) => (x.id === a.id ? a : x)) } : it)),
    )
    if (a.status === 'accepted') onChanged()
    load().catch(() => null)
  }

  async function reset() {
    await api.assistantNew().catch(() => null)
    setItems([])
    setError(null)
    asked.current = null
    input.current?.focus()
  }

  const liveItem: AssistantItem | null = live
    ? { role: 'assistant', text: join(live.committed, live.current), actions: live.actions, notes: live.notes }
    : null

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <motion.div
            className="absolute inset-0 hidden bg-black/40 backdrop-blur-sm lg:block"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.section
            role="dialog"
            aria-modal="true"
            aria-label="Assistant"
            className="relative flex h-dvh w-full flex-col bg-bg lg:w-[460px] lg:border-l lg:border-line"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 34, stiffness: 340 }}
          >
            <header className="pt-safe flex items-center gap-2 border-b border-line px-3 pb-2 lg:pt-3">
              <span className="grid h-9 w-9 place-items-center rounded-full bg-accent/15 text-accent">
                <Sparkles size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="font-bold leading-tight">Assistant</h2>
                {status?.configured && (
                  <p className="num-tab text-xs text-muted">
                    Ce mois : {status.month_cost_usd.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} $ sur {status.cap_usd.toLocaleString('fr-FR')} $
                  </p>
                )}
              </div>
              {status?.configured && (
                <button
                  onClick={reset}
                  disabled={busy || !items.length}
                  aria-label="Nouvelle conversation"
                  title="Nouvelle conversation"
                  className="grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-ink disabled:opacity-40"
                >
                  <SquarePen size={19} />
                </button>
              )}
              <button
                onClick={onClose}
                aria-label="Fermer"
                className="grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-ink"
              >
                <X size={21} />
              </button>
            </header>

            <div ref={scroller} className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-5">
              {status && !status.configured && (
                <div className="mx-auto max-w-sm pt-6 text-center">
                  <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-accent/15 text-accent">
                    <Sparkles size={26} />
                  </span>
                  <h3 className="mt-4 text-lg font-bold">Ton assistant t'attend</h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted">
                    Il regarde toutes tes données, répond à tes questions, te conseille et peut ajuster tes budgets quand tu
                    valides. Il lui faut une clé Claude (quelques centimes par question, avec un plafond que tu choisis).
                  </p>
                  <button
                    onClick={onSettings}
                    className="mt-5 inline-flex items-center gap-2 rounded-full bg-accent px-5 py-2.5 font-semibold text-on-accent"
                  >
                    <Settings2 size={17} /> Ajouter ma clé dans Réglages
                  </button>
                </div>
              )}

              {status?.configured && !items.length && !live && (
                <div className="pt-4">
                  <p className="text-lg font-bold">Pose-moi une question sur ton argent.</p>
                  <p className="mt-1 text-sm text-muted">Je regarde tes opérations, ton budget et tes abonnements pour te répondre.</p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    {SUGGESTIONS.map((s) => (
                      <button
                        key={s}
                        onClick={() => send(s)}
                        className="rounded-full border border-line bg-surface px-3.5 py-2 text-left text-sm font-medium hover:bg-surface-2"
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {items.map((it, i) => (
                <Bubble key={i} item={it} onDecided={decided} />
              ))}
              {liveItem && (liveItem.text || liveItem.actions.length || liveItem.notes.length) ? <Bubble item={liveItem} onDecided={decided} /> : null}
              {live && (live.tool || !live.current) && (
                <p className="flex items-center gap-2 text-sm text-muted" aria-live="polite">
                  <LoaderCircle size={15} className="animate-spin" /> {live.tool ?? 'Je réfléchis…'}
                </p>
              )}
              {error && (
                <p className="rounded-2xl bg-bad/10 px-4 py-3 text-sm font-medium text-bad" role="alert">
                  {error}
                </p>
              )}
            </div>

            {status?.configured && (
              <form
                className="pb-safe border-t border-line px-3 pt-3 lg:pb-3"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!busy) send(text)
                }}
              >
                <div className="flex items-end gap-2 rounded-3xl border border-line bg-surface py-1.5 pr-1.5 pl-4">
                  <textarea
                    ref={input}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault()
                        if (!busy) send(text)
                      }
                    }}
                    rows={1}
                    maxLength={4000}
                    placeholder="Demande-moi ce que tu veux…"
                    aria-label="Ta question"
                    className="max-h-40 min-h-[40px] flex-1 resize-none bg-transparent py-2 leading-snug outline-none placeholder:text-muted"
                  />
                  <button
                    type="submit"
                    disabled={busy || !text.trim()}
                    aria-label="Envoyer"
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent text-on-accent disabled:opacity-40"
                  >
                    {busy ? <LoaderCircle size={18} className="animate-spin" /> : <ArrowUp size={19} />}
                  </button>
                </div>
              </form>
            )}
          </motion.section>
        </div>
      )}
    </AnimatePresence>
  )
}

/** Bouton rond, au-dessus de la barre d'onglets sur téléphone. */
export function AssistantButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-label="Ouvrir l'assistant"
      className="fixed right-4 bottom-[calc(env(safe-area-inset-bottom)+5.25rem)] z-40 grid h-14 w-14 place-items-center rounded-full bg-accent text-on-accent shadow-lg shadow-black/25 lg:hidden"
    >
      <Sparkles size={24} />
    </button>
  )
}
