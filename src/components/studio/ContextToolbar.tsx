import { Lock, Maximize2, RefreshCw, Sparkles, Trash2, Unlock, Replace } from 'lucide-react';
import { useState } from 'react';
import { INTENT_LABELS, INTENTS, SOIL_LABELS, SOIL_TYPES } from '../../../shared/types';
import type { Intent } from '../../../shared/types';
import { useStudio } from '../../store/studio';
import { cx } from '../ui/primitives';
import { IntentIcon } from './IntentIcon';

/** Gumball-lite quick actions floating at the selection (Frontend PRD §5.3). */
export function ContextToolbar({ kind, id }: { kind: 'zone' | 'plant'; id: string }) {
  if (kind === 'zone') return <ZoneBar id={id} />;
  return <PlantBar id={id} />;
}

const barClass = 'glass flex items-center gap-0.5 rounded-[12px] p-1 shadow-[var(--shadow-pop)] ring-1 ring-line whitespace-nowrap';

function ZoneBar({ id }: { id: string }) {
  const zone = useStudio((s) => s.project?.zones.find((z) => z.id === id));
  const palette = useStudio((s) => s.project?.palettes[id]);
  const stale = useStudio((s) => s.staleZones.includes(id));
  const busy = useStudio((s) => s.tasks.length > 0);
  const [intentOpen, setIntentOpen] = useState(false);
  const s = useStudio.getState();
  if (!zone) return null;
  if (zone.kind === 'keepout')
    return (
      <div className={barClass}>
        <span className="px-2 text-[12px] font-medium">{zone.name}</span>
        <ToolBtn label="Delete keep-out" onClick={() => s.deleteZone(id)}>
          <Trash2 size={14} />
        </ToolBtn>
      </div>
    );
  return (
    <div className="flex flex-col items-center gap-1.5">
      {intentOpen && (
        <div className={cx(barClass, 'flex-wrap justify-center')} style={{ maxWidth: 360, whiteSpace: 'normal' }}>
          {INTENTS.map((i) => (
            <button
              key={i}
              onClick={() => s.toggleIntent(id, i)}
              className={cx('flex h-7 items-center gap-1 rounded-full px-2 text-[11.5px] font-medium transition-colors', zone.intent.includes(i) ? 'bg-accent text-white' : 'text-ink-2 hover:bg-black/[0.05]')}
            >
              <IntentIcon intent={i} size={12} />
              {INTENT_LABELS[i]}
            </button>
          ))}
        </div>
      )}
      <div className={barClass}>
        <button onClick={() => setIntentOpen((o) => !o)} className={cx('flex h-7 items-center gap-1 rounded-[8px] px-2 text-[12px] font-medium hover:bg-black/[0.05]', !zone.intent.length && 'text-accent')} title="Design intent">
          {zone.intent.length ? zone.intent.slice(0, 3).map((i: Intent) => <IntentIcon key={i} intent={i} size={14} />) : 'Set intent'}
          {zone.intent.length > 3 && <span className="text-[11px] text-ink-3">+{zone.intent.length - 3}</span>}
        </button>
        <span className="mx-0.5 h-4 w-px bg-line-strong" />
        <select
          aria-label="Soil type"
          value={zone.soilType}
          onChange={(e) => s.updateZone(id, { soilType: e.target.value as typeof zone.soilType })}
          className="h-7 max-w-[130px] cursor-pointer rounded-[8px] bg-transparent px-1.5 text-[12px] outline-none hover:bg-black/[0.05]"
        >
          {SOIL_TYPES.map((t) => (
            <option key={t} value={t}>
              {SOIL_LABELS[t]}
            </option>
          ))}
        </select>
        <span className="mx-0.5 h-4 w-px bg-line-strong" />
        <button
          disabled={busy}
          onClick={() => void s.generatePalette(id)}
          className="flex h-7 items-center gap-1 rounded-[8px] bg-accent px-2.5 text-[12px] font-medium text-white hover:bg-accent-strong disabled:opacity-50"
          title={palette ? 'Regenerate palette (locked species kept) and re-place plants' : 'Generate AI palette and planting'}
        >
          {palette ? <RefreshCw size={13} /> : <Sparkles size={13} />}
          {palette ? (stale ? 'Update' : 'Regenerate') : 'Plant'}
        </button>
        <ToolBtn label="Zoom to zone" onClick={() => s.set('cameraRequest', { kind: 'zone', id, at: Date.now() })}>
          <Maximize2 size={13} />
        </ToolBtn>
        <ToolBtn label="Delete zone" onClick={() => s.deleteZone(id)}>
          <Trash2 size={14} />
        </ToolBtn>
      </div>
    </div>
  );
}

function PlantBar({ id }: { id: string }) {
  const plant = useStudio((s) => s.project?.plantPlacements.find((p) => p.id === id));
  const sp = useStudio((s) => (plant ? s.speciesById.get(plant.speciesId) : undefined));
  const palette = useStudio((s) => (plant ? s.project?.palettes[plant.zoneId] : undefined));
  const speciesById = useStudio((s) => s.speciesById);
  const [swapOpen, setSwapOpen] = useState(false);
  const s = useStudio.getState();
  if (!plant || !sp) return null;
  const options = (palette?.entries ?? []).map((e) => speciesById.get(e.speciesId)!).filter((x) => x && x.id !== sp.id && x.layer === sp.layer);
  return (
    <div className="flex flex-col items-center gap-1.5">
      {swapOpen && (
        <div className={cx(barClass, 'flex-col items-stretch')} style={{ minWidth: 200 }}>
          <div className="px-2 pt-1 pb-0.5 text-[10.5px] font-semibold tracking-[0.05em] text-ink-3 uppercase">Swap within palette</div>
          {options.length ? (
            options.map((o) => (
              <button key={o.id} onClick={() => (s.swapPlant(id, o.id), setSwapOpen(false))} className="rounded-[8px] px-2 py-1 text-left text-[12px] hover:bg-accent-soft">
                {o.commonName} <i className="text-ink-3">{o.scientificName}</i>
              </button>
            ))
          ) : (
            <span className="px-2 py-1 text-[12px] text-ink-3">No other {sp.layer.replace('_', '-')} species in this palette.</span>
          )}
          <button onClick={() => (s.set('panel', 'species'), s.setTool('plant', 'swap'), setSwapOpen(false))} className="rounded-[8px] px-2 py-1 text-left text-[12px] text-accent hover:bg-accent-soft">
            Choose from full library…
          </button>
        </div>
      )}
      <div className={barClass}>
        <span className="max-w-[160px] truncate px-2 text-[12px] font-medium">{sp.commonName}</span>
        <ToolBtn label="Swap species" onClick={() => setSwapOpen((o) => !o)}>
          <Replace size={14} />
        </ToolBtn>
        <ToolBtn label={plant.locked ? 'Unlock (allow re-placement)' : 'Lock — keep when re-placing'} onClick={() => s.togglePlantLock(id)}>
          {plant.locked ? <Lock size={14} className="text-accent" /> : <Unlock size={14} />}
        </ToolBtn>
        <ToolBtn label="Remove plant" onClick={() => s.removePlant(id)}>
          <Trash2 size={14} />
        </ToolBtn>
      </div>
    </div>
  );
}

function ToolBtn({ label, onClick, children }: { label: string; onClick(): void; children: React.ReactNode }) {
  return (
    <button aria-label={label} title={label} onClick={onClick} className="flex h-7 w-7 items-center justify-center rounded-[8px] text-ink-2 hover:bg-black/[0.05] hover:text-ink">
      {children}
    </button>
  );
}
