import { describe, expect, it } from 'vitest'
import { BRANDS, LOGO_DOMAINS, brandOf } from '../shared/brands'
import { BRAND_ICONS } from '../src/lib/brandIcons'

describe('brandOf', () => {
  it('reconnaît les enseignes dans les libellés Revolut', () => {
    const id = (s: string) => brandOf(s)?.id ?? null
    expect(id('Uber Eats')).toBe('ubereats')
    expect(id('UBER *TRIP')).toBe('uber')
    expect(id("McDonald's")).toBe('mcdonalds')
    expect(id('Paddle.net* n8n')).toBe('n8n')
    expect(id('Claude.ai subscription')).toBe('claude')
    expect(id('Amazon Prime')).toBe('amazon')
    expect(id('Intermarché')).toBe('intermarche')
    expect(id('Maxi Zoo')).toBe('maxizoo')
    expect(id('H&M')).toBe('hm')
    expect(id('Paiement envoyé par CAF des Bouches-du-Rhône')).toBe('caf')
  })

  it('ne confond pas une personne avec une enseigne', () => {
    expect(brandOf('Paul Martin')).toBeNull()
    expect(brandOf('Virement de : PAUL MARTIN')).toBeNull()
    expect(brandOf('Tabac Forbin')).toBeNull()
  })

  it('a un logo pour chaque enseigne', () => {
    for (const b of BRANDS) {
      expect(b.icon || b.domain, b.id).toBeTruthy()
      if (b.icon) expect(BRAND_ICONS[b.icon], b.id).toBeDefined()
      if (b.domain) expect(LOGO_DOMAINS.has(b.domain)).toBe(true)
    }
  })
})
