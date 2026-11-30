import type { BetaMessage, BetaMessageStreamParams } from '@anthropic-ai/sdk/resources/beta/messages/messages'
import { beforeEach, describe, expect, it } from 'vitest'
import type { AssistantEvent } from '../shared/types'
import { costMicro } from '../worker/assistant/pricing'
import { dynamicPrompt, longDate, systemBlocks } from '../worker/assistant/prompt'
import { MAX_STEPS, responseCost, runTurn, type StreamFn } from '../worker/assistant/run'
import { APP_NOTE, buildItems, loadMessages, monthCostMicro, newConversation, toApiMessages, type StoredMessage } from '../worker/assistant/store'
import { applyAction, inEuros, InputError, validateInput } from '../worker/assistant/tools'
import { currentMonth, setBudgets } from '../worker/data'
import { memoryD1 } from './helpers/d1'

const usage = { input_tokens: 1000, output_tokens: 200, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }

/** Une réponse de Claude simulée : les blocs donnés, avec le texte envoyé au fil de l'eau. */
function message(content: unknown[], stop_reason: string): BetaMessage {
  return { id: 'msg', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content, stop_reason, usage } as unknown as BetaMessage
}

function fakeStream(replies: BetaMessage[]) {
  const calls: BetaMessageStreamParams[] = []
  const fn: StreamFn = (params) => {
    calls.push(JSON.parse(JSON.stringify(params)))
    const reply = replies.shift()
    if (!reply) throw new Error('plus de réponse prévue')
    let onText: ((d: string) => void) | null = null
    return {
      on: (_e: 'text', cb: (d: string) => void) => {
        onText = cb
      },
      finalMessage: async () => {
        for (const b of reply.content) if (b.type === 'text') onText?.(b.text)
        return reply
      },
    }
  }
  return { fn, calls }
}

const month = currentMonth()

async function seed(db: D1Database) {
  await db.batch([
    // Seulement deux budgets (la migration 0006 en met partout) : 280 € au total
    db.prepare(`UPDATE categories SET budget_cents = 0`),
    db.prepare(`UPDATE categories SET budget_cents = 20000 WHERE id = 'courses'`),
    db.prepare(`UPDATE categories SET budget_cents = 8000 WHERE id = 'restos'`),
    ...[
      ['t1', `${month}-02`, -4250, 'Lidl', 'courses'],
      ['t2', `${month}-03`, -1890, 'Uber Eats', 'restos'],
      ['t3', `${month}-05`, 120000, 'CAF', 'revenus'],
      ['t4', `${month}-06`, -3120, 'Carrefour', 'courses'],
    ].map(([id, d, a, l, c]) =>
      db
        .prepare(
          `INSERT INTO transactions (id, external_id, booked_at, amount_cents, currency, label, merchant, category_id, category_source, status)
           VALUES (?, ?, ?, ?, 'EUR', ?, ?, ?, 'auto', 'booked')`,
        )
        .bind(id, id, d, a, l, l, c),
    ),
  ])
}

const budget = async (db: D1Database, id: string) =>
  (await db.prepare('SELECT budget_cents AS b FROM categories WHERE id = ?').bind(id).first<{ b: number }>())!.b

