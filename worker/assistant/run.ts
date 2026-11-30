import Anthropic from '@anthropic-ai/sdk'
import type {
  BetaContentBlockParam,
  BetaMessage,
  BetaMessageStreamParams,
  BetaTextBlockParam,
  BetaToolResultBlockParam,
} from '@anthropic-ai/sdk/resources/beta/messages/messages'
import type { AssistantEvent, AssistantModel } from '../../shared/types'
import { costMicro, isModel, type UsageLike } from './pricing'
import { addCost, appendMessage, monthCostMicro, toApiMessages, toUsd, type StoredMessage } from './store'
import { InputError, runTool, TOOL_LABELS, TOOLS, validateInput, type ToolContext } from './tools'

/**
 * Un tour de conversation : la question de Rem, puis autant d'allers-retours avec Claude que
 * nécessaire (lecture des données, propositions), jusqu'à la réponse finale.
 *
 * Boucle écrite à la main avec l'API Messages (plutôt qu'un agent hébergé) : les outils sont des
 * requêtes sur la base D1 du Worker, l'historique reste dans D1, et on ne paie que les jetons.
 */

/** Ce dont la boucle a besoin du flux : le texte au fil de l'eau, puis le message complet. */
export interface StreamLike {
  on(event: 'text', cb: (delta: string) => void): unknown
  finalMessage(): Promise<BetaMessage>
}
export type StreamFn = (params: BetaMessageStreamParams) => StreamLike

export function anthropicStream(apiKey: string, baseURL?: string): StreamFn {
  const client = new Anthropic({ apiKey, baseURL: baseURL || undefined, maxRetries: 2, timeout: 120_000 })
  return (params) => client.beta.messages.stream(params)
}

/** Au plus 8 appels à Claude par question : assez pour croiser plusieurs écrans, pas de boucle sans fin. */
export const MAX_STEPS = 8

/** Blocs de réponse qu'on peut renvoyer tels quels à l'API au tour suivant. */
const KEEP = new Set(['text', 'thinking', 'redacted_thinking', 'tool_use'])

/** Coût d'une réponse, y compris une éventuelle tentative sur un modèle de repli (facturée à son prix). */
export function responseCost(model: AssistantModel, usage: BetaMessage['usage']): number {
  const iterations = (usage as { iterations?: (UsageLike & { model?: string; type?: string })[] | null }).iterations
  if (iterations?.length) {
    return iterations.reduce((sum, it) => sum + costMicro(isModel(it.model) ? it.model : model, it), 0)
  }
  return costMicro(model, usage)
}

export interface TurnInput {
  ctx: ToolContext
  conversationId: string
  history: StoredMessage[]
  userText: string
  model: AssistantModel
  system: BetaTextBlockParam[]
  capMicro: number
  now: Date
  stream: StreamFn
  emit: (e: AssistantEvent) => void
}

export function friendlyError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return "Ta clé Claude n'est pas acceptée. Vérifie-la dans Réglages."
  if (e instanceof Anthropic.PermissionDeniedError) return "Ta clé Claude n'a pas accès à ce modèle. Vérifie ton compte Anthropic."
  if (e instanceof Anthropic.RateLimitError) return 'Trop de demandes en même temps. Réessaie dans une minute.'
  if (e instanceof Anthropic.APIConnectionError) return "Impossible de joindre Claude pour l'instant. Réessaie dans un moment."
  if (e instanceof Anthropic.APIError) {
    const msg = e.message.toLowerCase()
    if (msg.includes('credit') || msg.includes('billing')) {
      return "Plus de crédit sur ton compte Anthropic. Ajoute du crédit sur platform.claude.com (Billing)."
    }
    if (e.status === 529 || (e.status ?? 0) >= 500) return 'Claude est surchargé en ce moment. Réessaie dans quelques minutes.'
    if (e.status === 400) return "Claude n'a pas compris la demande. Commence une nouvelle conversation et réessaie."
  }
  return "Quelque chose s'est mal passé. Réessaie dans un moment."
}

