import type { AssistantModel } from '../../shared/types'

/** Prix en dollars par million de jetons (écriture en cache : 1,25 × l'entrée, cache de 5 minutes). */
export const MODELS: Record<AssistantModel, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
}

export const DEFAULT_MODEL: AssistantModel = 'claude-sonnet-5-5'
/** Modèle du mot du jour : court et fréquent, le moins cher suffit. */
export const DAILY_MODEL: AssistantModel = 'claude-haiku-5-5'
export const DEFAULT_CAP_USD = 3

export const isModel = (m: unknown): m is AssistantModel => typeof m === 'string' && m in MODELS

export interface UsageLike {
  input_tokens: number
  output_tokens: number
  cache_creation_input_tokens?: number | null
  cache_read_input_tokens?: number | null
}

/** Coût d'une réponse en millionièmes de dollar (jetons × prix par million). */
export function costMicro(model: AssistantModel, u: UsageLike): number {
  const p = MODELS[model]
  return Math.round(
    u.input_tokens * p.input +
      u.output_tokens * p.output +
      (u.cache_read_input_tokens ?? 0) * p.cacheRead +
      (u.cache_creation_input_tokens ?? 0) * p.cacheWrite,
  )
}
