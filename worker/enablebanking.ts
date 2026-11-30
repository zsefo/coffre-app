/**
 * Client Enable Banking (lecture seule des comptes Revolut de Rem), en mode « comptes liés » gratuit.
 * Doc : https://enablebanking.com/docs/api/reference/
 */
import { toBase64 } from '../shared/x509'

export const EB_API = 'https://api.enablebanking.com'

export class EbError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message)
  }
}

const b64url = (bytes: Uint8Array) => toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const jsonPart = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)))

/** Jeton signé RS256 (1 h), un par appel : kid = identifiant de l'application. */
export async function makeJwt(appId: string, key: CryptoKey, now = Date.now()): Promise<string> {
  const iat = Math.floor(now / 1000)
  const head = jsonPart({ typ: 'JWT', alg: 'RS256', kid: appId })
  const body = jsonPart({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat, exp: iat + 3600 })
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${head}.${body}`))
  return `${head}.${body}.${b64url(new Uint8Array(sig))}`
}

export interface EbAccount {
  uid: string
  currency?: string
  name?: string
  account_id?: { iban?: string }
  cash_account_type?: string
}

export interface EbTransaction {
  entry_reference?: string | null
  transaction_id?: string | null
  transaction_amount: { amount: string; currency: string }
  credit_debit_indicator?: 'CRDT' | 'DBIT' | string
  status?: string
  booking_date?: string | null
  value_date?: string | null
  transaction_date?: string | null
  creditor?: { name?: string | null } | null
  debtor?: { name?: string | null } | null
  creditor_account?: { iban?: string | null } | null
  debtor_account?: { iban?: string | null } | null
  remittance_information?: string[] | null
  bank_transaction_code?: { description?: string | null; code?: string | null; sub_code?: string | null } | null
  merchant_category_code?: string | null
  note?: string | null
}

export interface EbBalance {
  name?: string
  balance_amount: { amount: string; currency: string }
  balance_type?: string
}

export class EnableBanking {
  constructor(
    private appId: string,
    private key: CryptoKey,
    // Appelé via une fonction : dans un Worker, `this.fetcher(...)` avec le fetch global lève « Illegal invocation ».
    private fetcher: typeof fetch = (input, init) => fetch(input, init),
  ) {}

  private async call<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    const res = await this.fetcher(`${EB_API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${await makeJwt(this.appId, this.key)}`,
        accept: 'application/json',
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    const text = await res.text()
    let data: Record<string, unknown> = {}
    try {
      data = text ? JSON.parse(text) : {}
    } catch {
      // réponse non JSON
    }
    if (!res.ok) {
      const code = String(data.error ?? data.code ?? res.status)
      const msg = String(data.message ?? data.detail ?? data.error_description ?? (text.slice(0, 200) || res.statusText))
      throw new EbError(res.status, code, msg)
    }
    return data as T
  }

  /** Banques proposées dans un pays (pour la durée maximale du consentement). */
  aspsps(country: string) {
    return this.call<{ aspsps: { name: string; country: string; maximum_consent_validity?: number }[] }>(
      'GET',
      `/aspsps?country=${encodeURIComponent(country)}&psu_type=personal`,
    )
  }

  startAuth(input: { aspsp: { name: string; country: string }; validUntil: string; state: string; redirectUrl: string }) {
    return this.call<{ url: string; authorization_id?: string }>('POST', '/auth', {
      access: { valid_until: input.validUntil, balances: true, transactions: true },
      aspsp: input.aspsp,
      state: input.state,
      redirect_url: input.redirectUrl,
      psu_type: 'personal',
      language: 'fr',
    })
  }

  createSession(code: string) {
    return this.call<{ session_id: string; accounts: EbAccount[]; access?: { valid_until?: string } }>('POST', '/sessions', {
      code,
    })
  }

  deleteSession(id: string) {
    return this.call<unknown>('DELETE', `/sessions/${encodeURIComponent(id)}`)
  }

  /** Toutes les pages d'opérations d'un compte depuis `dateFrom`. */
  async transactions(
    uid: string,
    opts: { dateFrom: string; strategy?: 'default' | 'longest'; psu?: Record<string, string>; maxPages?: number },
  ): Promise<EbTransaction[]> {
    const out: EbTransaction[] = []
    let key: string | null = null
    for (let page = 0; page < (opts.maxPages ?? 20); page++) {
      const q = new URLSearchParams({ date_from: opts.dateFrom })
      if (opts.strategy && opts.strategy !== 'default') q.set('strategy', opts.strategy)
      if (key) q.set('continuation_key', key)
      const r: { transactions?: EbTransaction[]; continuation_key?: string | null } = await this.call(
        'GET',
        `/accounts/${encodeURIComponent(uid)}/transactions?${q}`,
        undefined,
        opts.psu,
      )
      out.push(...(r.transactions ?? []))
      key = r.continuation_key ?? null
      if (!key) break
    }
    return out
  }

  balances(uid: string, psu?: Record<string, string>) {
    return this.call<{ balances: EbBalance[] }>('GET', `/accounts/${encodeURIComponent(uid)}/balances`, undefined, psu)
  }
}

// ---------- Opérations Enable Banking → opérations de l'app ----------

export interface BankRow {
  external_id: string
  booked_at: string
  amount_cents: number
  currency: string
  label: string
  merchant: string | null
  type: string
  status: 'booked' | 'pending'
  raw: Record<string, unknown>
}

async function sha(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 24)
}

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()

/** Le type d'opération (comme dans les relevés CSV), pour le classement automatique. */
function kindOf(t: EbTransaction, text: string, credit: boolean): string {
  const code = `${t.bank_transaction_code?.description ?? ''} ${t.bank_transaction_code?.code ?? ''} ${t.bank_transaction_code?.sub_code ?? ''}`.toLowerCase()
  const s = `${text} ${code}`.toLowerCase()
  if (/\b(atm|cash withdrawal|retrait|cwdl)\b/.test(s)) return 'ATM'
  if (/\b(refund|rembours|rfnd)/.test(s)) return 'REFUND'
  if (/\b(exchange|exchanged|change)\b/.test(s)) return 'EXCHANGE'
  if (/\b(top ?up|rechargement)\b/.test(s)) return 'TOPUP'
  if (t.merchant_category_code || /\b(card|carte|pos)\b/.test(code)) return 'CARD_PAYMENT'
  if (
    t.creditor_account?.iban ||
    t.debtor_account?.iban ||
    /^(to |from |virement|paiement envoy|payment from|transfer|à |de )/i.test(text) ||
    /\b(trf|transfer|virement|sepa)\b/.test(code)
  )
    return 'TRANSFER'
  return credit ? 'TRANSFER' : 'CARD_PAYMENT'
}

/**
 * Convertit les opérations d'un compte. Seuls l'euro et les opérations comptabilisées ou en attente
 * sont gardés. Identifiant : la référence de la banque quand elle existe, sinon une empreinte
 * (avec un numéro d'ordre pour deux achats identiques le même jour).
 */
export async function mapTransactions(accountUid: string, txs: EbTransaction[], currency = 'EUR'): Promise<BankRow[]> {
  const rows: BankRow[] = []
  const seen = new Map<string, number>()
  for (const t of txs) {
    const status = (t.status ?? 'BOOK').toUpperCase()
    if (!['BOOK', 'PDNG', 'HOLD'].includes(status)) continue
    if ((t.transaction_amount?.currency ?? currency) !== currency) continue
    const raw = Number(String(t.transaction_amount?.amount ?? '').replace(',', '.'))
    if (!Number.isFinite(raw) || raw === 0) continue
    const credit = t.credit_debit_indicator ? t.credit_debit_indicator === 'CRDT' : raw > 0
    const cents = Math.round(Math.abs(raw) * 100) * (credit ? 1 : -1)
    const date = (t.booking_date ?? t.value_date ?? t.transaction_date ?? '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
    const party = clean(credit ? t.debtor?.name : t.creditor?.name)
    const remit = clean((t.remittance_information ?? []).join(' '))
    const label = remit || party || clean(t.note) || '(sans libellé)'
    const pending = status !== 'BOOK'
    const base = [accountUid, date, cents, label].join('|')
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    const ref = !pending && t.entry_reference ? `ref|${accountUid}|${t.entry_reference}` : `${base}|${n}`
    rows.push({
      external_id: `${pending ? 'ebp' : 'eb'}-${await sha(ref)}`,
      booked_at: date,
      amount_cents: cents,
      currency,
      label,
      merchant: party || null,
      type: kindOf(t, label, credit),
      status: pending ? 'pending' : 'booked',
      raw: {
        entry_reference: t.entry_reference ?? null,
        status,
        creditor: t.creditor?.name ?? null,
        debtor: t.debtor?.name ?? null,
        remittance: t.remittance_information ?? null,
        code: t.bank_transaction_code ?? null,
        mcc: t.merchant_category_code ?? null,
      },
    })
  }
  return rows
}

/** Solde disponible (ou comptable) en centimes. */
export function pickBalance(balances: EbBalance[], currency = 'EUR'): number | null {
  const order = ['ITAV', 'CLAV', 'XPCD', 'ITBD', 'CLBD']
  const ok = balances.filter((b) => b.balance_amount?.currency === currency)
  const best = [...ok].sort((a, b) => {
    const ia = order.indexOf(a.balance_type ?? '')
    const ib = order.indexOf(b.balance_type ?? '')
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib)
  })[0]
  const n = best ? Number(best.balance_amount.amount) : NaN
  return Number.isFinite(n) ? Math.round(n * 100) : null
}