export async function runTurn(t: TurnInput): Promise<void> {
  const { db } = t.ctx
  const history = [...t.history]
  const save = async (m: StoredMessage) => {
    history.push(m)
    await db.batch(appendMessage(db, t.conversationId, m))
  }

  await save({ role: 'user', content: [{ type: 'text', text: t.userText }] })

  for (let step = 0; step < MAX_STEPS; step++) {
    const spent = await monthCostMicro(db, t.now)
    if (spent >= t.capMicro) {
      t.emit({
        t: 'error',
        message: `Plafond du mois atteint (${toUsd(t.capMicro).toLocaleString('fr-FR')} $). Tu peux le monter dans Réglages.`,
      })
      return
    }

    const params: BetaMessageStreamParams = {
      model: t.model,
      max_tokens: 16000,
      system: t.system,
      tools: TOOLS,
      messages: toApiMessages(history),
      output_config: { effort: 'medium' },
      cache_control: { type: 'ephemeral' },
    }
    // Si Claude refuse une question pour une raison de sécurité (rare ici), Anthropic la repasse à un autre modèle
    if (t.model !== 'claude-haiku-5-5') {
      params.fallbacks = 'default'
      params.betas = ['server-side-fallback-2026-07-01']
    }

    let msg: BetaMessage | null = null
    for (let attempt = 0; attempt < 2 && !msg; attempt++) {
      const s = t.stream(params)
      s.on('text', (d) => t.emit({ t: 'text', d }))
      try {
        msg = await s.finalMessage()
      } catch (e) {
        // Entrée d'outil illisible (flux coupé) : on retente une fois ; les erreurs de l'API remontent
        if (e instanceof Anthropic.APIError || attempt === 1) throw e
        t.emit({ t: 'reset' })
      }
    }
    if (!msg) return

    await addCost(db, t.now, responseCost(t.model, msg.usage))
    const content = msg.content.filter((b) => KEEP.has(b.type)) as unknown as BetaContentBlockParam[]

    if (msg.stop_reason === 'refusal') {
      // On ne garde pas une réponse refusée (le début a pu s'afficher)
      t.emit({ t: 'reset' })
      t.emit({ t: 'error', message: 'Je ne peux pas répondre à cette demande. Essaie de la formuler autrement.' })
      return
    }

    if (msg.stop_reason === 'max_tokens') {
      // Réponse coupée : on garde le texte, jamais un appel d'outil incomplet
      const text = content.filter((b) => b.type === 'text')
      if (text.length) await save({ role: 'assistant', content: text })
      t.emit({ t: 'error', message: 'Ma réponse était trop longue et a été coupée. Demande-moi la suite ou une version plus courte.' })
      return
    }

    if (content.length) await save({ role: 'assistant', content })

    if (msg.stop_reason === 'pause_turn') continue
    if (msg.stop_reason !== 'tool_use') return

    const uses = content.filter((b): b is Extract<BetaContentBlockParam, { type: 'tool_use' }> => b.type === 'tool_use')
    const results: BetaToolResultBlockParam[] = []
    for (const use of uses) {
      t.emit({ t: 'tool', label: TOOL_LABELS[use.name] ?? 'Je regarde…' })
      let outcome
      try {
        outcome = await runTool(t.ctx, use.name, validateInput(use.name, use.input), use.id)
      } catch (e) {
        // Chaque appel d'outil doit recevoir une réponse, sinon la conversation ne peut plus continuer
        if (!(e instanceof InputError)) console.error('assistant outil', use.name, e)
        const erreur = e instanceof InputError ? `Entrée invalide : ${e.message}. Corrige-la et réessaie.` : "L'outil a échoué."
        outcome = { content: JSON.stringify({ erreur }), is_error: true }
      }
      if (outcome.action) t.emit({ t: 'action', action: outcome.action })
      if (outcome.note) t.emit({ t: 'note', text: outcome.note })
      results.push({ type: 'tool_result', tool_use_id: use.id, content: outcome.content, ...(outcome.is_error ? { is_error: true } : {}) })
    }
    await save({ role: 'user', content: results })
  }

  t.emit({ t: 'error', message: "J'ai fait beaucoup de recherches sans arriver au bout. Pose-moi une question plus précise ?" })
}
