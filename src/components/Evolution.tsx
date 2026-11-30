import { motion } from 'motion/react'
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { ChevronDown } from 'lucide-react'
import type { Evolution, EvolutionSeries, MonthSummary } from '../../shared/types'
import { api, useData } from '../lib/api'
import { currentMonth, eurosRound, monthLabel, monthShort, shiftMonth } from '../lib/format'
import { IconBubble } from '../lib/icons'

export type EvoMode = 'month' | 'year'

const KEY = 'coffre:evolution'
/** Espace insécable classique : l'espace fine de « 1 154 € » disparaît dans certaines polices. */
const eur = (cents: number) => eurosRound(cents).replace(/\u202f/g, '\u00a0')
const PREV = 'color-mix(in oklab, var(--muted) 60%, transparent)'

/** Période choisie (ce mois / 12 mois), retenue sur l'appareil. */
export function useEvoMode(): [EvoMode, (m: EvoMode) => void] {
  const [mode, setMode] = useState<EvoMode>(() => {
    try {
      return localStorage.getItem(KEY) === 'year' ? 'year' : 'month'
    } catch {
      return 'month'
    }
  })
  return [
    mode,
    (m) => {
      setMode(m)
      try {
        localStorage.setItem(KEY, m)
      } catch {
        /* navigation privée : tant pis, on garde le choix pour cette visite */
      }
    },
  ]
}

const monthWord = (month: string) => monthLabel(month).split(' ')[0]

