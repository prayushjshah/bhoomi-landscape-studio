import { AnimatePresence, motion } from 'motion/react';
import { CornerDownLeft, Loader2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SOIL_LABELS } from '../../../shared/types';
import { fmtElev } from '../../lib/format';
import { useStudio } from '../../store/studio';
import { cx } from '../ui/primitives';
import { fuzzyScore, searchCommands } from './commands';

export function BottomBar() {
  const [value, setValue] = useState('');
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const [feedback, setFeedback] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const prompt = useStudio((s) => s.prompt);
  const species = useStudio((s) => s.species);
  const readOnly = useStudio((s) => s.readOnly);

  const results = useMemo(() => {
    const cmds = searchCommands(value);
    const q = value.trim();
    const spHits =
      q.length >= 3 && !cmds.some((r) => r.score >= 70)
        ? species
            .map((sp) => ({ sp, score: Math.max(fuzzyScore(sp.commonName, q), fuzzyScore(sp.scientificName, q), fuzzyScore(sp.localNames.gujarati ?? '', q), fuzzyScore(sp.localNames.hindi ?? '', q)) }))
            .filter((x) => x.score >= 50)
            .sort((a, b) => b.score - a.score)
            .slice(0, 3)
        : [];
    return [
      ...cmds.map((r) => ({ key: r.cmd.id, title: r.cmd.title, detail: r.cmd.args ? `${r.cmd.id} ${r.cmd.args}` : r.cmd.id, shortcut: r.cmd.shortcut, run: () => r.cmd.run(r.args) })),
      ...spHits.map(({ sp }) => ({
        key: `sp-${sp.id}`,
        title: `Find “${sp.commonName}” in species library`,
        detail: sp.scientificName,
        shortcut: undefined,
        run: () => {
          useStudio.getState().set('speciesQuery', sp.commonName);
          useStudio.getState().set('panel', 'species');
        },
      })),
    ];
  }, [value, species]);

  useEffect(() => setActive(0), [value]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable]')) return;
      if (e.key === '/') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const execute = (i: number) => {
    const r = results[i];
    if (!r) return;
    const msg = r.run();
    setValue('');
    inputRef.current?.blur();
    if (typeof msg === 'string') {
      setFeedback(msg);
      setTimeout(() => setFeedback(null), 3500);
    }
  };

  return (
    <footer className="glass relative z-40 flex h-9 shrink-0 items-center gap-3 border-t border-line px-2 text-[12px] max-md:h-auto max-md:flex-wrap max-md:py-1">
      <div className="relative flex min-w-0 flex-1 items-center">
        {!readOnly && (
          <>
            <span className="pointer-events-none absolute left-2 font-mono text-[12px] text-ink-3">/</span>
            <input
              ref={inputRef}
              value={value}
              aria-label="Command"
              placeholder={prompt?.text ?? 'type a command…  (zone, soil black, palette, sun mar 21, export pdf)'}
              onFocus={() => setFocused(true)}
              onBlur={() => setTimeout(() => setFocused(false), 120)}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') (e.preventDefault(), setActive((a) => Math.min(results.length - 1, a + 1)));
                else if (e.key === 'ArrowUp') (e.preventDefault(), setActive((a) => Math.max(0, a - 1)));
                else if (e.key === 'Enter') execute(active);
                else if (e.key === 'Escape') (setValue(''), inputRef.current?.blur());
              }}
              className={cx('h-7 w-full min-w-0 rounded-[8px] bg-transparent pr-2 pl-5 font-mono text-[12px] text-ink outline-none placeholder:font-sans', prompt && !focused ? 'placeholder:text-accent' : 'placeholder:text-ink-3', focused && 'bg-white ring-1 ring-line-strong')}
            />
            {prompt?.chips && !focused && (
              <div className="scroll-thin absolute right-0 flex max-w-[60%] items-center gap-1 overflow-x-auto max-md:hidden">
                {prompt.chips.map((c) => (
                  <button key={c.label} onClick={c.run} className="h-6 shrink-0 rounded-full bg-white px-2 text-[11px] font-medium text-ink-2 capitalize ring-1 ring-line-strong hover:text-accent hover:ring-accent-line">
                    {c.label}
                  </button>
                ))}
                <button onClick={() => useStudio.getState().set('prompt', null)} className="h-6 shrink-0 px-1.5 text-[11px] text-ink-3 hover:text-ink">
                  Done
                </button>
              </div>
            )}
            <AnimatePresence>
              {focused && results.length > 0 && (
                <motion.ul
                  role="listbox"
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 4 }}
                  transition={{ duration: 0.12 }}
                  className="absolute bottom-[calc(100%+8px)] left-0 w-[min(520px,90vw)] overflow-hidden rounded-[12px] bg-white p-1 shadow-[var(--shadow-pop)] ring-1 ring-line"
                >
                  {results.map((r, i) => (
                    <li
                      key={r.key}
                      role="option"
                      aria-selected={i === active}
                      onMouseDown={(e) => (e.preventDefault(), execute(i))}
                      onMouseEnter={() => setActive(i)}
                      className={cx('flex cursor-pointer items-center justify-between gap-3 rounded-[8px] px-2.5 py-1.5', i === active ? 'bg-accent-soft' : '')}
                    >
                      <span className="min-w-0">
                        <span className={cx('block truncate text-[12.5px]', i === active ? 'text-accent' : 'text-ink')}>{r.title}</span>
                        <span className="block truncate font-mono text-[11px] text-ink-3">{r.detail}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5 text-ink-3">
                        {r.shortcut && <kbd className="rounded bg-black/[0.06] px-1 font-mono text-[10.5px]">{r.shortcut}</kbd>}
                        {i === active && <CornerDownLeft size={12} />}
                      </span>
                    </li>
                  ))}
                </motion.ul>
              )}
            </AnimatePresence>
          </>
        )}
        {feedback && <span className="absolute right-2 rounded bg-ink px-2 py-0.5 text-[11px] text-white">{feedback}</span>}
      </div>
      <StatusReadout />
    </footer>
  );
}

