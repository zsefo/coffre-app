import { useState } from 'react'
import { brandOf } from '../../shared/brands'
import { BRAND_ICONS } from '../lib/brandIcons'
import { IconBubble } from '../lib/icons'

/** Couleur de marque claire (jaune McDo, Shell…) : le logo passe en foncé pour rester lisible. */
function isLight(hex: string): boolean {
  const n = parseInt(hex, 16)
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.62
}

/** Le vrai logo de l'enseigne quand on la reconnaît, sinon l'icône de la catégorie. */
export function MerchantIcon({
  name,
  icon,
  color,
  size = 40,
}: {
  name: string | null | undefined
  icon: string
  color: string
  size?: number
}) {
  const brand = brandOf(name)
  const [failed, setFailed] = useState<string | null>(null)
  const si = brand?.icon ? BRAND_ICONS[brand.icon] : undefined

  if (si) {
    const glyph = Math.round(size * 0.48)
    return (
      <span
        className="grid shrink-0 place-items-center rounded-full"
        style={{ width: size, height: size, background: `#${si.hex}` }}
        title={si.title}
      >
        <svg viewBox="0 0 24 24" width={glyph} height={glyph} fill={isLight(si.hex) ? '#1c1917' : '#fff'} aria-hidden>
          <path d={si.path} />
        </svg>
      </span>
    )
  }
  if (brand?.domain && failed !== brand.domain) {
    const img = Math.round(size * 0.56)
    return (
      <span
        className="grid shrink-0 place-items-center overflow-hidden rounded-full border border-line bg-white"
        style={{ width: size, height: size }}
      >
        <img
          src={`/api/logo/${brand.domain}`}
          alt=""
          width={img}
          height={img}
          loading="lazy"
          className="rounded-[3px]"
          onError={() => setFailed(brand.domain!)}
        />
      </span>
    )
  }
  return <IconBubble icon={icon} color={color} size={size} />
}

/** Initiales d'une personne (« Jean Dupont » → « JD »). */
export function Initials({ name, color, size = 40 }: { name: string; color: string; size?: number }) {
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('')
  return (
    <span
      className="grid shrink-0 place-items-center rounded-full text-sm font-bold"
      style={{ width: size, height: size, background: `color-mix(in srgb, ${color} 16%, transparent)`, color }}
    >
      {letters || '?'}
    </span>
  )
}
