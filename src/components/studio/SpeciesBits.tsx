import { AlertTriangle, Droplet, Sun } from 'lucide-react';
import { allergenicOf, altitudeRangeOf, availabilityOf, hazardOf, propagationOf, rootAggressionOf, setbackOf } from '../../../shared/rules';
import { BIOGEO_LABELS, HAZARD_LABELS, LAYER_LABELS, PROPAGATION_LABELS, SOIL_LABELS } from '../../../shared/types';
import type { Layer, Nativity, SpeciesRecord } from '../../../shared/types';
import { fmtLength, fmtRain, fmtTemp, MONTHS_SHORT, monthsLabel, NATIVITY_LABEL } from '../../lib/format';
import { useStudio } from '../../store/studio';
import { Badge, cx } from '../ui/primitives';

export function NativityBadge({ n }: { n: Nativity }) {
  return <Badge tone={n === 'keystone' || n === 'indigenous' ? 'accent' : n === 'naturalized' ? 'neutral' : 'warn'}>{NATIVITY_LABEL[n]}</Badge>;
}

export function LayerBadge({ layer }: { layer: Layer }) {
  return <Badge>{LAYER_LABELS[layer]}</Badge>;
}

export function Swatch({ sp, size = 22 }: { sp: SpeciesRecord; size?: number }) {
  const month = useStudio((s) => s.month);
  const flowering = sp.flowering.occurs && sp.flowering.months.includes(month) && sp.flowering.colorHex;
  const tree = sp.layer === 'canopy' || sp.layer === 'sub_canopy';
  return (
    <span className="relative inline-block shrink-0 rounded-full ring-1 ring-black/10" style={{ width: size, height: size, background: sp.foliageColorHex }}>
      {tree && <span className="absolute inset-[35%] rounded-full bg-black/20" />}
      {flowering && <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-white" style={{ background: sp.flowering.colorHex }} />}
    </span>
  );
}

export function MonthStrip({ flowering, fruiting, bare }: { flowering: number[]; fruiting: number[]; bare: number[] }) {
  return (
    <div className="grid grid-cols-12 gap-[2px]">
      {MONTHS_SHORT.map((m, i) => {
        const mo = i + 1;
        return (
          <div key={m} className="flex flex-col items-center gap-[2px]" title={m}>
            <span className={cx('h-1.5 w-full rounded-sm', flowering.includes(mo) ? 'bg-[#e39acb]' : 'bg-black/[0.06]')} />
            <span className={cx('h-1.5 w-full rounded-sm', fruiting.includes(mo) ? 'bg-[#e0a33c]' : 'bg-black/[0.06]')} />
            <span className={cx('h-1.5 w-full rounded-sm', bare.includes(mo) ? 'bg-[#a8998a]' : 'bg-black/[0.06]')} />
            <span className="text-[8.5px] text-ink-3">{m[0]}</span>
          </div>
        );
      })}
    </div>
  );
}

function inferredMark(sp: SpeciesRecord, key: keyof SpeciesRecord) {
  return sp.inferred?.includes(key) ? <sup title="Inferred — verify"> *</sup> : null;
}

export function SpeciesSheet({ sp }: { sp: SpeciesRecord }) {
  const units = useStudio((s) => s.settings.units);
  const row = (k: string, v: React.ReactNode) => (
    <div className="flex justify-between gap-3 py-1">
      <span className="text-ink-3">{k}</span>
      <span className="text-right text-ink">{v}</span>
    </div>
  );
  return (
    <div className="text-[12px]">
      <div className="mb-2 flex flex-wrap gap-1">
        <NativityBadge n={sp.nativityStatus} />
        <LayerBadge layer={sp.layer} />
        <Badge>{sp.category}</Badge>
        {sp.toxicityFlag && (
          <Badge tone="danger">
            <AlertTriangle size={10} className="mr-0.5" />
            Toxic
          </Badge>
        )}
      </div>
      <div className="divide-y divide-line">
        {Object.values(sp.localNames).some(Boolean) &&
          row(
            'Local names',
            Object.entries(sp.localNames)
              .filter(([, v]) => v)
              .map(([k, v]) => `${v} (${k === 'gujarati' ? 'Guj' : k === 'hindi' ? 'Hin' : k})`)
              .join(' · '),
          )}
        {row('Mature size', `${fmtLength(sp.matureHeightM, units)} h × ${fmtLength(sp.matureSpreadM, units)} spread`)}
        {row('Growth', sp.growthRate)}
        {row(
          'Water · Sun',
          <span className="inline-flex items-center gap-2">
            <span className="inline-flex items-center gap-0.5">
              <Droplet size={11} />
              {sp.waterRequirement.replace('_', ' ')}
            </span>
            <span className="inline-flex items-center gap-0.5">
              <Sun size={11} />
              {sp.sunRequirement.replace('_', ' ')}
            </span>
          </span>,
        )}
        {row('Slope', sp.slopeTolerance.replace(/_/g, ' '))}
        {row('Soils', sp.soilTypes.map((t) => SOIL_LABELS[t]).join(', '))}
        {row('pH · drainage', `${sp.soilPhRange[0]}–${sp.soilPhRange[1]} · ${sp.soilDrainagePref.replace('_', ' ')}`)}
        {row('Climate', `${fmtTemp(sp.tempRangeC[0], units)} to ${fmtTemp(sp.tempRangeC[1], units)} · ${fmtRain(sp.rainfallRangeMm[0], units)}–${fmtRain(sp.rainfallRangeMm[1], units)}`)}
        {row('Flowering', sp.flowering.occurs ? `${monthsLabel(sp.flowering.months)} · ${sp.flowering.color}` : '—')}
        {row('Fruiting', sp.fruiting.occurs ? `${monthsLabel(sp.fruiting.months)}${sp.fruiting.wildlifeValue ? ` · ${sp.fruiting.wildlifeValue}` : ''}` : '—')}
        {row('Leafless', sp.deciduousMonths.length ? monthsLabel(sp.deciduousMonths) : 'Evergreen')}
        {sp.plantingSize && row('Nursery spec', sp.plantingSize)}
        {sp.specialUses.length > 0 && row('Uses', sp.specialUses.map((u) => u.replace(/_/g, ' ')).join(', '))}
        {sp.nativeZones != null && row('Native zones', sp.nativeZones.length ? sp.nativeZones.map((z) => BIOGEO_LABELS[z]).join(', ') : 'not native to India')}
        {sp.altitudeRangeM && row('Altitude', `${altitudeRangeOf(sp)[0]}–${altitudeRangeOf(sp)[1]} m`)}
        {row('Roots · setback', `${rootAggressionOf(sp)}/5 · keep ${setbackOf(sp)} m from structures`)}
        {row('Allergen · thorny', `${['none', 'minor', 'local allergen', 'major aeroallergen'][allergenicOf(sp)] ?? allergenicOf(sp)} · ${sp.thorny ? 'yes' : 'no'}`)}
        {row('Hazard', <span className={hazardOf(sp) === 'none' ? undefined : 'text-danger'}>{HAZARD_LABELS[hazardOf(sp)]}{inferredMark(sp, 'hazardClass')}</span>)}
        {row('Availability · stock', <span>{availabilityOf(sp).replace('_', ' ')} · {PROPAGATION_LABELS[propagationOf(sp)]}{inferredMark(sp, 'propagation')}</span>)}
        {sp.requiresHost && row('Host', `root hemiparasite · host within 1.5 m (${(sp.hostLayer ?? 'any_woody').replace('_', ' ')})`)}
        {sp.monocarpic && row('Monocarpic', `flowers once${sp.yearsToFlowering ? ` at ~${sp.yearsToFlowering} yrs` : ''}, then dies`)}
        {(sp.allelopathicRadiusM ?? 0) > 0 && row('Allelopathic', <span>suppresses lower planting within {sp.allelopathicRadiusM} m{inferredMark(sp, 'allelopathicRadiusM')}</span>)}
      </div>
      {sp.inferred?.length ? <p className="mt-1.5 text-[10.5px] text-ink-3">* inferred from the notes or the integration spec’s species lists; confirm and save to make it permanent.</p> : null}
      <div className="mt-2.5">
        <MonthStrip flowering={sp.flowering.months} fruiting={sp.fruiting.months} bare={sp.deciduousMonths} />
        <div className="mt-1 flex gap-3 text-[10px] text-ink-3">
          <span className="flex items-center gap-1"><i className="h-1.5 w-2.5 rounded-sm bg-[#e39acb]" />flowers</span>
          <span className="flex items-center gap-1"><i className="h-1.5 w-2.5 rounded-sm bg-[#e0a33c]" />fruit</span>
          <span className="flex items-center gap-1"><i className="h-1.5 w-2.5 rounded-sm bg-[#a8998a]" />leafless</span>
        </div>
      </div>
      {sp.notes && <p className="mt-2.5 leading-relaxed text-ink-2">{sp.notes}</p>}
    </div>
  );
}
