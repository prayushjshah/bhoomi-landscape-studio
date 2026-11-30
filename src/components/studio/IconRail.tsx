import { AnimatePresence, motion } from 'motion/react';
import { Droplet, Layers, Leaf, MapPin, MousePointer2, Pentagon, Ruler, Share2, TreeDeciduous } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { SOIL_LABELS, SOIL_TYPES } from '../../../shared/types';
import { useStudio, type Tool } from '../../store/studio';
import { cx } from '../ui/primitives';

interface FlyoutItem {
  label: string;
  hint?: string;
  active?: boolean;
  run(): void;
}

interface RailItem {
  id: string;
  label: string;
  shortcut: string;
  icon: ReactNode;
  active: boolean;
  onClick(): void;
  flyout?: FlyoutItem[];
  disabled?: boolean;
}

export function IconRail() {
  const s = useStudio();
  const hasSite = !!s.project?.siteData;
  const [openFlyout, setOpenFlyout] = useState<string | null>(null);
  const tool = (t: Tool) => s.tool === t;

  const items: RailItem[] = [
    { id: 'select', label: 'Select / Navigate', shortcut: 'V', icon: <MousePointer2 size={19} strokeWidth={1.7} />, active: tool('select'), onClick: () => s.setTool('select') },
    {
      id: 'site', label: 'Site Input', shortcut: 'P', icon: <MapPin size={19} strokeWidth={1.7} />, active: s.modal === 'site', onClick: () => s.setTool('site'),
      flyout: [
        { label: 'Enter coordinates / search', run: () => s.openModal('site') },
        { label: 'Upload DEM', hint: 'GeoTIFF · ASC · XYZ', run: () => s.openModal('site') },
      ],
    },
    {
      id: 'zone', label: 'Draw Zone', shortcut: 'Z', icon: <Pentagon size={19} strokeWidth={1.7} />, active: tool('zone'), disabled: !hasSite,
      onClick: () => (s.setTool('zone', s.zoneVariant === 'keepout' ? 'polygon' : s.zoneVariant), s.set('prompt', { text: 'Click to place first point…' })),
      flyout: [
        { label: 'Polygon', hint: 'click points', active: tool('zone') && s.zoneVariant === 'polygon', run: () => (s.setTool('zone', 'polygon'), s.set('prompt', { text: 'Click to place first point…' })) },
        { label: 'Rectangle', hint: 'drag', active: tool('zone') && s.zoneVariant === 'rectangle', run: () => (s.setTool('zone', 'rectangle'), s.set('prompt', { text: 'Drag across the terrain to draw a rectangle…' })) },
        { label: 'Freehand', hint: 'drag', active: tool('zone') && s.zoneVariant === 'freehand', run: () => (s.setTool('zone', 'freehand'), s.set('prompt', { text: 'Drag to sketch the zone boundary…' })) },
        { label: 'Keep-out area', hint: 'structures, pools', active: tool('zone') && s.zoneVariant === 'keepout', run: () => (s.setTool('zone', 'keepout'), s.set('prompt', { text: 'Click to outline the keep-out area…' })) },
      ],
    },
    {
      id: 'soil', label: 'Soil Brush', shortcut: 'S', icon: <Droplet size={19} strokeWidth={1.7} />, active: tool('soil'), disabled: !hasSite,
      onClick: () => (s.setTool('soil'), s.set('prompt', { text: `Soil brush: ${SOIL_LABELS[s.soilBrush]} — click a zone to apply` })),
      flyout: SOIL_TYPES.filter((t) => t !== 'custom').map((t) => ({
        label: SOIL_LABELS[t],
        active: s.soilBrush === t,
        run: () => (s.setTool('soil', t), s.set('prompt', { text: `Soil brush: ${SOIL_LABELS[t]} — click a zone to apply` })),
      })),
    },
    { id: 'layers', label: 'Terrain Layers', shortcut: 'L', icon: <Layers size={19} strokeWidth={1.7} />, active: s.panel === 'layers', disabled: !hasSite, onClick: () => s.togglePanel('layers') },
    { id: 'species', label: 'Species Library', shortcut: 'B', icon: <Leaf size={19} strokeWidth={1.7} />, active: s.panel === 'species', onClick: () => s.togglePanel('species') },
    {
      id: 'plant', label: 'Plant Tool', shortcut: 'T', icon: <TreeDeciduous size={19} strokeWidth={1.7} />, active: tool('plant'), disabled: !hasSite,
      onClick: () => (s.setTool('plant', s.plantVariant), s.set('prompt', { text: plantPrompt(s.plantVariant) })),
      flyout: (['auto', 'manual', 'swap', 'remove'] as const).map((v) => ({
        label: { auto: 'Auto-place', manual: 'Manual place', swap: 'Swap', remove: 'Remove' }[v],
        active: tool('plant') && s.plantVariant === v,
        run: () => (s.setTool('plant', v), s.set('prompt', { text: plantPrompt(v) })),
      })),
    },
    {
      id: 'measure', label: 'Measure & Study', shortcut: 'M', icon: <Ruler size={19} strokeWidth={1.7} />, active: tool('measure') || s.viewMode === 'sun', disabled: !hasSite,
      onClick: () => (s.setTool('measure'), s.set('prompt', { text: 'Click points to measure; double-click or Enter to finish' })),
      flyout: [
        { label: 'Measure distance', run: () => (s.setTool('measure'), s.set('prompt', { text: 'Click points to measure; double-click or Enter to finish' })) },
        { label: 'Sun-path study', run: () => s.setView('sun') },
      ],
    },
    { id: 'export', label: 'Export', shortcut: 'E', icon: <Share2 size={19} strokeWidth={1.7} />, active: s.modal === 'export', disabled: !hasSite, onClick: () => s.openModal('export') },
  ];

  return (
    <nav aria-label="Tools" className="glass scroll-thin z-30 flex shrink-0 items-center gap-1 border-line max-md:order-last max-md:justify-between max-md:gap-0 max-md:border-t max-md:px-1 max-md:py-1 md:w-[56px] md:flex-col md:border-r md:py-2">
      {items.map((it, i) => (
        <div key={it.id} className={cx('relative', i === 4 && 'md:mt-2 md:border-t md:border-line md:pt-2', i === 8 && 'md:mt-auto')}>
          <RailButton item={it} open={openFlyout === it.id} setOpen={(o) => setOpenFlyout(o ? it.id : null)} />
        </div>
      ))}
    </nav>
  );
}

