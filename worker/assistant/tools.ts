import type { BetaTool } from '@anthropic-ai/sdk/resources/beta/messages/messages'
import type { AssistantAction, Category, Transaction } from '../../shared/types'
import {
  currentMonth,
  isMonth,
  loadEvolution,
  loadIncome,
  loadInsights,
  loadPlan,
  loadSubscriptions,
  loadSummary,
  monthRange,
  checkBudgets,
  setBudgets,
  setOverride,
  setTransactionCategory,
  shiftMonth,
  TX_COLUMNS,
} from '../data'
import { eur } from '../insights'

/**
 * Les outils de l'assistant : lire les données de l'app (les mêmes calculs que les écrans) et
 * proposer des changements. Une proposition n'est jamais appliquée par l'outil : elle s'affiche
 * avec « Valider » / « Non merci », et seul le clic de Rem la fait passer (voir applyAction).
 */

export const MAX_NOTES = 30
const NOTE_MAX_CHARS = 300

const month = { type: 'string', description: 'Mois au format AAAA-MM (par défaut : le mois en cours).' } as const

/** Définitions envoyées à Claude. `eager_input_streaming` : les entrées arrivent sans attendre, on les valide nous-mêmes. */
export const TOOLS: BetaTool[] = [
  {
    name: 'resume_mois',
    description:
      "Le mois en un coup d'œil : revenus, dépenses, budget total, et pour chaque catégorie ce qui est dépensé et son budget. Donne aussi le solde du compte Revolut et les 8 dernières opérations.",
    input_schema: { type: 'object', properties: { mois: month } },
  },
  {
    name: 'operations',
    description:
      "Cherche des opérations. Montants en euros : négatif = dépense, positif = argent reçu. Avec `recherche` et sans `mois`, cherche sur les 12 derniers mois. Renvoie aussi le nombre total trouvé et leur somme, même quand la liste est coupée par `limite`.",
    input_schema: {
      type: 'object',
      properties: {
        mois: month,
        categorie: { type: 'string', description: 'Identifiant de catégorie (ex. courses).' },
        recherche: { type: 'string', description: 'Texte cherché dans le libellé ou le commerçant (ex. « uber »).' },
        sens: { type: 'string', enum: ['depenses', 'revenus', 'tout'], description: 'Par défaut : tout.' },
        montant_min: { type: 'number', description: 'Montant minimum en euros (valeur absolue).' },
        limite: { type: 'integer', description: "Nombre d'opérations listées, 40 par défaut, 100 au plus." },
      },
    },
  },
  {
    name: 'abonnements',
    description:
      "Les abonnements et prélèvements réguliers repérés (ou ajoutés par Rem) : montant, coût par mois, prochain prélèvement, s'il est encore actif, s'il a été marqué arrêté, et les achats ponctuels chez le même service (comptés à part).",
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'revenus',
    description:
      "Tout ce qui est rentré dans le mois, par source (régulière ou pas), le solde revenus − dépenses, et l'historique des 6 derniers mois.",
    input_schema: { type: 'object', properties: { mois: month } },
  },
  {
    name: 'evolution',
    description:
      "L'évolution des dépenses : total de chaque mois (jusqu'à 12) avec les revenus et la limite, le cumul jour par jour du mois, le même jour le mois d'avant, l'estimation de fin de mois, et le total mois par mois de chaque catégorie.",
    input_schema: { type: 'object', properties: { mois: month } },
  },
  {
    name: 'detail_categorie',
    description:
      "Le détail d'une catégorie de dépenses : par poste et par commerçant, les mois précédents, la moyenne, l'estimation de fin de mois, le budget conseillé et les conseils que l'app affiche.",
    input_schema: {
      type: 'object',
      properties: { categorie: { type: 'string', description: 'Identifiant de catégorie (ex. restos).' }, mois: month },
      required: ['categorie'],
    },
  },
  {
    name: 'plan_conseille',
    description:
      "Le plan de budget réaliste que l'app conseille, calculé sur l'année écoulée : revenus retenus, dépense habituelle et budget conseillé par catégorie, ce qui reste à épargner, achats ponctuels écartés.",
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'proposer_budget',
    description:
      "Propose à Rem de changer le budget mensuel d'une ou plusieurs catégories, appliqués ensemble. Le total des budgets ne doit jamais dépasser ses revenus : pour monter une catégorie, mets dans la même proposition les baisses qui compensent (sinon l'outil refuse et indique la marge de chaque catégorie). Rien ne change tant qu'il n'a pas validé : il voit un bouton « Valider ». Dis-lui que c'est proposé, jamais que c'est fait.",
    input_schema: {
      type: 'object',
      properties: {
        changements: {
          type: 'array',
          description: 'Les nouveaux budgets (1 à 6 catégories).',
          items: {
            type: 'object',
            properties: {
              categorie: { type: 'string', description: 'Identifiant de catégorie de dépenses.' },
              montant: { type: 'number', description: 'Nouveau budget mensuel, en euros.' },
            },
            required: ['categorie', 'montant'],
          },
        },
        raison: { type: 'string', description: 'Pourquoi, en une phrase courte.' },
      },
      required: ['changements', 'raison'],
    },
  },
  {
    name: 'proposer_categorie',
    description:
      "Propose de ranger une opération dans une autre catégorie (identifiant de l'opération donné par l'outil operations). Avec `pour_tout_le_commercant`, les autres opérations de ce commerçant suivent, et les prochaines aussi. Rien ne change tant que Rem n'a pas validé.",
    input_schema: {
      type: 'object',
      properties: {
        operation_id: { type: 'string' },
        categorie: { type: 'string', description: 'Identifiant de la nouvelle catégorie.' },
        pour_tout_le_commercant: { type: 'boolean' },
      },
      required: ['operation_id', 'categorie', 'pour_tout_le_commercant'],
    },
  },
  {
    name: 'proposer_arret_abonnement',
    description:
      "Propose de marquer un abonnement comme arrêté (Rem dit l'avoir résilié) : il n'est plus compté ni annoncé, jusqu'à ce qu'un nouveau paiement arrive. `cle` vient de l'outil abonnements. Rien ne change tant que Rem n'a pas validé.",
    input_schema: { type: 'object', properties: { cle: { type: 'string' } }, required: ['cle'] },
  },
  {
    name: 'noter',
    description:
      "Retient une information durable sur Rem pour les prochaines conversations (objectif d'épargne, projet, habitude, préférence). Une phrase courte. Pas pour les chiffres que l'app recalcule déjà.",
    input_schema: { type: 'object', properties: { texte: { type: 'string' } }, required: ['texte'] },
  },
  {
    name: 'oublier_note',
    description: "Efface une note retenue (son numéro est dans la liste « Ce que tu as retenu »), quand elle n'est plus vraie.",
    input_schema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
  },
].map((t) => ({ ...t, eager_input_streaming: true }) as BetaTool)

