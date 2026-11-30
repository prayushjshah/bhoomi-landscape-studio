import { motion } from 'motion/react';
import { useEffect, useRef } from 'react';
import { MONTHS_SHORT } from '../../lib/format';
import { ASPECT_COLORS, RAMPS, SLOPE_CLASSES } from '../../lib/texture';
import { useStudio, type BaseLayer } from '../../store/studio';
import { cx, Toggle } from '../ui/primitives';

const BASES: { value: BaseLayer; label: string; hint: string }[] = [
  { value: 'shaded', label: 'Shaded relief', hint: 'neutral base' },
  { value: 'imagery', label: 'Satellite', hint: 'Esri World Imagery' },
  { value: 'elevation', label: 'Elevation', hint: 'hypsometric' },
  { value: 'slope', label: 'Slope', hint: 'degrees' },
  { value: 'aspect', label: 'Aspect', hint: 'facing direction' },
  { value: 'wetness', label: 'Drainage / wetness', hint: 'TWI' },
  { value: 'sun', label: 'Sun exposure', hint: 'annual, terrain shading' },
  { value: 'erosion', label: 'Erosion risk', hint: 'bare ground' },
];

export function LayersFlyout() {
  const s = useStudio();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (ref.current?.contains(t) || t.closest('nav[aria-label="Tools"]')) return;
      if (t.tagName === 'CANVAS') useStudio.getState().set('panel', null);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, []);
  const ov = s.overlays;
  const setOv = (k: keyof typeof ov) => (v: boolean) => s.set('overlays', { ...ov, [k]: v });
  return (
    <motion.div
      ref={ref}
      initial={{ opacity: 0, x: -8 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -8 }}
      transition={{ duration: 0.16 }}
      className="scroll-thin absolute top-2 left-2 z-30 max-h-[calc(100%-16px)] w-[260px] overflow-y-auto rounded-[var(--radius-panel)] bg-white p-3 shadow-[var(--shadow-pop)] ring-1 ring-line max-md:bottom-2 max-md:top-auto"
    >
      <h3 className="mb-2 text-[11px] font-semibold tracking-[0.05em] text-ink-3 uppercase">Terrain</h3>
      <div className="space-y-0.5">
        {BASES.map((b) => (
          <button key={b.value} onClick={() => s.set('baseLayer', b.value)} className={cx('flex w-full items-center justify-between rounded-[8px] px-2 py-1.5 text-left text-[12.5px] transition-colors', s.baseLayer === b.value ? 'bg-accent-soft font-medium text-accent' : 'text-ink hover:bg-paper')}>
            <span className="flex items-center gap-2">
              <span className={cx('h-3 w-3 rounded-full ring-1', s.baseLayer === b.value ? 'bg-accent ring-accent' : 'ring-ink-4')} style={s.baseLayer === b.value ? { boxShadow: 'inset 0 0 0 2px white' } : undefined} />
              {b.label}
            </span>
            <span className="text-[10.5px] text-ink-3">{b.hint}</span>
          </button>
        ))}
      </div>
      <Legend layer={s.baseLayer} />

      <h3 className="mt-3 mb-1.5 text-[11px] font-semibold tracking-[0.05em] text-ink-3 uppercase">Overlays</h3>
      {(
        [
          ['contours', 'Contours'],
          ['drainage', 'Drainage lines'],
          ['lowPoints', 'Low points'],
        ] as const
      ).map(([k, label]) => (
        <Row key={k} label={label} checked={ov[k]} onChange={setOv(k)} />
      ))}
      <h3 className="mt-3 mb-1.5 text-[11px] font-semibold tracking-[0.05em] text-ink-3 uppercase">Design</h3>
      {(
        [
          ['zones', 'Zones & keep-outs'],
          ['plants', 'Plants'],
          ['setbacks', 'Tree setback circles'],
          ['labels', 'Labels'],
        ] as const
      ).map(([k, label]) => (
        <Row key={k} label={label} checked={ov[k]} onChange={setOv(k)} />
      ))}

      <h3 className="mt-3 mb-1.5 text-[11px] font-semibold tracking-[0.05em] text-ink-3 uppercase">Model</h3>
      <label className="block text-[12px]">
        <span className="flex justify-between text-ink-2">
          Vertical exaggeration <b className="text-ink tabular">×{s.exaggeration}</b>
        </span>
        <input type="range" className="range mt-2 w-full" min={1} max={5} step={0.5} value={s.exaggeration} style={{ ['--fill' as string]: `${((s.exaggeration - 1) / 4) * 100}%` }} onChange={(e) => s.set('exaggeration', Number(e.target.value))} />
      </label>
      <label className="mt-3 block text-[12px]">
        <span className="flex justify-between text-ink-2">
          Seasonal month <b className="text-ink">{MONTHS_SHORT[s.month - 1]}</b>
        </span>
        <input type="range" className="range mt-2 w-full" min={1} max={12} step={1} value={s.month} style={{ ['--fill' as string]: `${((s.month - 1) / 11) * 100}%` }} onChange={(e) => s.set('month', Number(e.target.value))} />
        <span className="mt-1 block text-[10.5px] text-ink-3">Foliage shows flowering, fruiting and leaf-drop for this month.</span>
      </label>
    </motion.div>
  );
}

function Row({ label, checked, onChange }: { label: string; checked: boolean; onChange(v: boolean): void }) {
  return (
    <div className="flex items-center justify-between py-1 text-[12.5px]">
      <span>{label}</span>
      <Toggle checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

function Legend({ layer }: { layer: BaseLayer }) {
  const cssRamp = (fn: (t: number) => number[], stops: number[]) => `linear-gradient(to right, ${stops.map((t) => `rgb(${fn(t).map(Math.round).join(',')})`).join(',')})`;
  if (layer === 'slope')
    return (
      <div className="mt-2 flex gap-0.5 px-2">
        {SLOPE_CLASSES.map((c) => (
          <div key={c.label} className="flex-1 text-center">
            <div className="h-2 rounded-sm ring-1 ring-black/10" style={{ background: c.color }} />
            <div className="mt-0.5 text-[9.5px] text-ink-3">{c.label}</div>
          </div>
        ))}
      </div>
    );
  if (layer === 'aspect')
    return (
      <div className="mt-2 flex gap-0.5 px-2">
        {['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'].map((d, i) => (
          <div key={d} className="flex-1 text-center">
            <div className="h-2 rounded-sm" style={{ background: ASPECT_COLORS[i] }} />
            <div className="mt-0.5 text-[9.5px] text-ink-3">{d}</div>
          </div>
        ))}
      </div>
    );
  const map: Partial<Record<BaseLayer, [string, string, string]>> = {
    elevation: [cssRamp(RAMPS.elevation, [0, 0.25, 0.5, 0.75, 1]), 'low', 'high'],
    wetness: [cssRamp(RAMPS.wetness, [0, 0.45, 0.7, 1]), 'dry', 'wet'],
    sun: [cssRamp(RAMPS.sun, [0, 0.55, 0.85, 1, 1.25]), 'shaded', 'hot'],
    erosion: [cssRamp(RAMPS.erosion, [0, 0.35, 0.6, 1]), 'low', 'high'],
  };
  const m = map[layer];
  if (!m) return null;
  return (
    <div className="mt-2 px-2">
      <div className="h-2 rounded-full" style={{ background: m[0] }} />
      <div className="mt-0.5 flex justify-between text-[9.5px] text-ink-3">
        <span>{m[1]}</span>
        <span>{m[2]}</span>
      </div>
    </div>
  );
}
