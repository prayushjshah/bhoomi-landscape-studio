import { AlertTriangle, Download, Info } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Bar, BarChart, Cell, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { isNative } from '../../../shared/matching';
import { computeBoq, procurementWarnings } from '../../../shared/placement';
import { siteContextOf, siteRulesOf } from '../../../shared/rules';
import { BIOGEO_LABELS, LAYER_LABELS } from '../../../shared/types';
import { download, fmtArea, fmtElev, fmtLength, fmtRain, fmtTemp, MONTHS_SHORT, slugify } from '../../lib/format';
import { ASPECT_COLORS, SLOPE_CLASSES } from '../../lib/texture';
import { useStudio, type SiteTab } from '../../store/studio';
import { Badge, Button, cx, Section, Segmented, Stat } from '../ui/primitives';
import { ProcurementWarning, SiteRulesPanel } from './RulesBits';

export function SiteReport() {
  const tab = useStudio((s) => s.siteTab);
  const setTab = (t: SiteTab) => useStudio.getState().set('siteTab', t);
  return (
    <>
      <div className="sticky top-0 z-10 border-b border-line bg-white/95 px-4 py-2.5 backdrop-blur">
        <Segmented<SiteTab>
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'terrain', label: 'Terrain' },
            { value: 'climate', label: 'Climate' },
            { value: 'rules', label: 'Rules' },
            { value: 'boq', label: 'Quantities' },
          ]}
        />
      </div>
      {tab === 'terrain' && <TerrainTab />}
      {tab === 'climate' && <ClimateTab />}
      {tab === 'rules' && <SiteRulesPanel />}
      {tab === 'boq' && <BoqTab />}
    </>
  );
}

export function Disclaimer() {
  return (
    <div className="flex gap-2 rounded-[10px] bg-paper p-2.5 text-[11px] leading-relaxed text-ink-3">
      <Info size={13} className="mt-0.5 shrink-0" />
      Design-intelligence aid only — not a certified hydrological, geotechnical or structural survey. Verify levels, drainage and soils on site before construction.
    </div>
  );
}

