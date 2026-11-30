import { ChevronLeft, ChevronRight } from 'lucide-react'
import { currentMonth, monthLabel, shiftMonth } from '../lib/format'

export function MonthSwitcher({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  const atNow = month >= currentMonth()
  return (
    <div className="flex items-center gap-1">
      <button
        aria-label="Mois précédent"
        onClick={() => onChange(shiftMonth(month, -1))}
        className="grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-ink"
      >
        <ChevronLeft size={20} />
      </button>
      <span className="min-w-[9.5rem] text-center font-semibold">{monthLabel(month)}</span>
      <button
        aria-label="Mois suivant"
        disabled={atNow}
        onClick={() => onChange(shiftMonth(month, 1))}
        className="grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-ink disabled:opacity-25"
      >
        <ChevronRight size={20} />
      </button>
    </div>
  )
}
