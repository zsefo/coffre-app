// Génère les icônes PNG de l'app à partir d'un SVG, avec le Chromium de Playwright.
import { createRequire } from 'node:module'
import { writeFile } from 'node:fs/promises'

const svg = (size, { rounded, ring }) => `
<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0%" stop-color="#8b7bff"/><stop offset="100%" stop-color="#5eead4"/>
  </linearGradient></defs>
  <rect width="64" height="64" rx="${rounded ? 14 : 0}" fill="#14141c"/>
  <circle cx="32" cy="32" r="${ring}" fill="none" stroke="rgba(255,255,255,0.1)" stroke-width="${ring * 0.41}"/>
  <circle cx="32" cy="32" r="${ring}" fill="none" stroke="url(#g)" stroke-width="${ring * 0.41}" stroke-linecap="round"
    stroke-dasharray="${2 * Math.PI * ring * 0.75} 999" transform="rotate(-90 32 32)"/>
</svg>`

const targets = [
  ['public/icon-192.png', 192, { rounded: true, ring: 17 }],
  ['public/icon-512.png', 512, { rounded: true, ring: 17 }],
  ['public/icon-maskable-512.png', 512, { rounded: false, ring: 13 }],
  ['public/apple-touch-icon.png', 180, { rounded: false, ring: 16 }],
]

// Playwright n'est pas une dépendance du projet : on prend celui installé sur la machine.
const { chromium } = await import('playwright').catch(() => createRequire(import.meta.url)('playwright'))
const browser = await chromium.launch()
const page = await browser.newPage()
for (const [file, size, opts] of targets) {
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg(size, opts)}</body></html>`)
  await writeFile(file, await page.locator('svg').screenshot({ omitBackground: true }))
  console.log('écrit', file)
}
await browser.close()
