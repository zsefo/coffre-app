import type { Category, Transaction } from '../../shared/types'
import { MerchantIcon } from './MerchantIcon'
import { shortDay, signedEuros } from '../lib/format'

export function TxRow({
  tx,
  category,
  showDate = true,
  onClick,
}: {
  tx: Transaction
  category?: Category
  showDate?: boolean
  onClick?: () => void
}) {
  const income = tx.amount_cents > 0
  return (
    <button
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 text-left transition-colors hover:bg-surface-2 active:bg-surface-2"
    >
      <MerchantIcon
        name={tx.merchant ?? tx.label}
        icon={category?.icon ?? 'circle-dashed'}
        color={category?.color ?? '#94a3b8'}
      />
      <div className="min-w-0 flex-1">
        <div className="truncate font-semibold">{tx.merchant ?? tx.label}</div>
        <div className="truncate text-sm text-muted">
          {category?.name ?? 'À classer'}
          {showDate && ` · ${shortDay(tx.booked_at)}`}
          {tx.status === 'pending' && ' · en attente'}
        </div>
      </div>
      <div className={`num shrink-0 font-semibold ${income ? 'text-good' : ''}`}>{signedEuros(tx.amount_cents)}</div>
    </button>
  )
}