function TerrainTab() {
  const ta = useStudio((s) => s.project?.terrainAnalysis);
  const site = useStudio((s) => s.project?.siteData);
  const project = useStudio((s) => s.project);
  const units = useStudio((s) => s.settings.units);
  const set = useStudio((s) => s.set);
  const summary = useStudio((s) => s.analysisSummary) ?? ta;
  if (!summary || !site) return <div className="p-4 text-ink-3">Analysing terrain…</div>;
  const slopeData = SLOPE_CLASSES.map((c, i) => ({ name: c.label, value: Object.values(summary.slopeStats.classesPct)[i] ?? 0, color: c.color }));
  const aspectData = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'].map((k, i) => ({ name: k, value: summary.aspectPct[k] ?? 0, color: ASPECT_COLORS[i] }));
  return (
    <>
      <Section title="Site read">
        <ul className="space-y-2 text-[12.5px] leading-relaxed text-ink">
          {summary.narrative.map((n, i) => (
            <li key={i} className="flex gap-2">
              <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-accent" />
              {n}
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Elevation">
        <div className="grid grid-cols-3 gap-2">
          <Stat label="Lowest" value={fmtElev(summary.elevationStats.min, units)} />
          <Stat label="Highest" value={fmtElev(summary.elevationStats.max, units)} />
          <Stat label="Relief" value={fmtElev(summary.elevationStats.relief, units)} />
        </div>
        {project && (
          <p className="mt-2 text-[11.5px] text-ink-3">
            Biogeographic zone · <span className="text-ink">{siteRulesOf(project).biogeoZones.map((z) => BIOGEO_LABELS[z]).join(' + ') || 'unknown'}</span>
            <button className="ml-1.5 font-medium text-accent hover:underline" onClick={() => set('siteTab', 'rules')}>
              Rules
            </button>
          </p>
        )}
      </Section>
      <Section title="Slope" action={<LayerLink onClick={() => set('baseLayer', 'slope')} />}>
        <div className="mb-2 grid grid-cols-3 gap-2">
          <Stat label="Mean" value={`${summary.slopeStats.meanDeg}°`} />
          <Stat label="90th pct" value={`${summary.slopeStats.p90Deg}°`} />
          <Stat label="Steep >15°" value={`${summary.steepAreaPct}%`} />
        </div>
        <div className="h-24">
          <ResponsiveContainer>
            <BarChart data={slopeData} margin={{ top: 4, right: 0, left: -28, bottom: 0 }}>
              <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#8a908a' }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 10, fill: '#8a908a' }} axisLine={false} tickLine={false} unit="%" />
              <Tooltip formatter={(v) => `${v}%`} cursor={{ fill: 'rgba(0,0,0,0.04)' }} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
              <Bar dataKey="value" radius={[3, 3, 0, 0]}>
                {slopeData.map((d) => (
                  <Cell key={d.name} fill={d.color} stroke="rgba(0,0,0,0.15)" />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Section>
      <Section title="Aspect" action={<LayerLink onClick={() => set('baseLayer', 'aspect')} />}>
        <div className="flex h-5 overflow-hidden rounded-md">
          {aspectData.map((d) => (
            <div key={d.name} title={`${d.name} ${d.value}%`} style={{ width: `${d.value}%`, background: d.color }} />
          ))}
          <div title={`Flat ${summary.aspectPct.Flat}%`} style={{ width: `${summary.aspectPct.Flat}%` }} className="bg-black/10" />
        </div>
        <div className="mt-1.5 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10.5px] text-ink-3">
          {aspectData.map((d) => (
            <span key={d.name}>
              <i className="mr-1 inline-block h-2 w-2 rounded-sm align-middle" style={{ background: d.color }} />
              {d.name} {d.value}%
            </span>
          ))}
        </div>
      </Section>
      <Section title="Hydrology" action={<LayerLink onClick={() => set('baseLayer', 'wetness')} />}>
        <div className="mb-2 grid grid-cols-2 gap-2">
          <Stat label="Drainage paths" value={summary.drainageLines.length} />
          <Stat label="Erosion-prone" value={`${summary.erosionRiskPct}%`} sub="bare ground" />
        </div>
        <ul className="space-y-1">
          {summary.lowPoints
            .map((lp, i) => ({ lp, i }))
            .filter(({ lp }) => lp.kind !== 'minimum')
            .map(({ lp, i }) => (
              <li key={i}>
                <button onClick={() => useStudio.getState().select({ kind: 'lowpoint', index: i })} className="flex w-full items-center justify-between rounded-[8px] px-2 py-1.5 text-left text-[12px] hover:bg-paper">
                  <span>
                    {lp.kind === 'outlet' ? 'Runoff outlet' : 'Natural low point'} · {fmtElev(lp.elevation, units)}
                  </span>
                  <span className="text-ink-3">
                    {lp.depthM > 0 && `${fmtLength(lp.depthM, units)} deep · `}
                    {fmtArea(lp.catchmentM2, units)}
                  </span>
                </button>
              </li>
            ))}
        </ul>
      </Section>
      <Section title="Data">
        <div className="space-y-1 text-[11.5px] text-ink-2">
          <div>{site.sourceDetail}</div>
          <div>
            Analysis grid {site.demGridResolution}×{site.demGridResolution} · cell {summary.cellSizeM[0]} m · source resolution ~{Math.round(site.nativeResolutionM)} m
          </div>
        </div>
        <div className="mt-3">
          <Disclaimer />
        </div>
      </Section>
    </>
  );
}

function LayerLink({ onClick }: { onClick(): void }) {
  return (
    <button onClick={onClick} className="text-[11px] font-medium text-accent normal-case hover:underline">
      Show layer
    </button>
  );
}

function ClimateTab() {
  const climate = useStudio((s) => s.project?.terrainAnalysis?.climateProfile);
  const units = useStudio((s) => s.settings.units);
  const loading = useStudio((s) => s.tasks.some((t) => t.label.includes('climate')));
  if (!climate)
    return (
      <Section title="Climate">
        <p className="mb-3 text-[12px] text-ink-3">{loading ? 'Reading ten years of regional climate…' : 'Climate profile not loaded yet.'}</p>
        {!loading && (
          <Button size="sm" onClick={() => void useStudio.getState().loadClimate(true)}>
            Load climate
          </Button>
        )}
      </Section>
    );
  const data = MONTHS_SHORT.map((m, i) => ({ m: m[0], name: m, rain: climate.monthlyRainfallMm[i], temp: climate.monthlyMeanTempC[i] }));
  return (
    <>
      <Section title="Regional climate">
        <div className="mb-3 grid grid-cols-3 gap-2">
          <Stat label="Rainfall" value={fmtRain(climate.annualRainfallMm, units)} sub="per year" />
          <Stat label="Extremes" value={`${fmtTemp(climate.tempRangeC[0], units)}–${fmtTemp(climate.tempRangeC[1], units)}`} />
          <Stat label="Köppen" value={climate.koppen ?? '—'} sub={`mean ${fmtTemp(climate.meanAnnualTempC, units)}`} />
        </div>
        <div className="h-36">
          <ResponsiveContainer>
            <ComposedChart data={data} margin={{ top: 6, right: -18, left: -24, bottom: 0 }}>
              <XAxis dataKey="m" tick={{ fontSize: 10, fill: '#8a908a' }} axisLine={false} tickLine={false} />
              <YAxis yAxisId="r" tick={{ fontSize: 10, fill: '#8a908a' }} axisLine={false} tickLine={false} />
              <YAxis yAxisId="t" orientation="right" tick={{ fontSize: 10, fill: '#c07a3a' }} axisLine={false} tickLine={false} domain={['dataMin - 3', 'dataMax + 3']} />
              <Tooltip labelFormatter={(_, p) => p?.[0]?.payload?.name} formatter={(v, k) => (k === 'rain' ? `${v} mm` : `${v} °C`)} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
              <Bar yAxisId="r" dataKey="rain" fill="#7fb3d5" radius={[3, 3, 0, 0]} />
              <Line yAxisId="t" dataKey="temp" stroke="#c07a3a" strokeWidth={2} dot={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <p className="mt-2 text-[12px] leading-relaxed text-ink-2">{climate.rainfallPatternSummary}</p>
        {climate.agroClimaticZone && (
          <p className="mt-2 text-[12px] text-ink">
            <span className="text-ink-3">Agro-climatic zone · </span>
            {climate.agroClimaticZone}
          </p>
        )}
        <p className="mt-2 text-[11px] text-ink-3">{climate.source}</p>
      </Section>
    </>
  );
}

function BoqTab() {
  const project = useStudio((s) => s.project);
  const speciesById = useStudio((s) => s.speciesById);
  const readOnly = useStudio((s) => s.readOnly);
  const patch = useStudio((s) => s.patchProject);
  const rows = useMemo(() => {
    if (!project) return [];
    return computeBoq(project.plantPlacements, project.massPlantings, speciesById, new Map(project.zones.map((z) => [z.id, z.name])), project.boqRates, siteRulesOf(project).boqLanguage);
  }, [project, speciesById]);
  const warnings = useMemo(() => procurementWarnings(rows, speciesById), [rows, speciesById]);
  if (!project) return null;
  const total = rows.reduce((a, r) => a + r.amount, 0);
  const trees = rows.filter((r) => r.layer === 'canopy' || r.layer === 'sub_canopy').reduce((a, r) => a + r.quantity, 0);
  const shrubs = rows.filter((r) => r.layer === 'shrub').reduce((a, r) => a + r.quantity, 0);
  const gcArea = project.massPlantings.filter((m) => m.layer === 'groundcover').reduce((a, m) => a + m.areaM2, 0);
  const species = new Set(rows.map((r) => r.speciesId));
  const native = [...species].filter((id) => isNative(speciesById.get(id))).length;
  const site = siteContextOf(siteRulesOf(project));
  const local = site.biogeoZones.length ? [...species].filter((id) => (speciesById.get(id)?.nativeZones ?? []).some((z) => site.biogeoZones.includes(z)) && isNative(speciesById.get(id))).length : null;
  if (!rows.length)
    return (
      <Section title="Bill of quantities">
        <p className="text-[12px] text-ink-3">No planting yet. Select a zone and generate its palette to build the schedule.</p>
      </Section>
    );
  return (
    <>
      <Section title="Summary">
        <div className="grid grid-cols-2 gap-2">
          <Stat label="Trees" value={trees.toLocaleString()} />
          <Stat label="Shrubs" value={shrubs.toLocaleString()} />
          <Stat label="Groundcover" value={fmtArea(gcArea, 'metric')} />
          <Stat label="Indigenous species" value={`${species.size ? Math.round((native / species.size) * 100) : 0}%`} sub={`${native} of ${species.size}`} />
          {local != null && <Stat label="Native to this landscape" value={`${species.size ? Math.round((local / species.size) * 100) : 0}%`} sub={site.biogeoZones.map((z) => BIOGEO_LABELS[z]).join(' + ')} />}
        </div>
        <ProcurementWarning items={warnings} />
        {species.size && native / species.size < 0.6 && (
          <div className="mt-2 flex gap-1.5 text-[11.5px] text-warn">
            <AlertTriangle size={13} className="mt-0.5" /> Below the 60% indigenous target.
          </div>
        )}
      </Section>
      <Section
        title="Schedule"
        action={
          <Button size="sm" variant="ghost" onClick={() => useStudio.getState().openModal('export', 'boq')}>
            <Download size={12} /> Export
          </Button>
        }
      >
        <div className="-mx-4 overflow-x-auto">
          <table className="w-full min-w-[420px] text-[11.5px] tabular">
            <thead>
              <tr className="border-b border-line text-left text-[10.5px] tracking-[0.03em] text-ink-3 uppercase">
                <th className="py-1.5 pl-4 font-semibold">Species</th>
                <th className="py-1.5 font-semibold">Size</th>
                <th className="py-1.5 text-right font-semibold">Qty</th>
                <th className="py-1.5 pr-4 text-right font-semibold">Rate ₹</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.speciesId}-${r.unit}-${r.areaM2 ?? 0}`} className="border-b border-line/60 align-top">
                  <td className="py-1.5 pl-4">
                    <div className="font-medium text-ink">{r.commonName}</div>
                    <div className="text-ink-3 italic">{r.scientificName}</div>
                    <div className="text-[10.5px] text-ink-3">
                      {LAYER_LABELS[r.layer]} · {r.zones.join(', ')}
                    </div>
                    {r.notes.length > 0 && <div className="mt-0.5 text-[10.5px] leading-snug text-ink-2">{r.notes.join(' · ')}</div>}
                  </td>
                  <td className="py-1.5 pr-2 text-ink-2">
                    {r.size || '—'}
                    {r.lengthM != null ? <div className="text-[10.5px] text-ink-3">{Math.round(r.lengthM)} m contour hedgerow @ {r.spacingM} m</div> : r.areaM2 != null && <div className="text-[10.5px] text-ink-3">{Math.round(r.areaM2)} m² @ {r.spacingM} m</div>}
                  </td>
                  <td className="py-1.5 text-right font-medium">
                    {r.quantity.toLocaleString()}
                    {r.unit === 'm²' && <span className="font-normal text-ink-3"> m²</span>}
                    {r.stock && r.unit !== 'm²' && <div className="text-[10px] font-normal text-ink-3">{r.stock}</div>}
                  </td>
                  <td className="py-1.5 pr-4 text-right">
                    <input
                      type="number"
                      min={0}
                      disabled={readOnly}
                      aria-label={`Rate for ${r.commonName}`}
                      value={project.boqRates[r.speciesId] ?? ''}
                      placeholder="—"
                      onChange={(e) => patch({ boqRates: { ...project.boqRates, [r.speciesId]: Number(e.target.value) || 0 } })}
                      className="h-6 w-16 rounded-md bg-transparent px-1 text-right ring-1 ring-line outline-none focus:ring-accent/60"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {total > 0 && (
          <div className="mt-2 flex justify-between text-[12.5px] font-semibold">
            <span>Estimated planting cost</span>
            <span className={cx('tabular')}>₹ {total.toLocaleString('en-IN')}</span>
          </div>
        )}
        <div className="mt-2">
          <Badge>Quantities update live as the plan is edited</Badge>
        </div>
      </Section>
    </>
  );
}

export function boqCsv(): string {
  const s = useStudio.getState();
  const p = s.project!;
  const rows = computeBoq(p.plantPlacements, p.massPlantings, s.speciesById, new Map(p.zones.map((z) => [z.id, z.name])), p.boqRates, siteRulesOf(p).boqLanguage);
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    ['Sr', 'Botanical name', 'Common name', 'Local name', 'Layer', 'Nursery size', 'Stock', 'Spacing (m)', 'Area (m2)', 'Hedgerow (m)', 'Quantity', 'Unit', 'Rate (INR)', 'Amount (INR)', 'Zones', 'Notes'].map(esc).join(','),
    ...rows.map((r, i) => [i + 1, r.scientificName, r.commonName, r.localName, LAYER_LABELS[r.layer], r.size, r.stock ?? '', r.spacingM, r.areaM2 != null ? Math.round(r.areaM2) : '', r.lengthM != null ? Math.round(r.lengthM) : '', r.quantity, r.unit, r.rate || '', r.amount || '', r.zones.join('; '), r.notes.join('; ')].map(esc).join(',')),
  ];
  const warn = procurementWarnings(rows, s.speciesById);
  if (warn.length) lines.push('', esc(`Procurement warning: ${warn.join(', ')} are rare or seed-only. Allow a lead time of two planting seasons.`));
  return lines.join('\r\n');
}

export function downloadBoqCsv() {
  const p = useStudio.getState().project!;
  download(`${slugify(p.name)}-boq.csv`, String.fromCharCode(0xfeff) + boqCsv(), 'text/csv;charset=utf-8');
}