export const PROPOSALS = new Set(['proposer_budget', 'proposer_categorie', 'proposer_arret_abonnement'])

/** Ce que l'écran affiche pendant que l'outil tourne. */
export const TOOL_LABELS: Record<string, string> = {
  resume_mois: 'Je regarde ton mois…',
  operations: 'Je cherche dans tes opérations…',
  abonnements: 'Je regarde tes abonnements…',
  revenus: 'Je regarde tes revenus…',
  evolution: "Je regarde l'évolution…",
  detail_categorie: 'Je regarde le détail de la catégorie…',
  plan_conseille: 'Je regarde le plan conseillé…',
  proposer_budget: 'Je prépare une proposition…',
  proposer_categorie: 'Je prépare une proposition…',
  proposer_arret_abonnement: 'Je prépare une proposition…',
  noter: 'Je le retiens…',
  oublier_note: "J'efface la note…",
}

// ---------- Validation des entrées ----------

type Input = Record<string, unknown>
export class InputError extends Error {}

const str = (v: unknown, name: string, required = false, max = 200): string | undefined => {
  if (v === undefined || v === null || v === '') {
    if (required) throw new InputError(`« ${name} » manquant`)
    return undefined
  }
  if (typeof v !== 'string') throw new InputError(`« ${name} » doit être un texte`)
  const t = v.trim()
  if (!t && required) throw new InputError(`« ${name} » manquant`)
  if (t.length > max) throw new InputError(`« ${name} » trop long (${max} caractères au plus)`)
  return t || undefined
}
const num = (v: unknown, name: string, required = false): number | undefined => {
  if (v === undefined || v === null) {
    if (required) throw new InputError(`« ${name} » manquant`)
    return undefined
  }
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : v
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new InputError(`« ${name} » doit être un nombre`)
  return n
}
const mon = (v: unknown): string | undefined => {
  if (v === undefined || v === null || v === '') return undefined
  if (!isMonth(v)) throw new InputError('« mois » doit être au format AAAA-MM')
  return v
}
const bool = (v: unknown, name: string): boolean => {
  if (typeof v !== 'boolean') throw new InputError(`« ${name} » doit être vrai ou faux`)
  return v
}

