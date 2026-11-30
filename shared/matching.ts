// Species Matching Engine (Master PRD §9.7). Stage 1 hard filters are purely
// deterministic; stage 2 ranking here is the rules fallback / guard-rail used
// with or without Gemini.
import { bilinear, LocalFrame, pointInRing, principalAxis, ringArea } from './geo';
import { COMPASS8, compassIndex } from './geo';
import type { TerrainGrids } from './terrain';
import { formatArea } from './terrain';
import type {
  ClimateProfile,
  Intent,
  InterventionZone,
  Layer,
  PaletteEntry,
  SlopeTolerance,
  SpecialUse,
  SpeciesRecord,
  SunRequirement,
  ZonePalette,
  ZoneProfile,
} from './types';
import { LAYERS } from './types';
import {
  ALT_TOLERANCE_RELAXED,
  allergenicOf,
  availabilityOf,
  DEFAULT_SITE_CONTEXT,
  HARD_EXCLUDE_HAZARDS,
  hazardOf,
  isNationalNative,
  isSiteNative,
  isWoody,
  passesAltitude,
  rootAggressionOf,
  setbackOf,
  siteNativeZoneLabel,
  type SiteContext,
} from './rules';

export const SLOPE_ORDER: SlopeTolerance[] = ['flat', 'gentle', 'steep', 'erosion_control_suited'];

export const SOIL_ERODIBILITY: Record<string, number> = {
  alluvial: 0.6, black_regur: 0.75, red_yellow: 0.6, laterite: 0.5, arid_desert: 0.8, saline_alkaline: 0.7,
  peaty_marshy: 0.35, sandy: 0.75, loamy: 0.5, clay: 0.4, made_up_fill: 0.9, custom: 0.6,
};

export const INTENT_LAYER_WEIGHTS: Record<Intent, Record<Layer, number>> = {
  avenue: { canopy: 0.6, sub_canopy: 0.15, shrub: 0.15, groundcover: 0.1 },
  privacy_screen: { canopy: 0.15, sub_canopy: 0.25, shrub: 0.5, groundcover: 0.1 },
  shade: { canopy: 0.55, sub_canopy: 0.2, shrub: 0.15, groundcover: 0.1 },
  ornamental: { canopy: 0.15, sub_canopy: 0.25, shrub: 0.35, groundcover: 0.25 },
  edible: { canopy: 0.35, sub_canopy: 0.35, shrub: 0.2, groundcover: 0.1 },
  erosion_control: { canopy: 0.2, sub_canopy: 0.15, shrub: 0.35, groundcover: 0.3 },
  bioswale: { canopy: 0.15, sub_canopy: 0.15, shrub: 0.3, groundcover: 0.4 },
  open_lawn: { canopy: 0.25, sub_canopy: 0.05, shrub: 0.1, groundcover: 0.6 },
};

export const INTENT_USES: Record<Intent, SpecialUse[]> = {
  avenue: ['avenue_tree', 'shade'],
  privacy_screen: ['screen', 'hedge', 'windbreak'],
  shade: ['shade'],
  ornamental: ['ornamental_flowering', 'fragrant', 'attracts_pollinators', 'ornamental_foliage'],
  edible: ['edible'],
  erosion_control: ['erosion_control', 'windbreak'],
  bioswale: ['bioswale'],
  open_lawn: ['lawn', 'shade'],
};

export function layerWeights(intents: Intent[]): Record<Layer, number> {
  const list = intents.length ? intents : (['ornamental'] as Intent[]);
  const w: Record<Layer, number> = { canopy: 0, sub_canopy: 0, shrub: 0, groundcover: 0 };
  for (const i of list) for (const l of LAYERS) w[l] += INTENT_LAYER_WEIGHTS[i][l] / list.length;
  return w;
}

export function desiredCounts(intents: Intent[], areaM2: number): Record<Layer, number> {
  const w = layerWeights(intents);
  const total = Math.max(4, Math.min(14, Math.round(3 + Math.log2(Math.max(areaM2, 50) / 50) * 1.1)));
  const out = {} as Record<Layer, number>;
  for (const l of LAYERS) out[l] = w[l] >= 0.08 ? Math.max(1, Math.round(total * w[l])) : 0;
  if (intents.includes('open_lawn')) out.groundcover = Math.min(out.groundcover, 2);
  return out;
}

/** Rasterises effective zone ownership onto the terrain grid: later zones win, keep-outs = -2, none = -1. */
export function zoneOwnershipGrid(zones: InterventionZone[], frame: LocalFrame, n: number): Int16Array {
  const out = new Int16Array(n * n).fill(-1);
  zones.forEach((z, zi) => {
    if (z.polygon.length < 3) return;
    const ring = z.polygon.map((p) => frame.toGrid(p, n));
    let minR = Infinity, maxR = -Infinity;
    for (const [, r] of ring) (minR = Math.min(minR, r)), (maxR = Math.max(maxR, r));
    for (let r = Math.max(0, Math.ceil(minR)); r <= Math.min(n - 1, Math.floor(maxR)); r++) {
      const xs: number[] = [];
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [ci, ri] = ring[i];
        const [cj, rj] = ring[j];
        if (ri > r !== rj > r) xs.push(ci + ((r - ri) * (cj - ci)) / (rj - ri));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        for (let c = Math.max(0, Math.ceil(xs[k])); c <= Math.min(n - 1, Math.floor(xs[k + 1])); c++) {
          const idx = r * n + c;
          if (out[idx] === -2) continue;
          out[idx] = z.kind === 'keepout' ? -2 : zi;
        }
      }
    }
  });
  return out;
}

