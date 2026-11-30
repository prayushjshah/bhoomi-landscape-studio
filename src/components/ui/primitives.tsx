import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import { useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react';

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ');
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
export function Button({ variant = 'secondary', size = 'md', className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' }) {
  return (
    <button
      {...rest}
      className={cx(
        'inline-flex select-none items-center justify-center gap-1.5 rounded-[10px] font-medium transition-[background,box-shadow,color,opacity] duration-150 disabled:opacity-45',
        size === 'sm' ? 'h-7 px-2.5 text-[12px]' : 'h-8.5 px-3.5 text-[13px]',
        variant === 'primary' && 'bg-accent text-white shadow-[0_1px_2px_rgba(0,0,0,0.12)] hover:bg-accent-strong',
        variant === 'secondary' && 'bg-white text-ink ring-1 ring-line-strong hover:bg-paper',
        variant === 'ghost' && 'text-ink-2 hover:bg-black/[0.05] hover:text-ink',
        variant === 'danger' && 'bg-white text-danger ring-1 ring-danger/25 hover:bg-danger-soft',
        className,
      )}
    >
      {children}
    </button>
  );
}

export function IconButton({ label, active, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      aria-label={label}
      title={label}
      {...rest}
      className={cx(
        'inline-flex h-8 w-8 items-center justify-center rounded-[9px] transition-colors duration-150 disabled:opacity-40',
        active ? 'bg-accent-soft text-accent' : 'text-ink-2 hover:bg-black/[0.05] hover:text-ink',
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange, size = "md" }: { value: T; options: { value: NoInfer<T>; label: ReactNode; title?: string }[]; onChange(v: T): void; size?: "sm" | "md" }) {
  return (
    <div className="inline-flex rounded-[10px] bg-black/[0.055] p-0.5" role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={o.value === value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={cx(
            'relative rounded-[8px] font-medium transition-colors',
            size === 'sm' ? 'h-6 px-2 text-[11.5px]' : 'h-7 px-3 text-[12.5px]',
            o.value === value ? 'text-ink' : 'text-ink-2 hover:text-ink',
          )}
        >
          {o.value === value && <motion.span layoutId={`seg-${options.map((x) => x.value).join('')}`} className="absolute inset-0 rounded-[8px] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.12)]" transition={{ duration: 0.18 }} />}
          <span className="relative">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11.5px] font-medium text-ink-2">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-ink-3">{hint}</span>}
    </label>
  );
}

export const inputClass =
  'h-8 w-full rounded-[9px] bg-white px-2.5 text-[13px] text-ink ring-1 ring-line-strong outline-none transition-shadow placeholder:text-ink-4 focus:ring-2 focus:ring-accent/60';

export function Select<T extends string>({ value, onChange, options, className, disabled }: { value: T; onChange(v: T): void; options: { value: T; label: string }[]; className?: string; disabled?: boolean }) {
  return (
    <select disabled={disabled} value={value} onChange={(e) => onChange(e.target.value as T)} className={cx(inputClass, 'appearance-none bg-[url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2710%27 height=%276%27%3E%3Cpath d=%27M1 1l4 4 4-4%27 stroke=%27%238a908a%27 stroke-width=%271.5%27 fill=%27none%27/%3E%3C/svg%3E")] bg-[position:right_10px_center] bg-no-repeat pr-7', className)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Chip({ active, onClick, children, title, tone = 'accent' }: { active?: boolean; onClick?(): void; children: ReactNode; title?: string; tone?: 'accent' | 'neutral' }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={cx(
        'inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium ring-1 transition-colors',
        active ? (tone === 'accent' ? 'bg-accent text-white ring-accent' : 'bg-ink text-white ring-ink') : 'bg-white text-ink-2 ring-line-strong hover:text-ink hover:ring-ink-4',
      )}
    >
      {children}
    </button>
  );
}

export function Badge({ children, tone = 'neutral', title }: { children: ReactNode; tone?: 'neutral' | 'accent' | 'warn' | 'danger' | 'water'; title?: string }) {
  return (
    <span
      title={title}
      className={cx(
        'inline-flex h-5 items-center rounded-full px-1.5 text-[10.5px] font-semibold tracking-wide whitespace-nowrap',
        tone === 'neutral' && 'bg-black/[0.06] text-ink-2',
        tone === 'accent' && 'bg-accent-soft text-accent',
        tone === 'warn' && 'bg-warn-soft text-warn',
        tone === 'danger' && 'bg-danger-soft text-danger',
        tone === 'water' && 'bg-[#e3eef7] text-water',
      )}
    >
      {children}
    </span>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange(v: boolean): void; label?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} className={cx('relative h-[18px] w-[30px] shrink-0 rounded-full transition-colors', checked ? 'bg-accent' : 'bg-black/15')}>
      <span className={cx('absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow transition-[left] duration-150', checked ? 'left-[14px]' : 'left-[2px]')} />
    </button>
  );
}

export function Modal({ open, onClose, title, subtitle, children, width = 560, footer }: { open: boolean; onClose(): void; title: string; subtitle?: ReactNode; children: ReactNode; width?: number; footer?: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[80] flex items-center justify-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
          <div className="absolute inset-0 bg-black/20" onClick={onClose} />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={title}
            initial={{ opacity: 0, y: 8, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.99 }}
            transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}
            className="relative flex max-h-[calc(100vh-40px)] w-full flex-col overflow-hidden rounded-[18px] bg-panel shadow-[var(--shadow-pop)] ring-1 ring-line"
            style={{ maxWidth: width }}
          >
            <div className="flex items-start justify-between gap-4 px-5 pt-4 pb-3">
              <div>
                <h2 className="text-[15px] font-semibold tracking-[-0.01em]">{title}</h2>
                {subtitle && <div className="mt-0.5 text-[12px] text-ink-3">{subtitle}</div>}
              </div>
              <IconButton label="Close" onClick={onClose} className="-mr-1.5 -mt-0.5">
                <X size={16} />
              </IconButton>
            </div>
            <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-5 pb-5">{children}</div>
            {footer && <div className="flex items-center justify-end gap-2 border-t border-line bg-paper/60 px-5 py-3">{footer}</div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Spinner({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className="animate-spin text-current" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" fill="none" />
      <path d="M21 12a9 9 0 00-9-9" stroke="currentColor" strokeWidth="3" fill="none" strokeLinecap="round" />
    </svg>
  );
}

export function Section({ title, children, action, defaultOpen = true, collapsible = false }: { title: string; children: ReactNode; action?: ReactNode; defaultOpen?: boolean; collapsible?: boolean }) {
  if (!collapsible)
    return (
      <section className="border-t border-line px-4 py-3.5 first:border-t-0">
        <div className="mb-2.5 flex items-center justify-between">
          <h3 className="text-[11px] font-semibold tracking-[0.04em] text-ink-3 uppercase">{title}</h3>
          {action}
        </div>
        {children}
      </section>
    );
  return (
    <details open={defaultOpen} className="group border-t border-line px-4 py-3 first:border-t-0">
      <summary className="flex cursor-pointer list-none items-center justify-between text-[11px] font-semibold tracking-[0.04em] text-ink-3 uppercase select-none">
        <span className="flex items-center gap-1">
          <svg width="8" height="8" viewBox="0 0 10 10" className="transition-transform group-open:rotate-90">
            <path d="M3 1l4 4-4 4" stroke="currentColor" strokeWidth="1.6" fill="none" />
          </svg>
          {title}
        </span>
        {action}
      </summary>
      <div className="mt-2.5">{children}</div>
    </details>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] text-ink-3">{label}</div>
      <div className="truncate text-[15px] font-semibold tracking-[-0.01em] tabular">{value}</div>
      {sub && <div className="text-[11px] text-ink-3">{sub}</div>}
    </div>
  );
}
