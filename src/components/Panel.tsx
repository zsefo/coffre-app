import { motion } from 'motion/react'
import type { ReactNode } from 'react'
import type { ShareItem } from '../../shared/types'

/** Teintes dégradées d'une même couleur, pour les parts d'une catégorie. */
const MIX = [100, 74, 54, 40, 29, 21]
export const shade = (color: string, i: number) =>
  `color-mix(in oklab, ${color} ${MIX[Math.min(i, MIX.length - 1)]}%, var(--surface-2))`

/** Encadré d'une fiche (titre, chiffre à droite, contenu). */
export function Panel({ title, aside, children }: { title: string; aside?: string; children: ReactNode }) {
  return (
    <section className="rounded-[var(--radius-sm)] bg-surface-2 p-4">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h4 className="font-display text-base font-bold">{title}</h4>
        {aside && <span className="num shrink-0 text-sm text-muted">{aside}</span>}
      </div>
      {children}
    </section>
  )
}

export function StackedBar({ items, colorOf }: { items: ShareItem[]; colorOf: (item: ShareItem, i: number) => string }) {
  return (
    <div className="flex h-3 w-full gap-[3px] overflow-hidden rounded-full">
      {items.map((it, i) => (
        <motion.div
          key={it.key}
          className="h-full rounded-full"
          style={{ background: colorOf(it, i) }}
          initial={{ width: 0 }}
          animate={{ width: `${Math.max(it.share * 100, 1.5)}%` }}
          transition={{ duration: 0.6, delay: 0.05 * i, ease: 'easeOut' }}
        />
      ))}
    </div>
  )
}