/** Point test honouring overlap priority (most recent zone wins) and keep-outs. */
export function makeEffectiveTest(zone: InterventionZone, zones: InterventionZone[], frame: LocalFrame) {
  const idx = zones.findIndex((z) => z.id === zone.id);
  const ring = zone.polygon.map((p) => frame.toLocal(p));
  const blockers = zones
    .filter((z, i) => z.polygon.length >= 3 && (z.kind === 'keepout' || (i > idx && z.kind === 'planting')))
    .map((z) => z.polygon.map((p) => frame.toLocal(p)));
  return (x: number, y: number) => pointInRing(x, y, ring) && !blockers.some((b) => pointInRing(x, y, b));
}

/** A well-inside point of the zone's effective (uncovered) area — for labels, so they never sit on a keep-out. */
export function labelPoint(zone: InterventionZone, zones: InterventionZone[], frame: LocalFrame): [number, number] {
  const ring = zone.polygon.map((p) => frame.toLocal(p));
  const inside = zone.kind === 'keepout' ? (x: number, y: number) => pointInRing(x, y, ring) : makeEffectiveTest(zone, zones, frame);
  const edges = [ring, ...zones.filter((z) => z.id !== zone.id && z.polygon.length >= 3).map((z) => z.polygon.map((p) => frame.toLocal(p)))];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of ring) (minX = Math.min(minX, x)), (maxX = Math.max(maxX, x)), (minY = Math.min(minY, y)), (maxY = Math.max(maxY, y));
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  let best: [number, number] = [cx, cy];
  let bestScore = -Infinity;
  const S = 24;
  for (let i = 0; i <= S; i++)
    for (let j = 0; j <= S; j++) {
      const x = minX + (i / S) * (maxX - minX), y = minY + (j / S) * (maxY - minY);
      if (!inside(x, y)) continue;
      let clearance = Infinity;
      for (const e of edges) clearance = Math.min(clearance, distToRingEdgeLocal(x, y, e));
      const score = clearance - 0.15 * Math.hypot(x - cx, y - cy);
      if (score > bestScore) (bestScore = score), (best = [x, y]);
    }
  return frame.toLonLat(best);
}

function distToRingEdgeLocal(x: number, y: number, ring: [number, number][]): number {
  let d = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[j], [bx, by] = ring[i];
    const dx = bx - ax, dy = by - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
    d = Math.min(d, Math.hypot(x - (ax + t * dx), y - (ay + t * dy)));
  }
  return d;
}

export function effectiveArea(zone: InterventionZone, zones: InterventionZone[], frame: LocalFrame): number {
  const ring = zone.polygon.map((p) => frame.toLocal(p));
  if (ring.length < 3) return 0;
  const gross = ringArea(ring);
  const inside = makeEffectiveTest(zone, zones, frame);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of ring) (minX = Math.min(minX, x)), (maxX = Math.max(maxX, x)), (minY = Math.min(minY, y)), (maxY = Math.max(maxY, y));
  const S = 90;
  let hitGross = 0, hitEff = 0;
  for (let i = 0; i < S; i++)
    for (let j = 0; j < S; j++) {
      const x = minX + ((i + 0.5) / S) * (maxX - minX);
      const y = minY + ((j + 0.5) / S) * (maxY - minY);
      if (pointInRing(x, y, ring)) {
        hitGross++;
        if (inside(x, y)) hitEff++;
      }
    }
  return hitGross ? gross * (hitEff / hitGross) : gross;
}