function StatusReadout() {
  const cursor = useStudio((s) => s.cursor);
  const tasks = useStudio((s) => s.tasks);
  const units = useStudio((s) => s.settings.units);
  const viewMode = useStudio((s) => s.viewMode);
  const zone = useStudio((s) => (s.cursor?.zoneId ? s.project?.zones.find((z) => z.id === s.cursor!.zoneId) : undefined));
  const grids = useStudio((s) => s.grids);
  const frame = useStudio((s) => s.frame);
  const exag = useStudio((s) => s.exaggeration);

  let slope: number | null = null;
  if (cursor && grids && frame) {
    const [c, r] = frame.toGrid(cursor.lonlat, grids.n);
    const i = Math.round(Math.min(grids.n - 1, Math.max(0, r))) * grids.n + Math.round(Math.min(grids.n - 1, Math.max(0, c)));
    slope = grids.slope[i];
  }

  return (
    <div className="flex shrink-0 items-center gap-3 text-[11.5px] text-ink-2 tabular max-md:w-full max-md:justify-between" aria-live="polite">
      {tasks.length > 0 ? (
        <span className="flex items-center gap-1.5 text-accent">
          <Loader2 size={12} className="animate-spin" />
          {tasks[tasks.length - 1].label}
        </span>
      ) : cursor ? (
        <>
          <span className="font-mono">
            {cursor.lonlat[1].toFixed(5)}, {cursor.lonlat[0].toFixed(5)}
          </span>
          <span className="max-sm:hidden">{fmtElev(cursor.elevation, units)}</span>
          {slope != null && <span className="max-sm:hidden">{slope.toFixed(1)}°</span>}
          {zone && (
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full" style={{ background: zone.color }} />
              {zone.name} · {SOIL_LABELS[zone.soilType]}
            </span>
          )}
        </>
      ) : (
        <span className="text-ink-3">Ready</span>
      )}
      <span className="h-3 w-px bg-line-strong" />
      <span className="capitalize">{viewMode === '3d' ? '3D' : viewMode}</span>
      {exag !== 1 && <span className="text-warn">×{exag} vertical</span>}
    </div>
  );
}
