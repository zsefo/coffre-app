import { Delete } from 'lucide-react'
import { motion, useAnimationControls } from 'motion/react'
import { useCallback, useEffect, useState } from 'react'
import { Logo } from '../components/Logo'
import { api, ApiError } from '../lib/api'

const LEN = 8

/** Écran du code à 8 chiffres : création au premier lancement, puis déverrouillage. */
export function Lock({
  mode,
  lockedUntil: initialLock,
  onUnlocked,
}: {
  mode: 'setup' | 'login'
  lockedUntil: string | null
  onUnlocked: () => void
}) {
  const [pin, setPin] = useState('')
  const [first, setFirst] = useState<string | null>(null) // création : 1re saisie, avant confirmation
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [lockedUntil, setLockedUntil] = useState(initialLock)
  const [now, setNow] = useState(Date.now())
  const shake = useAnimationControls()
  const token = new URLSearchParams(location.search).get('setup') ?? ''

  const locked = !!lockedUntil && Date.parse(lockedUntil) > now
  useEffect(() => {
    if (!lockedUntil) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [lockedUntil])

  const fail = useCallback(
    (msg: string) => {
      setMessage(msg)
      setPin('')
      shake.start({ x: [0, -14, 14, -10, 10, -4, 0], transition: { duration: 0.45 } })
      navigator.vibrate?.(120)
    },
    [shake],
  )

  const submit = useCallback(
    async (code: string) => {
      if (mode === 'setup') {
        if (!first) {
          setFirst(code)
          setPin('')
          setMessage(null)
          return
        }
        if (code !== first) {
          setFirst(null)
          return fail('Les deux codes ne correspondent pas, recommence.')
        }
      }
      setBusy(true)
      try {
        if (mode === 'setup') await api.setup(code, token)
        else await api.login(code)
        // Retire la clé d'installation de l'adresse une fois utilisée
        if (token) history.replaceState(null, '', location.pathname)
        onUnlocked()
      } catch (e) {
        const err = e as ApiError
        const lock = (err.body?.locked_until as string | null) ?? null
        if (lock) {
          setLockedUntil(lock)
          setNow(Date.now())
          setPin('')
          setMessage(null)
        } else if (mode === 'setup') {
          setFirst(null)
          fail(err.message)
        } else {
          const left = err.body?.remaining as number | undefined
          fail(left !== undefined ? `Code incorrect. ${left} essai${left > 1 ? 's' : ''} avant blocage.` : err.message)
        }
      } finally {
        setBusy(false)
      }
    },
    [mode, first, token, fail, onUnlocked],
  )

  const press = useCallback(
    (d: string) => {
      if (busy || locked) return
      setMessage(null)
      setPin((p) => {
        if (p.length >= LEN) return p
        const next = p + d
        if (next.length === LEN) setTimeout(() => submit(next), 120)
        return next
      })
    },
    [busy, locked, submit],
  )
  const back = useCallback(() => setPin((p) => p.slice(0, -1)), [])

  // Clavier physique sur PC
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key)
      else if (e.key === 'Backspace') back()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [press, back])

  const title =
    mode === 'login' ? 'Entre ton code' : first ? 'Confirme ton code' : 'Choisis ton code à 8 chiffres'
  const remainingLock = locked ? Math.ceil((Date.parse(lockedUntil!) - now) / 1000) : 0
  const lockText =
    remainingLock >= 60 ? `${Math.ceil(remainingLock / 60)} min` : `${remainingLock} s`

  return (
    <div className="pt-safe pb-safe flex min-h-dvh flex-col items-center justify-center px-6">
      <div className="flex w-full max-w-xs flex-col items-center">
        <Logo size={56} />
        <h1 className="mt-6 text-center text-xl font-bold">{title}</h1>
        {mode === 'setup' && !first && (
          <p className="mt-2 text-center text-sm text-muted">Il te sera demandé une fois par appareil.</p>
        )}
        {mode === 'setup' && !token && (
          <p className="mt-2 text-center text-sm text-bad">
            Ouvre l'app avec le lien d'installation pour créer ton code.
          </p>
        )}

        <motion.div animate={shake} className="mt-8 flex gap-3" aria-label={`${pin.length} chiffres sur ${LEN}`}>
          {Array.from({ length: LEN }, (_, i) => (
            <motion.span
              key={i}
              animate={{ scale: i < pin.length ? 1.15 : 1 }}
              className="h-3.5 w-3.5 rounded-full"
              style={{ background: i < pin.length ? 'var(--accent)' : 'var(--track)' }}
            />
          ))}
        </motion.div>

        <p className="mt-5 h-10 text-center text-sm font-medium text-bad" role="alert">
          {locked ? `Trop d'essais ratés. Réessaie dans ${lockText}.` : message}
        </p>

        <div className={`mt-1 grid w-full max-w-[17rem] grid-cols-3 gap-3.5 ${locked ? 'opacity-30' : ''}`}>
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
            <Key key={d} onClick={() => press(d)}>
              {d}
            </Key>
          ))}
          <span />
          <Key onClick={() => press('0')}>0</Key>
          <button
            aria-label="Effacer"
            onClick={back}
            className="grid aspect-square place-items-center rounded-full text-muted active:bg-surface-2"
          >
            <Delete size={26} />
          </button>
        </div>
      </div>
    </div>
  )
}

function Key({ onClick, children }: { onClick: () => void; children: string }) {
  return (
    <motion.button
      whileTap={{ scale: 0.92 }}
      onClick={onClick}
      className="num aspect-square rounded-full border border-line bg-surface text-[1.7rem] font-semibold transition-colors active:bg-surface-2"
    >
      {children}
    </motion.button>
  )
}