export function computeZoneProfile(
  zone: InterventionZone,
  zones: InterventionZone[],
  grids: TerrainGrids,
  frame: LocalFrame,
  lowPoints: { position: [number, number] }[],
  drainageLines: [number, number][][],
): ZoneProfile {
  const n = grids.n;
  const inside = makeEffectiveTest(zone, zones, frame);
  const ring = zone.polygon.map((p) => frame.toLocal(p));
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of ring) (minX = Math.min(minX, x)), (maxX = Math.max(maxX, x)), (minY = Math.min(minY, y)), (maxY = Math.max(maxY, y));
  const S = 48;
  const slopes: number[] = [];
  let sun = 0, wet = 0, ero = 0, elev = 0, k = 0;
  const aspectCounts = new Array(9).fill(0);
  for (let i = 0; i < S; i++)
    for (let j = 0; j < S; j++) {
      const x = minX + ((i + 0.5) / S) * (maxX - minX);
      const y = minY + ((j + 0.5) / S) * (maxY - minY);
      if (!inside(x, y)) continue;
      const [c, r] = frame.toGrid(frame.toLonLat([x, y]), n);
      slopes.push(bilinear(grids.slope, n, c, r));
      sun += bilinear(grids.sun, n, c, r);
      wet += bilinear(grids.wetness, n, c, r);
      ero += bilinear(grids.erosion, n, c, r);
      elev += bilinear(grids.elevation, n, c, r);
      const a = grids.aspect[Math.round(r) * n + Math.round(c)];
      aspectCounts[a < 0 ? 8 : compassIndex(a)]++;
      k++;
    }
  if (!k) {
    const [c, r] = frame.toGrid(zone.polygon[0] ?? [frame.lon0, frame.lat0], n);
    slopes.push(bilinear(grids.slope, n, c, r));
    sun = bilinear(grids.sun, n, c, r);
    wet = bilinear(grids.wetness, n, c, r);
    ero = bilinear(grids.erosion, n, c, r);
    elev = bilinear(grids.elevation, n, c, r);
    k = 1;
  }
  slopes.sort((a, b) => a - b);
  const meanSlope = slopes.reduce((s, v) => s + v, 0) / slopes.length;
  const p90 = slopes[Math.floor(0.9 * (slopes.length - 1))];
  // classify on the 75th percentile: the typical planting ground, not the steepest scraps of the zone
  const p75 = slopes[Math.floor(0.75 * (slopes.length - 1))];
  const slopeClass: SlopeTolerance = p75 >= 32 ? 'erosion_control_suited' : p75 >= 18 ? 'steep' : p75 >= 8 ? 'gentle' : 'flat';
  const sunExposure = sun / k;
  const wetness = wet / k;
  const soilK = SOIL_ERODIBILITY[zone.soilType] ?? 0.6;
  const erosionRisk = Math.min(1, (ero / k) * (0.5 + soilK) * (zone.compaction === 'high' ? 1.15 : 1));
  const maxAspect = aspectCounts.indexOf(Math.max(...aspectCounts));
  const dominantAspect = maxAspect === 8 ? 'Flat' : COMPASS8[maxAspect];
  const containsLowPoint = lowPoints.some((lp) => {
    const [x, y] = frame.toLocal(lp.position);
    return inside(x, y);
  });
  let drainLen = 0;
  for (const line of drainageLines)
    for (let i = 1; i < line.length; i++) {
      const a = frame.toLocal(line[i - 1]);
      const b = frame.toLocal(line[i]);
      if (inside((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)) drainLen += Math.hypot(a[0] - b[0], a[1] - b[1]);
    }
  let hydroClass: ZoneProfile['hydroClass'] = 'mesic';
  // terrain alone only calls a zone wet where water demonstrably gathers (a hollow or a flow path);
  // level ground has a high wetness index everywhere and must not be mistaken for a swamp
  const designerWet = zone.drainageClass === 'poorly_drained' || zone.intent.includes('bioswale') || zone.soilType === 'peaty_marshy';
  const terrainWet = (containsLowPoint && wetness > 0.6) || (wetness > 0.85 && drainLen > 0);
  if (designerWet || terrainWet)
    hydroClass = 'wet';
  else if ((zone.drainageClass === 'well_drained' && wetness < 0.4) || ((zone.soilType === 'arid_desert' || zone.soilType === 'sandy') && wetness < 0.55))
    hydroClass = 'dry';
  const sunClass: SunRequirement = sunExposure > 0.8 ? 'full_sun' : sunExposure > 0.5 ? 'partial_shade' : 'full_shade';
  const keepouts = zones.filter((z) => z.kind === 'keepout' && z.polygon.length >= 3).map((z) => z.polygon.map((p) => frame.toLocal(p)));
  const structureDistanceM = keepouts.length ? Math.round(Math.min(...keepouts.map((k) => ringDistance(ring, k))) * 10) / 10 : undefined;
  return {
    zoneId: zone.id,
    areaM2: Math.round(effectiveArea(zone, zones, frame)),
    meanSlopeDeg: Math.round(meanSlope * 10) / 10,
    p90SlopeDeg: Math.round(p90 * 10) / 10,
    slopeClass,
    dominantAspect,
    sunExposure: Math.round(sunExposure * 100) / 100,
    sunClass,
    wetness: Math.round(wetness * 100) / 100,
    hydroClass,
    erosionRisk: Math.round(erosionRisk * 100) / 100,
    meanElevation: Math.round((elev / k) * 10) / 10,
    containsLowPoint,
    drainageLineLengthM: Math.round(drainLen),
    widthM: Math.round(principalAxis(ring).width * 10) / 10,
    structureDistanceM,
  };
}

/** Shortest distance between two polygons (0 when they touch or overlap). */
export function ringDistance(a: [number, number][], b: [number, number][]): number {
  if (a.some(([x, y]) => pointInRing(x, y, b)) || b.some(([x, y]) => pointInRing(x, y, a))) return 0;
  let d = Infinity;
  for (const [x, y] of a) d = Math.min(d, distToRingEdgeLocal(x, y, b));
  for (const [x, y] of b) d = Math.min(d, distToRingEdgeLocal(x, y, a));
  return d;
}

export type FilterKey = 'soil' | 'climate' | 'altitude' | 'slope' | 'water' | 'hazard' | 'thorny' | 'setback' | 'host';

