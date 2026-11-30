import Anthropic from '@anthropic-ai/sdk'
import { Hono } from 'hono'
import type { AssistantEvent, AssistantStatus, Category } from '../../shared/types'
import type { Env } from '../index'
import { budgetIncome } from '../data'
import { parisTime } from '../notify'
import { dailyNote } from './daily'
import { isModel } from './pricing'
import { dynamicPrompt, systemBlocks } from './prompt'
import { anthropicStream, friendlyError, runTurn } from './run'
import {
  APP_NOTE,
  appendMessage,
  buildItems,
  currentConversation,
  loadConfig,
  loadDecisions,
  loadMessages,
  loadNotes,
  monthCostMicro,
  newConversation,
  proposalIds,
  setConfig,
  toUsd,
  type StoredMessage,
} from './store'
import { applyAction, PROPOSALS } from './tools'

/** Routes /api/assistant : conversation (en flux), propositions à valider, réglages, mot du jour. */
export const assistant = new Hono<{ Bindings: Env }>()

const MAX_TEXT = 4000

async function status(db: D1Database, now: Date): Promise<AssistantStatus> {
  const cfg = await loadConfig(db)
  const [conv, cost, notes] = await Promise.all([currentConversation(db, cfg, now), monthCostMicro(db, now), loadNotes(db)])
  let conversation: AssistantStatus['conversation'] = null
  if (conv) {
    const stored = await loadMessages(db, conv)
    conversation = { id: conv, items: buildItems(stored, await loadDecisions(db, proposalIds(stored))) }
  }
  return {
    configured: !!cfg.apiKey,
    key_hint: cfg.apiKey ? `…${cfg.apiKey.slice(-4)}` : null,
    model: cfg.model,
    cap_usd: cfg.capUsd,
    month_cost_usd: toUsd(cost),
    conversation,
    notes,
  }
}

assistant.get('/', async (c) => c.json(await status(c.env.DB, new Date())))

/** Une question : la réponse arrive en flux (SSE). Le tour continue même si l'écran se ferme entre-temps. */
assistant.post('/chat', async (c) => {
  const db = c.env.DB
  const body = await c.req.json<{ text?: unknown; new?: unknown }>().catch(() => ({}) as { text?: unknown; new?: unknown })
  const text = typeof body.text === 'string' ? body.text.trim() : ''
  if (!text) return c.json({ error: 'Message vide.' }, 400)
  if (text.length > MAX_TEXT) return c.json({ error: `Message trop long (${MAX_TEXT} caractères au plus).` }, 400)

  const now = new Date()
  const cfg = await loadConfig(db)
  if (!cfg.apiKey) return c.json({ error: "Ajoute d'abord ta clé Claude dans Réglages." }, 400)
  const existing = body.new === true ? null : await currentConversation(db, cfg, now)
  const conversationId = existing ?? (await newConversation(db))
  const today = parisTime(now).date
  const [history, cats, notes, income] = await Promise.all([
    existing ? loadMessages(db, conversationId) : Promise.resolve([] as StoredMessage[]),
    db.prepare('SELECT * FROM categories ORDER BY sort').all<Category>(),
    loadNotes(db),
    budgetIncome(db),
  ])

  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
  const writer = writable.getWriter()
  const enc = new TextEncoder()
  let open = true
  const emit = (e: AssistantEvent) => {
    if (!open) return
    writer.write(enc.encode(`data: ${JSON.stringify(e)}\n\n`)).catch(() => {
      open = false // l'écran a été fermé : on termine quand même le tour, sans rien envoyer
    })
  }

  emit({ t: 'conv', id: conversationId })
  const turn = runTurn({
    ctx: { db, today },
    conversationId,
    history,
    userText: text,
    model: cfg.model,
    system: systemBlocks(dynamicPrompt({ today, categories: cats.results, notes, income })),
    capMicro: Math.round(cfg.capUsd * 1_000_000),
    now,
    stream: anthropicStream(cfg.apiKey, c.env.ANTHROPIC_BASE_URL),
    emit,
  })
    .catch((e) => {
      console.error('assistant', e)
      emit({ t: 'error', message: friendlyError(e) })
    })
    .then(async () => emit({ t: 'done', month_cost_usd: toUsd(await monthCostMicro(db, new Date())) }))
    .finally(() => {
      open = false
      return writer.close().catch(() => {})
    })
  c.executionCtx.waitUntil(turn)

  return new Response(readable, {
    headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' },
  })
})

const TOOL_ID = /^[A-Za-z0-9_-]{1,120}$/

