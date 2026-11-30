// UI for the integration-spec rule system: project flags, biogeographic zones,
// zone use & edges, per-species risk badges and rule transparency in palettes.
import Papa from 'papaparse';
import { AlertTriangle, RefreshCw, Upload } from 'lucide-react';
import { useRef } from 'react';
import { lookupBiogeo } from '../../../shared/biogeo';
import { allergenicOf, availabilityOf, hazardOf, isSiteNative, rootAggressionOf, setbackOf, siteRulesOf, type SiteContext } from '../../../shared/rules';
import { BIOGEO_LABELS, BIOGEO_ZONES, HAZARD_LABELS } from '../../../shared/types';
import type { InterventionZone, SpeciesRecord, ZonePalette } from '../../../shared/types';
import { api } from '../../lib/api';
import { useStudio } from '../../store/studio';
import { Badge, Button, Chip, Field, Section, Select, Spinner, Toggle } from '../ui/primitives';

const LANGUAGES: { value: string; label: string }[] = [
  { value: 'gujarati', label: 'Gujarati' },
  { value: 'hindi', label: 'Hindi' },
  { value: 'mr', label: 'Marathi' },
  { value: 'ta', label: 'Tamil' },
  { value: 'ml', label: 'Malayalam' },
  { value: 'kn', label: 'Kannada' },
  { value: 'te', label: 'Telugu' },
  { value: 'bn', label: 'Bengali' },
  { value: 'as', label: 'Assamese' },
  { value: 'or', label: 'Odia' },
  { value: 'pa', label: 'Punjabi' },
  { value: 'ks', label: 'Kashmiri' },
  { value: 'ne', label: 'Nepali' },
  { value: 'kh', label: 'Khasi' },
  { value: 'mn', label: 'Manipuri' },
];

function FlagRow({ label, hint, checked, onChange, disabled }: { label: string; hint: string; checked: boolean; onChange(v: boolean): void; disabled?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5">
      <div>
        <div className="text-[12.5px] font-medium text-ink">{label}</div>
        <div className="text-[11px] leading-snug text-ink-3">{hint}</div>
      </div>
      <div className={disabled ? 'pointer-events-none opacity-50' : undefined}>
        <Toggle checked={checked} onChange={onChange} label={label} />
      </div>
    </div>
  );
}

/** Project-level rule inputs (spec Part 4 step 1 and Part 5 step 5). */
export function SiteRulesPanel() {
  const project = useStudio((s) => s.project);
  const readOnly = useStudio((s) => s.readOnly);
  if (!project) return null;
  const rules = siteRulesOf(project);
  const up = useStudio.getState().updateSiteRules;
  const [lon, lat] = project.siteData?.center ?? [project.location.lon, project.location.lat];
  const auto = lookupBiogeo(lat, lon);
  return (
    <>
      <Section title="Biogeographic zone">
        <p className="mb-2 text-[11.5px] leading-relaxed text-ink-3">
          Decides which species count as native to <i>this</i> landscape. At least 60% of each palette must be site-native, and 85% native to India.
        </p>
        <div className="mb-2 flex flex-wrap gap-1.5">
          {BIOGEO_ZONES.map((z) => (
            <Chip
              key={z}
              active={rules.biogeoZones.includes(z)}
              onClick={() => !readOnly && up({ biogeoSource: 'manual', biogeoZones: rules.biogeoZones.includes(z) ? rules.biogeoZones.filter((x) => x !== z) : [...rules.biogeoZones, z] })}
            >
              {BIOGEO_LABELS[z]}
            </Chip>
          ))}
        </div>
        <div className="flex items-center justify-between text-[11.5px] text-ink-3">
          <span>
            {rules.biogeoSource === 'auto' ? 'Looked up from the site location' : 'Set by you'} · lookup: {auto.map((z) => BIOGEO_LABELS[z]).join(' + ') || 'outside India'}
          </span>
          {rules.biogeoSource === 'manual' && !readOnly && (
            <button className="font-medium text-accent hover:underline" onClick={() => up({ biogeoSource: 'auto', biogeoZones: auto })}>
              Use lookup
            </button>
          )}
        </div>
        <p className="mt-1.5 text-[10.5px] leading-snug text-ink-4">Built-in zone outlines are approximate (tens of km); check sites near a boundary.</p>
      </Section>
      <Section title="Site flags">
        <FlagRow
          label="Sensitive occupancy"
          hint="School, hospital, eldercare or dense residential. Strong penalty for allergenic species."
          checked={rules.sensitiveOccupancy}
          disabled={readOnly}
          onChange={(v) => up({ sensitiveOccupancy: v })}
        />
        <FlagRow
          label="Conservation intent"
          hint="Restoration or CSR brief: rare and seed-only species get a bonus instead of a penalty."
          checked={rules.conservationIntent}
          disabled={readOnly}
          onChange={(v) => up({ conservationIntent: v })}
        />
        <FlagRow
          label="Restoration only (no public access)"
          hint="Forestry, mine-spoil or habitat work. Allows caustic and lethal species; new zones start without built edges."
          checked={rules.restorationOnly}
          disabled={readOnly}
          onChange={(v) => up({ restorationOnly: v })}
        />
      </Section>
      <Section title="Bill of quantities">
        <Field label="Local-name column" hint="Species without a name in this language fall back to Gujarati, then Hindi.">
          <Select value={rules.boqLanguage} onChange={(v) => !readOnly && up({ boqLanguage: v })} options={LANGUAGES} />
        </Field>
      </Section>
    </>
  );
}