/** Hazard, thorny, setback, host and slope filters never relax (spec Part 4). */
const RELAX_STEPS: FilterKey[][] = [[], ['soil'], ['soil', 'climate'], ['soil', 'climate', 'altitude'], ['soil', 'climate', 'altitude', 'water']];
const REASON_ORDER: FilterKey[] = ['hazard', 'thorny', 'host', 'setback', 'altitude', 'slope', 'climate', 'water', 'soil'];

export interface FilterOutcome {
  candidates: SpeciesRecord[];
  relaxed: FilterKey[];
  bestEffort: boolean;
  rejections: Record<string, FilterKey[]>;
  /** species dropped at the final step, by the first rule that removed them */
  rejectedCounts: Partial<Record<FilterKey, number>>;
}

export function checkSpecies(sp: SpeciesRecord, zone: InterventionZone, profile: ZoneProfile, climate: ClimateProfile | null, site: SiteContext = DEFAULT_SITE_CONTEXT): FilterKey[] {
  const fails: FilterKey[] = [];
  // altitude (spec §37–38): ±300 m, relaxable to ±600 m
  if (!passesAltitude(sp, profile.meanElevation)) fails.push('altitude');
  // hazard (spec §45): lethal or caustic species only on no-access restoration sites
  if (HARD_EXCLUDE_HAZARDS.includes(hazardOf(sp)) && !site.restorationOnly) fails.push('hazard');
  // thorny (spec §42)
  if (sp.thorny && (zone.playArea || zone.pedestrianIntensive)) fails.push('thorny');
  // setback wider than the zone (spec §39–40), where the zone's edges are built
  if (zone.hardEdges && profile.widthM && setbackOf(sp) * 2 > profile.widthM) fails.push('setback');
  // soil
  if (zone.soilType !== 'custom' && !sp.soilTypes.includes(zone.soilType)) fails.push('soil');
  else if (zone.phOverride != null && (zone.phOverride < sp.soilPhRange[0] - 0.3 || zone.phOverride > sp.soilPhRange[1] + 0.3)) fails.push('soil');
  // climate
  if (climate) {
    const [smin, smax] = climate.tempRangeC;
    const tempOk = sp.tempRangeC[0] <= smin + 2 && sp.tempRangeC[1] >= smax - 2;
    const rainOk = climate.annualRainfallMm <= sp.rainfallRangeMm[1] * 1.8 && climate.annualRainfallMm >= sp.rainfallRangeMm[0] * 0.35;
    if (!tempOk || !rainOk) fails.push('climate');
  }
  // slope
  if (SLOPE_ORDER.indexOf(sp.slopeTolerance) < SLOPE_ORDER.indexOf(profile.slopeClass)) fails.push('slope');
  // water / drainage
  const w = sp.waterRequirement;
  let waterFail = false;
  if (w === 'wetland_aquatic' && profile.hydroClass !== 'wet') waterFail = true;
  if (w === 'xeric' && (profile.hydroClass === 'wet' || zone.drainageClass === 'poorly_drained')) waterFail = true;
  if (w === 'high' && profile.hydroClass === 'dry') waterFail = true;
  if (sp.soilDrainagePref === 'well_drained' && zone.drainageClass === 'poorly_drained') waterFail = true;
  if (sp.soilDrainagePref === 'poorly_drained' && zone.drainageClass === 'well_drained' && profile.hydroClass !== 'wet') waterFail = true;
  if (waterFail) fails.push('water');
  return fails;
}

export function hardFilter(
  species: SpeciesRecord[],
  zone: InterventionZone,
  profile: ZoneProfile,
  climate: ClimateProfile | null,
  excluded: string[] = [],
  site: SiteContext = DEFAULT_SITE_CONTEXT,
): FilterOutcome {
  const pool = species.filter((s) => !s.invasive && !excluded.includes(s.id));
  const rejections: Record<string, FilterKey[]> = {};
  for (const s of pool) rejections[s.id] = checkSpecies(s, zone, profile, climate, site);
  const want = desiredCounts(zone.intent, profile.areaM2);
  const w = layerWeights(zone.intent);
  const enough = (list: SpeciesRecord[]) => {
    const total = Object.values(want).reduce((a, b) => a + b, 0);
    if (list.length < Math.max(6, Math.ceil(total * 1.4))) return false;
    return LAYERS.every((l) => w[l] < 0.2 || list.some((s) => s.layer === l));
  };
  let chosen: SpeciesRecord[] = [];
  let relaxed: FilterKey[] = [];
  const hostless = new Set<string>();
  for (const step of RELAX_STEPS) {
    chosen = pool.filter(
      (s) => rejections[s.id].every((f) => step.includes(f)) && (!step.includes('altitude') || passesAltitude(s, profile.meanElevation, ALT_TOLERANCE_RELAXED)),
    );
    // root hemiparasites need a host of the right layer among the candidates (spec §47–48)
    hostless.clear();
    for (const s of chosen) if (s.requiresHost && !chosen.some((h) => h.id !== s.id && hostFits(h, s.hostLayer))) hostless.add(s.id);
    chosen = chosen.filter((s) => !hostless.has(s.id));
    relaxed = step;
    if (enough(chosen)) break;
  }
  for (const id of hostless) rejections[id] = [...rejections[id], 'host'];
  const kept = new Set(chosen.map((s) => s.id));
  const rejectedCounts: Partial<Record<FilterKey, number>> = {};
  for (const s of pool) {
    if (kept.has(s.id)) continue;
    const fails = rejections[s.id].filter((f) => !relaxed.includes(f) || (f === 'altitude' && !passesAltitude(s, profile.meanElevation, ALT_TOLERANCE_RELAXED)));
    const why = REASON_ORDER.find((k) => fails.includes(k));
    if (why) rejectedCounts[why] = (rejectedCounts[why] ?? 0) + 1;
  }
  return { candidates: chosen, relaxed, bestEffort: relaxed.length > 0, rejections, rejectedCounts };
}

