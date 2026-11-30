import type { Cadence, Subscription } from '../shared/types'

/** Choix de Rem sur un commerçant : pas un abonnement, arrêté (depuis une date), ou abonnement ajouté à la main. */
export interface SubOverride {
  state: 'hidden' | 'ended' | 'forced'
  since: string | null
}

/** Un service connu ? Testé sur le nom en minuscules, chiffres gardés (« n8n »), ponctuation remplacée par des espaces. */
export function knownService(r: Pick<Row, 'merchant' | 'label'>): boolean {
  const name = readable(r)
  return KNOWN_SUBSCRIPTIONS.test(name) && !NOT_A_SERVICE.test(name)
}

const readable = (r: Pick<Row, 'merchant' | 'label'>) =>
  (r.merchant ?? r.label)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[./_*:'-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** Virements, retraits, remboursements : jamais un service, même si un nom connu y apparaît (« Virement à Claude… »). */
const NOT_A_SERVICE = /^(virement|transfert|transfer|to |from |de |a |paiement de|retrait|remboursement|refund)/

/**
 * Services qu'on paie presque toujours par abonnement : repérés dès le premier paiement,
 * même si le montant change (facturation à l'usage). Voir knownService.
 */
export const KNOWN_SUBSCRIPTIONS =
  /\b(n8n|netflix|spotify|deezer|tidal|apple music|disney|canal\+?|crunchyroll|adn|dazn|molotov|youtube premium|youtubepremium|prime video|amazon prime|audible|kindle unlimited|google one|google storage|google workspace|icloud|apple com bill|chatgpt|openai|claude ai|claude|anthropic|perplexity|mistral ai|midjourney|elevenlabs|twilio|openrouter|resend|sendgrid|mailgun|brevo|aws|amazon web services|google cloud|render com|fly io|upstash|pinecone|replicate|hugging ?face|notion|canva|adobe|figma|github|vercel|netlify|cursor|replit|lovable|supabase|railway|heroku|digitalocean|ovh|ovhcloud|hostinger|ionos|o2switch|gandi|cloudflare|zapier|make com|airtable|dropbox|nordvpn|surfshark|proton|bitwarden|1password|duolingo|quizlet|studyfetch|linkedin premium|patreon|discord|xbox game pass|playstation plus|nintendo|basic fit|fitness park|free mobile|free telecom|freebox|sfr|red by sfr|bouygues|sosh|orange)\b/

interface Row {
  booked_at: string
  amount_cents: number
  merchant: string | null
  label: string
  category_id: string | null
}

const CADENCES: { cadence: Cadence; days: number; min: number; max: number }[] = [
  { cadence: 'weekly', days: 7, min: 5, max: 9 },
  { cadence: 'monthly', days: 30.44, min: 25, max: 36 },
  { cadence: 'quarterly', days: 91.3, min: 80, max: 100 },
  { cadence: 'yearly', days: 365.25, min: 340, max: 390 },
]

/** Clé stable d'un commerçant : minuscules, sans chiffres ni préfixes bancaires. */
export function merchantKey(merchant: string | null, label: string): string {
  return (merchant ?? label)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/^(prlv sepa|prelevement|paiement cb|carte|cb)\s+/, '')
    .replace(/[0-9*#/.,:-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const DAY = 864e5
const toDays = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / DAY
const fromDays = (d: number) => new Date(Math.round(d) * DAY).toISOString().slice(0, 10)

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Prochaine date : même jour le mois suivant pour un mensuel, sinon intervalle fixe. */
function nextDate(last: string, cadence: Cadence, days: number): string {
  if (cadence === 'monthly' || cadence === 'quarterly' || cadence === 'yearly') {
    const months = cadence === 'monthly' ? 1 : cadence === 'quarterly' ? 3 : 12
    const [y, m, d] = last.split('-').map(Number)
    const lastDay = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate()
    return new Date(Date.UTC(y, m - 1 + months, Math.min(d, lastDay))).toISOString().slice(0, 10)
  }
  return fromDays(toDays(last) + days)
}

/**
 * Le prélèvement régulier caché parmi les paiements d'un commerçant : des montants proches (±15 %)
 * qui reviennent à intervalle régulier. Les autres paiements chez lui (recharges, options, achats)
 * sont des achats ponctuels. Une hausse de prix qui suit le rythme reste dans l'abonnement.
 */
export function findCycle(list: Row[]): { rows: Row[]; cadence: (typeof CADENCES)[number] } | null {
  if (list.length < 2) return null
  const byAmount = [...list].sort((a, b) => b.amount_cents - a.amount_cents)
  const clusters: Row[][] = []
  for (const r of byAmount) {
    const cur = clusters[clusters.length - 1]
    const lo = cur ? -cur[0].amount_cents : 0
    const v = -r.amount_cents
    if (cur && (v <= lo * 1.15 || v - lo <= 50)) cur.push(r)
    else clusters.push([r])
  }
  let best: { rows: Row[]; cadence: (typeof CADENCES)[number] } | null = null
  for (const c of clusters) {
    if (c.length < 2) continue
    const rows = [...c].sort((a, b) => a.booked_at.localeCompare(b.booked_at))
    const gaps = rows.slice(1).map((r, i) => toDays(r.booked_at) - toDays(rows[i].booked_at))
    const gap = median(gaps)
    const cadence = CADENCES.find((k) => gap >= k.min && gap <= k.max)
    // Au moins 75 % des intervalles doivent coller au rythme
    if (!cadence || gaps.filter((g) => g >= cadence.min && g <= cadence.max).length / gaps.length < 0.75) continue
    // Paiements suivants au même rythme, même si le prix a changé (de −40 % à +60 %)
    for (const r of list) {
      const lastRow = rows[rows.length - 1]
      if (r.booked_at <= lastRow.booked_at || rows.includes(r)) continue
      const g = toDays(r.booked_at) - toDays(lastRow.booked_at)
      const ratio = r.amount_cents / lastRow.amount_cents
      if (g >= cadence.min && g <= cadence.max && ratio >= 0.6 && ratio <= 1.6) rows.push(r)
    }
    const better =
      !best ||
      rows.length > best.rows.length ||
      (rows.length === best.rows.length && rows[rows.length - 1].booked_at > best.rows[best.rows.length - 1].booked_at)
    if (better) best = { rows, cadence }
  }
  return best
}

/**
 * Repère les dépenses récurrentes : même commerçant, intervalles réguliers
 * (hebdo, mensuel, trimestriel, annuel) et montants proches.
 */
export function detectSubscriptions(
  rows: Row[],
  overrides: Set<string> | Map<string, SubOverride>,
  today: string,
): Subscription[] {
  // Ancienne forme : un simple ensemble de commerçants masqués
  const choices: Map<string, SubOverride> =
    overrides instanceof Map ? overrides : new Map([...overrides].map((k) => [k, { state: 'hidden' as const, since: null }]))
  const groups = new Map<string, Row[]>()
  for (const r of rows) {
    if (r.amount_cents >= 0) continue
    const key = merchantKey(r.merchant, r.label)
    if (!key || choices.get(key)?.state === 'hidden') continue
    groups.set(key, [...(groups.get(key) ?? []), r])
  }

  const subs: Subscription[] = []
  for (const [key, all] of groups) {
    const choice = choices.get(key)
    const source: Subscription['source'] = choice?.state === 'forced' ? 'manual' : knownService(all[0]) ? 'known' : 'detected'
    const sure = source !== 'detected'
    all.sort((a, b) => a.booked_at.localeCompare(b.booked_at))

    // Le prélèvement régulier, s'il y en a un ; le reste chez ce service, ce sont des achats ponctuels
    // Retraits, virements, remboursements : jamais des abonnements (sauf ajout à la main)
    if (source === 'detected' && NOT_A_SERVICE.test(readable(all[0]))) continue
    const cycle = findCycle(all)
    let list: Row[]
    let match: (typeof CADENCES)[number] | undefined
    if (cycle) {
      list = cycle.rows
      match = cycle.cadence
      const amounts = list.map((r) => -r.amount_cents)
      const isSubCategory = list.some((r) => r.category_id === 'abonnements')
      if (!sure) {
        const recent = amounts.slice(-3)
        // Avec seulement deux paiements hors catégorie Abonnements, il faut le même montant (±0,5 %),
        // sinon deux repas au même endroit à un mois d'écart suffiraient
        if (list.length === 2 && !isSubCategory && Math.max(...recent) > Math.min(...recent) * 1.005) continue
        // Chez un commerçant inconnu où l'on achète aussi autre chose (tickets de bus, cafés…), il faut des preuves
        // solides : au moins 3 prélèvements, au même prix (±3 %), au plus une fois par mois
        const mixed = list.length < all.length
        if (mixed && (list.length < 3 || match.cadence === 'weekly' || Math.max(...recent) > Math.min(...recent) * 1.03)) continue
      }
    } else {
      // Service connu ou ajouté à la main, sans rythme clair : un seul paiement (mensuel supposé) ou facturé à l'usage
      if (!sure) continue
      list = all
      match = undefined
    }
    const extrasRows = cycle ? all.filter((r) => !list.includes(r)) : []

    const variable = !match && list.length > 1
    const cadence = match ?? CADENCES[1]
    const last = list[list.length - 1]
    const prev = list.length > 1 ? list[list.length - 2] : null
    const amount = -last.amount_cents
    const change = prev && !variable ? amount - -prev.amount_cents : 0
    const sinceLast = toDays(today) - toDays(last.booked_at)
    // Facturé à l'usage : moyenne par mois depuis le premier paiement (sur 3 mois au plus)
    const windowDays = Math.min(91, Math.max(30.44, toDays(today) - toDays(list[0].booked_at)))
    const inWindow = list.filter((r) => toDays(today) - toDays(r.booked_at) <= windowDays)
    const monthly = variable
      ? Math.round((inWindow.reduce((n, r) => n - r.amount_cents, 0) * 30.44) / windowDays)
      : Math.round((amount * 30.44) / cadence.days)
    // « Je l'ai arrêté » vaut jusqu'à ce qu'un nouveau prélèvement arrive
    const ended = choice?.state === 'ended' && (!choice.since || last.booked_at <= choice.since)
    const yearExtras = extrasRows.filter((r) => toDays(today) - toDays(r.booked_at) <= 365)
    // Arrêté depuis longtemps : plus la peine de l'afficher
    if (sinceLast > Math.max(92, cadence.days * 1.5)) continue

    subs.push({
      key,
      name: last.merchant ?? last.label,
      category_id: last.category_id,
      cadence: cadence.cadence,
      amount_cents: amount,
      monthly_cents: monthly,
      last_date: last.booked_at,
      next_date: nextDate(last.booked_at, cadence.cadence, cadence.days),
      count: list.length,
      // Une semaine de marge (un quart de la période au-delà), puis on le considère comme arrêté.
      // Sans rythme clair (un seul paiement, ou à l'usage), on attend un mois de plus.
      active: !ended && sinceLast <= cadence.days + (match ? Math.max(7, cadence.days * 0.25) : 31),
      price_change_cents: prev && Math.abs(change) > Math.max(1, -prev.amount_cents * 0.01) ? change : null,
      history: [
        ...list.slice(-12).map((r) => ({ date: r.booked_at, amount_cents: -r.amount_cents })),
        ...yearExtras.slice(-12).map((r) => ({ date: r.booked_at, amount_cents: -r.amount_cents, extra: true })),
      ].sort((a, b) => b.date.localeCompare(a.date)),
      extras: { count: yearExtras.length, total_cents: yearExtras.reduce((n, r) => n - r.amount_cents, 0) },
      source,
      variable,
      ended_on: ended ? (choice?.since ?? today) : null,
    })
  }
  return subs.sort((a, b) => Number(b.active) - Number(a.active) || a.next_date.localeCompare(b.next_date))
}

/** Les choix de Rem, par commerçant. */
export async function loadOverrides(db: D1Database): Promise<Map<string, SubOverride>> {
  const { results } = await db
    .prepare('SELECT merchant_key, state, since FROM subscription_overrides')
    .all<{ merchant_key: string; state: SubOverride['state']; since: string | null }>()
  return new Map(results.map((r) => [r.merchant_key, { state: r.state, since: r.since }]))
}
