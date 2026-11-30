import { AnimatePresence, motion } from 'motion/react'
import { useEffect, type ReactNode } from 'react'

/** Panneau qui monte du bas sur mobile, fenêtre centrée sur grand écran. Glisser vers le bas pour fermer. */
export function Sheet({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center lg:items-center">
          <motion.div
            className="absolute inset-0 bg-black/55 backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            className="relative max-h-[88dvh] w-full min-w-0 overflow-x-hidden overflow-y-auto rounded-t-[28px] border border-line bg-surface px-5 pt-3 pb-safe shadow-2xl lg:max-w-md lg:rounded-[28px] lg:pb-6"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 32, stiffness: 340 }}
            drag="y"
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.6 }}
            onDragEnd={(_, info) => (info.offset.y > 120 || info.velocity.y > 600) && onClose()}
          >
            <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-line lg:hidden" />
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  )
}