export function hostFits(host: SpeciesRecord, layer: SpeciesRecord['hostLayer']): boolean {
  if (host.requiresHost || !isWoody(host)) return false;
  if (layer === 'canopy' || layer === 'sub_canopy') return host.layer === layer;
  return true;
}

interface Scored {
  sp: SpeciesRecord;
  score: number;
  reasons: string[];
}

type Topic = 'intent' | 'native' | 'water' | 'erosion' | 'slope' | 'sun' | 'growth' | 'flower' | 'wildlife' | 'fruit' | 'form';

export function scoreSpecies(sp: SpeciesRecord, zone: InterventionZone, profile: ZoneProfile, site: SiteContext = DEFAULT_SITE_CONTEXT): Scored {
  let score = 40;
  const reasons: { w: number; t: string; topic: Topic }[] = [];
  const add = (w: number, topic: Topic, t: string) => reasons.push({ w, t, topic });
  const uses = new Set(sp.specialUses);
  const overstory = sp.layer === 'canopy' || sp.layer === 'sub_canopy';
  const slopeTxt = `${Math.round(profile.meanSlopeDeg)}°`;
  const erosionNeed = profile.erosionRisk > 0.35 || zone.intent.includes('erosion_control');

  // scale: a canopy far wider than the zone crowds it (and its roots reach nearby structures)
  if (overstory && profile.widthM != null && profile.widthM > 0 && sp.matureSpreadM > profile.widthM * 1.1) {
    const over = sp.matureSpreadM / profile.widthM;
    score -= Math.min(26, 10 * over);
  }

  // design intent
  for (const intent of zone.intent) {
    const matched = INTENT_USES[intent].filter((u) => uses.has(u));
    if (!matched.length) continue;
    // the defining use of an intent (e.g. avenue_tree for avenues) counts far more than a secondary one
    const primaryUse = INTENT_USES[intent][0];
    score += matched.includes(primaryUse) ? Math.min(20, 14 + matched.length * 3) : 6;
    const r = intentReason(intent, sp, matched, profile);
    if (r) add(r.w, r.topic, r.t);
  }

  // nativity (spec §36): native to this landscape outranks nationally native
  const siteKnown = site.biogeoZones.length > 0;
  const local = isSiteNative(sp, site);
  const zoneLabel = local ? siteNativeZoneLabel(sp, site) : null;
  if (sp.nativityStatus === 'keystone') {
    score += local ? 20 : siteKnown ? 12 : 14;
    add(local ? 13 : 11, 'native', local ? `keystone species native to the ${zoneLabel} biogeographic zone` : 'keystone native');
  } else if (sp.nativityStatus === 'indigenous') {
    score += local ? 15 : siteKnown ? 7 : 10;
    add(local ? 9 : 4, 'native', local ? `native to the ${zoneLabel} biogeographic zone` : 'native');
  } else if (sp.nativityStatus === 'naturalized') score += 3;

  // people and procurement (spec §39–45, §49)
  const allergen = allergenicOf(sp);
  score -= (site.sensitiveOccupancy ? [0, 4, 14, 30] : [0, 0, 4, 10])[Math.max(0, Math.min(3, allergen))];
  const avail = availabilityOf(sp);
  if (site.conservationIntent) {
    if (avail === 'rare' || avail === 'seed_only') {
      score += 10;
      add(6, 'native', avail === 'rare' ? 'a rare species worth conserving' : 'conservation planting from seed');
    }
  } else score -= { common: 0, regional: 3, rare: 12, seed_only: 22 }[avail];
  const nearStructures = !!zone.hardEdges || (profile.structureDistanceM ?? Infinity) <= 3;
  const roots = rootAggressionOf(sp);
  if (nearStructures) score -= roots >= 4 ? 18 : roots === 3 ? 7 : 0;
  if (sp.thorny && zone.siteBoundary && (zone.intent.includes('privacy_screen') || uses.has('hedge'))) {
    score += 8;
    add(12, 'form', 'thorny, stock-proof boundary planting');
  }
  const hazard = hazardOf(sp);
  if (hazard !== 'none') {
    const cls = hazard === 'ingestion_lethal' || hazard === 'caustic' ? 'ingestion_toxic' : hazard;
    const table = { ingestion_toxic: [30, 25, 8], contact_irritant: [12, 20, 4], mild: [8, 4, 0] }[cls];
    score -= Math.max(zone.intent.includes('edible') ? table[0] : 0, zone.playArea ? table[1] : 0, table[2]);
  }
  if (sp.monocarpic && zone.intent.includes('avenue')) score -= 10;

  // moisture
  if (profile.hydroClass === 'dry' && (sp.waterRequirement === 'xeric' || sp.waterRequirement === 'moderate')) {
    score += sp.waterRequirement === 'xeric' ? 9 : 4;
    add(
      sp.waterRequirement === 'xeric' ? 7 : 4,
      'water',
      sp.waterRequirement === 'xeric' ? `needs no irrigation once established on this ${profile.wetness < 0.3 ? 'free-draining upper ground' : 'dry ground'}` : 'modest water needs suit the dry zone',
    );
  }
  if (profile.hydroClass === 'wet' && (sp.waterRequirement === 'high' || sp.waterRequirement === 'wetland_aquatic' || uses.has('bioswale'))) {
    score += 12;
    add(14, 'water', profile.containsLowPoint ? 'tolerates seasonal waterlogging at the natural low point' : 'tolerates wet, slow-draining soil');
  }
  if (profile.hydroClass === 'mesic' && sp.waterRequirement === 'moderate') score += 4;
  if (profile.hydroClass !== 'wet' && sp.waterRequirement === 'xeric' && profile.slopeClass !== 'flat' && !reasons.some((r) => r.topic === 'water')) {
    score += 3;
    add(7, 'water', 'drought-hardy on a slope that sheds rainfall quickly');
  }

  // slope & erosion
  if (erosionNeed && (uses.has('erosion_control') || sp.slopeTolerance === 'erosion_control_suited')) {
    score += 15;
    if (!reasons.some((r) => r.topic === 'erosion'))
      add(15, 'erosion', sp.layer === 'groundcover' ? `dense root mat holds topsoil on ${slopeTxt} slopes` : `roots stabilise ${slopeTxt} slopes (erosion risk ${Math.round(profile.erosionRisk * 100)}%)`);
  } else if (profile.slopeClass !== 'flat' && SLOPE_ORDER.indexOf(sp.slopeTolerance) >= 2) {
    score += 5;
    add(5, 'slope', `copes with ${slopeTxt} slopes`);
  }

  // light
  if (overstory && sp.sunRequirement === 'full_shade' && profile.sunExposure > 0.75) score -= 20;
  if (sp.sunRequirement === 'full_sun' && profile.sunExposure < 0.55) score -= 12;
  if (!overstory && sp.sunRequirement !== 'full_sun' && zone.intent.some((i) => i === 'shade' || i === 'avenue')) {
    score += 4;
    add(6, 'sun', 'takes the dappled shade the canopy will cast');
  }
  if (profile.sunExposure > 1.05 && sp.sunRequirement === 'full_sun' && sp.waterRequirement !== 'high') {
    score += 2;
    add(5, 'sun', `handles the hot ${profile.dominantAspect}-facing exposure`);
  }
  if (profile.sunExposure < 0.7 && sp.sunRequirement !== 'full_sun') {
    score += 5;
    add(8, 'sun', `suited to the shaded ${profile.dominantAspect}-facing aspect`);
  }

  // establishment & form
  if (sp.growthRate === 'fast' && zone.intent.includes('privacy_screen')) {
    score += 8;
    add(9, 'growth', 'fast to close a screen');
  } else if (sp.growthRate === 'fast' && erosionNeed && !overstory) {
    score += 4;
    add(3, 'growth', 'quick ground cover while trees establish');
  }
  if (zone.intent.includes('avenue') && sp.layer === 'canopy' && sp.growthRate !== 'slow') score += 3;

  // seasonal & ecological value
  if (sp.flowering.occurs && isShowy(sp.flowering.colorHex) && sp.flowering.months.length) {
    const orn = zone.intent.includes('ornamental');
    if (orn) score += 8;
    add(orn ? 10 : 3, 'flower', `${sp.flowering.color.toLowerCase()} flowers ${monthRange(sp.flowering.months)}`);
  }
  if (uses.has('attracts_birds') || uses.has('attracts_pollinators')) {
    score += 4;
    const fruit = sp.fruiting.occurs && sp.fruiting.months.length > 0 && uses.has('attracts_birds');
    add(5, 'wildlife', fruit ? `fruit feeds birds ${monthRange(sp.fruiting.months)}` : uses.has('attracts_birds') ? 'food and cover for birds' : 'nectar for pollinators');
  }
  if (zone.soilType === 'made_up_fill' && zone.compaction === 'high' && sp.growthRate === 'fast') score += 3;

  // one clause per topic, strongest first
  const seen = new Set<Topic>();
  const ordered: string[] = [];
  for (const r of reasons.sort((a, b) => b.w - a.w)) {
    if (seen.has(r.topic)) continue;
    seen.add(r.topic);
    ordered.push(r.t);
  }
  return { sp, score, reasons: ordered };
}