const setIncome = (db: D1Database, cents: number) =>
  db
    .prepare(`INSERT INTO settings (key, value) VALUES ('income_cents', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .bind(String(cents))
    .run()

describe('budgets et revenus', () => {
  let db: D1Database
  beforeEach(async () => {
    db = memoryD1()
    await seed(db)
    await setIncome(db, 30000) // budgets : 200 + 80 = 280 €
  })

  it('accepte une hausse qui reste sous les revenus', async () => {
    expect((await setBudgets(db, { restos: 10000 })).ok).toBe(true)
    expect(await budget(db, 'restos')).toBe(10000)
  })

  it("refuse une hausse qui dépasse les revenus, avec ce qu'il faut baisser", async () => {
    const r = await setBudgets(db, { restos: 12000 })
    expect(r).toMatchObject({ ok: false, reason: 'over_income', total: 32000, income: 30000 })
    expect((r as { message: string }).message.replace(/\u00a0/g, ' ')).toBe(
      "Ça ferait 320 € de budget pour 300 € de revenus. Baisse d'abord une autre catégorie d'au moins 20 €.",
    )
    expect(await budget(db, 'restos')).toBe(8000)
  })

  it('accepte la même hausse si une baisse la compense', async () => {
    expect((await setBudgets(db, { restos: 12000, courses: 18000 })).ok).toBe(true)
  })

  it('laisse toujours baisser, même quand le total dépasse déjà les revenus', async () => {
    await setIncome(db, 20000)
    expect((await setBudgets(db, { courses: 15000 })).ok).toBe(true)
    expect((await setBudgets(db, { restos: 9000 })).ok).toBe(false)
  })

  it('refuse une catégorie inconnue ou de revenus', async () => {
    expect(await setBudgets(db, { revenus: 100 })).toMatchObject({ ok: false, reason: 'unknown_category' })
  })
})

describe('prix', () => {
  it('compte les jetons au prix du modèle, cache compris', () => {
    // Sonnet 5.5 : 1000 × 2 + 200 × 10 + 5000 × 0,1 + 1000 × 2,5 = 7000 millionièmes de dollar
    expect(costMicro('claude-sonnet-5-5', { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 5000, cache_creation_input_tokens: 1000 })).toBe(7000)
    expect(costMicro('claude-haiku-5-5', { input_tokens: 10_000, output_tokens: 1000 })).toBe(1500)
  })

  it("additionne chaque tentative quand Anthropic a repassé la question à un autre modèle", () => {
    const u = {
      ...usage,
      iterations: [
        { type: 'message', model: 'claude-sonnet-5-5', input_tokens: 1000, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
        { type: 'fallback_message', model: 'claude-opus-5-5', input_tokens: 1000, output_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      ],
    }
    expect(responseCost('claude-sonnet-5-5', u as unknown as BetaMessage['usage'])).toBe(2000 + 4000 + 2000)
  })
})

describe('entrées des outils', () => {
  it('refuse une entrée incomplète ou mal formée', () => {
    expect(() => validateInput('detail_categorie', {})).toThrow(InputError)
    expect(() => validateInput('resume_mois', { mois: '2026-13' })).toThrow(InputError)
    expect(() => validateInput('proposer_budget', { changements: [{ categorie: 'courses', montant: -5 }], raison: 'x' })).toThrow(InputError)
    expect(() => validateInput('proposer_budget', { changements: [], raison: 'x' })).toThrow(InputError)
    expect(() =>
      validateInput('proposer_budget', { changements: [{ categorie: 'courses', montant: 5 }, { categorie: 'courses', montant: 6 }], raison: 'x' }),
    ).toThrow(InputError)
    expect(() => validateInput('proposer_categorie', { operation_id: 't1', categorie: 'restos' })).toThrow(InputError)
    expect(() => validateInput('inconnu', {})).toThrow(InputError)
    expect(() => validateInput('operations', null)).toThrow(InputError)
  })

  it('borne la liste et accepte un montant écrit à la française', () => {
    expect(validateInput('operations', { limite: 5000, montant_min: -20 })).toMatchObject({ limite: 100, montant_min: 20, sens: 'tout' })
    expect(validateInput('proposer_budget', { changements: [{ categorie: 'courses', montant: '250,5' }], raison: 'ok' })).toMatchObject({
      changements: [{ categorie: 'courses', montant: 250.5 }],
    })
    // Ancienne forme, pour une proposition affichée avant le changement
    expect(validateInput('proposer_budget', { categorie: 'courses', montant: 250, raison: 'ok' })).toMatchObject({
      changements: [{ categorie: 'courses', montant: 250 }],
    })
  })

  it('donne les montants en euros', () => {
    expect(inEuros({ spent_cents: 12345, list: [{ budget_cents: 500 }], share: 0.33333, x: null })).toEqual({
      spent_eur: 123.45,
      list: [{ budget_eur: 5 }],
      share: 0.333,
      x: null,
    })
  })
})

describe('un tour de conversation', () => {
  let db: D1Database
  let conv: string
  const now = new Date()
  const base = () => ({
    ctx: { db, today: now.toISOString().slice(0, 10) },
    conversationId: conv,
    history: [] as StoredMessage[],
    model: 'claude-sonnet-5-5' as const,
    system: systemBlocks('Aujourd’hui : test'),
    capMicro: 3_000_000,
    now,
  })

  beforeEach(async () => {
    db = memoryD1()
    await seed(db)
    conv = await newConversation(db)
  })

  it('répond, garde la conversation et compte le coût', async () => {
    const { fn, calls } = fakeStream([message([{ type: 'text', text: 'Salut !' }], 'end_turn')])
    const events: AssistantEvent[] = []
    await runTurn({ ...base(), userText: 'Coucou', stream: fn, emit: (e) => events.push(e) })
    expect(events).toEqual([{ t: 'text', d: 'Salut !' }])
    expect((await loadMessages(db, conv)).map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(await monthCostMicro(db, now)).toBe(4000)
    // Requête : outils en flux, cache, repli côté serveur, pas de réglage de réflexion (adaptative par défaut)
    expect(calls[0]).toMatchObject({ model: 'claude-sonnet-5-5', cache_control: { type: 'ephemeral' }, fallbacks: 'default' })
    expect(calls[0].thinking).toBeUndefined()
    expect(calls[0].tools?.every((t) => (t as { eager_input_streaming?: boolean }).eager_input_streaming)).toBe(true)
  })

  it('va chercher les chiffres avec un outil puis répond', async () => {
    const { fn, calls } = fakeStream([
      message([{ type: 'tool_use', id: 'toolu_1', name: 'resume_mois', input: {} }], 'tool_use'),
      message([{ type: 'text', text: 'Tu as dépensé 92,60 €.' }], 'end_turn'),
    ])
    const events: AssistantEvent[] = []
    await runTurn({ ...base(), userText: 'Où j’en suis ?', stream: fn, emit: (e) => events.push(e) })
    expect(events[0]).toEqual({ t: 'tool', label: 'Je regarde ton mois…' })
    const result = (calls[1].messages.at(-1)!.content as { type: string; content: string }[])[0]
    expect(result.type).toBe('tool_result')
    const data = JSON.parse(result.content)
    expect(data.depenses_eur).toBe(92.6)
    expect(data.revenus_eur).toBe(1200)
    expect(data.categories.find((k: { id: string }) => k.id === 'courses')).toMatchObject({ depense_eur: 73.7, budget_eur: 200 })
    expect((await loadMessages(db, conv)).map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
  })

  it('cherche une opération sur les 12 derniers mois avec le total', async () => {
    const { fn, calls } = fakeStream([
      message([{ type: 'tool_use', id: 'toolu_1', name: 'operations', input: { recherche: 'LIDL', sens: 'depenses' } }], 'tool_use'),
      message([{ type: 'text', text: 'ok' }], 'end_turn'),
    ])
    await runTurn({ ...base(), userText: 'Lidl ?', stream: fn, emit: () => {} })
    const data = JSON.parse((calls[1].messages.at(-1)!.content as { content: string }[])[0].content)
    expect(data).toMatchObject({ trouvees: 1, somme_eur: -42.5 })
    expect(data.operations[0]).toMatchObject({ id: 't1', montant_eur: -42.5, categorie_id: 'courses' })
  })

  it("propose un budget sans rien changer tant que Rem n'a pas validé", async () => {
    const input = { changements: [{ categorie: 'restos', montant: 120 }], raison: 'Tu dépasses chaque mois.' }
    const { fn } = fakeStream([
      message([{ type: 'tool_use', id: 'toolu_b', name: 'proposer_budget', input }], 'tool_use'),
      message([{ type: 'text', text: 'Je te propose 120 €.' }], 'end_turn'),
    ])
    const events: AssistantEvent[] = []
    await runTurn({ ...base(), userText: 'Monte mon budget restos', stream: fn, emit: (e) => events.push(e) })
    const action = events.find((e) => e.t === 'action')
    expect(action).toMatchObject({ action: { id: 'toolu_b', kind: 'budget', status: 'pending' } })
    expect((action as { action: { title: string } }).action.title.replace(/\u00a0/g, ' ')).toBe('Budget Restos : 80 € → 120 € par mois')
    expect(await budget(db, 'restos')).toBe(8000)

    expect(await applyAction({ db, today: '2026-11-30' }, 'proposer_budget', input)).toEqual({ ok: true })
    expect(await budget(db, 'restos')).toBe(12000)
  })

  it('refuse une hausse qui ferait dépasser les revenus, et accepte la même hausse compensée', async () => {
    // Revenus 300 €, budgets 280 € : 20 € de marge
    await setIncome(db, 30000)
    const raise = { changements: [{ categorie: 'restos', montant: 130 }], raison: 'Plus réaliste.' }
    const balanced = { changements: [{ categorie: 'restos', montant: 130 }, { categorie: 'courses', montant: 170 }], raison: 'Plus réaliste.' }
    const { fn, calls } = fakeStream([
      message([{ type: 'tool_use', id: 'toolu_r', name: 'proposer_budget', input: raise }], 'tool_use'),
      message([{ type: 'tool_use', id: 'toolu_ok', name: 'proposer_budget', input: balanced }], 'tool_use'),
      message([{ type: 'text', text: 'Voilà.' }], 'end_turn'),
    ])
    const events: AssistantEvent[] = []
    await runTurn({ ...base(), userText: 'Monte mes restos à 130 €', stream: fn, emit: (e) => events.push(e) })
    const refused = (calls[1].messages.at(-1)!.content as { is_error?: boolean; content: string }[])[0]
    expect(refused.is_error).toBe(true)
    const data = JSON.parse(refused.content)
    expect(data.erreur).toContain('Refusé')
    expect(data.revenus_eur).toBe(300)
    expect(data.budgets_actuels.find((k: { id: string }) => k.id === 'courses')).toMatchObject({ budget_eur: 200, depense_ce_mois_eur: 73.7 })

    const actions = events.filter((e) => e.t === 'action')
    expect(actions).toHaveLength(1)
    const a = (actions[0] as { action: { id: string; title: string; detail: string } }).action
    expect(a.id).toBe('toolu_ok')
    expect(a.title.replace(/\u00a0/g, ' ')).toBe('Restos 80 € → 130 € · Courses 200 € → 170 €')
    expect(a.detail.replace(/\u00a0/g, ' ')).toBe('Plus réaliste. Total : 300 € par mois pour 300 € de revenus.')

    expect(await applyAction({ db, today: '2026-11-30' }, 'proposer_budget', balanced)).toEqual({ ok: true })
    expect([await budget(db, 'restos'), await budget(db, 'courses')]).toEqual([13000, 17000])
  })

  it('revérifie au moment du clic : refuse si les revenus ont baissé entre-temps', async () => {
    await setIncome(db, 30000)
    const input = { changements: [{ categorie: 'restos', montant: 100 }], raison: 'ok' }
    await setIncome(db, 25000)
    const r = await applyAction({ db, today: '2026-11-30' }, 'proposer_budget', input)
    expect(r.ok).toBe(false)
    expect(await budget(db, 'restos')).toBe(8000)
  })

  it("renvoie une erreur à Claude quand l'entrée d'un outil est invalide", async () => {
    const { fn, calls } = fakeStream([
      message([{ type: 'tool_use', id: 'toolu_x', name: 'detail_categorie', input: { mois: 'hier' } }], 'tool_use'),
      message([{ type: 'text', text: 'ok' }], 'end_turn'),
    ])
    await runTurn({ ...base(), userText: '?', stream: fn, emit: () => {} })
    const result = (calls[1].messages.at(-1)!.content as { is_error?: boolean; content: string }[])[0]
    expect(result.is_error).toBe(true)
    expect(result.content).toContain('Entrée invalide')
  })

  it("s'arrête au plafond du mois sans appeler Claude", async () => {
    const { fn, calls } = fakeStream([])
    const events: AssistantEvent[] = []
    await runTurn({ ...base(), capMicro: 0, userText: '?', stream: fn, emit: (e) => events.push(e) })
    expect(calls).toHaveLength(0)
    expect(events[0]).toMatchObject({ t: 'error' })
    expect((events[0] as { message: string }).message).toContain('Plafond')
  })

  it("ne garde jamais un appel d'outil coupé par la limite de longueur", async () => {
    const { fn } = fakeStream([
      message([{ type: 'text', text: 'Je regarde' }, { type: 'tool_use', id: 'toolu_c', name: 'operations', input: { rech: 'u' } }], 'max_tokens'),
    ])
    const events: AssistantEvent[] = []
    await runTurn({ ...base(), userText: '?', stream: fn, emit: (e) => events.push(e) })
    const stored = await loadMessages(db, conv)
    expect(stored[1].content).toEqual([{ type: 'text', text: 'Je regarde' }])
    expect(events.at(-1)).toMatchObject({ t: 'error' })
  })

  it("efface une réponse refusée et ne la garde pas", async () => {
    const { fn } = fakeStream([message([{ type: 'text', text: 'Je' }], 'refusal')])
    const events: AssistantEvent[] = []
    await runTurn({ ...base(), userText: '?', stream: fn, emit: (e) => events.push(e) })
    expect(events.map((e) => e.t)).toEqual(['text', 'reset', 'error'])
    expect((await loadMessages(db, conv)).map((m) => m.role)).toEqual(['user'])
  })

  it(`s'arrête après ${MAX_STEPS} appels`, async () => {
    const replies = Array.from({ length: MAX_STEPS }, (_, i) =>
      message([{ type: 'tool_use', id: `toolu_${i}`, name: 'abonnements', input: {} }], 'tool_use'),
    )
    const { fn, calls } = fakeStream(replies)
    const events: AssistantEvent[] = []
    await runTurn({ ...base(), userText: '?', stream: fn, emit: (e) => events.push(e) })
    expect(calls).toHaveLength(MAX_STEPS)
    expect(events.at(-1)).toMatchObject({ t: 'error' })
  })

  it('retient une note pour les prochaines conversations', async () => {
    const { fn } = fakeStream([
      message([{ type: 'tool_use', id: 'toolu_n', name: 'noter', input: { texte: 'Veut mettre 100 € de côté par mois.' } }], 'tool_use'),
      message([{ type: 'text', text: 'Noté.' }], 'end_turn'),
    ])
    const events: AssistantEvent[] = []
    await runTurn({ ...base(), userText: 'Je veux épargner 100 € par mois', stream: fn, emit: (e) => events.push(e) })
    expect(events).toContainEqual({ t: 'note', text: 'Veut mettre 100 € de côté par mois.' })
    const notes = await db.prepare('SELECT text FROM assistant_notes').all<{ text: string }>()
    expect(notes.results).toEqual([{ text: 'Veut mettre 100 € de côté par mois.' }])
  })
})

