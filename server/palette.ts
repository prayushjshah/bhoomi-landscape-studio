// AI Plant Palette (Master PRD §9.7): deterministic hard filter → Gemini ranking
// with rationale → deterministic guard-rails (layer = species layer, locked kept,
// ≥60% indigenous enforced where the candidate pool allows).
import {
  assignShares,
  buildRationale,
  desiredCounts,
  enforceHosts,
  enforceNativeShare,
  hardFilter,
  indigenousPct,
  profileSentence,
  rulePalette,
  scoreSpecies,
  siteNativePct,
} from '../shared/matching';
import { allergenicOf, availabilityOf, DEFAULT_SITE_CONTEXT, hazardOf, isSiteNative, resolveSpecies, type SiteContext } from '../shared/rules';
import { BIOGEO_LABELS, INTENT_LABELS, LAYERS, SOIL_LABELS } from '../shared/types';
import type { ClimateProfile, InterventionZone, PaletteEntry, SpeciesRecord, SpeciesZoneOverride, ZonePalette, ZoneProfile } from '../shared/types';
import { generateJson, Type } from './gemini';

export interface PaletteRequest {
  zone: InterventionZone;
  profile: ZoneProfile;
  climate: ClimateProfile | null;
  lockedIds: string[];
  excludedIds: string[];
  siteSummary?: string[];
  site?: SiteContext;
}

const MONTHS = 'JFMAMJJASOND';

