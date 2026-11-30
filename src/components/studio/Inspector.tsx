import { AnimatePresence, motion } from 'motion/react';
import { Droplets, Trash2, X } from 'lucide-react';
import { LAYER_LABELS } from '../../../shared/types';
import { fmtArea, fmtElev, fmtLength } from '../../lib/format';
import { useStudio } from '../../store/studio';
import { Button, IconButton, Section, Stat } from '../ui/primitives';
import { SiteReport } from './SiteReport';
import { SpeciesSheet, Swatch } from './SpeciesBits';
import { ZoneInspector } from './ZoneInspector';

/** Right inspector — hidden unless something is selected (Frontend PRD §5.4). */
export function Inspector() {
  const selection = useStudio((s) => s.selection);
  const zone = useStudio((s) => (s.selection?.kind === 'zone' ? s.project?.zones.find((z) => z.id === (s.selection as { id: string }).id) : undefined));
  const open = !!selection && (selection.kind !== 'zone' || !!zone);
  const select = useStudio((s) => s.select);
  const title = selection?.kind === 'zone' ? (zone?.kind === 'keepout' ? 'Keep-out' : 'Intervention zone') : selection?.kind === 'plant' ? 'Plant' : selection?.kind === 'site' ? 'Site report' : selection?.kind === 'lowpoint' ? 'Low point' : '';
  return (
    <AnimatePresence>
      {open && (
        <motion.aside
          aria-label="Inspector"
          initial={{ opacity: 0, x: 16 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: 16 }}
          transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}
          className="absolute top-2 right-2 bottom-2 z-30 flex w-[360px] flex-col overflow-hidden rounded-[var(--radius-panel)] bg-white shadow-[var(--shadow-pop)] ring-1 ring-line max-md:inset-x-0 max-md:top-auto max-md:bottom-0 max-md:h-[62vh] max-md:w-auto max-md:rounded-b-none"
        >
          <div className="flex h-11 shrink-0 items-center justify-between border-b border-line pr-2 pl-4">
            <span className="text-[12.5px] font-semibold">{title}</span>
            <IconButton label="Close inspector (Esc)" onClick={() => select(null)}>
              <X size={16} />
            </IconButton>
          </div>
          <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
            {selection?.kind === 'zone' && zone && <ZoneInspector key={zone.id} zone={zone} />}
            {selection?.kind === 'plant' && <PlantInspector id={selection.id} />}
            {selection?.kind === 'site' && <SiteReport />}
            {selection?.kind === 'lowpoint' && <LowPointInspector index={selection.index} />}
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

function PlantInspector({ id }: { id: string }) {
  const plant = useStudio((s) => s.project?.plantPlacements.find((p) => p.id === id));
  const sp = useStudio((s) => (plant ? s.speciesById.get(plant.speciesId) : undefined));
  const zone = useStudio((s) => (plant ? s.project?.zones.find((z) => z.id === plant.zoneId) : undefined));
  const entry = useStudio((s) => (plant ? s.project?.palettes[plant.zoneId]?.entries.find((e) => e.speciesId === plant.speciesId) : undefined));
  const units = useStudio((s) => s.settings.units);
  const readOnly = useStudio((s) => s.readOnly);
  if (!plant || !sp) return <div className="p-4 text-ink-3">Plant not found.</div>;
  return (
    <>
      <Section title="Species">
        <div className="mb-3 flex items-center gap-2.5">
          <Swatch sp={sp} size={34} />
          <div className="min-w-0">
            <div className="truncate text-[14px] font-semibold">{sp.commonName}</div>
            <div className="truncate text-[12px] text-ink-3 italic">{sp.scientificName}</div>
          </div>
        </div>
        {(plant.rationale || entry?.rationale) && (
          <p className="mb-3 rounded-[10px] bg-accent-soft/60 p-2.5 text-[12px] leading-relaxed text-ink">
            <span className="font-medium text-accent">Why here · </span>
            {entry?.rationale || plant.rationale}
          </p>
        )}
        <SpeciesSheet sp={sp} />
      </Section>
      <Section title="Placement">
        <div className="grid grid-cols-2 gap-2">
          <Stat label="Zone" value={zone?.name ?? '—'} />
          <Stat label="Layer" value={LAYER_LABELS[plant.layer]} />
          <Stat label="Canopy footprint" value={fmtArea(Math.PI * (sp.matureSpreadM / 2) ** 2, units)} />
          <Stat label="Status" value={plant.manual ? 'Designer-placed' : 'Auto-placed'} sub={plant.locked ? 'locked' : undefined} />
        </div>
        <p className="mt-2 text-[11px] text-ink-3">Drag the selected plant to move it. Locked or designer-placed plants stay put when a zone is re-placed.</p>
        {!readOnly && (
          <Button variant="ghost" size="sm" className="mt-2 text-danger" onClick={() => useStudio.getState().removePlant(id)}>
            <Trash2 size={13} /> Remove plant
          </Button>
        )}
      </Section>
    </>
  );
}

function LowPointInspector({ index }: { index: number }) {
  const lp = useStudio((s) => s.project?.terrainAnalysis?.lowPoints[index]);
  const units = useStudio((s) => s.settings.units);
  const hasSite = useStudio((s) => !!s.project?.siteData);
  if (!lp || !hasSite) return null;
  return (
    <Section title={lp.kind === 'outlet' ? 'Runoff outlet' : 'Natural low point'}>
      <div className="mb-3 flex items-center gap-2 text-water">
        <Droplets size={18} />
        <span className="text-[13px] font-medium">{lp.kind === 'outlet' ? 'Where most surface water leaves the site' : 'Water collects here after rain'}</span>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <Stat label="Elevation" value={fmtElev(lp.elevation, units)} />
        <Stat label="Depth" value={lp.depthM > 0 ? fmtLength(lp.depthM, units) : '—'} />
        <Stat label="Catchment" value={fmtArea(lp.catchmentM2, units)} />
      </div>
      <p className="mt-3 text-[12px] leading-relaxed text-ink-2">
        {lp.kind === 'outlet'
          ? 'Consider a bioswale or planted channel leading to this edge so runoff is slowed and filtered before it leaves the site.'
          : 'A strong candidate for a rain garden or retention planting. Draw a zone here with the Bioswale intent to get wet-tolerant species.'}
      </p>
      <Button
        size="sm"
        variant="primary"
        className="mt-3"
        onClick={() => {
          const s = useStudio.getState();
          s.setTool('zone', 'polygon');
          s.set('prompt', { text: 'Outline the retention zone around the low point…' });
          s.select(null);
        }}
      >
        Draw a bioswale zone here
      </Button>
    </Section>
  );
}
