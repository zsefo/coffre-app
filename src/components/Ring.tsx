import { motion } from 'motion/react'
import { useId, type ReactNode } from 'react'

interface RingProps {
  /** Part consommée : 0.5 = moitié, 1.2 = dépassé de 20 %. */
  value: number
  size: number
  stroke: number
  /** Couleur unie, ou dégradé [début, fin]. */
  color: string | [string, string]
  children?: ReactNode
  delay?: number
}

/** Cercle de progression animé. Au-delà de 100 %, un second tour rouge montre le dépassement. */
export function Ring({ value, size, stroke, color, children, delay = 0 }: RingProps) {
  const id = useId()
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const main = Math.max(0, Math.min(value, 1))
  const over = Math.max(0, Math.min(value - 1, 1))
  const [from, to] = Array.isArray(color) ? color : [color, color]
  const transition = { duration: 1.1, ease: [0.22, 1, 0.36, 1] as const, delay }

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90 overflow-visible">
        <defs>
          <linearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={from} />
            <stop offset="100%" stopColor={to} />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--track)" strokeWidth={stroke} />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={`url(#g${id})`}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          initial={{ strokeDashoffset: c }}
          animate={{ strokeDashoffset: c * (1 - main) }}
          transition={transition}
          className="ring-progress"
          style={{ color: from }}
        />
        {over > 0 && (
          <motion.circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="var(--bad)"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c}
            initial={{ strokeDashoffset: c }}
            animate={{ strokeDashoffset: c * (1 - over) }}
            transition={{ ...transition, delay: delay + 0.9 }}
            style={{ filter: 'drop-shadow(0 0 6px rgb(251 113 133 / 0.5))' }}
          />
        )}
      </svg>
      {children && <div className="absolute inset-0 grid place-items-center">{children}</div>}
    </div>
  )
}