/** « Valider » ou « Non merci » sur une proposition. Appliquée seulement ici, jamais par Claude lui-même. */
assistant.post('/actions/:id', async (c) => {
  const db = c.env.DB
  const id = c.req.param('id')
  if (!TOOL_ID.test(id)) return c.json({ error: 'Proposition introuvable.' }, 404)
  const body = await c.req.json<{ accept?: unknown }>().catch(() => ({}) as { accept?: unknown })
  if (typeof body.accept !== 'boolean') return c.json({ error: 'accept manquant' }, 400)

  const done = await db.prepare('SELECT status FROM assistant_actions WHERE tool_use_id = ?').bind(id).first<{ status: string }>()
  if (done) return c.json({ error: 'Déjà décidé.', status: done.status }, 409)

  const row = await db
    .prepare(`SELECT conversation_id FROM assistant_messages WHERE role = 'assistant' AND content LIKE ? LIMIT 1`)
    .bind(`%"id":"${id}"%`)
    .first<{ conversation_id: string }>()
  if (!row) return c.json({ error: 'Proposition introuvable.' }, 404)
  const stored = await loadMessages(db, row.conversation_id)
  const use = stored
    .flatMap((m) => (m.role === 'assistant' ? m.content : []))
    .find((b): b is Extract<typeof b, { type: 'tool_use' }> => b.type === 'tool_use' && b.id === id)
  const item = buildItems(stored, new Map())
    .flatMap((i) => (i.role === 'assistant' ? i.actions : []))
    .find((a) => a.id === id)
  if (!use || !PROPOSALS.has(use.name) || !item) return c.json({ error: 'Proposition introuvable.' }, 404)

  const today = parisTime(new Date()).date
  if (body.accept) {
    const r = await applyAction({ db, today }, use.name, use.input)
    if (!r.ok) return c.json({ error: r.error }, 409)
  }
  const status = body.accept ? 'accepted' : 'declined'
  const note = `${APP_NOTE}Rem a ${body.accept ? 'validé' : 'refusé'} : ${item.title}`
  await db.batch([
    db.prepare('INSERT INTO assistant_actions (tool_use_id, status) VALUES (?, ?)').bind(id, status),
    ...appendMessage(db, row.conversation_id, { role: 'user', content: [{ type: 'text', text: note }] }),
  ])
  return c.json({ ok: true, status })
})

/** Nouvelle conversation : la prochaine question repart de zéro (les notes retenues restent). */
assistant.post('/new', async (c) => {
  await setConfig(c.env.DB, 'current_conversation', null).run()
  return c.json({ ok: true })
})

/** Clé Claude (vérifiée auprès d'Anthropic avant d'être gardée), modèle et plafond mensuel. */
assistant.put('/config', async (c) => {
  const db = c.env.DB
  type Body = { api_key?: unknown; model?: unknown; cap_usd?: unknown }
  const body = await c.req.json<Body>().catch(() => ({}) as Body)
  const stmts: D1PreparedStatement[] = []
  const cfg = await loadConfig(db)

  if (body.model !== undefined) {
    if (!isModel(body.model)) return c.json({ error: 'Modèle inconnu.' }, 400)
    stmts.push(setConfig(db, 'model', body.model))
  }
  if (body.cap_usd !== undefined) {
    const cap = Number(body.cap_usd)
    if (!Number.isFinite(cap) || cap < 0 || cap > 100) return c.json({ error: 'Plafond entre 0 et 100 $.' }, 400)
    stmts.push(setConfig(db, 'cap_usd', String(Math.round(cap * 100) / 100)))
  }
  if (body.api_key !== undefined) {
    const key = typeof body.api_key === 'string' ? body.api_key.trim() : ''
    if (!/^sk-ant-[A-Za-z0-9_-]{20,300}$/.test(key)) {
      return c.json({ error: 'Ce n’est pas une clé Claude : elle commence par « sk-ant- ».' }, 400)
    }
    const model = isModel(body.model) ? body.model : cfg.model
    try {
      const client = new Anthropic({ apiKey: key, baseURL: c.env.ANTHROPIC_BASE_URL || undefined, maxRetries: 1, timeout: 20_000 })
      await client.models.retrieve(model)
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) return c.json({ error: 'Anthropic refuse cette clé. Recopie-la en entier.' }, 400)
      if (e instanceof Anthropic.NotFoundError || e instanceof Anthropic.PermissionDeniedError) {
        return c.json({ error: 'Cette clé n’a pas accès au modèle choisi.' }, 400)
      }
      console.error('assistant clé', e)
      return c.json({ error: 'Impossible de vérifier la clé pour l’instant. Réessaie dans un moment.' }, 502)
    }
    stmts.push(setConfig(db, 'api_key', key))
  }
  if (stmts.length) await db.batch(stmts)
  return c.json(await status(db, new Date()))
})

assistant.delete('/key', async (c) => {
  await setConfig(c.env.DB, 'api_key', null).run()
  return c.json(await status(c.env.DB, new Date()))
})

assistant.delete('/notes/:id', async (c) => {
  await c.env.DB.prepare('DELETE FROM assistant_notes WHERE id = ?').bind(Number(c.req.param('id'))).run()
  return c.json({ ok: true })
})

/** Mot du jour (écrit au premier passage après 7 h s'il ne l'a pas été par la synchro du matin). */
assistant.get('/today', async (c) => {
  const configured = !!(await loadConfig(c.env.DB)).apiKey
  try {
    return c.json({ ...(await dailyNote(c.env.DB, new Date(), { baseURL: c.env.ANTHROPIC_BASE_URL, generate: configured })), configured })
  } catch (e) {
    console.error('mot du jour', e)
    return c.json({ date: parisTime(new Date()).date, text: null, configured })
  }
})