export function ModeToggle({
  mode,
  month,
  onChange,
  onPanel,
}: {
  mode: EvoMode
  month: string
  onChange: (m: EvoMode) => void
  onPanel?: boolean
}) {
  const options: [EvoMode, string][] = [
    ['month', month === currentMonth() ? 'Ce mois' : monthWord(month)],
    ['year', '12 mois'],
  ]
  return (
    <div
      role="radiogroup"
      aria-label="Période"
      className={`inline-flex shrink-0 rounded-full p-0.5 text-xs font-semibold ${onPanel ? 'bg-surface' : 'bg-surface-2'}`}
    >
      {options.map(([m, label]) => (
        <button
          key={m}
          role="radio"
          aria-checked={mode === m}
          onClick={() => onChange(m)}
          className={`rounded-full px-3 py-1.5 transition-colors ${
            mode === m ? `${onPanel ? 'bg-surface-2' : 'bg-surface'} text-ink shadow-sm` : 'text-muted'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    setWidth(Math.round(el.getBoundingClientRect().width))
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width] as const
}

/** Graduations rondes (en centimes) : 0, 250, 500… jusqu'au-dessus du maximum. */
function ticks(max: number): number[] {
  const raw = Math.max(max, 1000) / 3 / 100
  const pow = 10 ** Math.floor(Math.log10(raw))
  const n = raw / pow
  const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * pow * 100
  const out = [0]
  while (out[out.length - 1] < max * 1.04) out.push(out[out.length - 1] + step)
  return out
}

const tickLabel = (v: number) => (v >= 1_000_000 ? `${Math.round(v / 100_000)} k€` : eur(v))

const path = (pts: [number, number][]) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('')

interface Line {
  key: string
  label: string
  color: string
  /** Valeur par position (null : pas de point). */
  values: (number | null)[]
  /** Pointillés à partir de cette position (mois en cours). */
  dashedFrom?: number
  area?: boolean
  endLabel?: boolean
}

export function seriesOf(evo: Evolution, categoryId?: string): EvolutionSeries {
  return categoryId ? (evo.categories.find((k) => k.id === categoryId) ?? evo.total) : evo.total
}

/**
 * Courbe principale. « Ce mois » : dépenses cumulées jour par jour, le mois d'avant en gris, la limite
 * du budget en tirets et la fin de mois estimée en pointillés. « 12 mois » : dépenses et revenus de
 * chaque mois, avec la limite du budget.
 */
export function EvolutionChart({
  evo,
  mode,
  categoryId,
  color = 'var(--accent)',
  surface = 'var(--surface)',
  height = 200,
}: {
  evo: Evolution
  mode: EvoMode
  categoryId?: string
  color?: string
  surface?: string
  height?: number
}) {
  const [ref, width] = useWidth()
  const [hover, setHover] = useState<number | null>(null)
  const s = seriesOf(evo, categoryId)
  const month = mode === 'month'

  // Positions : jours 0..N (0 = début du mois) ou mois 0..n-1
  const count = month ? evo.days + 1 : evo.months.length
  const lines: Line[] = month
    ? [
        ...(s.previous.length
          ? [{ key: 'prev', label: monthWord(shiftMonth(evo.month, -1)), color: PREV, values: [0, ...s.previous.slice(0, evo.days)] }]
          : []),
        ...(evo.elapsed > 0
          ? [{ key: 'cur', label: monthWord(evo.month), color, values: [0, ...s.daily], area: true, endLabel: true }]
          : []),
      ]
    : [
        ...(categoryId ? [] : [{ key: 'inc', label: 'Revenus', color: 'var(--good)', values: evo.income }]),
        { key: 'exp', label: 'Dépenses', color, values: s.months },
      ].map((l) => ({ ...l, dashedFrom: evo.partial ? evo.months.length - 2 : undefined }))
  const forecast =
    month && !categoryId && evo.total.forecast_cents !== null && evo.elapsed >= 3 && evo.elapsed <= evo.days - 3
      ? evo.total.forecast_cents
      : null
  const budget = s.budget_cents

  const all = lines.flatMap((l) => l.values.filter((v): v is number => v !== null))
  const yTicks = ticks(Math.max(budget, forecast ?? 0, ...all, 1))
  const top = yTicks[yTicks.length - 1]
  const padL = Math.max(...yTicks.map((t) => tickLabel(t).length)) * 6.4 + 8
  const pad = { l: padL, r: 10, t: 14, b: 24 }
  const pw = Math.max(width - pad.l - pad.r, 10)
  const ph = height - pad.t - pad.b
  const x = (i: number) => pad.l + (count <= 1 ? pw / 2 : (i / (count - 1)) * pw)
  const y = (v: number) => pad.t + ph - (v / top) * ph
  const at = (l: Line, i: number) => l.values[i] ?? null

  const firstIndex = month ? 1 : 0
  function pick(e: PointerEvent<SVGRectElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    const i = Math.round(((e.clientX - box.left) / box.width) * (count - 1))
    setHover(Math.min(count - 1, Math.max(firstIndex, i)))
  }
  function onKey(e: KeyboardEvent<SVGSVGElement>) {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      const d = e.key === 'ArrowLeft' ? -1 : 1
      setHover((h) => Math.min(count - 1, Math.max(firstIndex, (h ?? (month ? evo.elapsed || 1 : count - 1)) + d)))
    } else if (e.key === 'Escape') setHover(null)
  }

  // Graduations du bas
  const xLabels: { i: number; text: string }[] = month
    ? [
        { i: 0, text: `1 ${monthShort(evo.month)}` },
        { i: 15, text: '15' },
        { i: evo.days, text: `${evo.days}` },
      ]
    : (() => {
        const every = Math.max(1, Math.ceil(40 / (pw / Math.max(count - 1, 1))))
        return evo.months
          .map((m, i) => ({ i, text: monthShort(m).replace('.', '') }))
          .filter(({ i }) => (count - 1 - i) % every === 0)
      })()

  const lastCur = month && evo.elapsed > 0 ? evo.elapsed : null
  const tip = hover === null ? null : tooltipRows(evo, mode, lines, hover, categoryId)

  return (
    <div ref={ref} className="relative select-none" style={{ height }}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          className="block overflow-visible outline-none"
          tabIndex={0}
          role="img"
          aria-label={describe(evo, mode, categoryId)}
          onKeyDown={onKey}
          onBlur={() => setHover(null)}
        >
          {/* Grille */}
          {yTicks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} style={{ stroke: 'var(--line)' }} strokeWidth={1} />
              <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" className="num-tab" fontSize={11} style={{ fill: 'var(--muted)' }}>
                {tickLabel(t)}
              </text>
            </g>
          ))}
          {xLabels.map(({ i, text }) => (
            <text
              key={i}
              x={x(i)}
              y={height - 6}
              textAnchor={i === 0 ? 'start' : i === count - 1 ? 'end' : 'middle'}
              fontSize={11}
              style={{ fill: 'var(--muted)' }}
            >
              {text}
            </text>
          ))}

          {/* Limite du budget */}
          {budget > 0 && (
            <g>
              <line
                x1={pad.l}
                x2={width - pad.r}
                y1={y(budget)}
                y2={y(budget)}
                style={{ stroke: 'var(--ink)' }}
                strokeOpacity={0.5}
                strokeWidth={1.5}
                strokeDasharray="6 5"
              />
              {month && (
                <Halo x={pad.l + 4} y={y(budget) - 6} surface={surface} anchor="start">
                  {`Budget ${eur(budget)}`}
                </Halo>
              )}
            </g>
          )}

          {/* Courbes */}
          {lines.map((l) => {
            const pts = l.values.flatMap((v, i) => (v === null ? [] : [[x(i), y(v)] as [number, number]]))
            if (pts.length === 0) return null
            const cut = l.dashedFrom !== undefined && l.dashedFrom >= 0 ? l.dashedFrom + 1 : pts.length
            return (
              <g key={l.key}>
                {l.area && pts.length > 1 && (
                  <motion.path
                    d={`${path(pts)}L${pts[pts.length - 1][0]},${y(0)}L${pts[0][0]},${y(0)}Z`}
                    style={{ fill: l.color }}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 0.1 }}
                    transition={{ duration: 0.6 }}
                  />
                )}
                <motion.path
                  d={path(pts.slice(0, cut))}
                  fill="none"
                  style={{ stroke: l.color }}
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  initial={{ pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 0.8, ease: 'easeOut' }}
                />
                {cut < pts.length && (
                  <path
                    d={path(pts.slice(cut - 1))}
                    fill="none"
                    style={{ stroke: l.color }}
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeDasharray="0.5 5"
                  />
                )}
                {/* Point de fin (creux pour le mois en cours) */}
                {(l.key === 'cur' || !month) && (
                  <circle
                    cx={pts[pts.length - 1][0]}
                    cy={pts[pts.length - 1][1]}
                    r={4}
                    strokeWidth={2}
                    style={
                      cut < pts.length
                        ? { fill: surface, stroke: l.color }
                        : { fill: l.color, stroke: surface }
                    }
                  />
                )}
              </g>
            )
          })}

          {/* Fin de mois estimée */}
          {forecast !== null && lastCur !== null && (
            <g>
              <path
                d={path([
                  [x(lastCur), y(s.daily[lastCur - 1])],
                  [x(evo.days), y(forecast)],
                ])}
                fill="none"
                style={{ stroke: color }}
                strokeWidth={2}
                strokeLinecap="round"
                strokeDasharray="0.5 5"
              />
              <circle cx={x(evo.days)} cy={y(forecast)} r={4} strokeWidth={2} style={{ fill: surface, stroke: color }} />
              <Halo x={x(evo.days)} y={y(forecast) - 10} surface={surface} anchor="end">
                {`≈ ${eur(forecast)}`}
              </Halo>
            </g>
          )}

          {/* Valeur au bout de la courbe du mois */}
          {lastCur !== null && hover === null && (
            <Halo
              x={x(lastCur)}
              y={y(s.daily[lastCur - 1]) - 10}
              surface={surface}
              anchor={lastCur < 3 ? 'start' : lastCur > evo.days - 3 ? 'end' : 'middle'}
              strong
            >
              {eur(s.daily[lastCur - 1])}
            </Halo>
          )}

          {/* Survol : ligne verticale et points */}
          {hover !== null && (
            <g pointerEvents="none">
              <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ph} style={{ stroke: 'var(--muted)' }} strokeOpacity={0.6} strokeWidth={1} />
              {lines.map((l) => {
                const v = at(l, hover)
                return v === null ? null : (
                  <circle
                    key={l.key}
                    cx={x(hover)}
                    cy={y(v)}
                    r={4}
                    strokeWidth={2}
                    style={{ fill: l.color === PREV ? 'var(--muted)' : l.color, stroke: surface }}
                  />
                )
              })}
            </g>
          )}

          <rect
            x={pad.l}
            y={0}
            width={pw}
            height={height}
            fill="transparent"
            style={{ touchAction: 'pan-y' }}
            onPointerDown={pick}
            onPointerMove={pick}
            onPointerLeave={(e) => e.pointerType === 'mouse' && setHover(null)}
          />
        </svg>
      )}

      {tip && hover !== null && (
        <div
          className="pointer-events-none absolute top-0 z-10 min-w-[8.5rem] rounded-xl border border-line bg-surface px-3 py-2 text-xs shadow-lg"
          style={x(hover) > width / 2 ? { right: width - x(hover) + 10 } : { left: x(hover) + 10 }}
        >
          <div className="mb-1 font-semibold text-muted">{tip.title}</div>
          {tip.rows.map((r) => (
            <div key={r.label} className="flex items-center gap-2 whitespace-nowrap">
              {r.color ? (
                <span className="h-0.5 w-3 shrink-0 rounded-full" style={{ background: r.color }} />
              ) : (
                <span className="w-3 shrink-0" />
              )}
              <span className="num font-bold text-ink">{r.value}</span>
              <span className="text-muted">{r.label}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** Texte lisible sur la courbe : un liseré couleur du fond le détache des traits. */
function Halo({
  x,
  y,
  surface,
  anchor,
  strong,
  children,
}: {
  x: number
  y: number
  surface: string
  anchor: 'start' | 'middle' | 'end'
  strong?: boolean
  children: string
}) {
  return (
    <text
      x={x}
      y={y}
      textAnchor={anchor}
      fontSize={strong ? 12 : 11}
      fontWeight={strong ? 700 : 600}
      paintOrder="stroke"
      strokeWidth={4}
      strokeLinejoin="round"
      style={{ fill: strong ? 'var(--ink)' : 'var(--muted)', stroke: surface }}
    >
      {children}
    </text>
  )
}

function tooltipRows(evo: Evolution, mode: EvoMode, lines: Line[], i: number, categoryId?: string) {
  if (mode === 'month') {
    const rows = [...lines]
      .reverse()
      .filter((l) => l.values[i] !== null && l.values[i] !== undefined)
      .map((l) => ({
        color: l.color,
        value: eur(l.values[i]!),
        label: `en ${monthWord(l.key === 'cur' ? evo.month : shiftMonth(evo.month, -1)).toLowerCase()}`,
      }))
    return { title: `${i} ${monthShort(evo.month)}`, rows }
  }
  const s = seriesOf(evo, categoryId)
  const partial = evo.partial && i === evo.months.length - 1
  const rows: { color?: string; value: string; label: string }[] = []
  if (!categoryId) rows.push({ color: 'var(--good)', value: eur(evo.income[i]), label: 'rentrés' })
  rows.push({ color: lines.find((l) => l.key === 'exp')!.color, value: eur(s.months[i]), label: 'dépensés' })
  if (!categoryId) {
    const bal = evo.income[i] - s.months[i]
    rows.push({ value: `${bal >= 0 ? '+' : '−'}${eur(Math.abs(bal))}`, label: 'de solde' })
  }
  return { title: `${monthLabel(evo.months[i])}${partial ? ' (en cours)' : ''}`, rows }
}

/** Phrase qui résume la courbe (affichée au-dessus, et lue par VoiceOver). */
export function describe(evo: Evolution, mode: EvoMode, categoryId?: string): string {
  const s = seriesOf(evo, categoryId)
  if (mode === 'month') {
    const name = monthWord(evo.month).toLowerCase()
    if (evo.elapsed === 0) return `Rien de dépensé en ${name} pour l'instant.`
    const spent = s.daily[evo.elapsed - 1]
    const forecast = categoryId ? null : evo.total.forecast_cents
    if (evo.partial && forecast !== null && s.budget_cents > 0 && evo.elapsed >= 3 && evo.elapsed <= evo.days - 3) {
      const diff = forecast - s.budget_cents
      return `À ce rythme, environ ${eur(forecast)} fin ${name} : ${eur(Math.abs(diff))} ${
        diff <= 0 ? 'sous' : 'au-dessus de'
      } ton budget.`
    }
    const before = s.previous[Math.min(evo.elapsed, s.previous.length) - 1]
    if (evo.partial && before !== undefined) {
      const diff = spent - before
      return `${eur(spent)} dépensés, ${eur(Math.abs(diff))} de ${
        diff <= 0 ? 'moins' : 'plus'
      } que le mois dernier à la même date.`
    }
    return s.budget_cents > 0
      ? `${eur(spent)} dépensés en ${name}, pour ${eur(s.budget_cents)} prévus.`
      : `${eur(spent)} dépensés en ${name}.`
  }
  const full = evo.months.map((_, i) => i).filter((i) => !(evo.partial && i === evo.months.length - 1))
  if (full.length === 0) return "Pas encore assez d'historique : reviens le mois prochain."
  const avg = (vals: number[]) => Math.round(full.reduce((t, i) => t + vals[i], 0) / full.length)
  const months = full.length === 1 ? 'sur 1 mois' : `sur les ${full.length} derniers mois`
  return categoryId
    ? `En moyenne ${eur(avg(s.months))} par mois ${months}.`
    : `En moyenne ${eur(avg(s.months))} dépensés et ${eur(avg(evo.income))} rentrés par mois, ${months}.`
}

/** Légende : un petit trait par courbe (plein, tirets ou pointillés comme sur le graphique). */
export function Legend({ evo, mode, categoryId, color = 'var(--accent)' }: { evo: Evolution; mode: EvoMode; categoryId?: string; color?: string }) {
  const s = seriesOf(evo, categoryId)
  const items: { label: string; color: string; dash?: string }[] =
    mode === 'month'
      ? [
          ...(evo.elapsed > 0 ? [{ label: monthWord(evo.month), color }] : []),
          ...(s.previous.length ? [{ label: monthWord(shiftMonth(evo.month, -1)), color: PREV }] : []),
          ...(!categoryId && evo.total.forecast_cents !== null && evo.elapsed >= 3 && evo.elapsed <= evo.days - 3
            ? [{ label: 'Estimation', color, dash: '0.5 4' }]
            : []),
        ]
      : [...(categoryId ? [] : [{ label: 'Revenus', color: 'var(--good)' }]), { label: 'Dépenses', color }]
  if (s.budget_cents > 0)
    items.push({ label: mode === 'year' ? `Budget ${eur(s.budget_cents)}` : 'Budget', color: 'var(--ink)', dash: '4 3' })
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
      {items.map((it) => (
        <span key={it.label} className="inline-flex items-center gap-1.5">
          <svg width={16} height={4} className="overflow-visible">
            <line
              x1={1}
              x2={15}
              y1={2}
              y2={2}
              style={{ stroke: it.color }}
              strokeOpacity={it.label.startsWith('Budget') ? 0.5 : 1}
              strokeWidth={2}
              strokeLinecap="round"
              strokeDasharray={it.dash}
            />
          </svg>
          {it.label}
        </span>
      ))}
    </div>
  )
}

/** Mini-courbe d'une catégorie, avec sa limite en tirets. */
export function Spark({
  evo,
  mode,
  categoryId,
  color,
  width = 92,
  height = 30,
}: {
  evo: Evolution
  mode: EvoMode
  categoryId: string
  color: string
  width?: number
  height?: number
}) {
  const s = seriesOf(evo, categoryId)
  const values = mode === 'month' ? [0, ...s.daily] : s.months
  const count = mode === 'month' ? evo.days + 1 : evo.months.length
  const max = Math.max(s.budget_cents, ...values, 1) * 1.08
  const x = (i: number) => 2 + (count <= 1 ? (width - 4) / 2 : (i / (count - 1)) * (width - 4))
  const y = (v: number) => 2 + (height - 4) * (1 - v / max)
  const pts = values.map((v, i) => [x(i), y(v)] as [number, number])
  const cut = mode === 'year' && evo.partial ? pts.length - 1 : pts.length
  const end = pts[pts.length - 1]
  return (
    <svg width={width} height={height} className="block shrink-0 overflow-visible" aria-hidden>
      {s.budget_cents > 0 && (
        <line
          x1={0}
          x2={width}
          y1={y(s.budget_cents)}
          y2={y(s.budget_cents)}
          style={{ stroke: 'var(--ink)' }}
          strokeOpacity={0.35}
          strokeDasharray="3 3"
        />
      )}
      {pts.length > 1 && (
        <path d={path(pts.slice(0, cut))} fill="none" style={{ stroke: color }} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
      )}
      {cut < pts.length && (
        <path d={path(pts.slice(cut - 1))} fill="none" style={{ stroke: color }} strokeWidth={1.75} strokeLinecap="round" strokeDasharray="0.5 3.5" />
      )}
      {end && <circle cx={end[0]} cy={end[1]} r={2.5} style={{ fill: color }} />}
    </svg>
  )
}

/** Carte de l'accueil : la courbe de tout le mois (ou des 12 mois), puis une mini-courbe par catégorie. */
export function EvolutionCard({ summary, onOpenCat }: { summary: MonthSummary; onOpenCat: (id: string) => void }) {
  const { data: evo } = useData(
    () => api.evolution(summary.month),
    [summary.month, summary.expense_cents, summary.income_cents, summary.budget_cents],
  )
  const [mode, setMode] = useEvoMode()
  const [showAll, setShowAll] = useState(false)

  const byId = new Map(evo?.categories.map((k) => [k.id, k]) ?? [])
  const cats = summary.categories
    .filter((k) => k.kind === 'expense')
    .map((k) => ({ cat: k, s: byId.get(k.id) }))
    .filter(({ cat, s }) => s && (cat.budget_cents > 0 || s.months.some((v) => v > 0)))
    .sort((a, b) => b.s!.months.reduce((t, v) => t + v, 0) - a.s!.months.reduce((t, v) => t + v, 0))
  const shown = showAll ? cats : cats.slice(0, 4)
  const full = evo ? evo.months.map((_, i) => i).filter((i) => !(evo.partial && i === evo.months.length - 1)) : []

  return (
    <section className="card p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-lg font-bold">Évolution</h2>
        <ModeToggle mode={mode} month={summary.month} onChange={setMode} />
      </div>
      {!evo ? (
        <div className="h-[262px]" />
      ) : (
        <>
          <p className="mt-1 text-sm text-muted">{describe(evo, mode)}</p>
          <div className="mt-3">
            <Legend evo={evo} mode={mode} />
          </div>
          <div className="mt-2">
            <EvolutionChart evo={evo} mode={mode} />
          </div>

          {cats.length > 0 && (
            <div className="mt-4 border-t border-line pt-3">
              <h3 className="px-1 pb-1 text-sm font-semibold text-muted">Par catégorie</h3>
              {shown.map(({ cat, s }) => {
                const spent = s!.daily[s!.daily.length - 1] ?? 0
                const avg = full.length ? Math.round(full.reduce((t, i) => t + s!.months[i], 0) / full.length) : 0
                const over = mode === 'month' && cat.budget_cents > 0 && spent > cat.budget_cents
                return (
                  <button
                    key={cat.id}
                    onClick={() => onOpenCat(cat.id)}
                    className="flex w-full items-center gap-3 rounded-2xl px-1 py-2 text-left transition-colors hover:bg-surface-2"
                  >
                    <IconBubble icon={cat.icon} color={cat.color} size={36} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{cat.name}</span>
                      <span className={`num block truncate text-xs ${over ? 'font-semibold text-bad' : 'text-muted'}`}>
                        {mode === 'month'
                          ? cat.budget_cents > 0
                            ? `${eur(spent)} sur ${eur(cat.budget_cents)}`
                            : `${eur(spent)} · sans budget`
                          : `≈ ${eur(avg)} par mois`}
                      </span>
                    </span>
                    <Spark evo={evo} mode={mode} categoryId={cat.id} color={cat.color} />
                  </button>
                )
              })}
              {cats.length > 4 && (
                <button
                  onClick={() => setShowAll((v) => !v)}
                  className="mt-1 flex w-full items-center justify-center gap-1 rounded-full py-2 text-sm font-semibold text-accent"
                >
                  {showAll ? 'Moins de catégories' : `Voir les ${cats.length - 4} autres`}
                  <ChevronDown size={16} className={showAll ? 'rotate-180' : ''} />
                </button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}
