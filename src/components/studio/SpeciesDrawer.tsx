import { motion } from 'motion/react';
import { ArrowLeft, Crosshair, Download, Pencil, Plus, Search, Trash2, Upload, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { isSiteNative } from '../../../shared/rules';
import { BIOGEO_LABELS, BIOGEO_ZONES, HAZARD_LABELS, PROPAGATION_LABELS, SOIL_LABELS, SOIL_TYPES, SPECIAL_USES } from '../../../shared/types';
import type { Availability, Category, HazardClass, Layer, Nativity, Propagation, SoilType, SpecialUse, SpeciesRecord, SunRequirement, WaterRequirement } from '../../../shared/types';
import { colorToHex, parseMonths, speciesToCsv } from '../../../shared/speciesIO';
import { api } from '../../lib/api';
import { download, MONTHS_SHORT, monthsLabel } from '../../lib/format';
import { useStudio } from '../../store/studio';
import { Button, Chip, cx, Field, IconButton, inputClass, Select } from '../ui/primitives';
import { RiskBadges } from './RulesBits';
import { NativityBadge, SpeciesSheet, Swatch } from './SpeciesBits';

type Filters = { layer: Layer | 'all'; native: boolean; siteNative: boolean; water: WaterRequirement | 'all'; sun: SunRequirement | 'all'; soil: SoilType | 'all'; flowering: number | 0 };
const PAGE = 60;

export function SpeciesDrawer() {
  const species = useStudio((s) => s.species);
  const query = useStudio((s) => s.speciesQuery);
  const readOnly = useStudio((s) => s.readOnly);
  const set = useStudio((s) => s.set);
  const [filters, setFilters] = useState<Filters>({ layer: 'all', native: false, siteNative: false, water: 'all', sun: 'all', soil: 'all', flowering: 0 });
  const hasProject = useStudio((s) => !!s.project);
  const siteRules = useStudio((s) => s.project?.siteRules);
  const site = useMemo(() => useStudio.getState().siteContext(), [siteRules, hasProject]); // eslint-disable-line react-hooks/exhaustive-deps
  const [showFilters, setShowFilters] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [view, setView] = useState<{ kind: 'list' } | { kind: 'detail'; id: string } | { kind: 'edit'; id: string | null }>({ kind: 'list' });
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (view.kind === 'list') searchRef.current?.focus();
  }, [view.kind]);
  useEffect(() => setLimit(PAGE), [query, filters]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return species.filter((sp) => {
      // search runs on vernacular names too (spec §44): nurseries and contractors search by them
      if (q && !`${sp.commonName} ${sp.scientificName} ${Object.values(sp.localNames).join(' ')}`.toLowerCase().includes(q)) return false;
      if (filters.layer !== 'all' && sp.layer !== filters.layer) return false;
      if (filters.native && !(sp.nativityStatus === 'indigenous' || sp.nativityStatus === 'keystone')) return false;
      if (filters.siteNative && !isSiteNative(sp, site)) return false;
      if (filters.water !== 'all' && sp.waterRequirement !== filters.water) return false;
      if (filters.sun !== 'all' && sp.sunRequirement !== filters.sun) return false;
      if (filters.soil !== 'all' && !sp.soilTypes.includes(filters.soil)) return false;
      if (filters.flowering && !sp.flowering.months.includes(filters.flowering)) return false;
      return true;
    });
  }, [species, query, filters, site]);

  const activeFilters = Object.entries(filters).filter(([k, v]) => (k === 'native' || k === 'siteNative' ? v : k === 'flowering' ? v !== 0 : v !== 'all')).length;

  return (
    <motion.aside
      aria-label="Species library"
      initial={{ opacity: 0, x: 16 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 16 }}
      transition={{ duration: 0.18 }}
      className="absolute top-2 right-2 bottom-2 z-[35] flex w-[400px] flex-col overflow-hidden rounded-[var(--radius-panel)] bg-white shadow-[var(--shadow-pop)] ring-1 ring-line max-md:inset-x-0 max-md:top-auto max-md:bottom-0 max-md:h-[70vh] max-md:w-auto"
    >
      {view.kind === 'list' && (
        <>
          <div className="flex h-11 shrink-0 items-center justify-between border-b border-line pr-2 pl-4">
            <span className="text-[12.5px] font-semibold">
              Species library <span className="font-normal text-ink-3">· {species.length.toLocaleString()}</span>
            </span>
            <div className="flex items-center gap-0.5">
              {!readOnly && (
                <>
                  <IconButton label="Download library as CSV (import template)" onClick={() => download('bhoomi-species-library.csv', String.fromCharCode(0xfeff) + speciesToCsv(species), 'text/csv;charset=utf-8')}>
                    <Download size={15} />
                  </IconButton>
                  <IconButton label="Import dataset" onClick={() => useStudio.getState().openModal('import')}>
                    <Upload size={15} />
                  </IconButton>
                  <IconButton label="Add species" onClick={() => setView({ kind: 'edit', id: null })}>
                    <Plus size={16} />
                  </IconButton>
                </>
              )}
              <IconButton label="Close" onClick={() => set('panel', null)}>
                <X size={16} />
              </IconButton>
            </div>
          </div>
          <div className="shrink-0 space-y-2 border-b border-line p-3">
            <div className="relative">
              <Search size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-3" />
              <input ref={searchRef} value={query} onChange={(e) => set('speciesQuery', e.target.value)} placeholder="Search common, scientific or any local name" className={cx(inputClass, 'pl-8')} aria-label="Search species" />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'canopy', 'sub_canopy', 'shrub', 'groundcover'] as const).map((l) => (
                <Chip key={l} active={filters.layer === l} tone="neutral" onClick={() => setFilters({ ...filters, layer: l })}>
                  {l === 'all' ? 'All' : l === 'sub_canopy' ? 'Sub-canopy' : l[0].toUpperCase() + l.slice(1)}
                </Chip>
              ))}
              <Chip active={filters.native} onClick={() => setFilters({ ...filters, native: !filters.native })}>
                Native only
              </Chip>
              {site.biogeoZones.length > 0 && (
                <Chip active={filters.siteNative} onClick={() => setFilters({ ...filters, siteNative: !filters.siteNative })} title={`Native to ${site.biogeoZones.map((z) => BIOGEO_LABELS[z]).join(' / ')}`}>
                  Site-native
                </Chip>
              )}
              <button onClick={() => setShowFilters((v) => !v)} className="h-7 px-1.5 text-[12px] font-medium text-ink-3 hover:text-ink">
                {showFilters ? 'Fewer' : 'More'} filters{activeFilters > 0 && !showFilters ? ` (${activeFilters})` : ''}
              </button>
            </div>
            {showFilters && (
              <div className="grid grid-cols-2 gap-2">
                <Select value={filters.soil} onChange={(v) => setFilters({ ...filters, soil: v })} options={[{ value: 'all', label: 'Any soil' }, ...SOIL_TYPES.filter((t) => t !== 'custom').map((t) => ({ value: t, label: SOIL_LABELS[t] }))]} />
                <Select value={filters.water} onChange={(v) => setFilters({ ...filters, water: v })} options={[{ value: 'all', label: 'Any water need' }, { value: 'xeric', label: 'Xeric' }, { value: 'moderate', label: 'Moderate' }, { value: 'high', label: 'High' }, { value: 'wetland_aquatic', label: 'Wetland / aquatic' }]} />
                <Select value={filters.sun} onChange={(v) => setFilters({ ...filters, sun: v })} options={[{ value: 'all', label: 'Any sun' }, { value: 'full_sun', label: 'Full sun' }, { value: 'partial_shade', label: 'Partial shade' }, { value: 'full_shade', label: 'Full shade' }]} />
                <Select value={String(filters.flowering)} onChange={(v) => setFilters({ ...filters, flowering: Number(v) })} options={[{ value: '0', label: 'Flowering any time' }, ...MONTHS_SHORT.map((m, i) => ({ value: String(i + 1), label: `Flowers in ${m}` }))]} />
              </div>
            )}
          </div>
          <ul
            className="scroll-thin min-h-0 flex-1 overflow-y-auto p-1.5"
            onScroll={(e) => {
              const el = e.currentTarget;
              if (el.scrollTop + el.clientHeight > el.scrollHeight - 200 && limit < results.length) setLimit((l) => l + PAGE);
            }}
          >
            {results.slice(0, limit).map((sp) => (
              <li key={sp.id}>
                <button onClick={() => setView({ kind: 'detail', id: sp.id })} className="flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left hover:bg-paper">
                  <Swatch sp={sp} size={26} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-[12.5px] font-medium">{sp.commonName}</span>
                      {sp.localNames.gujarati && <span className="truncate text-[11px] text-ink-3">{sp.localNames.gujarati}</span>}
                    </span>
                    <span className="block truncate text-[11.5px] text-ink-3 italic">{sp.scientificName}</span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-0.5">
                    <NativityBadge n={sp.nativityStatus} />
                    <span className="text-[10.5px] text-ink-3">
                      {sp.matureHeightM} m · {sp.flowering.occurs ? monthsLabel(sp.flowering.months) : 'foliage'}
                    </span>
                  </span>
                </button>
              </li>
            ))}
            {!results.length && (
              <li className="p-6 text-center text-[12.5px] text-ink-3">
                {species.length ? 'No species match these filters.' : 'The library is empty — import your dataset or restore the sample species in Settings.'}
              </li>
            )}
          </ul>
        </>
      )}
      {view.kind === 'detail' && <Detail id={view.id} onBack={() => setView({ kind: 'list' })} onEdit={() => setView({ kind: 'edit', id: view.id })} />}
      {view.kind === 'edit' && <Editor id={view.id} onDone={(id) => setView(id ? { kind: 'detail', id } : { kind: 'list' })} />}
    </motion.aside>
  );
}

