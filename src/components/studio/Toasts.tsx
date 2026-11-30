import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useStudio } from '../../store/studio';
import { cx } from '../ui/primitives';

export function Toasts() {
  const toasts = useStudio((s) => s.toasts);
  const dismiss = useStudio((s) => s.dismissToast);
  return (
    <div className="pointer-events-none fixed top-14 left-1/2 z-[90] flex w-[min(460px,92vw)] -translate-x-1/2 flex-col items-center gap-2" aria-live="polite">
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            layout
            initial={{ opacity: 0, y: -8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.18 }}
            className="glass pointer-events-auto flex w-full items-start gap-2.5 rounded-[12px] px-3 py-2.5 text-[12.5px] shadow-[var(--shadow-pop)] ring-1 ring-line"
          >
            <span className={cx('mt-0.5 shrink-0', t.tone === 'success' && 'text-accent', t.tone === 'warn' && 'text-warn', t.tone === 'error' && 'text-danger', t.tone === 'info' && 'text-ink-3')}>
              {t.tone === 'success' ? <CheckCircle2 size={15} /> : t.tone === 'warn' ? <AlertTriangle size={15} /> : t.tone === 'error' ? <XCircle size={15} /> : <Info size={15} />}
            </span>
            <span className="min-w-0 flex-1 text-ink">{t.text}</span>
            {t.action && (
              <button
                onClick={() => {
                  t.action!.run();
                  dismiss(t.id);
                }}
                className="shrink-0 font-medium text-accent hover:underline"
              >
                {t.action.label}
              </button>
            )}
            <button aria-label="Dismiss" onClick={() => dismiss(t.id)} className="shrink-0 text-ink-3 hover:text-ink">
              <X size={14} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
