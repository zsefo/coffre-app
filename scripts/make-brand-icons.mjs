// Génère src/lib/brandIcons.ts : juste le tracé et la couleur des logos utilisés dans shared/brands.ts.
// Usage : node scripts/make-brand-icons.mjs   (après avoir ajouté une enseigne avec `icon:`)
import { readFileSync, writeFileSync } from 'node:fs'
import * as si from 'simple-icons'

const brands = readFileSync(new URL('../shared/brands.ts', import.meta.url), 'utf8')
const slugs = [...new Set([...brands.matchAll(/icon: '([a-z0-9]+)'/g)].map((m) => m[1]))]
const bySlug = new Map(Object.values(si).map((i) => [i.slug, i]))
const lines = slugs.map((slug) => {
  const i = bySlug.get(slug)
  if (!i) throw new Error(`Logo introuvable dans simple-icons : ${slug}`)
  return `  ${JSON.stringify(slug)}: { title: ${JSON.stringify(i.title)}, hex: '${i.hex}', path: '${i.path}' },`
})
const out = `// Généré par scripts/make-brand-icons.mjs à partir de simple-icons (CC0). Ne pas modifier à la main.
export interface BrandIcon {
  title: string
  hex: string
  path: string
}

export const BRAND_ICONS: Record<string, BrandIcon> = {
${lines.join('\n')}
}
`
writeFileSync(new URL('../src/lib/brandIcons.ts', import.meta.url), out)
console.log(`${slugs.length} logos écrits dans src/lib/brandIcons.ts`)