function Detail({ id, onBack, onEdit }: { id: string; onBack(): void; onEdit(): void }) {
  const sp = useStudio((s) => s.speciesById.get(id));
  const readOnly = useStudio((s) => s.readOnly);
  const plantBrush = useStudio((s) => s.plantBrush);
  if (!sp) return null;
  return (
    <>
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-line px-2">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft size={14} /> Library
        </Button>
        {!readOnly && (
          <IconButton label="Edit species" onClick={onEdit}>
            <Pencil size={14} />
          </IconButton>
        )}
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mb-3 flex items-center gap-3">
          <Swatch sp={sp} size={40} />
          <div className="min-w-0">
            <h3 className="text-[16px] font-semibold tracking-[-0.01em]">{sp.commonName}</h3>
            <div className="text-[12.5px] text-ink-3 italic">{sp.scientificName}</div>
          </div>
        </div>
        {!readOnly && (
          <Button
            variant={plantBrush === sp.id ? 'primary' : 'secondary'}
            size="sm"
            className="mb-3"
            onClick={() => {
              const s = useStudio.getState();
              s.set('plantBrush', sp.id);
              if (s.tool !== 'plant' || s.plantVariant === 'auto' || s.plantVariant === 'remove') s.setTool('plant', 'manual');
              s.set('prompt', { text: s.plantVariant === 'swap' ? `Click plants to swap them to ${sp.commonName}` : `Click inside a zone to place ${sp.commonName}` });
            }}
          >
            <Crosshair size={13} /> {plantBrush === sp.id ? 'Placing this species' : 'Use for planting'}
          </Button>
        )}
        <div className="mb-2">
          <RiskBadges sp={sp} site={useStudio.getState().siteContext()} />
        </div>
        <SpeciesSheet sp={sp} />
      </div>
    </>
  );
}

