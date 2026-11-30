/**
 * Lecture d'un relevé Revolut exporté en CSV, en anglais ou en français. Deux formats :
 * - le relevé simple (colonnes Type, Produit, Date de début, Description, Montant, Frais, Devise, État…) ;
 * - le relevé de compte complet (sections « Comptes courants », tableau Date, Description,
 *   Catégorie, Argent entrant/sortant, Solde…).
 */

export interface ImportRow {
  external_id: string
  booked_at: string
  amount_cents: number
  currency: string
  label: string
  type: string
  status: 'booked' | 'pending'
  raw: Record<string, string>
}

export interface ParseResult {
  rows: ImportRow[]
  /** Lignes ignorées : annulées, refusées, autre devise, autre produit (épargne…). */
  skipped: number
}

/** Découpe un CSV (guillemets, "" échappés, retours à la ligne dans les champs). */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '')
  const firstLine = src.slice(0, src.indexOf('\n') === -1 ? src.length : src.indexOf('\n'))
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ','
  const out: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"'
        i++
      } else if (ch === '"') quoted = false
      else field += ch
    } else if (ch === '"') quoted = true
    else if (ch === sep) {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(field)
      if (row.some((f) => f.trim() !== '')) out.push(row)
      row = []
      field = ''
    } else field += ch
  }
  row.push(field)
  if (row.some((f) => f.trim() !== '')) out.push(row)
  return out
}

/** Certains libellés arrivent avec des entités HTML (« McDonald&#39;s »). */
const decode = (s: string) =>
  s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()

const HEADERS: Record<string, string[]> = {
  type: ['type'],
  product: ['product', 'produit'],
  started: ['started date', 'date de debut', 'date de commencement'],
  completed: ['completed date', 'date de fin', 'date de realisation', 'date d\'execution'],
  description: ['description', 'libelle'],
  amount: ['amount', 'montant'],
  fee: ['fee', 'frais'],
  currency: ['currency', 'devise'],
  state: ['state', 'etat', 'statut'],
  balance: ['balance', 'solde'],
}

const DONE = /^(completed|complete|termine|terminee|effectue|effectuee|execute|executee)$/
const PENDING = /^(pending|en attente|en cours)$/
const MAIN_PRODUCT = /^(current|courant|compte courant|)$/

function toCents(raw: string): number {
  let s = raw.replace(/[\s  €]/g, '')
  if (s.includes(',') && !s.includes('.')) s = s.replace(',', '.')
  else if (s.includes(',') && s.includes('.')) s = s.replace(/,/g, '')
  const n = Number(s)
  return Number.isFinite(n) ? Math.round(n * 100) : NaN
}

/** « 2026-11-03 14:22:11 » ou « 03/11/2026 14:22 » → « 2026-11-03 » */
function toIsoDate(raw: string): string | null {
  const s = raw.trim()
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  return null
}

async function sha(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 24)
}

export class CsvFormatError extends Error {}

const MONTHS: Record<string, string> = {
  janv: '01', jan: '01', fevr: '02', fev: '02', feb: '02', mars: '03', mar: '03', avr: '04', apr: '04',
  mai: '05', may: '05', juin: '06', jun: '06', juil: '07', jul: '07', aout: '08', aug: '08',
  sept: '09', sep: '09', oct: '10', nov: '11', dec: '12',
}

/** « 1 janv. 2026 », « 12 Aug 2026 » → « 2026-01-01 », « 2026-08-12 » */
function wordDate(raw: string): string | null {
  const m = norm(raw).replace(/\./g, '').match(/^(\d{1,2}) ([a-z]+) (\d{4})$/)
  const month = m && MONTHS[m[2]]
  return m && month ? `${m[3]}-${month}-${m[1].padStart(2, '0')}` : null
}

/** Le type d'opération à partir de la colonne « Catégorie » du relevé complet. */
const KIND: Record<string, string> = {
  commercant: 'CARD_PAYMENT',
  merchant: 'CARD_PAYMENT',
  rechargez: 'TOPUP',
  'top-up': 'TOPUP',
  dab: 'ATM',
  atm: 'ATM',
  changes: 'EXCHANGE',
  exchange: 'EXCHANGE',
  remboursement: 'REFUND',
  refund: 'REFUND',
  autres: 'TRANSFER',
  other: 'TRANSFER',
}

