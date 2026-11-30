export const THEMES = [
  { id: 'papier', name: 'Papier' },
  { id: 'nuit', name: 'Nuit' },
  { id: 'aurora', name: 'Aurora' },
  { id: 'neon', name: 'Néon' },
] as const
export type ThemeId = (typeof THEMES)[number]['id']

const KEY = 'coffre-theme'
const isTheme = (v: string | null): v is ThemeId => THEMES.some((t) => t.id === v)

/** Thème choisi : ?theme=… dans l'adresse, sinon celui mémorisé sur l'appareil, sinon Papier. */
export function initialTheme(): ThemeId {
  const fromUrl = new URLSearchParams(location.search).get('theme')
  if (isTheme(fromUrl)) return fromUrl
  try {
    const saved = localStorage.getItem(KEY)
    if (isTheme(saved)) return saved
  } catch {
    /* stockage indisponible */
  }
  return 'papier'
}

export function applyTheme(id: ThemeId) {
  document.documentElement.dataset.theme = id
  try {
    localStorage.setItem(KEY, id)
  } catch {
    /* stockage indisponible */
  }
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', bg))
}
