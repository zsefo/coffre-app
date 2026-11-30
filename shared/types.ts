export type CategoryKind = 'expense' | 'income' | 'transfer'

export interface Category {
  id: string
  name: string
  icon: string
  color: string
  kind: CategoryKind
  sort: number
  budget_cents: number
}

export interface Transaction {
  id: string
  booked_at: string
  amount_cents: number
  currency: string
  label: string
  merchant: string | null
  category_id: string | null
  category_source: 'auto' | 'rule' | 'manual'
  status: 'booked' | 'pending'
}

export interface CategorySummary extends Category {
  spent_cents: number
  count: number
}

export interface MonthSummary {
  month: string
  income_cents: number
  expense_cents: number
  budget_cents: number
  /** Revenus prévus chaque mois (réglage), pour savoir ce qui reste à mettre de côté. */
  planned_income_cents: number | null
  categories: CategorySummary[]
  recent: Transaction[]
  demo: boolean
  last_sync: string | null
}

export type Cadence = 'weekly' | 'monthly' | 'quarterly' | 'yearly'

export interface Subscription {
  key: string
  name: string
  category_id: string | null
  cadence: Cadence
  /** Dernier montant prélevé (positif). */
  amount_cents: number
  /** Coût ramené au mois. */
  monthly_cents: number
  last_date: string
  next_date: string
  count: number
  /** false si aucun prélèvement depuis plus longtemps que prévu (résilié ?). */
  active: boolean
  /** Écart entre les deux derniers prélèvements, si le prix a changé. */
  price_change_cents: number | null
  /** Prélèvements réguliers (et achats ponctuels chez le même service, marqués extra), du plus récent au plus ancien. */
  history: { date: string; amount_cents: number; extra?: boolean }[]
  /** Achats ponctuels chez le même service (recharges, options…) sur 12 mois : pas comptés dans le coût de l'abonnement. */
  extras: { count: number; total_cents: number }
  /** Repéré par la régularité des paiements, parce que c'est un service connu (n8n, Netflix…), ou ajouté par Rem. */
  source: 'detected' | 'known' | 'manual'
  /** Montant qui change d'un mois à l'autre (facturation à l'usage) : monthly_cents est alors une moyenne. */
  variable: boolean
  /** Date à laquelle Rem a dit l'avoir arrêté (tant qu'aucun paiement n'est revenu depuis). */
  ended_on: string | null
}

/** Une part d'une catégorie : un poste (ex. « Livraison ») ou un commerçant. */
export interface ShareItem {
  key: string
  name: string
  spent_cents: number
  count: number
  /** Part du total, entre 0 et 1. */
  share: number
}

export interface MerchantShare extends ShareItem {
  /** Poste auquel le commerçant appartient (ex. « livraison »), si la catégorie en a. */
  group: string | null
}

export type TipTone = 'good' | 'warn' | 'info'

export interface Tip {
  id: string
  tone: TipTone
  title: string
  text: string
  /** Économie estimée par mois, quand le conseil en chiffre une. */
  saving_cents?: number
}

export interface CategoryInsights {
  category_id: string
  month: string
  spent_cents: number
  budget_cents: number
  /** Postes de la catégorie (vide si elle n'en a pas). */
  groups: ShareItem[]
  merchants: MerchantShare[]
  /** Tout ce qui sert à manger (courses + restos), pour ces deux catégories. */
  food: { total_cents: number; parts: ShareItem[] } | null
  /** Jusqu'à 4 mois (ceux qui ont des opérations), du plus ancien au mois affiché. */
  history: { month: string; spent_cents: number }[]
  /** Moyenne des mois précédents qui ont des opérations (3 au plus). */
  average_cents: number | null
  /** Estimation de fin de mois au rythme actuel (mois en cours seulement). */
  projection_cents: number | null
  recommended: { budget_cents: number; reason: string } | null
  tips: Tip[]
}

export interface IncomeSource {
  key: string
  name: string
  total_cents: number
  count: number
  /** A versé de l'argent au moins 2 des 3 derniers mois. */
  regular: boolean
  /** Moyenne mensuelle sur les 3 derniers mois, pour une source régulière. */
  monthly_cents: number | null
  share: number
}

export interface IncomeSummary {
  month: string
  total_cents: number
  expense_cents: number
  /** Revenus − dépenses du mois. */
  balance_cents: number
  planned_cents: number | null
  /** Revenus réguliers détectés (moyenne des 3 derniers mois). */
  regular_cents: number
  sources: IncomeSource[]
  history: { month: string; income_cents: number; expense_cents: number }[]
  transactions: Transaction[]
}