const isStatementHeader = (r: string[]) => {
  const h = r.map(norm)
  return h[0] === 'date' && h[1] === 'description' && (h[3] === 'argent entrant/sortant' || h[3] === 'money in/out')
}

/** Relevé de compte complet : on ne lit que les tableaux des comptes courants dans la bonne devise. */
async function parseStatement(table: string[][], currency: string): Promise<ParseResult> {
  const rows: ImportRow[] = []
  let skipped = 0
  let section = ''
  let account = ''
  for (let i = 0; i < table.length; i++) {
    const first = norm(table[i][0] ?? '')
    if (/relev(e|es) de transactions|transaction statements/.test(first)) section = first
    const cur = (table[i][0] ?? '').match(/\(([A-Z]{3})\)\s*$/)
    if (cur) account = cur[1]
    if (!isStatementHeader(table[i])) continue
    const current = /comptes courants|current accounts/.test(section)
    for (i = i + 1; i < table.length; i++) {
      const r = table[i]
      const date = wordDate(r[0] ?? '') ?? toIsoDate(r[0] ?? '')
      if (!date) break // ligne « Total » ou fin du tableau
      const amount = toCents(r[3] ?? '')
      if (!current || account !== currency || !Number.isFinite(amount) || amount === 0) {
        skipped++
        continue
      }
      rows.push({
        // Le solde après l'opération rend la ligne unique, même pour deux achats identiques le même jour
        external_id: `rcsv-${await sha([date, r[1], r[3], r[4], account].join('|'))}`,
        booked_at: date,
        amount_cents: amount,
        currency: account,
        label: decode(r[1] ?? '').trim() || '(sans libellé)',
        type: KIND[norm(r[2] ?? '')] ?? '',
        status: 'booked',
        raw: { date: r[0], description: r[1], categorie: r[2], montant: r[3] },
      })
    }
  }
  return { rows, skipped }
}

export async function parseRevolutCsv(text: string, currency = 'EUR'): Promise<ParseResult> {
  const table = parseCsv(text)
  if (table.length < 2) throw new CsvFormatError('Le fichier est vide.')
  if (table.some(isStatementHeader)) return parseStatement(table, currency)
  const header = table[0].map(norm)
  const col: Record<string, number> = {}
  for (const [key, names] of Object.entries(HEADERS)) col[key] = header.findIndex((h) => names.includes(h))
  if (col.description < 0 || col.amount < 0 || (col.started < 0 && col.completed < 0)) {
    throw new CsvFormatError("Ce fichier ne ressemble pas à un relevé Revolut (colonnes Description, Montant et Date introuvables).")
  }

  const rows: ImportRow[] = []
  let skipped = 0
  for (const line of table.slice(1)) {
    const get = (k: string) => (col[k] >= 0 ? (line[col[k]] ?? '').trim() : '')
    const state = norm(get('state'))
    const product = norm(get('product'))
    const cur = get('currency').toUpperCase() || currency
    const date = toIsoDate(get('completed')) ?? toIsoDate(get('started'))
    const amount = toCents(get('amount'))
    const fee = col.fee >= 0 && get('fee') ? toCents(get('fee')) : 0
    const isPending = PENDING.test(state)
    if (
      !date ||
      !Number.isFinite(amount) ||
      (state && !DONE.test(state) && !isPending) ||
      !MAIN_PRODUCT.test(product) ||
      cur !== currency
    ) {
      skipped++
      continue
    }
    const total = amount - (Number.isFinite(fee) ? fee : 0)
    if (total === 0) {
      skipped++
      continue
    }
    const raw = Object.fromEntries(table[0].map((h, i) => [h, line[i] ?? '']))
    rows.push({
      // Même opération = même identifiant : réimporter le même relevé ne crée pas de doublons
      external_id: `rcsv-${await sha([get('started') || get('completed'), get('description'), get('amount'), get('fee'), cur, product].join('|'))}`,
      booked_at: date,
      amount_cents: total,
      currency: cur,
      label: decode(get('description')) || '(sans libellé)',
      type: get('type'),
      status: isPending ? 'pending' : 'booked',
      raw,
    })
  }
  return { rows, skipped }
}