export async function generatePalette(req: PaletteRequest, library: SpeciesRecord[], overrides: SpeciesZoneOverride[] = []): Promise<ZonePalette> {
  const { zone, profile, climate } = req;
  const site: SiteContext = { ...DEFAULT_SITE_CONTEXT, ...(req.site ?? {}) };
  // zone-conditional values (leafless, flowering, water need) for this site's biogeographic zone
  const all = library.map((sp) => resolveSpecies(sp, site.biogeoZones, overrides));
  const byId = new Map(all.map((s) => [s.id, s]));
  const lockedIds = req.lockedIds.filter((id) => byId.has(id));
  const filter = hardFilter(all, zone, profile, climate, req.excludedIds, site);
  const want = desiredCounts(zone.intent, profile.areaM2);
  const base: Omit<ZonePalette, 'entries' | 'engine' | 'designNote' | 'indigenousPct'> = {
    zoneId: zone.id,
    generatedAt: new Date().toISOString(),
    bestEffort: filter.bestEffort,
    relaxed: filter.relaxed,
    candidateCount: filter.candidates.length,
    excludedSpeciesIds: req.excludedIds,
    rejectedCounts: filter.rejectedCounts,
    profile,
  };

  const rules = () => {
    const entries = rulePalette(zone, profile, filter, lockedIds, byId, site);
    return {
      ...base,
      engine: 'rules' as const,
      entries,
      indigenousPct: indigenousPct(entries, byId),
      siteNativePct: siteNativePct(entries, byId, site),
      designNote: ruleNote(zone, profile, entries, byId, filter.relaxed),
    };
  };

  if (!filter.candidates.length && !lockedIds.length) return rules();

  const candidates = [...filter.candidates, ...lockedIds.map((id) => byId.get(id)!).filter((s) => !filter.candidates.includes(s))];
  const scored = candidates.map((sp) => scoreSpecies(sp, zone, profile, site));
  const scoreById = new Map(scored.map((s) => [s.sp.id, s]));
  const lines = scored
    .sort((a, b) => b.score - a.score)
    .map(({ sp, score }) =>
      [
        sp.id,
        sp.scientificName,
        sp.commonName,
        sp.layer,
        isSiteNative(sp, site) ? `${sp.nativityStatus}, SITE-NATIVE` : sp.nativityStatus,
        `water:${sp.waterRequirement}`,
        `sun:${sp.sunRequirement}`,
        `slope:${sp.slopeTolerance}`,
        `growth:${sp.growthRate}`,
        `h${sp.matureHeightM}m/s${sp.matureSpreadM}m`,
        `flowers:${sp.flowering.months.map((m) => MONTHS[m - 1]).join('') || '-'}${sp.flowering.occurs ? ` ${sp.flowering.color}` : ''}`,
        `uses:${sp.specialUses.join(',')}`,
        hazardOf(sp) !== 'none' ? `HAZARD:${hazardOf(sp)}` : '',
        allergenicOf(sp) >= 2 ? `ALLERGEN:${allergenicOf(sp)}` : '',
        sp.thorny ? 'THORNY' : '',
        availabilityOf(sp) !== 'common' ? `availability:${availabilityOf(sp)}` : '',
        `rulesScore:${Math.round(score)}`,
      ]
        .filter(Boolean)
        .join(' | '),
    );

  const prompt = `You are a senior landscape architect in India selecting a planting palette for one intervention zone.

ZONE "${zone.name}"
- Design intent: ${zone.intent.map((i) => INTENT_LABELS[i]).join(', ') || 'general planting'}
- Soil: ${SOIL_LABELS[zone.soilType]}; drainage ${zone.drainageClass.replace('_', ' ')}${zone.phOverride != null ? `; pH ${zone.phOverride}` : ''}; compaction ${zone.compaction}
- Measured micro-site: ${profileSentence(profile)}
${climate ? `- Climate: ${climate.tempRangeC[0]}–${climate.tempRangeC[1]} °C extremes, ${climate.annualRainfallMm} mm/yr. ${climate.rainfallPatternSummary}${climate.agroClimaticZone ? ` Agro-climatic zone: ${climate.agroClimaticZone}.` : ''}` : ''}
${req.siteSummary?.length ? `- Site read: ${req.siteSummary.slice(0, 3).join(' ')}` : ''}
- Biogeographic zone: ${site.biogeoZones.map((z) => BIOGEO_LABELS[z]).join(' / ') || 'unknown'}${site.sensitiveOccupancy ? '; sensitive occupancy (school, hospital or dense residential)' : ''}${site.conservationIntent ? '; conservation brief (rare species welcome)' : ''}${zone.playArea ? '; children play here' : ''}
${filter.relaxed.length ? `- NOTE: too few species passed every filter, so these constraints were relaxed: ${filter.relaxed.join(', ')}. Prefer species that still fit them.` : ''}

TARGET COUNTS PER LAYER (select exactly this many where candidates allow): ${LAYERS.map((l) => `${l}=${want[l]}`).join(', ')}
LOCKED (must be included unchanged): ${lockedIds.join(', ') || 'none'}

RULES
- Choose only from the candidate ids below; each id at most once; the layer must be the candidate's layer.
- ${site.biogeoZones.length ? 'At least 60% of the palette must be SITE-NATIVE (native to this biogeographic zone), and at least 85% indigenous or keystone.' : 'At least 60% of the final palette must be indigenous or keystone.'}
- Balance layers per the targets; spread flowering across different months; avoid HAZARD species for edible intents or where children play${site.sensitiveOccupancy ? ', and ALLERGEN species near people' : ''}.
- rulesScore already includes nativity, allergen, availability, root and hazard penalties; prefer higher scores unless the zone gives a specific reason.
- rationale: ONE line (max 25 words) tying the species to a specific measured condition of this zone (slope, moisture, exposure, low point, soil, intent). No generic praise.
- designNote: 1–2 sentences describing the planting concept for this zone.

CANDIDATES (id | scientific | common | layer | nativity | traits):
${lines.join('\n')}`;

  try {
    const { data, model } = await generateJson<{ entries: { speciesId: string; layer: string; rationale: string }[]; designNote: string }>(
      'reasoning',
      prompt,
      {
        type: Type.OBJECT,
        properties: {
          entries: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                speciesId: { type: Type.STRING },
                layer: { type: Type.STRING, enum: [...LAYERS] },
                rationale: { type: Type.STRING },
              },
              required: ['speciesId', 'layer', 'rationale'],
              propertyOrdering: ['speciesId', 'layer', 'rationale'],
            },
          },
          designNote: { type: Type.STRING },
        },
        required: ['entries', 'designNote'],
        propertyOrdering: ['entries', 'designNote'],
      },
      { temperature: 0.5 },
    );
    const allowed = new Set(candidates.map((c) => c.id));
    const entries: PaletteEntry[] = [];
    for (const e of data.entries ?? []) {
      const sp = byId.get(e.speciesId);
      if (!sp || !allowed.has(sp.id) || entries.some((x) => x.speciesId === sp.id)) continue;
      const sc = scoreById.get(sp.id)!;
      entries.push({
        speciesId: sp.id,
        layer: sp.layer,
        rationale: (e.rationale || buildRationale(sc)).trim(),
        score: Math.round(sc.score),
        locked: lockedIds.includes(sp.id),
        share: 0,
      });
    }
    for (const id of lockedIds)
      if (!entries.some((e) => e.speciesId === id)) {
        const sc = scoreById.get(id)!;
        entries.push({ speciesId: id, layer: sc.sp.layer, rationale: buildRationale(sc), score: Math.round(sc.score), locked: true, share: 0 });
      }
    if (!entries.length) throw new Error('empty palette from model');
    // top up any layer the model left short
    for (const layer of LAYERS) {
      const short = want[layer] - entries.filter((e) => e.layer === layer).length;
      if (short <= 0) continue;
      scored
        .filter((s) => s.sp.layer === layer && !entries.some((e) => e.speciesId === s.sp.id))
        .sort((a, b) => b.score - a.score)
        .slice(0, short)
        .forEach((s) => entries.push({ speciesId: s.sp.id, layer, rationale: buildRationale(s), score: Math.round(s.score), locked: false, share: 0 }));
    }
    enforceHosts(entries, scored, byId);
    enforceNativeShare(entries, scored, byId, site);
    assignShares(entries);
    return { ...base, engine: 'gemini', model, entries, indigenousPct: indigenousPct(entries, byId), siteNativePct: siteNativePct(entries, byId, site), designNote: data.designNote ?? '' };
  } catch (e) {
    const r = rules();
    if (process.env.GEMINI_API_KEY) r.designNote += ` (Gemini unavailable: ${(e as Error).message.slice(0, 120)} — ranked by rules.)`;
    return r;
  }
}

