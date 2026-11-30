import { useId } from 'react'

export function Logo({ size = 32 }: { size?: number }) {
  // Identifiant unique : le logo apparaît deux fois (barre latérale cachée + en-tête).
  const id = `logo${useId()}`
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="var(--accent)" />
          <stop offset="100%" stopColor="var(--accent-2)" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="18" fill="var(--logo-bg, #14141c)" />
      <circle cx="32" cy="32" r="17" fill="none" stroke="rgb(255 255 255 / 0.1)" strokeWidth="7" />
      <circle
        cx="32"
        cy="32"
        r="17"
        fill="none"
        stroke={`url(#${id})`}
        strokeWidth="7"
        strokeLinecap="round"
        strokeDasharray="80 107"
        transform="rotate(-90 32 32)"
      />
    </svg>
  )
}
