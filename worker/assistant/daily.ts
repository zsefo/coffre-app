import Anthropic from '@anthropic-ai/sdk'
import { loadEvolution, loadSubscriptions, loadSummary } from '../data'
import { parisTime } from '../notify'
import { DAILY_MODEL } from './pricing'
import { addCost, loadConfig, loadNotes, monthCostMicro } from './store'
import { longDate } from './prompt'
import { responseCost } from './run'

/**
 * Le mot du jour sur l'accueil : une ou deux phrases écrites chaque matin à partir des chiffres
 * du moment. Avec le plus petit modèle et sans outils, ça coûte une fraction de centime par jour.
 */

/** Pas avant 7 h du matin (heure de Paris) : le mot parle de la veille et de la journée. */
export const DAILY_FROM_HOUR = 7

const DAILY_PROMPT = `Tu écris le « mot du jour » de Coffre, l'app où Rem suit son argent. Il s'affiche en haut de l'accueil.

Une ou deux phrases, 220 caractères au plus, en français, en le tutoyant. Pas de salutation, pas d'emoji, pas de guillemets.
Choisis LA chose la plus utile aujourd'hui, à partir des chiffres fournis : un budget qui file, une dépense inhabituelle d'hier, un abonnement prélevé bientôt, un revenu arrivé, ou un encouragement mérité si tout va bien. Donne le chiffre qui compte.
Le mois en cours n'est pas fini : compare au même jour du mois d'avant ou à l'estimation de fin de mois, pas au total d'un mois complet.
« Decrocho » est le projet de Rem (frais du projet, pas des dépenses perso) ; « Choom » est sa chatte.
Réponds uniquement par le mot du jour.`

const e = (cents: number) => Math.round(cents) / 100

/** Les chiffres donnés au modèle : court, déjà calculé, en euros. */
export async function dailyFacts(db: D1Database, now: Date) {
  const today = parisTime(now).date
  const month = today.slice(0, 7)
  const yesterday = new Date(Date.parse(`${today}T12:00:00Z`) - 864e5).toISOString().slice(0, 10)
  const [summary, evo, subs, notes, spentYesterday] = await Promise.all([
    loadSummary(db, month),
    loadEvolution(db, month),
    loadSubscriptions(db),
    loadNotes(db),
    db
      .prepare(
        `SELECT label, amount_cents, category_id FROM transactions
         WHERE booked_at = ? AND amount_cents < 0 ORDER BY amount_cents LIMIT 8`,
      )
      .bind(yesterday)
      .all<{ label: string; amount_cents: number; category_id: string | null }>(),
  ])
  const day = Number(today.slice(8))
  const soon = new Date(Date.parse(`${today}T12:00:00Z`) + 3 * 864e5).toISOString().slice(0, 10)
  const prevSameDay = evo.total.previous.length ? evo.total.previous[Math.min(day, evo.total.previous.length) - 1] : null
  return {
    aujourd_hui: longDate(today),
    jour_du_mois: `${day} sur ${evo.days}`,
    depenses_du_mois_eur: e(summary.expense_cents),
    limite_du_mois_eur: e(summary.budget_cents),
    mois_d_avant_au_meme_jour_eur: prevSameDay === null ? null : e(prevSameDay),
    estimation_fin_de_mois_eur: evo.total.forecast_cents === null ? null : e(evo.total.forecast_cents),
    revenus_du_mois_eur: e(summary.income_cents),
    categories: summary.categories
      .filter((k) => k.kind === 'expense' && (k.spent_cents > 0 || k.budget_cents > 0))
      .map((k) => ({ nom: k.name, depense_eur: e(k.spent_cents), budget_eur: e(k.budget_cents) })),
    depenses_d_hier: spentYesterday.results.map((r) => ({ libelle: r.label, montant_eur: e(-r.amount_cents) })),
    abonnements_dans_3_jours: subs
      .filter((s) => s.active && !s.ended_on && s.next_date >= today && s.next_date <= soon)
      .map((s) => ({ nom: s.name, montant_eur: e(s.amount_cents), le: s.next_date })),
    a_retenu: notes.map((n) => n.text),
  }
}

export interface DailyResult {
  date: string
  text: string | null
}

/**
 * Le mot du jour, écrit s'il n'existe pas encore (après 7 h, si une clé est réglée et le plafond pas atteint).
 * `INSERT OR IGNORE` : si deux demandes arrivent en même temps, la première écrite reste.
 */
export async function dailyNote(db: D1Database, now: Date, opts: { baseURL?: string; generate: boolean }): Promise<DailyResult> {
  const { date, hour } = parisTime(now)
  const row = await db.prepare('SELECT text FROM assistant_daily WHERE date = ?').bind(date).first<{ text: string }>()
  if (row) return { date, text: row.text }
  if (!opts.generate || hour < DAILY_FROM_HOUR) return { date, text: null }
  const cfg = await loadConfig(db)
  if (!cfg.apiKey || (await monthCostMicro(db, now)) >= cfg.capUsd * 1_000_000) return { date, text: null }
  const count = await db.prepare('SELECT COUNT(*) AS n FROM transactions').first<{ n: number }>()
  if (!count?.n) return { date, text: null }

  const client = new Anthropic({ apiKey: cfg.apiKey, baseURL: opts.baseURL || undefined, maxRetries: 1, timeout: 30_000 })
  const msg = await client.beta.messages.create({
    model: DAILY_MODEL,
    max_tokens: 2000,
    system: DAILY_PROMPT,
    output_config: { effort: 'low' },
    messages: [{ role: 'user', content: JSON.stringify(await dailyFacts(db, now)) }],
  })
  await addCost(db, now, responseCost(DAILY_MODEL, msg.usage))
  if (msg.stop_reason === 'refusal') return { date, text: null }
  const text = msg.content
    .flatMap((b) => (b.type === 'text' ? [b.text] : []))
    .join('')
    .trim()
    .replace(/^["«»\s]+|["«»\s]+$/g, '')
  if (!text) return { date, text: null }
  await db.prepare('INSERT OR IGNORE INTO assistant_daily (date, text) VALUES (?, ?)').bind(date, text.slice(0, 400)).run()
  const saved = await db.prepare('SELECT text FROM assistant_daily WHERE date = ?').bind(date).first<{ text: string }>()
  return { date, text: saved?.text ?? text }
}