function ruleNote(zone: InterventionZone, p: ZoneProfile, entries: PaletteEntry[], byId: Map<string, SpeciesRecord>, relaxed: string[]): string {
  const canopy = entries.filter((e) => e.layer === 'canopy').map((e) => byId.get(e.speciesId)?.commonName).filter(Boolean);
  const intents = zone.intent.map((i) => INTENT_LABELS[i].toLowerCase()).join(' + ') || 'mixed planting';
  let s = `A ${intents} scheme for a ${p.hydroClass}, ${p.slopeClass === 'flat' ? 'level' : `${p.meanSlopeDeg}° sloping`} ${p.dominantAspect === 'Flat' ? '' : `${p.dominantAspect}-facing `}zone`;
  if (canopy.length) s += `, anchored by ${canopy.slice(0, 2).join(' and ')}`;
  s += '.';
  if (p.erosionRisk > 0.4) s += ' Understorey is weighted toward soil-binding species to hold the slope.';
  if (p.containsLowPoint) s += ' The low point is planted to hold and infiltrate runoff.';
  if (relaxed.length) s += ` Best-effort: ${relaxed.join(', ')} constraints were relaxed — please review.`;
  return s;
}

export async function generateNarrative(input: {
  projectName: string;
  address: string;
  siteNarrative: string[];
  climate: ClimateProfile | null;
  zones: { name: string; intents: string[]; areaM2: number; species: string[] }[];
  totals: { trees: number; shrubs: number; groundcoverM2: number; indigenousPct: number };
}): Promise<{ narrative: string; engine: 'gemini' | 'rules' }> {
  try {
    const { data } = await generateJson<{ narrative: string }>(
      'fast',
      `Write a client-facing planting design narrative (120–170 words, plain professional English, no headings, no bullet points) for a landscape plan sheet.
Project: ${input.projectName}${input.address ? `, ${input.address}` : ''}.
Site: ${input.siteNarrative.join(' ')}
${input.climate ? `Climate: ${input.climate.annualRainfallMm} mm/yr, ${input.climate.tempRangeC[0]}–${input.climate.tempRangeC[1]} °C. ${input.climate.rainfallPatternSummary}` : ''}
Zones: ${input.zones.map((z) => `${z.name} (${z.intents.join('/')}, ${Math.round(z.areaM2)} m²: ${z.species.slice(0, 6).join(', ')})`).join('; ')}.
Totals: ${input.totals.trees} trees, ${input.totals.shrubs} shrubs, ${Math.round(input.totals.groundcoverM2)} m² groundcover; ${input.totals.indigenousPct}% of species indigenous/keystone.
Explain how the planting responds to the terrain, water and climate. Do not invent facts beyond these.`,
      { type: Type.OBJECT, properties: { narrative: { type: Type.STRING } }, required: ['narrative'] },
      { temperature: 0.6 },
    );
    return { narrative: data.narrative, engine: 'gemini' };
  } catch {
    const z = input.zones.map((x) => `${x.name.toLowerCase()} (${x.intents.join(', ').toLowerCase()})`).join(', ');
    return {
      engine: 'rules',
      narrative:
        `${input.siteNarrative[0] ?? ''} The planting plan organises the site into ${input.zones.length} intervention zone${input.zones.length === 1 ? '' : 's'}: ${z}. ` +
        `Species were filtered against each zone's measured slope, drainage, sun exposure and soil, then balanced across canopy, understorey and groundcover layers. ` +
        `${input.totals.indigenousPct}% of the palette is indigenous or keystone, favouring plants adapted to ${input.climate ? `${input.climate.annualRainfallMm} mm of largely seasonal rainfall` : 'the regional climate'} and local wildlife. ` +
        `The scheme totals ${input.totals.trees} trees, ${input.totals.shrubs} shrubs and about ${Math.round(input.totals.groundcoverM2)} m² of groundcover.`,
    };
  }
}
