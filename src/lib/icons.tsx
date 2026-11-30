import {
  ArrowDownLeft,
  ArrowLeftRight,
  Cat,
  CircleDashed,
  HeartPulse,
  House,
  Repeat,
  Rocket,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  TrainFront,
  UtensilsCrossed,
  type LucideIcon,
} from 'lucide-react'

const ICONS: Record<string, LucideIcon> = {
  'shopping-cart': ShoppingCart,
  utensils: UtensilsCrossed,
  train: TrainFront,
  repeat: Repeat,
  'shopping-bag': ShoppingBag,
  sparkles: Sparkles,
  home: House,
  'heart-pulse': HeartPulse,
  'circle-dashed': CircleDashed,
  'arrow-down-left': ArrowDownLeft,
  'arrow-left-right': ArrowLeftRight,
  cat: Cat,
  rocket: Rocket,
}

export function CategoryIcon({ icon, size = 18, color }: { icon: string; size?: number; color?: string }) {
  const Icon = ICONS[icon] ?? CircleDashed
  return <Icon size={size} color={color} strokeWidth={2.2} />
}

/** Pastille ronde teintée avec l'icône de la catégorie. */
export function IconBubble({ icon, color, size = 40 }: { icon: string; color: string; size?: number }) {
  return (
    <span
      className="grid shrink-0 place-items-center rounded-full"
      style={{ width: size, height: size, background: `color-mix(in srgb, ${color} 14%, transparent)` }}
    >
      <CategoryIcon icon={icon} color={color} size={Math.round(size * 0.45)} />
    </span>
  )
}