describe('affichage de la conversation', () => {
  const stored: StoredMessage[] = [
    { role: 'user', content: [{ type: 'text', text: 'Mon budget restos ?' }] },
    {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: '…', signature: 'sig' },
        { type: 'text', text: 'Je regarde.' },
        { type: 'tool_use', id: 'toolu_1', name: 'detail_categorie', input: { categorie: 'restos' } },
      ],
    },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '{}' }] },
    {
      role: 'assistant',
      content: [
        { type: 'text', text: 'Tu es à 95 €.' },
        { type: 'tool_use', id: 'toolu_2', name: 'proposer_budget', input: { changements: [{ categorie: 'restos', montant: 120 }], raison: 'x' } },
        { type: 'tool_use', id: 'toolu_3', name: 'noter', input: { texte: 'Aime les restos.' } },
      ],
    },
    {
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 'toolu_2', content: JSON.stringify({ statut: 'en_attente', titre: 'Budget Restos : 80 € → 120 €', detail: 'x' }) },
        { type: 'tool_result', tool_use_id: 'toolu_3', content: JSON.stringify({ retenu: true, id: 1 }) },
      ],
    },
    { role: 'assistant', content: [{ type: 'text', text: 'Valide si ça te va.' }] },
    { role: 'user', content: [{ type: 'text', text: `${APP_NOTE}Rem a validé : Budget Restos : 80 € → 120 €` }] },
  ]

  it("fusionne les étapes en une bulle, avec la proposition et la note (sans les messages de l'app)", () => {
    expect(buildItems(stored, new Map([['toolu_2', 'accepted']]))).toEqual([
      { role: 'user', text: 'Mon budget restos ?' },
      {
        role: 'assistant',
        text: 'Je regarde.\n\nTu es à 95 €.\n\nValide si ça te va.',
        actions: [{ id: 'toolu_2', kind: 'budget', title: 'Budget Restos : 80 € → 120 €', detail: 'x', status: 'accepted' }],
        notes: ['Aime les restos.'],
      },
    ])
  })

  it("répond « interrompu » à un appel d'outil resté sans réponse", () => {
    const broken: StoredMessage[] = [
      { role: 'user', content: [{ type: 'text', text: '?' }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_9', name: 'abonnements', input: {} }] },
      { role: 'user', content: [{ type: 'text', text: 'Et alors ?' }] },
    ]
    const api = toApiMessages(broken)
    expect(api).toHaveLength(4)
    expect(api[2]).toMatchObject({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_9', is_error: true }] })
    expect(toApiMessages(stored)).toHaveLength(stored.length)
  })
})

describe('consignes', () => {
  it('donne la date en toutes lettres', () => {
    expect(longDate('2026-12-01')).toBe('mardi 1er décembre 2026')
    expect(longDate('2026-11-30')).toBe('lundi 30 novembre 2026')
  })

  it('liste les catégories avec leur budget et les notes retenues', () => {
    const text = dynamicPrompt({
      today: '2026-11-30',
      categories: [
        { id: 'courses', name: 'Courses', icon: '', color: '', kind: 'expense', sort: 1, budget_cents: 20000 },
        { id: 'revenus', name: 'Revenus', icon: '', color: '', kind: 'income', sort: 2, budget_cents: 0 },
      ],
      notes: [{ id: 4, text: 'Épargne pour un voyage.' }],
      income: 51600,
    }).replace(/[\u00a0\u202f]/g, ' ')
    expect(text).toContain('- courses : Courses, budget 200 € par mois')
    expect(text).toContain('- revenus : Revenus (revenus)')
    expect(text).toContain('- 4 : Épargne pour un voyage.')
    expect(text).toContain('Revenus retenus pour le budget : 516 € par mois. Budget total des dépenses : 200 € par mois, marge de 316 €.')
  })
})