const MONTHS3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function monthRange(months: number[]): string {
  const m = [...months].sort((a, b) => a - b);
  if (!m.length) return '';
  let start = 0;
  for (let i = 1; i < m.length; i++) if (m[i] - m[i - 1] > 1) start = i;
  const run = start ? [...m.slice(start), ...m.slice(0, start)] : m;
  return run.length === 1 ? `in ${MONTHS3[run[0] - 1]}` : `${MONTHS3[run[0] - 1]}–${MONTHS3[run[run.length - 1] - 1]}`;
}

function intentReason(intent: Intent, sp: SpeciesRecord, matched: SpecialUse[], p: ZoneProfile): { w: number; t: string; topic: Topic } | null {
  switch (intent) {
    case 'avenue':
      return matched.includes('avenue_tree') ? { w: 16, topic: 'form', t: `clean, upright avenue form (${sp.matureHeightM} m)` } : { w: 8, topic: 'form', t: 'shades the approach' };
    case 'privacy_screen':
      return { w: 15, topic: 'form', t: sp.layer === 'shrub' ? 'dense, twiggy screening habit' : matched.includes('windbreak') ? 'tall windbreak and visual screen' : 'tall screening mass' };
    case 'shade':
      return sp.layer === 'canopy' || sp.layer === 'sub_canopy' ? { w: 14, topic: 'form', t: `broad shade canopy (~${sp.matureSpreadM} m spread)` } : null;
    case 'ornamental':
      return matched.includes('fragrant') ? { w: 12, topic: 'flower', t: 'fragrant' } : null;
    case 'edible':
      return { w: 16, topic: 'fruit', t: `edible harvest${sp.fruiting.months.length ? ` ${monthRange(sp.fruiting.months)}` : ''}` };
    case 'erosion_control':
      return matched.includes('erosion_control')
        ? { w: 17, topic: 'erosion', t: sp.layer === 'groundcover' ? `dense root mat holds topsoil on ${Math.round(p.meanSlopeDeg)}° slopes` : `deep roots stabilise ${Math.round(p.meanSlopeDeg)}° slopes` }
        : { w: 7, topic: 'form', t: 'wind-firm cover for the exposed slope' };
    case 'bioswale':
      return { w: 16, topic: 'water', t: p.containsLowPoint ? 'filters runoff collecting at the low point' : 'slows and filters runoff in the swale' };
    case 'open_lawn':
      return { w: 14, topic: 'form', t: sp.layer === 'groundcover' ? 'hard-wearing lawn cover' : 'specimen shade tree for the lawn edge' };
  }
}