/** Vérifie l'entrée d'un outil (elle peut être tronquée ou mal formée : on ne la croit jamais sur parole). */
export function validateInput(name: string, raw: unknown): Input {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new InputError('entrée invalide')
  const i = raw as Input
  switch (name) {
    case 'resume_mois':
    case 'revenus':
    case 'evolution':
      return { mois: mon(i.mois) }
    case 'abonnements':
    case 'plan_conseille':
      return {}
    case 'operations': {
      const sens = i.sens ?? 'tout'
      if (sens !== 'depenses' && sens !== 'revenus' && sens !== 'tout') throw new InputError('« sens » invalide')
      const limite = num(i.limite, 'limite') ?? 40
      return {
        mois: mon(i.mois),
        categorie: str(i.categorie, 'categorie', false, 40),
        recherche: str(i.recherche, 'recherche', false, 80),
        sens,
        montant_min: Math.abs(num(i.montant_min, 'montant_min') ?? 0),
        limite: Math.max(1, Math.min(100, Math.round(limite))),
      }
    }
    case 'detail_categorie':
      return { categorie: str(i.categorie, 'categorie', true, 40), mois: mon(i.mois) }
    case 'proposer_budget': {
      // Ancienne forme (une seule catégorie) acceptée pour les propositions déjà affichées
      const raw = Array.isArray(i.changements) ? i.changements : i.categorie !== undefined ? [{ categorie: i.categorie, montant: i.montant }] : null
      if (!raw?.length) throw new InputError('« changements » manquant')
      if (raw.length > 6) throw new InputError('6 catégories au plus par proposition')
      const changements = raw.map((c) => {
        const o = (c ?? {}) as Input
        const montant = num(o.montant, 'montant', true)!
        if (montant < 0 || montant > 100_000) throw new InputError('« montant » doit être entre 0 et 100 000 €')
        return { categorie: str(o.categorie, 'categorie', true, 40)!, montant }
      })
      if (new Set(changements.map((c) => c.categorie)).size !== changements.length) throw new InputError('une catégorie apparaît deux fois')
      return { changements, raison: str(i.raison, 'raison', true, 300) }
    }
    case 'proposer_categorie':
      return {
        operation_id: str(i.operation_id, 'operation_id', true, 200),
        categorie: str(i.categorie, 'categorie', true, 40),
        pour_tout_le_commercant: bool(i.pour_tout_le_commercant, 'pour_tout_le_commercant'),
      }
    case 'proposer_arret_abonnement':
      return { cle: str(i.cle, 'cle', true, 200) }
    case 'noter':
      return { texte: str(i.texte, 'texte', true, NOTE_MAX_CHARS) }
    case 'oublier_note': {
      const id = num(i.id, 'id', true)!
      if (!Number.isInteger(id)) throw new InputError('« id » doit être un nombre entier')
      return { id }
    }
    default:
      throw new InputError(`outil inconnu : ${name}`)
  }
}

