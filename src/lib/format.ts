const eur2 = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' })
const eur0 = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 0,
})

/** 1234 → "12,34 €" */
export const euros = (cents: number) => eur2.format(cents / 100)
/** 123456 → "1 235 €" */
export const eurosRound = (cents: number) => eur0.format(Math.round(cents / 100))
/** Montant signé, avec un vrai signe moins. */
export const signedEuros = (cents: number) =>
  (cents < 0 ? '−' : '+') + eur2.format(Math.abs(cents) / 100)

const monthFmt = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const dayFmt = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
})
const shortDayFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' })

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

const monthShortFmt = new Intl.DateTimeFormat('fr-FR', { month: 'short', timeZone: 'UTC' })
/** « sept. », « oct. » */
export const monthShort = (month: string) => monthShortFmt.format(new Date(`${month}-01T00:00:00Z`))

export const monthLabel = (month: string) => cap(monthFmt.format(new Date(`${month}-01T00:00:00Z`)))

export function todayIso(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export const currentMonth = () => todayIso().slice(0, 7)

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

export function dayLabel(iso: string): string {
  const today = todayIso()
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 864e5).toISOString().slice(0, 10)
  if (iso === today) return "Aujourd'hui"
  if (iso === yesterday) return 'Hier'
  return cap(dayFmt.format(new Date(`${iso}T00:00:00Z`)))
}

export const shortDay = (iso: string) => {
  const l = dayLabel(iso)
  return l === "Aujourd'hui" || l === 'Hier' ? l : shortDayFmt.format(new Date(`${iso}T00:00:00Z`))
}

/** Pour une phrase : « aujourd'hui », « hier » ou « le 12 nov. ». */
export const onDay = (iso: string) => {
  const l = shortDay(iso)
  return l === "Aujourd'hui" || l === 'Hier' ? l.toLowerCase() : `le ${l}`
}

/** Jours restants dans le mois, aujourd'hui compris (0 si mois passé). */
export function daysLeft(month: string): number {
  const today = todayIso()
  if (today.slice(0, 7) !== month) return month > today.slice(0, 7) ? 30 : 0
  const [y, m] = month.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return last - Number(today.slice(8)) + 1
}

const cadenceWords = { weekly: 'Chaque semaine', monthly: 'Chaque mois', quarterly: 'Chaque trimestre', yearly: 'Chaque année' }
const cadenceShort = { weekly: 'Hebdo', monthly: 'Mensuel', quarterly: 'Trimestriel', yearly: 'Annuel' }
export const cadenceLabel = (c: keyof typeof cadenceWords) => cadenceWords[c]
export const cadenceShortLabel = (c: keyof typeof cadenceShort) => cadenceShort[c]

/** Jours entre aujourd'hui et une date AAAA-MM-JJ (négatif si passée). */
export function daysUntil(iso: string): number {
  return Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${todayIso()}T00:00:00Z`)) / 864e5)
}

/** « aujourd'hui », « demain », « dans 5 jours », « lun. 7 déc. » */
export function whenLabel(iso: string): string {
  const d = daysUntil(iso)
  if (d === 0) return "aujourd'hui"
  if (d === 1) return 'demain'
  if (d > 1 && d < 7) return `dans ${d} jours`
  return new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    new Date(`${iso}T00:00:00Z`),
  )
}