function isShowy(hex?: string): boolean {
  if (!hex) return false;
  const v = parseInt(hex.replace('#', ''), 16);
  const r = (v >> 16) & 255, g = (v >> 8) & 255, b = v & 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const sat = max ? (max - min) / max : 0;
  const greenish = g > r && g > b && sat < 0.5;
  return (sat > 0.35 || max > 235) && !greenish;
}


export function buildRationale(s: Scored): string {
  const parts = s.reasons.filter((r, i) => !(r === 'native' && s.reasons.length > 1 && i > 0)).slice(0, 3);
  if (!parts.length) return 'Compatible with the zone’s soil, climate, slope and moisture conditions.';
  const text = parts.join('; ');
  return text.charAt(0).toUpperCase() + text.slice(1) + '.';
}

/** Deterministic palette selection (rules engine) — also the guard-rail applied after Gemini. */
export function rulePalette(
  zone: InterventionZone,
  profile: ZoneProfile,
  filter: FilterOutcome,
  lockedIds: string[],
  speciesById: Map<string, SpeciesRecord>,
  site: SiteContext = DEFAULT_SITE_CONTEXT,
): PaletteEntry[] {
  const want = desiredCounts(zone.intent, profile.areaM2);
  const scored = filter.candidates.map((sp) => scoreSpecies(sp, zone, profile, site));
  const entries: PaletteEntry[] = [];
  const locked = lockedIds.map((id) => speciesById.get(id)).filter(Boolean) as SpeciesRecord[];
  for (const sp of locked) {
    const sc = scoreSpecies(sp, zone, profile, site);
    entries.push({ speciesId: sp.id, layer: sp.layer, rationale: buildRationale(sc), score: Math.round(sc.score), locked: true, share: 0 });
  }
  for (const layer of LAYERS) {
    const need = want[layer] - entries.filter((e) => e.layer === layer).length;
    if (need <= 0) continue;
    const pool = scored.filter((s) => s.sp.layer === layer && !entries.some((e) => e.speciesId === s.sp.id));
    const picked: Scored[] = [];
    const usedMonths = new Set<number>();
    for (let k = 0; k < need && pool.length; k++) {
      pool.sort((a, b) => adjusted(b) - adjusted(a));
      const best = pool.shift()!;
      picked.push(best);
      best.sp.flowering.months.forEach((m) => usedMonths.add(m));
    }
    function adjusted(s: Scored) {
      if (!s.sp.flowering.occurs || !usedMonths.size) return s.score;
      const overlap = s.sp.flowering.months.filter((m) => usedMonths.has(m)).length / Math.max(1, s.sp.flowering.months.length);
      return s.score - overlap * 5;
    }
    for (const p of picked) entries.push({ speciesId: p.sp.id, layer, rationale: buildRationale(p), score: Math.round(p.score), locked: false, share: 0 });
  }
  enforceHosts(entries, scored, speciesById);
  enforceNativeShare(entries, scored, speciesById, site);
  assignShares(entries);
  return entries;
}