function Editor({ id, onDone }: { id: string | null; onDone(id: string | null): void }) {
  const existing = useStudio((s) => (id ? s.speciesById.get(id) : undefined));
  const [d, setD] = useState<SpeciesRecord>(
    () =>
      existing ??
      ({
        id: '', commonName: '', scientificName: '', localNames: {}, category: 'tree', layer: 'canopy', nativityStatus: 'indigenous', matureHeightM: 10, matureSpreadM: 8, growthRate: 'moderate',
        soilTypes: ['alluvial', 'loamy'], soilDrainagePref: 'any', soilPhRange: [6, 8], waterRequirement: 'moderate', sunRequirement: 'full_sun', slopeTolerance: 'gentle', tempRangeC: [5, 45],
        rainfallRangeMm: [400, 1500], flowering: { occurs: false, season: '', color: '', months: [] }, fruiting: { occurs: false, season: '', wildlifeValue: '', months: [] }, deciduousMonths: [],
        foliageColorHex: '#4f7d3f', specialUses: [], toxicityFlag: false, notes: '',
      } as SpeciesRecord),
  );
  const [saving, setSaving] = useState(false);
  const toast = useStudio((s) => s.toast);
  // editing a field confirms it: it is no longer "inferred"
  const up = (patch: Partial<SpeciesRecord>) => setD((x) => ({ ...x, ...patch, inferred: x.inferred?.filter((k) => !(k in patch)) }));
  const save = async () => {
    if (!d.scientificName.trim()) return toast('Scientific name is required.', 'warn');
    setSaving(true);
    try {
      const rec = id ? await api.updateSpecies(d) : await api.createSpecies(d);
      await useStudio.getState().refreshSpecies();
      toast(`${rec.commonName} saved`, 'success');
      onDone(rec.id);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };
  const remove = async () => {
    if (!id || !confirm(`Delete ${d.commonName} from the library?`)) return;
    await api.deleteSpecies(id);
    await useStudio.getState().refreshSpecies();
    onDone(null);
  };
  const num = (v: string) => (v === '' ? 0 : Number(v));
  return (
    <>
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-line px-2">
        <Button variant="ghost" size="sm" onClick={() => onDone(id)}>
          <ArrowLeft size={14} /> Cancel
        </Button>
        <span className="text-[12.5px] font-semibold">{id ? 'Edit species' : 'New species'}</span>
        <Button variant="primary" size="sm" disabled={saving} onClick={save}>
          Save
        </Button>
      </div>
      <div className="scroll-thin min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        <div className="grid grid-cols-2 gap-2.5">
          <Field label="Common name">
            <input className={inputClass} value={d.commonName} onChange={(e) => up({ commonName: e.target.value })} />
          </Field>
          <Field label="Scientific name">
            <input className={cx(inputClass, 'italic')} value={d.scientificName} onChange={(e) => up({ scientificName: e.target.value })} />
          </Field>
          <Field label="Gujarati name">
            <input className={inputClass} value={d.localNames.gujarati ?? ''} onChange={(e) => up({ localNames: { ...d.localNames, gujarati: e.target.value } })} />
          </Field>
          <Field label="Hindi name">
            <input className={inputClass} value={d.localNames.hindi ?? ''} onChange={(e) => up({ localNames: { ...d.localNames, hindi: e.target.value } })} />
          </Field>
          <Field label="Category">
            <Select<Category> value={d.category} onChange={(v) => up({ category: v })} options={['tree', 'shrub', 'groundcover', 'climber', 'palm', 'grass', 'aquatic'].map((v) => ({ value: v as Category, label: v }))} />
          </Field>
          <Field label="Layer">
            <Select<Layer> value={d.layer} onChange={(v) => up({ layer: v })} options={[{ value: 'canopy', label: 'Canopy' }, { value: 'sub_canopy', label: 'Sub-canopy' }, { value: 'shrub', label: 'Shrub' }, { value: 'groundcover', label: 'Groundcover' }]} />
          </Field>
          <Field label="Nativity">
            <Select<Nativity> value={d.nativityStatus} onChange={(v) => up({ nativityStatus: v })} options={[{ value: 'indigenous', label: 'Indigenous' }, { value: 'keystone', label: 'Keystone' }, { value: 'naturalized', label: 'Naturalized' }, { value: 'exotic_ornamental', label: 'Exotic ornamental' }]} />
          </Field>
          <Field label="Growth">
            <Select value={d.growthRate} onChange={(v) => up({ growthRate: v })} options={[{ value: 'slow', label: 'Slow' }, { value: 'moderate', label: 'Moderate' }, { value: 'fast', label: 'Fast' }]} />
          </Field>
          <Field label="Mature height (m)">
            <input type="number" className={inputClass} value={d.matureHeightM} onChange={(e) => up({ matureHeightM: num(e.target.value) })} />
          </Field>
          <Field label="Mature spread (m)">
            <input type="number" className={inputClass} value={d.matureSpreadM} onChange={(e) => up({ matureSpreadM: num(e.target.value) })} />
          </Field>
          <Field label="Water">
            <Select<WaterRequirement> value={d.waterRequirement} onChange={(v) => up({ waterRequirement: v })} options={[{ value: 'xeric', label: 'Xeric' }, { value: 'moderate', label: 'Moderate' }, { value: 'high', label: 'High' }, { value: 'wetland_aquatic', label: 'Wetland / aquatic' }]} />
          </Field>
          <Field label="Sun">
            <Select<SunRequirement> value={d.sunRequirement} onChange={(v) => up({ sunRequirement: v })} options={[{ value: 'full_sun', label: 'Full sun' }, { value: 'partial_shade', label: 'Partial shade' }, { value: 'full_shade', label: 'Full shade' }]} />
          </Field>
          <Field label="Slope tolerance">
            <Select value={d.slopeTolerance} onChange={(v) => up({ slopeTolerance: v })} options={[{ value: 'flat', label: 'Flat' }, { value: 'gentle', label: 'Gentle' }, { value: 'steep', label: 'Steep' }, { value: 'erosion_control_suited', label: 'Erosion-control suited' }]} />
          </Field>
          <Field label="Drainage preference">
            <Select value={d.soilDrainagePref} onChange={(v) => up({ soilDrainagePref: v })} options={[{ value: 'any', label: 'Any' }, { value: 'well_drained', label: 'Well drained' }, { value: 'moderately_drained', label: 'Moderate' }, { value: 'poorly_drained', label: 'Poorly drained' }]} />
          </Field>
          <Field label="Temp range (°C)">
            <div className="flex gap-1">
              <input type="number" className={inputClass} value={d.tempRangeC[0]} onChange={(e) => up({ tempRangeC: [num(e.target.value), d.tempRangeC[1]] })} />
              <input type="number" className={inputClass} value={d.tempRangeC[1]} onChange={(e) => up({ tempRangeC: [d.tempRangeC[0], num(e.target.value)] })} />
            </div>
          </Field>
          <Field label="Rainfall (mm)">
            <div className="flex gap-1">
              <input type="number" className={inputClass} value={d.rainfallRangeMm[0]} onChange={(e) => up({ rainfallRangeMm: [num(e.target.value), d.rainfallRangeMm[1]] })} />
              <input type="number" className={inputClass} value={d.rainfallRangeMm[1]} onChange={(e) => up({ rainfallRangeMm: [d.rainfallRangeMm[0], num(e.target.value)] })} />
            </div>
          </Field>
          <Field label="Flowering season" hint={d.flowering.months.length ? monthsLabel(d.flowering.months) : 'e.g. Mar–May'}>
            <input className={inputClass} value={d.flowering.season} onChange={(e) => up({ flowering: { ...d.flowering, season: e.target.value, months: parseMonths(e.target.value), occurs: !!e.target.value } })} />
          </Field>
          <Field label="Flower colour">
            <input className={inputClass} value={d.flowering.color} onChange={(e) => up({ flowering: { ...d.flowering, color: e.target.value, colorHex: colorToHex(e.target.value) ?? d.flowering.colorHex } })} />
          </Field>
          <Field label="Fruiting season" hint={d.fruiting.months.length ? monthsLabel(d.fruiting.months) : undefined}>
            <input className={inputClass} value={d.fruiting.season} onChange={(e) => up({ fruiting: { ...d.fruiting, season: e.target.value, months: parseMonths(e.target.value), occurs: !!e.target.value } })} />
          </Field>
          <Field label="Leafless months" hint="blank = evergreen">
            <input className={inputClass} defaultValue={d.deciduousMonths.length ? monthsLabel(d.deciduousMonths) : ''} onBlur={(e) => up({ deciduousMonths: parseMonths(e.target.value) })} />
          </Field>
          <Field label="pH range">
            <div className="flex gap-1">
              <input type="number" step={0.1} className={inputClass} value={d.soilPhRange[0]} onChange={(e) => up({ soilPhRange: [num(e.target.value), d.soilPhRange[1]] })} />
              <input type="number" step={0.1} className={inputClass} value={d.soilPhRange[1]} onChange={(e) => up({ soilPhRange: [d.soilPhRange[0], num(e.target.value)] })} />
            </div>
          </Field>
          <Field label="Foliage colour">
            <input type="color" className="h-8 w-full cursor-pointer rounded-[9px] ring-1 ring-line-strong" value={d.foliageColorHex} onChange={(e) => up({ foliageColorHex: e.target.value })} />
          </Field>
          <Field label="Nursery spec (BOQ)">
            <input className={inputClass} value={d.plantingSize ?? ''} onChange={(e) => up({ plantingSize: e.target.value })} />
          </Field>
          <Field label="Spacing (m)">
            <input type="number" step={0.05} className={inputClass} value={d.spacingM ?? ''} onChange={(e) => up({ spacingM: e.target.value === '' ? undefined : Number(e.target.value) })} />
          </Field>
        </div>
        <Field label="Soil types">
          <div className="flex flex-wrap gap-1">
            {SOIL_TYPES.filter((t) => t !== 'custom').map((t) => (
              <Chip key={t} active={d.soilTypes.includes(t)} onClick={() => up({ soilTypes: d.soilTypes.includes(t) ? d.soilTypes.filter((x) => x !== t) : [...d.soilTypes, t] })}>
                {SOIL_LABELS[t]}
              </Chip>
            ))}
          </div>
        </Field>
        <Field label="Special uses">
          <div className="flex flex-wrap gap-1">
            {SPECIAL_USES.map((u: SpecialUse) => (
              <Chip key={u} active={d.specialUses.includes(u)} onClick={() => up({ specialUses: d.specialUses.includes(u) ? d.specialUses.filter((x) => x !== u) : [...d.specialUses, u] })}>
                {u.replace(/_/g, ' ')}
              </Chip>
            ))}
          </div>
        </Field>
        <label className="flex items-center gap-2 text-[12.5px]">
          <input type="checkbox" checked={d.toxicityFlag} onChange={(e) => up({ toxicityFlag: e.target.checked })} /> Toxic parts (flag for edible / play areas)
        </label>
        <div className="pt-1 text-[10.5px] font-semibold tracking-[0.05em] text-ink-3 uppercase">Site, people & procurement</div>
        <Field label="Native zones" hint="biogeographic zones where it is native">
          <div className="flex flex-wrap gap-1">
            {BIOGEO_ZONES.map((z) => (
              <Chip key={z} active={!!d.nativeZones?.includes(z)} onClick={() => up({ nativeZones: d.nativeZones?.includes(z) ? d.nativeZones.filter((x) => x !== z) : [...(d.nativeZones ?? []), z] })}>
                {BIOGEO_LABELS[z]}
              </Chip>
            ))}
          </div>
        </Field>
        <div className="grid grid-cols-2 gap-2.5">
          <Field label="Altitude (m AMSL)">
            <div className="flex gap-1">
              <input type="number" className={inputClass} placeholder="0" value={d.altitudeRangeM?.[0] ?? ''} onChange={(e) => up({ altitudeRangeM: [num(e.target.value), d.altitudeRangeM?.[1] ?? 9999] })} />
              <input type="number" className={inputClass} placeholder="9999" value={d.altitudeRangeM?.[1] ?? ''} onChange={(e) => up({ altitudeRangeM: [d.altitudeRangeM?.[0] ?? 0, e.target.value === '' ? 9999 : num(e.target.value)] })} />
            </div>
          </Field>
          <Field label="Min setback (m)" hint={`default ${Math.round(d.matureSpreadM * 5) / 10} m`}>
            <input type="number" step={0.5} className={inputClass} value={d.minSetbackM ?? ''} onChange={(e) => up({ minSetbackM: e.target.value === '' ? undefined : Number(e.target.value) })} />
          </Field>
          <Field label="Root aggression (1–5)">
            <Select value={String(d.rootAggression ?? 2)} onChange={(v) => up({ rootAggression: Number(v) })} options={['1', '2', '3', '4', '5'].map((v) => ({ value: v, label: v }))} />
          </Field>
          <Field label="Allergenic (0–3)">
            <Select value={String(d.allergenic ?? 0)} onChange={(v) => up({ allergenic: Number(v) })} options={[{ value: '0', label: '0 · none' }, { value: '1', label: '1 · minor' }, { value: '2', label: '2 · local allergen' }, { value: '3', label: '3 · major aeroallergen' }]} />
          </Field>
          <Field label="Availability">
            <Select<Availability> value={d.availability ?? 'regional'} onChange={(v) => up({ availability: v })} options={[{ value: 'common', label: 'Common' }, { value: 'regional', label: 'Regional' }, { value: 'rare', label: 'Rare' }, { value: 'seed_only', label: 'Seed only' }]} />
          </Field>
          <Field label="Hazard class">
            <Select<HazardClass> value={d.hazardClass ?? 'none'} onChange={(v) => up({ hazardClass: v, toxicityFlag: d.toxicityFlag || v !== 'none' })} options={(Object.keys(HAZARD_LABELS) as HazardClass[]).map((v) => ({ value: v, label: HAZARD_LABELS[v] }))} />
          </Field>
          <Field label="Propagation">
            <Select<Propagation> value={d.propagation ?? 'seedling_container'} onChange={(v) => up({ propagation: v })} options={(Object.keys(PROPAGATION_LABELS) as Propagation[]).map((v) => ({ value: v, label: PROPAGATION_LABELS[v] }))} />
          </Field>
          <Field label="Allelopathic radius (m)">
            <input type="number" step={0.5} className={inputClass} value={d.allelopathicRadiusM ?? ''} placeholder="0" onChange={(e) => up({ allelopathicRadiusM: e.target.value === '' ? undefined : Number(e.target.value) })} />
          </Field>
          <Field label="Years to flowering" hint="monocarpic species only">
            <input type="number" className={inputClass} value={d.yearsToFlowering ?? ''} onChange={(e) => up({ yearsToFlowering: e.target.value === '' ? undefined : Number(e.target.value) })} />
          </Field>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[12.5px]">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={!!d.thorny} onChange={(e) => up({ thorny: e.target.checked })} /> Thorny
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={!!d.monocarpic} onChange={(e) => up({ monocarpic: e.target.checked })} /> Monocarpic
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={!!d.requiresHost} onChange={(e) => up({ requiresHost: e.target.checked, hostLayer: e.target.checked ? d.hostLayer ?? 'any_woody' : undefined })} /> Needs a host plant
          </label>
        </div>
        {d.inferred?.length ? <p className="text-[11px] text-ink-3">Inferred, not yet confirmed: {d.inferred.join(', ')}. Saving keeps them marked until you change them.</p> : null}
        <Field label="Notes">
          <textarea className={cx(inputClass, 'h-20 py-2')} value={d.notes} onChange={(e) => up({ notes: e.target.value })} />
        </Field>
        {id && (
          <Button variant="danger" size="sm" onClick={remove}>
            <Trash2 size={13} /> Delete from library
          </Button>
        )}
      </div>
    </>
  );
}