export type PlanKind = 'fixe' | 'essentiel' | 'envies'

export interface PlanCategory {
  id: string
  kind: PlanKind
  /** Dépense habituelle par mois (moyenne des derniers mois, hors achats ponctuels). */
  typical_cents: number
  budget_cents: number
  current_budget_cents: number
}

export interface BudgetPlan {
  /** Revenus retenus pour le plan (ceux réglés à la main, sinon ceux détectés). */
  income_cents: number
  income_source: 'planned' | 'detected'
  detected_income_cents: number
  months: string[]
  typical_total_cents: number
  plan_total_cents: number
  /** Ce qui reste chaque mois avec le plan (négatif si impossible de tenir). */
  savings_cents: number
  /** Argent pris (positif) ou mis (négatif) sur l'épargne par mois, en moyenne. */
  savings_flow_cents: number
  categories: PlanCategory[]
  one_offs: { label: string; amount_cents: number; booked_at: string; category_id: string }[]
  notes: string[]
}

/** État de la connexion à Revolut (via Enable Banking). La clé privée n'en sort jamais. */
export interface BankStatus {
  has_key: boolean
  has_certificate: boolean
  app_id: string | null
  connected: boolean
  /** Fin de l'accès accordé par Revolut (à renouveler, en général tous les 180 jours). */
  valid_until: string | null
  accounts: { name: string | null; currency: string; iban_end: string | null }[]
  last_sync: string | null
  last_error: string | null
  expired: boolean
  balance_cents: number | null
  /** Adresse de retour à déclarer dans l'application Enable Banking. */
  redirect_url: string
}

// ---------- Notifications ----------

export type NotifType = 'expenses' | 'budget' | 'subscription' | 'income' | 'weekly' | 'bank'

export type NotifPrefs = Record<NotifType, boolean>

export interface PushDevice {
  endpoint: string
  /** « iPhone », « PC (Chrome) »… */
  label: string
  created_at: string
  last_ok_at: string | null
  last_error: string | null
}

export interface PushStatus {
  /** Clé publique VAPID (base64url), à donner au navigateur pour s'abonner. */
  public_key: string
  prefs: NotifPrefs
  devices: PushDevice[]
}

/** Une courbe de dépenses : cumul jour par jour du mois, mois d'avant, et total par mois. */
export interface EvolutionSeries {
  budget_cents: number
  /** Cumul à la fin de chaque jour du mois (jours écoulés seulement pour le mois en cours). */
  daily: number[]
  /** Cumul jour par jour du mois d'avant ([] s'il n'y a pas encore d'historique). */
  previous: number[]
  /** Total de chaque mois de `Evolution.months`. */
  months: number[]
}

export interface Evolution {
  month: string
  days: number
  /** Jours écoulés : `days` pour un mois passé, 0 pour un mois à venir. */
  elapsed: number
  /** Jusqu'à 12 mois, du plus ancien au mois affiché, à partir du premier mois avec des opérations. */
  months: string[]
  /** Le dernier mois est-il encore en cours ? */
  partial: boolean
  income: number[]
  total: EvolutionSeries & { forecast_cents: number | null }
  categories: (EvolutionSeries & { id: string })[]
}

export type AssistantModel = 'claude-opus-5-5' | 'claude-sonnet-5-5' | 'claude-haiku-5-5'

/** Proposition de l'assistant, appliquée seulement si Rem la valide. */
export interface AssistantAction {
  id: string
  kind: 'budget' | 'categorie' | 'abonnement'
  title: string
  detail: string | null
  status: 'pending' | 'accepted' | 'declined'
}

export type AssistantItem =
  | { role: 'user'; text: string }
  | { role: 'assistant'; text: string; actions: AssistantAction[]; notes: string[] }
  | { role: 'note'; text: string }

export interface AssistantStatus {
  configured: boolean
  key_hint: string | null
  model: AssistantModel
  cap_usd: number
  month_cost_usd: number
  conversation: { id: string; items: AssistantItem[] } | null
  notes: { id: number; text: string }[]
}

/** Événements envoyés pendant une réponse (flux SSE). */
export type AssistantEvent =
  | { t: 'conv'; id: string }
  | { t: 'text'; d: string }
  | { t: 'tool'; label: string }
  | { t: 'action'; action: AssistantAction }
  | { t: 'note'; text: string }
  /** Efface le texte de l'étape en cours (réponse refusée ou reprise). */
  | { t: 'reset' }
  | { t: 'error'; message: string }
  | { t: 'done'; month_cost_usd: number }