// ---------- Résultats en euros ----------

const round2 = (n: number) => Math.round(n * 100) / 100
const toEuros = (cents: number) => round2(cents / 100)

/** Remplace chaque champ `…_cents` par `…_eur` (en euros), récursivement. Moins de risques d'erreur de virgule pour Claude. */
export function inEuros(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(inEuros)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) =>
        k.endsWith('_cents') && (typeof v === 'number' || v === null)
          ? [`${k.slice(0, -6)}_eur`, v === null ? null : toEuros(v)]
          : [k, inEuros(v)],
      ),
    )
  }
  if (typeof value === 'number' && !Number.isInteger(value)) return Math.round(value * 1000) / 1000
  return value
}

const tx = (t: Transaction, names: Map<string, string>) => ({
  id: t.id,
  date: t.booked_at,
  montant_eur: toEuros(t.amount_cents),
  libelle: t.label,
  ...(t.merchant && t.merchant !== t.label ? { commercant: t.merchant } : {}),
  categorie: t.category_id ? (names.get(t.category_id) ?? t.category_id) : 'Autres',
  categorie_id: t.category_id ?? 'autres',
  ...(t.status === 'pending' ? { en_attente: true } : {}),
})

// ---------- Exécution ----------

export interface ToolContext {
  db: D1Database
  /** AAAA-MM-JJ, heure de Paris. */
  today: string
}

export interface ToolOutcome {
  /** Contenu du tool_result (JSON). */
  content: string
  is_error?: boolean
  /** Proposition à afficher avec « Valider » / « Non merci ». */
  action?: AssistantAction
  /** Note retenue, à afficher discrètement. */
  note?: string
}

async function categories(db: D1Database): Promise<Category[]> {
  return (await db.prepare('SELECT * FROM categories ORDER BY sort').all<Category>()).results
}

const ok = (data: unknown): ToolOutcome => ({ content: JSON.stringify(data) })
const fail = (message: string): ToolOutcome => ({ content: JSON.stringify({ erreur: message }), is_error: true })

