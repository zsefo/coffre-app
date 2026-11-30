import { motion } from 'motion/react'
import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { CategorySummary } from '../../shared/types'
import { CategoryIcon } from '../lib/icons'
import { eurosRound } from '../lib/format'

const SIZE = 280
const C = SIZE / 2
const R1 = 128
const R0 = 70
/** Une part plus petite que ça n'a pas d'étiquette sur le camembert (elle reste dans la liste). */
const LABEL_MIN = 0.05

const pct = (x: number) => (x > 0 && x < 0.01 ? '<1 %' : `${Math.round(x * 100)} %`)

function point(r: number, a: number) {
  return [C + r * Math.sin(a), C - r * Math.cos(a)]
}

/** Part de couronne entre les angles a0 et a1 (radians, depuis midi, sens horaire). */
function slice(a0: number, a1: number, r0 = R0, r1 = R1) {
  const full = a1 - a0 >= Math.PI * 2 - 1e-6
  if (full) a1 = a0 + Math.PI * 2 - 1e-4
  const large = a1 - a0 > Math.PI ? 1 : 0
  const [x0, y0] = point(r1, a0)
  const [x1, y1] = point(r1, a1)
  const [x2, y2] = point(r0, a1)
  const [x3, y3] = point(r0, a0)
  return `M${x0},${y0} A${r1},${r1} 0 ${large} 1 ${x1},${y1} L${x2},${y2} A${r0},${r0} 0 ${large} 0 ${x3},${y3}Z`
}

/** Camembert de toutes les dépenses du mois, avec la part de chaque catégorie écrite dessus. */
export function CategoryPie({
  categories,
  monthName,
  onOpen,
}: {
  categories: CategorySummary[]
  monthName: string
  onOpen: (id: string) => void
}) {
  const items = categories.filter((k) => k.kind === 'expense' && k.spent_cents > 0).sort((a, b) => b.spent_cents - a.spent_cents)
  const total = items.reduce((s, k) => s + k.spent_cents, 0)
  const [sel, setSel] = useState<string | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  if (!total) return null

  let a = 0
  const arcs = items.map((k) => {
    const share = k.spent_cents / total
    const a0 = a
    a += share * Math.PI * 2
    return { k, share, a0, a1: a, mid: (a0 + a) / 2 }
  })
  const focus = arcs.find((x) => x.k.id === (hover ?? sel)) ?? null

  return (
    <section className="card p-4 sm:p-5">
      <div className="flex items-baseline justify-between gap-3 px-1">
        <h2 className="font-display text-lg font-bold">Répartition des dépenses</h2>
        <span className="num text-sm text-muted">{eurosRound(total)}</span>
      </div>

      <div className="mt-2 flex flex-col items-center gap-5 sm:flex-row sm:items-center sm:gap-6">
        <div className="relative w-full max-w-[280px] shrink-0 sm:max-w-[230px]">
          <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="block w-full overflow-visible" role="img" aria-label="Répartition des dépenses par catégorie">
            {arcs.map(({ k, share, a0, a1, mid }, i) => {
              const on = focus?.k.id === k.id
              const [dx, dy] = on ? [7 * Math.sin(mid), -7 * Math.cos(mid)] : [0, 0]
              return (
                <motion.path
                  key={k.id}
                  d={slice(a0, a1)}
                  fill={k.color}
                  stroke="var(--surface)"
                  strokeWidth={2.5}
                  strokeLinejoin="round"
                  initial={{ opacity: 0, scale: 0.92 }}
                  animate={{ opacity: focus && !on ? 0.45 : 1, scale: 1, x: dx, y: dy }}
                  transition={{ duration: 0.35, delay: 0.03 * i }}
                  style={{ transformOrigin: `${C}px ${C}px`, cursor: 'pointer', outline: 'none' }}
                  onClick={() => setSel(sel === k.id ? null : k.id)}
                  onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(k.id)}
                  onPointerLeave={() => setHover(null)}
                  tabIndex={0}
                  role="button"
                  aria-label={`${k.name} : ${eurosRound(k.spent_cents)}, ${pct(share)}`}
                  onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setSel(sel === k.id ? null : k.id)}
                />
              )
            })}
          </svg>

          {/* La part de chaque catégorie, écrite sur sa tranche */}
          {arcs
            .filter((x) => x.share >= LABEL_MIN)
            .map(({ k, share, mid }) => {
              const [x, y] = point((R0 + R1) / 2, mid)
              const on = focus?.k.id === k.id
              return (
                <span
                  key={k.id}
                  className="pointer-events-none absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-surface/92 px-1.5 py-0.5 shadow-sm transition-opacity"
                  style={{
                    left: `${((x + (on ? 7 * Math.sin(mid) : 0)) / SIZE) * 100}%`,
                    top: `${((y - (on ? 7 * Math.cos(mid) : 0)) / SIZE) * 100}%`,
                    opacity: focus && !on ? 0.5 : 1,
                  }}
                >
                  <CategoryIcon icon={k.icon} color={k.color} size={12} />
                  <span className="num text-[11px] leading-none font-bold text-ink">{pct(share)}</span>
                </span>
              )
            })}

          {/* Centre : le total, ou la catégorie touchée */}
          <div className="pointer-events-none absolute inset-0 grid place-items-center">
            <div className="flex max-w-[118px] flex-col items-center text-center">
              {focus ? (
                <>
                  <CategoryIcon icon={focus.k.icon} color={focus.k.color} size={20} />
                  <span className="mt-1 line-clamp-2 text-xs leading-tight font-semibold">{focus.k.name}</span>
                  <span className="num font-display text-xl leading-tight font-bold">{eurosRound(focus.k.spent_cents)}</span>
                  <span className="text-xs text-muted">{pct(focus.share)} du total</span>
                </>
              ) : (
                <>
                  <span className="label text-xs font-medium text-muted">Dépensé</span>
                  <span className="num font-display text-2xl leading-tight font-bold">{eurosRound(total)}</span>
                  <span className="text-xs text-muted">en {monthName}</span>
                </>
              )}
            </div>
          </div>
          {sel && (
            <button
              onClick={() => onOpen(sel)}
              className="absolute bottom-[-6px] left-1/2 flex -translate-x-1/2 items-center gap-0.5 rounded-full bg-surface-2 px-3 py-1 text-xs font-semibold text-accent shadow-sm"
            >
              Voir le détail <ChevronRight size={14} />
            </button>
          )}
        </div>

        {/* Toutes les catégories, de la plus grosse à la plus petite */}
        <ul className="w-full min-w-0 flex-1 space-y-0.5">
          {arcs.map(({ k, share }) => (
            <li key={k.id}>
              <button
                onClick={() => onOpen(k.id)}
                onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(k.id)}
                onPointerLeave={() => setHover(null)}
                className={`flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-surface-2 ${focus?.k.id === k.id ? 'bg-surface-2' : ''}`}
              >
                <span className="h-3 w-3 shrink-0 rounded-[4px]" style={{ background: k.color }} />
                <span className="min-w-0 flex-1 truncate text-sm font-semibold">{k.name}</span>
                <span className="num shrink-0 text-sm font-bold">{eurosRound(k.spent_cents)}</span>
                <span className="num w-9 shrink-0 text-right text-xs text-muted">{pct(share)}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