function plantPrompt(v: string) {
  return v === 'auto'
    ? 'Click a zone to generate and place its planting'
    : v === 'manual'
      ? 'Click inside a zone to place the chosen species (pick one in the Species Library)'
      : v === 'swap'
        ? 'Choose a species in the library, then click plants to swap them'
        : 'Click plants to remove them';
}

function RailButton({ item, open, setOpen }: { item: RailItem; open: boolean; setOpen(o: boolean): void }) {
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  const [hover, setHover] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open, setOpen]);

  return (
    <div ref={ref} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <button
        aria-label={`${item.label} (${item.shortcut})`}
        aria-pressed={item.active}
        disabled={item.disabled}
        onPointerDown={() => {
          held.current = false;
          if (item.flyout) holdTimer.current = setTimeout(() => ((held.current = true), setOpen(true)), 320);
        }}
        onPointerUp={() => holdTimer.current && clearTimeout(holdTimer.current)}
        onPointerLeave={() => holdTimer.current && clearTimeout(holdTimer.current)}
        onContextMenu={(e) => {
          if (!item.flyout) return;
          e.preventDefault();
          setOpen(true);
        }}
        onClick={() => {
          if (held.current) return;
          item.onClick();
        }}
        className={cx(
          'relative flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] transition-colors duration-100 disabled:opacity-30 max-md:h-9 max-md:w-9',
          item.active ? 'text-accent' : 'text-ink-2 hover:bg-black/[0.05] hover:text-ink',
        )}
      >
        {item.icon}
        {item.active && <span className="absolute bottom-1 left-1/2 h-[2px] w-4 -translate-x-1/2 rounded-full bg-accent max-md:bottom-0.5" />}
        {item.flyout && (
          <svg className="absolute right-[4px] bottom-[4px] max-md:hidden" width="5" height="5" viewBox="0 0 5 5" aria-hidden>
            <path d="M5 0v5H0z" fill="var(--color-ink-4)" />
          </svg>
        )}
      </button>
      <AnimatePresence>
        {hover && !open && (
          <motion.div
            initial={{ opacity: 0, x: -2 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12, delay: 0.35 }}
            className="pointer-events-none absolute top-1/2 left-[calc(100%+8px)] z-50 -translate-y-1/2 whitespace-nowrap rounded-[8px] bg-ink px-2 py-1 text-[11.5px] text-white shadow-lg max-md:hidden"
          >
            {item.label}
            <span className="ml-2 rounded bg-white/15 px-1 font-mono text-[10.5px]">{item.shortcut}</span>
            {item.flyout && <span className="ml-2 text-white/50">hold for options</span>}
          </motion.div>
        )}
        {open && item.flyout && (
          <motion.div
            initial={{ opacity: 0, x: -4 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -4 }}
            transition={{ duration: 0.14 }}
            className="scroll-thin absolute top-0 left-[calc(100%+8px)] z-50 max-h-[70vh] min-w-[200px] overflow-y-auto rounded-[12px] bg-white p-1 shadow-[var(--shadow-pop)] ring-1 ring-line max-md:bottom-[calc(100%+8px)] max-md:top-auto max-md:left-1/2 max-md:-translate-x-1/2"
          >
            <div className="px-2.5 pt-1.5 pb-1 text-[10.5px] font-semibold tracking-[0.05em] text-ink-3 uppercase">{item.label}</div>
            {item.flyout.map((f) => (
              <button
                key={f.label}
                onClick={() => {
                  f.run();
                  setOpen(false);
                }}
                className={cx('flex w-full items-center justify-between gap-4 rounded-[8px] px-2.5 py-1.5 text-left text-[12.5px] transition-colors', f.active ? 'bg-accent-soft text-accent' : 'text-ink hover:bg-paper')}
              >
                {f.label}
                {f.hint && <span className="text-[11px] text-ink-3">{f.hint}</span>}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
