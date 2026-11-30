import { defineConfig } from 'vitest/config'

// Config séparée : les tests n'ont pas besoin du plugin Cloudflare ni de la PWA.
export default defineConfig({
  test: { include: ['tests/**/*.test.ts'] },
})