export async function runTool(ctx: ToolContext, name: string, input: Input, toolUseId: string): Promise<ToolOutcome> {
  const { db } = ctx
  const current = currentMonth()
  switch (name) {
    case 'resume_mois': {
      const m = (input.mois as string | undefined) ?? current
      const [s, bal] = await Promise.all([
        loadSummary(db, m),
        db.prepare(`SELECT value FROM bank WHERE key = 'balance_cents'`).first<{ value: string }>(),
      ])
      const names = new Map(s.categories.map((k) => [k.id, k.name]))
      return ok({
        mois: s.month,
        revenus_eur: toEuros(s.income_cents),
        depenses_eur: toEuros(s.expense_cents),
        budget_total_eur: toEuros(s.budget_cents),
        revenus_prevus_eur: s.planned_income_cents === null ? null : toEuros(s.planned_income_cents),
        solde_revolut_eur: bal ? toEuros(Number(bal.value)) : null,
        derniere_synchro: s.last_sync,
        donnees_de_demo: s.demo || undefined,
        categories: s.categories
          .filter((k) => k.kind === 'expense')
          .map((k) => ({ id: k.id, nom: k.name, depense_eur: toEuros(k.spent_cents), budget_eur: toEuros(k.budget_cents), operations: k.count })),
        dernieres_operations: s.recent.map((t) => tx(t, names)),
      })
    }

    case 'operations': {
      const { mois, categorie, recherche, sens, montant_min, limite } = input as {
        mois?: string
        categorie?: string
        recherche?: string
        sens: string
        montant_min: number
        limite: number
      }
      const [from, to] = mois
        ? monthRange(mois)
        : recherche
          ? [monthRange(shiftMonth(current, -11))[0], monthRange(current)[1]]
          : monthRange(current)
      let where = 'booked_at >= ? AND booked_at < ?'
      const params: (string | number)[] = [from, to]
      if (categorie) {
        where += categorie === 'autres' ? ' AND (category_id = ? OR category_id IS NULL)' : ' AND category_id = ?'
        params.push(categorie)
      }
      if (recherche) {
        const q = `%${recherche.toLowerCase()}%`
        where += ` AND (LOWER(label) LIKE ? OR LOWER(COALESCE(merchant, '')) LIKE ?)`
        params.push(q, q)
      }
      if (sens === 'depenses') where += ' AND amount_cents < 0'
      if (sens === 'revenus') where += ' AND amount_cents > 0'
      if (montant_min > 0) {
        where += ' AND ABS(amount_cents) >= ?'
        params.push(Math.round(montant_min * 100))
      }
      const [list, agg, cats] = await Promise.all([
        db
          .prepare(`SELECT ${TX_COLUMNS} FROM transactions WHERE ${where} ORDER BY booked_at DESC, created_at DESC LIMIT ?`)
          .bind(...params, limite)
          .all<Transaction>(),
        db
          .prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS total FROM transactions WHERE ${where}`)
          .bind(...params)
          .first<{ n: number; total: number }>(),
        categories(db),
      ])
      const names = new Map(cats.map((k) => [k.id, k.name]))
      return ok({
        periode: { du: from, au_exclu: to },
        trouvees: agg?.n ?? 0,
        somme_eur: toEuros(agg?.total ?? 0),
        listees: list.results.length,
        operations: list.results.map((t) => tx(t, names)),
      })
    }

    case 'abonnements': {
      const subs = await loadSubscriptions(db)
      const counted = subs.filter((s) => s.active && !s.ended_on)
      return ok({
        total_par_mois_eur: toEuros(counted.reduce((sum, s) => sum + s.monthly_cents, 0)),
        abonnements: subs.map((s) => ({
          cle: s.key,
          nom: s.name,
          categorie_id: s.category_id,
          frequence: s.cadence,
          montant_eur: toEuros(s.amount_cents),
          par_mois_eur: toEuros(s.monthly_cents),
          dernier: s.last_date,
          prochain: s.active && !s.ended_on ? s.next_date : null,
          actif: s.active,
          ...(s.ended_on ? { arrete_le: s.ended_on } : {}),
          ...(s.variable ? { montant_variable: true } : {}),
          ...(s.price_change_cents ? { changement_de_prix_eur: toEuros(s.price_change_cents) } : {}),
          ...(s.extras.count ? { achats_ponctuels_12_mois: { nombre: s.extras.count, total_eur: toEuros(s.extras.total_cents) } } : {}),
          repere: s.source === 'manual' ? 'ajouté par Rem' : s.source === 'known' ? 'service connu' : 'paiements réguliers',
        })),
      })
    }

    case 'revenus': {
      const inc = await loadIncome(db, (input.mois as string | undefined) ?? current)
      const { transactions, ...rest } = inc
      return ok({
        ...(inEuros(rest) as object),
        operations: transactions.slice(0, 20).map((t) => ({ date: t.booked_at, montant_eur: toEuros(t.amount_cents), libelle: t.label })),
      })
    }

    case 'evolution': {
      const [evo, cats] = await Promise.all([loadEvolution(db, (input.mois as string | undefined) ?? current), categories(db)])
      const names = new Map(cats.map((k) => [k.id, k.name]))
      const last = <T>(a: T[]) => (a.length ? a[a.length - 1] : null)
      const sameDay = evo.total.previous.length ? evo.total.previous[Math.min(evo.elapsed, evo.total.previous.length) - 1] : null
      return ok({
        mois: evo.month,
        jours_ecoules: evo.elapsed,
        jours_dans_le_mois: evo.days,
        mois_en_cours: evo.partial,
        limite_eur: toEuros(evo.total.budget_cents),
        depense_a_ce_jour_eur: toEuros(last(evo.total.daily) ?? 0),
        mois_precedent_au_meme_jour_eur: sameDay === null || sameDay === undefined ? null : toEuros(sameDay),
        estimation_fin_de_mois_eur: evo.total.forecast_cents === null ? null : toEuros(evo.total.forecast_cents),
        cumul_par_jour_eur: evo.total.daily.map(toEuros),
        par_mois: evo.months.map((m, i) => ({
          mois: m,
          depenses_eur: toEuros(evo.total.months[i] ?? 0),
          revenus_eur: toEuros(evo.income[i] ?? 0),
        })),
        par_categorie: evo.categories
          .filter((k) => k.months.some((v) => v > 0))
          .map((k) => ({
            id: k.id,
            nom: names.get(k.id) ?? k.id,
            budget_eur: toEuros(k.budget_cents),
            par_mois_eur: k.months.map(toEuros),
          })),
      })
    }

    case 'detail_categorie': {
      const id = input.categorie as string
      const ins = await loadInsights(db, id, (input.mois as string | undefined) ?? current)
      if (!ins) return fail(`catégorie de dépenses inconnue : ${id}`)
      return ok(inEuros(ins))
    }

    case 'plan_conseille':
      return ok(inEuros(await loadPlan(db, current)))

    // ---- Propositions : rien n'est appliqué ici ----

    case 'proposer_budget': {
      const { changements, raison } = input as { changements: { categorie: string; montant: number }[]; raison: string }
      const changes = budgetChanges(changements)
      const check = await checkBudgets(db, changes)
      if (!check.ok && check.reason === 'unknown_category') return fail(`catégorie de dépenses inconnue : ${check.id}`)
      if (!check.ok) {
        // Refusé : on donne à Claude de quoi trouver la compensation
        const s = await loadSummary(db, current)
        return {
          content: JSON.stringify({
            erreur: `Refusé : le total des budgets passerait à ${eur(check.total)} pour ${eur(check.income)} de revenus. Ajoute dans la même proposition des baisses qui compensent au moins ${eur(check.total - Math.max(check.income, check.current))}, là où Rem dépense moins que prévu, ou propose une hausse plus petite.`,
            revenus_eur: toEuros(check.income),
            budgets_actuels: s.categories
              .filter((k) => k.kind === 'expense')
              .map((k) => ({ id: k.id, nom: k.name, budget_eur: toEuros(k.budget_cents), depense_ce_mois_eur: toEuros(k.spent_cents) })),
          }),
          is_error: true,
        }
      }
      const moves = changements
        .map((c) => ({ ...c, cents: changes[c.categorie], ...check.before.get(c.categorie)! }))
        .filter((c) => c.cents !== c.budget)
      if (!moves.length) return fail('ces budgets sont déjà à ces montants')
      const title =
        moves.length === 1
          ? `Budget ${moves[0].name} : ${eur(moves[0].budget)} → ${eur(moves[0].cents)} par mois`
          : moves.map((m) => `${m.name} ${eur(m.budget)} → ${eur(m.cents)}`).join(' · ')
      const total = `Total : ${eur(check.total)} par mois${check.income !== null ? ` pour ${eur(check.income)} de revenus` : ''}.`
      return proposal(toolUseId, 'budget', title, `${raison.replace(/\.?$/, '.')} ${total}`)
    }

    case 'proposer_categorie': {
      const { operation_id, categorie, pour_tout_le_commercant } = input as {
        operation_id: string
        categorie: string
        pour_tout_le_commercant: boolean
      }
      const [op, cat] = await Promise.all([
        db
          .prepare('SELECT booked_at, amount_cents, label, merchant, category_id FROM transactions WHERE id = ?')
          .bind(operation_id)
          .first<{ booked_at: string; amount_cents: number; label: string; merchant: string | null; category_id: string | null }>(),
        db.prepare('SELECT name FROM categories WHERE id = ?').bind(categorie).first<{ name: string }>(),
      ])
      if (!op) return fail(`opération introuvable : ${operation_id} (prends l'identifiant donné par l'outil operations)`)
      if (!cat) return fail(`catégorie inconnue : ${categorie}`)
      if (op.category_id === categorie && !pour_tout_le_commercant) return fail(`cette opération est déjà dans ${cat.name}`)
      const who = op.merchant ?? op.label
      return proposal(
        toolUseId,
        'categorie',
        `${who} (${eur(Math.abs(op.amount_cents))}, ${op.booked_at}) → ${cat.name}`,
        pour_tout_le_commercant ? `Et toutes les opérations ${who}, maintenant et à l'avenir.` : null,
      )
    }

    case 'proposer_arret_abonnement': {
      const key = input.cle as string
      const sub = (await loadSubscriptions(db)).find((s) => s.key === key)
      if (!sub) return fail(`abonnement inconnu : ${key} (prends la clé donnée par l'outil abonnements)`)
      if (sub.ended_on) return fail(`${sub.name} est déjà marqué arrêté depuis le ${sub.ended_on}`)
      return proposal(
        toolUseId,
        'abonnement',
        `${sub.name} : arrêté`,
        `Plus compté dans tes abonnements (${eur(sub.monthly_cents)} par mois), ni annoncé. S'il est de nouveau prélevé, il revient.`,
      )
    }

    // ---- Notes ----

    case 'noter': {
      const text = input.texte as string
      const n = await db.prepare('SELECT COUNT(*) AS n FROM assistant_notes').first<{ n: number }>()
      if ((n?.n ?? 0) >= MAX_NOTES) return fail(`déjà ${MAX_NOTES} notes : efface d'abord une note qui n'est plus vraie (oublier_note)`)
      const row = await db.prepare('INSERT INTO assistant_notes (text) VALUES (?) RETURNING id').bind(text).first<{ id: number }>()
      return { content: JSON.stringify({ retenu: true, id: row?.id }), note: text }
    }

    case 'oublier_note': {
      const r = await db.prepare('DELETE FROM assistant_notes WHERE id = ?').bind(input.id as number).run()
      return r.meta.changes ? ok({ efface: true }) : fail(`pas de note numéro ${input.id}`)
    }
  }
  return fail(`outil inconnu : ${name}`)
}

const budgetChanges = (list: { categorie: string; montant: number }[]) =>
  Object.fromEntries(list.map((c) => [c.categorie, Math.round(c.montant * 100)]))

function proposal(id: string, kind: AssistantAction['kind'], title: string, detail: string | null): ToolOutcome {
  return {
    content: JSON.stringify({
      statut: 'en_attente',
      titre: title,
      detail,
      consigne: "Proposé à Rem avec un bouton « Valider ». Ce n'est pas encore fait : ne dis pas que c'est fait.",
    }),
    action: { id, kind, title, detail, status: 'pending' },
  }
}

/**
 * Applique une proposition validée par Rem, à partir de l'entrée d'origine de l'outil.
 * Renvoie une phrase pour l'historique, ou une erreur si les données ont changé entre-temps.
 */
export async function applyAction(
  ctx: ToolContext,
  name: string,
  raw: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  let input: Input
  try {
    input = validateInput(name, raw)
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'proposition invalide' }
  }
  const { db } = ctx
  switch (name) {
    case 'proposer_budget': {
      // Revérifié au moment du clic : les budgets ou les revenus ont pu changer depuis la proposition
      const r = await setBudgets(db, budgetChanges(input.changements as { categorie: string; montant: number }[]))
      if (r.ok) return { ok: true }
      return { ok: false, error: r.reason === 'unknown_category' ? 'Cette catégorie n’existe plus.' : r.message }
    }
    case 'proposer_categorie': {
      const r = await setTransactionCategory(db, input.operation_id as string, input.categorie as string, input.pour_tout_le_commercant as boolean)
      if (r === 'not_found') return { ok: false, error: 'Cette opération n’existe plus.' }
      if (r === 'unknown_category') return { ok: false, error: 'Cette catégorie n’existe plus.' }
      return { ok: true }
    }
    case 'proposer_arret_abonnement':
      await setOverride(db, input.cle as string, 'ended', ctx.today)
      return { ok: true }
  }
  return { ok: false, error: 'Ce n’est pas une proposition.' }
}