/** Zone flags that switch on the thorny, setback and root-proximity rules. */
export function ZoneUseSection({ zone }: { zone: InterventionZone }) {
  const s = useStudio.getState();
  const flag = (k: 'playArea' | 'pedestrianIntensive' | 'siteBoundary' | 'hardEdges', label: string, hint: string) => (
    <FlagRow label={label} hint={hint} checked={!!zone[k]} onChange={(v) => s.updateZone(zone.id, { [k]: v })} />
  );
  return (
    <Section title="Use & edges" collapsible defaultOpen={!!(zone.playArea || zone.pedestrianIntensive || zone.siteBoundary)}>
      {flag('hardEdges', 'Built edges', 'Paving, walls or drains along the edge: trees keep their setback from it; aggressive roots are penalised.')}
      {flag('playArea', 'Play area', 'Children play here: no thorny species; stronger hazard penalties.')}
      {flag('pedestrianIntensive', 'Pedestrian-intensive', 'Narrow walks, seating, corridors under 2.5 m: no thorny species.')}
      {flag('siteBoundary', 'Site boundary', 'Thorny, stock-proof species get a bonus for screens and hedges.')}
    </Section>
  );
}

/** Compact badges for the risks and constraints that shape a species' selection and placement. */
export function RiskBadges({ sp, site }: { sp: SpeciesRecord; site?: SiteContext }) {
  const out: { t: string; tone: 'warn' | 'danger' | 'neutral' | 'accent'; title: string }[] = [];
  if (site && isSiteNative(sp, site)) out.push({ t: 'site-native', tone: 'accent', title: 'Native to this site’s biogeographic zone' });
  const hz = hazardOf(sp);
  if (hz !== 'none') out.push({ t: HAZARD_LABELS[hz].toLowerCase(), tone: hz === 'ingestion_lethal' || hz === 'caustic' ? 'danger' : 'warn', title: `Hazard class: ${HAZARD_LABELS[hz]}` });
  const al = allergenicOf(sp);
  if (al >= 2) out.push({ t: `allergen ${al}`, tone: al === 3 ? 'danger' : 'warn', title: al === 3 ? 'Major regional aeroallergen' : 'Documented local allergen' });
  if (sp.thorny) out.push({ t: 'thorny', tone: 'neutral', title: 'Excluded from play areas and busy walks' });
  const av = availabilityOf(sp);
  if (av === 'rare' || av === 'seed_only') out.push({ t: av === 'rare' ? 'rare' : 'seed only', tone: 'warn', title: 'Order two planting seasons ahead' });
  if (rootAggressionOf(sp) >= 4) out.push({ t: `roots ${rootAggressionOf(sp)}/5`, tone: 'warn', title: `Aggressive roots: keep ${setbackOf(sp)} m from structures` });
  if (sp.requiresHost) out.push({ t: 'needs host', tone: 'neutral', title: 'Root hemiparasite: planted within 1.5 m of a host' });
  if (sp.monocarpic) out.push({ t: 'flowers once', tone: 'neutral', title: `Dies after flowering${sp.yearsToFlowering ? ` (~${sp.yearsToFlowering} yrs)` : ''}` });
  if (!out.length) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {out.map((b) => (
        <Badge key={b.t} tone={b.tone} title={b.title}>
          {b.t}
        </Badge>
      ))}
    </span>
  );
}

const REASON_LABEL: Record<string, string> = {
  hazard: 'hazard',
  thorny: 'thorny',
  host: 'no host',
  setback: 'setback > zone',
  altitude: 'altitude',
  slope: 'slope',
  climate: 'climate',
  water: 'water',
  soil: 'soil',
};