/** A host-requiring species stays only if the palette holds a host of its layer; otherwise the next best species takes its place. */
export function enforceHosts(entries: PaletteEntry[], scored: Scored[], speciesById: Map<string, SpeciesRecord>) {
  for (const e of [...entries]) {
    const sp = speciesById.get(e.speciesId);
    if (!sp?.requiresHost || e.locked) continue;
    const hosted = entries.some((x) => x !== e && hostFits(speciesById.get(x.speciesId)!, sp.hostLayer));
    if (hosted) continue;
    const alt = scored
      .filter((s) => s.sp.layer === e.layer && !s.sp.requiresHost && !entries.some((x) => x.speciesId === s.sp.id))
      .sort((a, b) => b.score - a.score)[0];
    if (alt) Object.assign(e, { speciesId: alt.sp.id, rationale: buildRationale(alt), score: Math.round(alt.score) });
    else entries.splice(entries.indexOf(e), 1);
  }
}

export const isNative = isNationalNative;

export function indigenousPct(entries: PaletteEntry[], speciesById: Map<string, SpeciesRecord>): number {
  return sharePct(entries, (sp) => isNationalNative(sp), speciesById);
}

export function siteNativePct(entries: PaletteEntry[], speciesById: Map<string, SpeciesRecord>, site: SiteContext): number | null {
  return site.biogeoZones.length ? sharePct(entries, (sp) => isSiteNative(sp, site), speciesById) : null;
}

function sharePct(entries: PaletteEntry[], pred: (sp: SpeciesRecord | undefined) => boolean, speciesById: Map<string, SpeciesRecord>): number {
  if (!entries.length) return 0;
  return Math.round((entries.filter((e) => pred(speciesById.get(e.speciesId))).length / entries.length) * 100);
}

/**
 * Native-share rule (spec §36 step 3): ≥60% native to the site's biogeographic
 * zone, then ≥85% nationally native as a backstop. Where the site's zone is
 * unknown, the original ≥60% national rule applies.
 */
export function enforceNativeShare(entries: PaletteEntry[], scored: Scored[], speciesById: Map<string, SpeciesRecord>, site: SiteContext = DEFAULT_SITE_CONTEXT) {
  if (site.biogeoZones.length) {
    swapToward((sp) => isSiteNative(sp, site), 60, entries, scored, speciesById);
    swapToward((sp) => isNationalNative(sp), 85, entries, scored, speciesById);
  } else swapToward((sp) => isNationalNative(sp), 60, entries, scored, speciesById);
}

/** Swap the lowest-scoring picks failing `pred` for the best unused candidate in the same layer that passes, until the target share is met. */
function swapToward(pred: (sp: SpeciesRecord | undefined) => boolean, target: number, entries: PaletteEntry[], scored: Scored[], speciesById: Map<string, SpeciesRecord>) {
  let guard = 0;
  while (sharePct(entries, pred, speciesById) < target && guard++ < entries.length) {
    const swappable = entries
      .filter((e) => !e.locked && !pred(speciesById.get(e.speciesId)))
      .sort((a, b) => a.score - b.score);
    let swapped = false;
    for (const e of swappable) {
      const alt = scored
        .filter((s) => s.sp.layer === e.layer && pred(s.sp) && !s.sp.requiresHost && !entries.some((x) => x.speciesId === s.sp.id))
        .sort((a, b) => b.score - a.score)[0];
      if (alt) {
        Object.assign(e, { speciesId: alt.sp.id, rationale: buildRationale(alt), score: Math.round(alt.score) });
        swapped = true;
        break;
      }
    }
    if (!swapped) break;
  }
}

export function assignShares(entries: PaletteEntry[]) {
  for (const layer of LAYERS) {
    const list = entries.filter((e) => e.layer === layer);
    const tot = list.reduce((s, e) => s + Math.max(1, e.score), 0);
    for (const e of list) e.share = Math.round((Math.max(1, e.score) / tot) * 100) / 100;
  }
}

export function profileSentence(p: ZoneProfile): string {
  return `${formatArea(p.areaM2)}, mean slope ${p.meanSlopeDeg}° (p90 ${p.p90SlopeDeg}°), ${p.dominantAspect}-facing, ${p.hydroClass} moisture regime, sun exposure ${Math.round(p.sunExposure * 100)}% of open ground, erosion risk ${Math.round(p.erosionRisk * 100)}%${p.containsLowPoint ? ', contains a natural low point' : ''}.`;
}

export function emptyPalette(zoneId: string, profile: ZoneProfile): ZonePalette {
  return {
    zoneId, generatedAt: new Date().toISOString(), engine: 'rules', bestEffort: false, relaxed: [], candidateCount: 0,
    indigenousPct: 0, siteNativePct: null, entries: [], excludedSpeciesIds: [], designNote: '', profile,
  };
}
