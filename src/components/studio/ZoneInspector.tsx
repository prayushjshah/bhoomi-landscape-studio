import { AlertTriangle, ChevronDown, Lock, RefreshCw, Replace, Sparkles, Trash2, Unlock, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { checkSpecies, profileSentence, scoreSpecies } from '../../../shared/matching';
import { spacingFor } from '../../../shared/placement';
import { INTENT_LABELS, INTENTS, LAYER_LABELS, LAYERS, SOIL_LABELS, SOIL_TYPES } from '../../../shared/types';
import type { Compaction, DrainageClass, InterventionZone, Layer, ZonePalette } from '../../../shared/types';
import { fmtArea } from '../../lib/format';
import { useStudio } from '../../store/studio';
import { Badge, Button, Chip, cx, Field, inputClass, Section, Select, Spinner, Stat } from '../ui/primitives';
import { IntentIcon } from './IntentIcon';
import { NativeShares, RejectionSummary, RiskBadges, ZoneUseSection } from './RulesBits';
import { NativityBadge, SpeciesSheet, Swatch } from './SpeciesBits';

export function ZoneInspector({ zone }: { zone: InterventionZone }) {
  const s = useStudio.getState();
  const palette = useStudio((st) => st.project?.palettes[zone.id]);
  const units = useStudio((st) => st.settings.units);
  const stale = useStudio((st) => st.staleZones.includes(zone.id));
  const busy = useStudio((st) => st.tasks.some((t) => t.label.includes(zone.name)));
  const plantCount = useStudio((st) => st.project?.plantPlacements.filter((p) => p.zoneId === zone.id).length ?? 0);
  const allMasses = useStudio((st) => st.project?.massPlantings);
  const masses = useMemo(() => allMasses?.filter((m) => m.zoneId === zone.id), [allMasses, zone.id]);
  const [advanced, setAdvanced] = useState(zone.soilType === 'custom' || zone.phOverride != null);

  if (zone.kind === 'keepout') {
    return (
      <Section title="Keep-out area">
        <p className="mb-3 text-[12px] text-ink-2">Excluded from planting. Plants inside are removed and auto-placement avoids it.</p>
        <Field label="Name">
          <input className={inputClass} value={zone.name} onChange={(e) => s.updateZone(zone.id, { name: e.target.value }, { history: false })} />
        </Field>
        <Button variant="danger" size="sm" className="mt-3" onClick={() => s.deleteZone(zone.id)}>
          <Trash2 size={13} /> Delete keep-out
        </Button>
      </Section>
    );
  }

  return (
    <>
      <Section title="Zone">
        <div className="mb-3 flex items-center gap-2">
          <input type="color" aria-label="Zone colour" value={zone.color} onChange={(e) => s.updateZone(zone.id, { color: e.target.value }, { history: false })} className="h-7 w-7 shrink-0 cursor-pointer rounded-full border-0 bg-transparent p-0" />
          <input className={cx(inputClass, 'font-medium')} value={zone.name} onChange={(e) => s.updateZone(zone.id, { name: e.target.value }, { history: false })} aria-label="Zone name" />
        </div>
        <div className="mb-1.5 text-[11.5px] font-medium text-ink-2">Design intent</div>
        <div className="flex flex-wrap gap-1.5">
          {INTENTS.map((i) => (
            <Chip key={i} active={zone.intent.includes(i)} onClick={() => s.toggleIntent(zone.id, i)}>
              <IntentIcon intent={i} size={12} />
              {INTENT_LABELS[i]}
            </Chip>
          ))}
        </div>
      </Section>

      <Section title="Soil & site parameters">
        <div className="grid grid-cols-2 gap-2.5">
          <Field label="Soil type">
            <Select value={zone.soilType} onChange={(v) => s.updateZone(zone.id, { soilType: v })} options={SOIL_TYPES.map((t) => ({ value: t, label: SOIL_LABELS[t] }))} />
          </Field>
          <Field label="Drainage">
            <Select<DrainageClass>
              value={zone.drainageClass}
              onChange={(v) => s.updateZone(zone.id, { drainageClass: v })}
              options={[
                { value: 'well_drained', label: 'Well drained' },
                { value: 'moderately_drained', label: 'Moderate' },
                { value: 'poorly_drained', label: 'Poor / waterlogged' },
              ]}
            />
          </Field>
        </div>
        <button onClick={() => setAdvanced((a) => !a)} className="mt-2.5 flex items-center gap-1 text-[11.5px] font-medium text-ink-3 hover:text-ink">
          <ChevronDown size={12} className={cx('transition-transform', advanced && 'rotate-180')} /> Advanced
        </button>
        {advanced && (
          <div className="mt-2 grid grid-cols-2 gap-2.5">
            <Field label="pH override" hint={zone.soilType === 'custom' ? 'Used instead of soil type matching' : 'Optional'}>
              <input
                type="number"
                step={0.1}
                min={3}
                max={11}
                className={inputClass}
                value={zone.phOverride ?? ''}
                placeholder="—"
                onChange={(e) => s.updateZone(zone.id, { phOverride: e.target.value === '' ? null : Number(e.target.value) }, { history: false })}
              />
            </Field>
            <Field label="Compaction">
              <Select<Compaction>
                value={zone.compaction}
                onChange={(v) => s.updateZone(zone.id, { compaction: v })}
                options={[
                  { value: 'low', label: 'Low' },
                  { value: 'moderate', label: 'Moderate' },
                  { value: 'high', label: 'High (urban fill)' },
                ]}
              />
            </Field>
          </div>
        )}
      </Section>

      <ZoneUseSection zone={zone} />

      <Section
        title="AI plant palette"
        action={palette && <Badge tone={palette.engine === 'gemini' ? 'accent' : 'neutral'} title={palette.model}>{palette.engine === 'gemini' ? 'Gemini' : 'Rules engine'}</Badge>}
      >
        {!palette ? (
          <div className="rounded-[12px] bg-paper p-3.5 text-center">
            <p className="mb-3 text-[12px] leading-relaxed text-ink-2">
              {zone.intent.length ? 'Filter the library against this zone’s measured slope, drainage, sun and soil, then rank a palette and lay out the plan.' : 'Pick at least one design intent above, then generate a terrain-matched palette.'}
            </p>
            <Button variant="primary" disabled={busy} onClick={() => void s.generatePalette(zone.id)}>
              {busy ? <Spinner /> : <Sparkles size={14} />}
              {busy ? 'Generating…' : 'Generate palette & plan'}
            </Button>
          </div>
        ) : (
          <PaletteReview zone={zone} palette={palette} busy={busy} stale={stale} />
        )}
      </Section>

      {palette && (
        <Section title="Measured micro-site" collapsible defaultOpen={false}>
          <div className="mb-2 grid grid-cols-3 gap-2">
            <Stat label="Area" value={fmtArea(palette.profile.areaM2, units)} />
            <Stat label="Slope" value={`${palette.profile.meanSlopeDeg}°`} sub={`p90 ${palette.profile.p90SlopeDeg}°`} />
            <Stat label="Moisture" value={palette.profile.hydroClass} sub={`wetness ${Math.round(palette.profile.wetness * 100)}%`} />
            <Stat label="Sun" value={`${Math.round(palette.profile.sunExposure * 100)}%`} sub={palette.profile.dominantAspect} />
            <Stat label="Erosion" value={`${Math.round(palette.profile.erosionRisk * 100)}%`} />
            <Stat label="Planting" value={plantCount.toLocaleString()} sub={masses?.length ? `+ ${masses.reduce((a, m) => a + m.quantity, 0).toLocaleString()} massed` : 'symbols'} />
          </div>
          <p className="text-[11.5px] leading-relaxed text-ink-3">{profileSentence(palette.profile)}</p>
        </Section>
      )}
      <div className="px-4 pb-4">
        <Button variant="ghost" size="sm" className="text-danger" onClick={() => s.deleteZone(zone.id)}>
          <Trash2 size={13} /> Delete zone
        </Button>
      </div>
    </>
  );
}

function PaletteReview({ zone, palette, busy, stale }: { zone: InterventionZone; palette: ZonePalette; busy: boolean; stale: boolean }) {
  const s = useStudio.getState();
  const speciesById = useStudio((st) => st.resolvedById);
  const siteRules = useStudio((st) => st.project?.siteRules);
  const site = useMemo(() => useStudio.getState().siteContext(), [siteRules]); // eslint-disable-line react-hooks/exhaustive-deps
  const [openId, setOpenId] = useState<string | null>(null);
  const [swapFor, setSwapFor] = useState<string | null>(null);
  const counts = useStudio((st) => {
    const m = new Map<string, number>();
    st.project?.plantPlacements.forEach((p) => p.zoneId === zone.id && m.set(p.speciesId, (m.get(p.speciesId) ?? 0) + 1));
    st.project?.massPlantings.forEach((p) => p.zoneId === zone.id && m.set(p.speciesId, (m.get(p.speciesId) ?? 0) + p.quantity));
    return JSON.stringify([...m]);
  });
  const countMap = useMemo(() => new Map<string, number>(JSON.parse(counts)), [counts]);
  const locked = palette.entries.filter((e) => e.locked).length;

  return (
    <div>
      {palette.bestEffort && (
        <div className="mb-2.5 flex gap-2 rounded-[10px] bg-warn-soft p-2.5 text-[11.5px] text-warn">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span>Best-effort — too few species passed every filter, so {palette.relaxed.join(' → ')} constraints were relaxed. Please review.</span>
        </div>
      )}
      {stale && (
        <div className="mb-2.5 flex items-center justify-between gap-2 rounded-[10px] bg-accent-soft p-2 pl-2.5 text-[11.5px] text-accent">
          Zone conditions changed since this palette was made.
          <Button size="sm" variant="primary" disabled={busy} onClick={() => void s.generatePalette(zone.id)}>
            Update
          </Button>
        </div>
      )}
      <NativeShares palette={palette} />
      <p className="mb-1 text-[11px] text-ink-3">{palette.candidateCount} candidates passed the filters.</p>
      <RejectionSummary palette={palette} />
      {palette.designNote && <p className="mb-3 text-[12px] leading-relaxed text-ink-2 italic">{palette.designNote}</p>}

      {LAYERS.map((layer) => {
        const entries = palette.entries.filter((e) => e.layer === layer);
        if (!entries.length) return null;
        return (
          <div key={layer} className="mb-3">
            <div className="mb-1 text-[10.5px] font-semibold tracking-[0.05em] text-ink-3 uppercase">{LAYER_LABELS[layer]}</div>
            <ul className="space-y-1">
              {entries.map((e) => {
                const sp = speciesById.get(e.speciesId);
                if (!sp) return null;
                const open = openId === e.speciesId;
                return (
                  <li key={e.speciesId} className={cx('rounded-[10px] ring-1 transition-colors', open ? 'bg-white ring-line-strong' : 'ring-transparent hover:bg-paper')}>
                    <div className="flex items-start gap-2 p-2">
                      <Swatch sp={sp} />
                      <button className="min-w-0 flex-1 text-left" onClick={() => setOpenId(open ? null : e.speciesId)}>
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[12.5px] font-medium">{sp.commonName}</span>
                          <NativityBadge n={sp.nativityStatus} />
                        </div>
                        <div className="truncate text-[11px] text-ink-3 italic">{sp.scientificName}</div>
                        <div className="mt-1 text-[11.5px] leading-snug text-ink-2">{e.rationale}</div>
                        <div className="mt-1">
                          <RiskBadges sp={sp} site={site} />
                        </div>
                      </button>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <span className="text-[11px] text-ink-3 tabular">{(countMap.get(e.speciesId) ?? 0).toLocaleString()}</span>
                        <div className="flex">
                          <SmallBtn label={e.locked ? 'Unlock' : 'Lock — keep on regenerate'} onClick={() => s.toggleLock(zone.id, e.speciesId)}>
                            {e.locked ? <Lock size={12} className="text-accent" /> : <Unlock size={12} />}
                          </SmallBtn>
                          <SmallBtn label="Swap species" onClick={() => setSwapFor(swapFor === e.speciesId ? null : e.speciesId)}>
                            <Replace size={12} />
                          </SmallBtn>
                          <SmallBtn label="Remove & regenerate" onClick={() => void s.excludeSpecies(zone.id, e.speciesId)}>
                            <X size={12} />
                          </SmallBtn>
                        </div>
                      </div>
                    </div>
                    {swapFor === e.speciesId && <SwapPicker zone={zone} palette={palette} layer={layer} fromId={e.speciesId} onDone={() => setSwapFor(null)} />}
                    {open && (
                      <div className="border-t border-line px-2.5 py-2.5">
                        <SpeciesSheet sp={sp} />
                        <div className="mt-2 text-[11px] text-ink-3">Planting centres {spacingFor(sp)} m</div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary" disabled={busy} onClick={() => void s.generatePalette(zone.id)} title={locked ? `${locked} locked species are kept` : undefined}>
          {busy ? <Spinner size={12} /> : <RefreshCw size={12} />}
          Regenerate{locked ? ` around ${locked} locked` : ''}
        </Button>
        <Button size="sm" disabled={busy} onClick={() => s.placeZone(zone.id)}>
          Re-place plants
        </Button>
      </div>
    </div>
  );
}

function SwapPicker({ zone, palette, layer, fromId, onDone }: { zone: InterventionZone; palette: ZonePalette; layer: Layer; fromId: string; onDone(): void }) {
  const resolved = useStudio((st) => st.resolvedById);
  const species = useMemo(() => [...resolved.values()], [resolved]);
  const climate = useStudio((st) => st.project?.terrainAnalysis?.climateProfile ?? null);
  const [q, setQ] = useState('');
  const options = useMemo(() => {
    return species
      .filter((sp) => sp.layer === layer && !palette.entries.some((e) => e.speciesId === sp.id) && !sp.invasive)
      .filter((sp) => !q || `${sp.commonName} ${sp.scientificName} ${Object.values(sp.localNames).join(' ')}`.toLowerCase().includes(q.toLowerCase()))
      .map((sp) => {
        const site = useStudio.getState().siteContext();
        return { sp, fails: checkSpecies(sp, zone, palette.profile, climate, site), score: scoreSpecies(sp, zone, palette.profile, site).score };
      })
      .sort((a, b) => a.fails.length - b.fails.length || b.score - a.score)
      .slice(0, 30);
  }, [species, layer, palette, zone, climate, q]);
  return (
    <div className="border-t border-line p-2">
      <input autoFocus className={cx(inputClass, 'mb-1.5 h-7 text-[12px]')} placeholder={`Search ${LAYER_LABELS[layer].toLowerCase()} species…`} value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="scroll-thin max-h-56 overflow-y-auto">
        {options.map(({ sp, fails }) => (
          <li key={sp.id}>
            <button
              onClick={() => {
                useStudio.getState().swapPaletteSpecies(zone.id, fromId, sp.id);
                onDone();
              }}
              className="flex w-full items-center gap-2 rounded-[8px] px-1.5 py-1 text-left hover:bg-accent-soft"
            >
              <Swatch sp={sp} size={16} />
              <span className="min-w-0 flex-1 truncate text-[12px]">
                {sp.commonName} <i className="text-ink-3">{sp.scientificName}</i>
              </span>
              {fails.length ? <Badge tone="warn" title="Fails these hard filters for this zone">{fails.join(', ')}</Badge> : <Badge tone="accent">fits</Badge>}
            </button>
          </li>
        ))}
        {!options.length && <li className="px-1.5 py-1 text-[12px] text-ink-3">No other species in this layer.</li>}
      </ul>
    </div>
  );
}

function SmallBtn({ label, onClick, children }: { label: string; onClick(): void; children: React.ReactNode }) {
  return (
    <button aria-label={label} title={label} onClick={onClick} className="flex h-6 w-6 items-center justify-center rounded-[6px] text-ink-3 hover:bg-black/[0.06] hover:text-ink">
      {children}
    </button>
  );
}