export function RejectionSummary({ palette }: { palette: ZonePalette }) {
  const r = Object.entries(palette.rejectedCounts ?? {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  if (!r.length) return null;
  return (
    <p className="mb-2.5 text-[11px] leading-relaxed text-ink-3">
      Filtered out: {r.map(([k, n]) => `${n} ${REASON_LABEL[k] ?? k}`).join(' · ')}
    </p>
  );
}

/** Site-native and national-native shares of a palette. */
export function NativeShares({ palette }: { palette: ZonePalette }) {
  const bar = (label: string, pct: number, target: number) => (
    <div className="mb-2">
      <div className="mb-1 flex items-center justify-between text-[11.5px]">
        <span className={pct >= target ? 'font-medium text-accent' : 'font-medium text-warn'}>
          {pct}% {label}
        </span>
        <span className="text-ink-3">target {target}%</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-black/[0.06]">
        <div className={pct >= target ? 'h-full rounded-full bg-accent' : 'h-full rounded-full bg-warn'} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
  return (
    <>
      {palette.siteNativePct != null && bar('native to this landscape', palette.siteNativePct, 60)}
      {bar('indigenous / keystone', palette.indigenousPct, palette.siteNativePct != null ? 85 : 60)}
    </>
  );
}

/** Tree-block library status, rendering style and rebuild (Settings). */
export function TreeBlocksSettings() {
  const status = useStudio((s) => s.status?.blocks);
  const style = useStudio((s) => s.settings.plantStyle ?? 'blocks');
  const save = useStudio((s) => s.saveSettings);
  const toast = useStudio((s) => s.toast);
  return (
    <Section title="Plant rendering">
      <Field label="Style" hint="Tree blocks are generated per species by tools/tree_blocks: plan symbols and low-poly 3D models in four seasonal states.">
        <Select
          value={style}
          onChange={(v) => void save({ plantStyle: v })}
          options={[
            { value: 'blocks', label: 'Parametric tree blocks (detailed)' },
            { value: 'massing', label: 'Simple massing (fastest)' },
          ]}
        />
      </Field>
      <div className="mt-2.5 flex items-center justify-between gap-3 text-[12px]">
        <span className="text-ink-2">
          {!status ? 'Status unavailable' : status.building ? 'Building blocks…' : status.available ? `${status.count.toLocaleString()} species built${status.stale ? ' · library changed since' : ''}` : 'Not built yet'}
          {status && !status.python && <span className="block text-[11px] text-warn">Python 3.8+ not found on the server — install it or set BHOOMI_PYTHON.</span>}
          {status?.error && <span className="block text-[11px] text-danger">{status.error.slice(0, 200)}</span>}
        </span>
        <Button
          size="sm"
          disabled={!status?.python || status.building}
          onClick={async () => {
            try {
              useStudio.setState((st) => ({ status: st.status ? { ...st.status, blocks: { ...st.status.blocks!, building: true } } : st.status }));
              const b = await api.rebuildBlocks();
              await useStudio.getState().refreshStatus();
              toast(b.error ? `Tree blocks failed: ${b.error.slice(0, 120)}` : `Tree blocks rebuilt for ${b.count} species`, b.error ? 'error' : 'success');
            } catch (e) {
              toast((e as Error).message, 'error');
            }
          }}
        >
          {status?.building ? <Spinner size={12} /> : <RefreshCw size={12} />} Rebuild
        </Button>
      </div>
    </Section>
  );
}

/** Import zone-conditional overrides (spec Part 3) from CSV. */
export function ZoneOverridesImport() {
  const input = useRef<HTMLInputElement>(null);
  const count = useStudio((s) => s.zoneOverrides.length);
  const toast = useStudio((s) => s.toast);
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="text-[12.5px]">
        Zone overrides <span className="text-ink-3">· {count} records</span>
        <div className="text-[11px] text-ink-3">CSV columns: species_id, biogeo_zone, leafless_months, flowering_season, water_need</div>
      </div>
      <Button size="sm" onClick={() => input.current?.click()}>
        <Upload size={12} /> Import…
      </Button>
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          Papa.parse<Record<string, string>>(f, {
            header: true,
            skipEmptyLines: true,
            complete: async (r) => {
              const key = (row: Record<string, string>, ...names: string[]) => {
                for (const n of names) for (const k of Object.keys(row)) if (k.toLowerCase().replace(/[^a-z]/g, '') === n) return row[k];
                return undefined;
              };
              const list = r.data.map((row) => ({
                speciesId: key(row, 'speciesid', 'id'),
                biogeoZone: key(row, 'biogeozone', 'zone'),
                leaflessMonths: key(row, 'leaflessmonths', 'leafless'),
                floweringMonths: key(row, 'floweringseason', 'floweringmonths', 'flowering'),
                waterNeed: key(row, 'waterneed', 'water'),
              }));
              try {
                const res = await api.saveZoneOverrides(list as never, 'upsert');
                await useStudio.getState().refreshSpecies();
                toast(`${res.total} zone overrides stored`, 'success');
              } catch (err) {
                toast((err as Error).message, 'error');
              }
            },
          });
        }}
      />
    </div>
  );
}

export function ProcurementWarning({ items }: { items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="mt-2 flex gap-1.5 rounded-[10px] bg-warn-soft p-2.5 text-[11.5px] text-warn">
      <AlertTriangle size={13} className="mt-0.5 shrink-0" />
      <span>
        Procurement: {items.join(', ')} — rare or seed-only stock. Allow a lead time of two planting seasons.
      </span>
    </div>
  );
}
