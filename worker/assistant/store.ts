import type { BetaContentBlockParam, BetaMessageParam } from '@anthropic-ai/sdk/resources/beta/messages/messages'
import type { AssistantAction, AssistantItem, AssistantModel } from '../../shared/types'
import { DEFAULT_CAP_USD, DEFAULT_MODEL, isModel } from './pricing'
import { PROPOSALS } from './tools'

/** Réglages, coût du mois et conversations de l'assistant, dans D1. */

export interface AssistantConfig {
  /** Jamais renvoyée par l'API. */
  apiKey: string | null
  model: AssistantModel
  capUsd: number
  currentConversation: string | null
}

export async function loadConfig(db: D1Database): Promise<AssistantConfig> {
  const { results } = await db.prepare('SELECT key, value FROM assistant_config').all<{ key: string; value: string }>()
  const m = new Map(results.map((r) => [r.key, r.value]))
  const cap = Number(m.get('cap_usd'))
  const model = m.get('model')
  return {
    apiKey: m.get('api_key') || null,
    model: isModel(model) ? model : DEFAULT_MODEL,
    capUsd: Number.isFinite(cap) && cap >= 0 ? cap : DEFAULT_CAP_USD,
    currentConversation: m.get('current_conversation') || null,
  }
}

export function setConfig(db: D1Database, key: string, value: string | null): D1PreparedStatement {
  return value === null
    ? db.prepare('DELETE FROM assistant_config WHERE key = ?').bind(key)
    : db
        .prepare(
          `INSERT INTO assistant_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        )
        .bind(key, value)
}

/** Mois du coût (UTC, comme la facturation d'Anthropic). */
export const usageMonth = (now: Date) => now.toISOString().slice(0, 7)

export async function monthCostMicro(db: D1Database, now: Date): Promise<number> {
  const row = await db
    .prepare('SELECT cost_micro FROM assistant_usage WHERE month = ?')
    .bind(usageMonth(now))
    .first<{ cost_micro: number }>()
  return row?.cost_micro ?? 0
}

export async function addCost(db: D1Database, now: Date, micro: number): Promise<void> {
  await db
    .prepare(
      `INSERT INTO assistant_usage (month, cost_micro, requests) VALUES (?, ?, 1)
       ON CONFLICT(month) DO UPDATE SET cost_micro = cost_micro + excluded.cost_micro, requests = requests + 1`,
    )
    .bind(usageMonth(now), micro)
    .run()
}

export const toUsd = (micro: number) => Math.round(micro / 10_000) / 100

// ---------- Conversations ----------

/** Une conversation laissée de côté plus de 12 heures n'est pas reprise : on repart de zéro. */
const STALE_MS = 12 * 3600_000

export async function currentConversation(db: D1Database, cfg: AssistantConfig, now: Date): Promise<string | null> {
  if (!cfg.currentConversation) return null
  const row = await db
    .prepare('SELECT updated_at FROM assistant_conversations WHERE id = ?')
    .bind(cfg.currentConversation)
    .first<{ updated_at: string }>()
  if (!row) return null
  return now.getTime() - Date.parse(`${row.updated_at.replace(' ', 'T')}Z`) > STALE_MS ? null : cfg.currentConversation
}

export async function newConversation(db: D1Database): Promise<string> {
  const id = crypto.randomUUID()
  await db.batch([
    db.prepare('INSERT INTO assistant_conversations (id) VALUES (?)').bind(id),
    setConfig(db, 'current_conversation', id),
  ])
  return id
}

export interface StoredMessage {
  role: 'user' | 'assistant'
  content: BetaContentBlockParam[]
}

export async function loadMessages(db: D1Database, conversationId: string): Promise<StoredMessage[]> {
  const { results } = await db
    .prepare('SELECT role, content FROM assistant_messages WHERE conversation_id = ? ORDER BY id')
    .bind(conversationId)
    .all<{ role: 'user' | 'assistant'; content: string }>()
  return results.map((r) => ({ role: r.role, content: JSON.parse(r.content) as BetaContentBlockParam[] }))
}

/** Ajoute un message (jamais de réécriture : l'historique envoyé à Claude ne change pas, le cache reste valable). */
export function appendMessage(db: D1Database, conversationId: string, m: StoredMessage): D1PreparedStatement[] {
  return [
    db
      .prepare('INSERT INTO assistant_messages (conversation_id, role, content) VALUES (?, ?, ?)')
      .bind(conversationId, m.role, JSON.stringify(m.content)),
    db.prepare(`UPDATE assistant_conversations SET updated_at = datetime('now') WHERE id = ?`).bind(conversationId),
  ]
}

/** Préfixe des messages ajoutés par l'app (pas tapés par Rem), comme « Rem a validé : … ». */
export const APP_NOTE = '[Coffre] '

/**
 * Messages pour l'API. Si un tour a été interrompu entre un appel d'outil et sa réponse (panne au
 * mauvais moment), on ajoute une réponse « interrompu » : sans elle, l'API refuserait la suite.
 */
export function toApiMessages(stored: StoredMessage[]): BetaMessageParam[] {
  const out: BetaMessageParam[] = []
  stored.forEach((m, i) => {
    out.push({ role: m.role, content: m.content })
    if (m.role !== 'assistant') return
    const next = stored[i + 1]
    const answered = new Set(
      next?.role === 'user' ? next.content.flatMap((b) => (b.type === 'tool_result' ? [b.tool_use_id] : [])) : [],
    )
    const missing = m.content.flatMap((b) => (b.type === 'tool_use' && !answered.has(b.id) ? [b.id] : []))
    if (!missing.length) return
    const patch: BetaContentBlockParam[] = missing.map((id) => ({
      type: 'tool_result',
      tool_use_id: id,
      content: JSON.stringify({ erreur: 'interrompu' }),
      is_error: true,
    }))
    // Deux messages « user » à la suite sont fusionnés par l'API : les réponses restent en tête
    out.push({ role: 'user', content: patch })
  })
  return out
}

// ---------- Affichage ----------

interface ToolResultInfo {
  isError: boolean
  data: Record<string, unknown> | null
}

const textOf = (blocks: BetaContentBlockParam[]) =>
  blocks
    .filter((b): b is Extract<BetaContentBlockParam, { type: 'text' }> => b.type === 'text')
    .map((b) => b.text)
    .join('')

/**
 * Ce que l'écran montre d'une conversation : les messages de Rem, les réponses (les étapes d'outils
 * fusionnées en une seule bulle), les propositions avec leur état et les notes retenues.
 */
export function buildItems(stored: StoredMessage[], decisions: Map<string, 'accepted' | 'declined'>): AssistantItem[] {
  const results = new Map<string, ToolResultInfo>()
  for (const m of stored) {
    if (m.role !== 'user') continue
    for (const b of m.content) {
      if (b.type !== 'tool_result') continue
      const raw = typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? textOf(b.content as BetaContentBlockParam[]) : ''
      let data: Record<string, unknown> | null = null
      try {
        data = JSON.parse(raw) as Record<string, unknown>
      } catch {
        data = null
      }
      results.set(b.tool_use_id, { isError: !!b.is_error, data })
    }
  }

  const items: AssistantItem[] = []
  for (const m of stored) {
    if (m.role === 'user') {
      if (m.content.every((b) => b.type === 'tool_result')) continue
      const text = textOf(m.content).trim()
      if (!text) continue
      // Les messages de l'app (« Rem a validé… ») sont pour Claude : à l'écran, la carte affiche déjà « Fait »
      if (!text.startsWith(APP_NOTE)) items.push({ role: 'user', text })
      continue
    }
    const last = items[items.length - 1]
    const item = last?.role === 'assistant' ? last : { role: 'assistant' as const, text: '', actions: [], notes: [] }
    if (item !== last) items.push(item)
    const text = textOf(m.content).trim()
    if (text) item.text = item.text ? `${item.text}\n\n${text}` : text
    for (const b of m.content) {
      if (b.type !== 'tool_use') continue
      const r = results.get(b.id)
      if (!r || r.isError || !r.data) continue
      if (PROPOSALS.has(b.name) && r.data.statut === 'en_attente') {
        item.actions.push({
          id: b.id,
          kind: b.name === 'proposer_budget' ? 'budget' : b.name === 'proposer_categorie' ? 'categorie' : 'abonnement',
          title: String(r.data.titre ?? ''),
          detail: typeof r.data.detail === 'string' ? r.data.detail : null,
          status: decisions.get(b.id) ?? 'pending',
        } satisfies AssistantAction)
      }
      if (b.name === 'noter' && r.data.retenu) {
        const t = (b.input as { texte?: unknown })?.texte
        if (typeof t === 'string') item.notes.push(t.trim())
      }
    }
  }
  return items.filter((i) => i.role !== 'assistant' || i.text || i.actions.length || i.notes.length)
}

export async function loadDecisions(db: D1Database, ids: string[]): Promise<Map<string, 'accepted' | 'declined'>> {
  if (!ids.length) return new Map()
  const { results } = await db
    .prepare(`SELECT tool_use_id, status FROM assistant_actions WHERE tool_use_id IN (${ids.map(() => '?').join(',')})`)
    .bind(...ids)
    .all<{ tool_use_id: string; status: 'accepted' | 'declined' }>()
  return new Map(results.map((r) => [r.tool_use_id, r.status]))
}

export function proposalIds(stored: StoredMessage[]): string[] {
  return stored.flatMap((m) =>
    m.role === 'assistant' ? m.content.filter((b) => b.type === 'tool_use' && PROPOSALS.has(b.name)).map((b) => (b as { id: string }).id) : [],
  )
}

export async function loadNotes(db: D1Database): Promise<{ id: number; text: string }[]> {
  return (await db.prepare('SELECT id, text FROM assistant_notes ORDER BY id').all<{ id: number; text: string }>()).results
}
