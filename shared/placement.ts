// Planting Plan auto-placement (Master PRD §9.8). Deterministic per zone id.
import { bilinear, distToRingEdge, LocalFrame, principalAxis, rng, uid } from './geo';
import { hostFits, layerWeights, makeEffectiveTest } from './matching';
import { availabilityOf, clearanceOf, hazardOf, propagationOf, setbackOf } from './rules';
import type { TerrainGrids } from './terrain';
import type { InterventionZone, Layer, LonLat, MassPlanting, PaletteEntry, PlantPlacement, SpeciesRecord, ZonePalette } from './types';
import { HAZARD_LABELS } from './types';

/** Stock planted straight into the ground along the water's edge instead of on the lattice (spec §46). */
const WET_EDGE_STOCK = new Set(['propagule_direct', 'live_stake']);

const LAYER_DEFAULT_SPACING: Record<Layer, number> = { canopy: 8, sub_canopy: 4, shrub: 0.9, groundcover: 0.3 };
const MAX_SYMBOLS_PER_ZONE = 2600;

export function spacingFor(sp: SpeciesRecord): number {
  if (sp.spacingM && sp.spacingM > 0) return sp.spacingM;
  if (sp.layer === 'canopy' || sp.layer === 'sub_canopy') return Math.max(LAYER_DEFAULT_SPACING[sp.layer], sp.matureSpreadM * 0.9);
  return Math.max(0.2, Math.min(sp.matureSpreadM, LAYER_DEFAULT_SPACING[sp.layer] * 1.5));
}

interface Pt {
  x: number;
  y: number;
  row?: number;
}

class SpatialHash {
  private cells = new Map<string, { x: number; y: number; r: number }[]>();
  constructor(private size: number) {}
  private key(x: number, y: number) {
    return `${Math.floor(x / this.size)},${Math.floor(y / this.size)}`;
  }
  add(x: number, y: number, r: number) {
    const k = this.key(x, y);
    const list = this.cells.get(k);
    if (list) list.push({ x, y, r });
    else this.cells.set(k, [{ x, y, r }]);
  }
  /** true if (x,y,r) sits closer than factor*(r+ri) to any existing item. */
  conflicts(x: number, y: number, r: number, factor: number, maxR: number) {
    const reach = Math.ceil((r + maxR) / this.size);
    const cx = Math.floor(x / this.size), cy = Math.floor(y / this.size);
    for (let i = -reach; i <= reach; i++)
      for (let j = -reach; j <= reach; j++) {
        const list = this.cells.get(`${cx + i},${cy + j}`);
        if (!list) continue;
        for (const o of list) if (Math.hypot(o.x - x, o.y - y) < factor * (o.r + r)) return true;
      }
    return false;
  }
}

export interface PlacementResult {
  placements: PlantPlacement[];
  masses: MassPlanting[];
  notes: string[];
}

export function generatePlacements(
  zone: InterventionZone,
  zones: InterventionZone[],
  palette: ZonePalette,
  speciesById: Map<string, SpeciesRecord>,
  grids: TerrainGrids | null,
  frame: LocalFrame,
  keep: PlantPlacement[] = [],
): PlacementResult {
  const rand = rng(zone.id + palette.generatedAt);
  const inside = makeEffectiveTest(zone, zones, frame);
  const ring = zone.polygon.map((p) => frame.toLocal(p));
  const notes: string[] = [];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of ring) (minX = Math.min(minX, x)), (maxX = Math.max(maxX, x)), (minY = Math.min(minY, y)), (maxY = Math.max(maxY, y));
  const weights = layerWeights(zone.intent);
  const area = palette.profile.areaM2;
  const axis = principalAxis(ring);
  const elongated = axis.length / Math.max(axis.width, 1e-6) > 2.2;
  const primary = zone.intent[0];

  const env = (x: number, y: number) => {
    if (!grids) return { wet: 0.5, sun: 1, ero: 0.2 };
    const [c, r] = frame.toGrid(frame.toLonLat([x, y]), grids.n);
    return { wet: bilinear(grids.wetness, grids.n, c, r), sun: bilinear(grids.sun, grids.n, c, r), ero: bilinear(grids.erosion, grids.n, c, r) };
  };

  const hash = new SpatialHash(4);
  let maxR = 0.5;
  const placements: PlantPlacement[] = [];
  const masses: MassPlanting[] = [];
  for (const k of keep) {
    const sp = speciesById.get(k.speciesId);
    const [x, y] = frame.toLocal(k.position);
    const r = (sp?.matureSpreadM ?? 2) / 2;
    hash.add(x, y, r);
    maxR = Math.max(maxR, r);
    placements.push(k);
  }

  const isWetEdge = (e: PaletteEntry) => WET_EDGE_STOCK.has(propagationOf(speciesById.get(e.speciesId)!));
  const entriesBy = (layer: Layer) => palette.entries.filter((e) => e.layer === layer && speciesById.has(e.speciesId) && !isWetEdge(e));

  // setbacks (spec §39–40): trunks keep clear of keep-outs (structures) always, and of the zone edge where it is built
  const keepoutRings = zones.filter((z) => z.kind === 'keepout' && z.polygon.length >= 3).map((z) => z.polygon.map((p) => frame.toLocal(p)));
  const clearanceAt = (x: number, y: number) => {
    let d = zone.hardEdges ? distToRingEdge(x, y, ring) : Infinity;
    for (const k of keepoutRings) d = Math.min(d, distToRingEdge(x, y, k));
    return d;
  };
  let setbackDrops = 0;
  // allelopathic canopies (spec §51) suppress the layers beneath them
  const allelo: { x: number; y: number; r: number }[] = [];
  const inAllelo = (x: number, y: number) => allelo.some((a) => Math.hypot(a.x - x, a.y - y) < a.r);
  let alleloDrops = 0;
  const edibleZone = zone.intent.includes('edible');

  // ---- position generators ----
  const lattice = (s: number, jitter: number): Pt[] => {
    const pts: Pt[] = [];
    const h = s * Math.sqrt(3) / 2;
    const ox = rand() * s, oy = rand() * h;
    let row = 0;
    for (let y = minY + oy; y <= maxY; y += h, row++) {
      for (let x = minX + ox + (row % 2 ? s / 2 : 0); x <= maxX; x += s) {
        const jx = x + (rand() - 0.5) * jitter * s;
        const jy = y + (rand() - 0.5) * jitter * s;
        if (inside(jx, jy)) pts.push({ x: jx, y: jy });
      }
    }
    return pts;
  };

  const rows = (s: number, inset: number, maxRows: number): Pt[] => {
    const c = Math.cos(axis.angle), sn = Math.sin(axis.angle);
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const [x, y] of ring) {
      const u = x * c + y * sn, v = -x * sn + y * c;
      (minU = Math.min(minU, u)), (maxU = Math.max(maxU, u)), (minV = Math.min(minV, v)), (maxV = Math.max(maxV, v));
    }
    const width = maxV - minV;
    const offsets = width < inset * 2 + s * 0.8 ? [(minV + maxV) / 2] : maxRows === 1 ? [(minV + maxV) / 2] : [minV + inset, maxV - inset];
    const pts: Pt[] = [];
    offsets.forEach((v, ri) => {
      for (let u = minU + s / 2; u <= maxU; u += s) {
        // walk inward if the ring is irregular
        const x = u * c - v * sn, y = u * sn + v * c;
        if (inside(x, y)) pts.push({ x, y, row: ri });
      }
    });
    return pts;
  };

  const perimeter = (s: number, inset: number, stagger: boolean): Pt[] => {
    const pts: Pt[] = [];
    const cx = ring.reduce((a, p) => a + p[0], 0) / ring.length;
    const cy = ring.reduce((a, p) => a + p[1], 0) / ring.length;
    for (let i = 0; i < ring.length; i++) {
      const [ax, ay] = ring[i];
      const [bx, by] = ring[(i + 1) % ring.length];
      const len = Math.hypot(bx - ax, by - ay);
      if (len < 1e-6) continue;
      let nx = -(by - ay) / len, ny = (bx - ax) / len;
      const mx = (ax + bx) / 2, my = (ay + by) / 2;
      if (!inside(mx + nx * Math.min(inset, 0.5), my + ny * Math.min(inset, 0.5)) && (mx - cx) * nx + (my - cy) * ny > 0) (nx = -nx), (ny = -ny);
      for (let t = s / 2; t < len; t += s) {
        const off = stagger ? s / 2 : 0;
        const tt = t + off;
        if (tt >= len) break;
        const x = ax + ((bx - ax) * tt) / len + nx * inset;
        const y = ay + ((by - ay) * tt) / len + ny * inset;
        if (inside(x, y)) pts.push({ x, y });
      }
    }
    return pts;
  };

  const noise = makeValueNoise(rand, 9);

  // ---- direct-planted propagules and live stakes follow the wettest ground (tide or bank line) ----
  const placeWetEdge = () => {
    const wet = palette.entries.filter((e) => speciesById.has(e.speciesId) && isWetEdge(e));
    for (const e of wet) {
      const sp = speciesById.get(e.speciesId)!;
      const s = spacingFor(sp);
      const all = lattice(s, 0.25);
      if (!all.length) continue;
      const w = all.map((p) => env(p.x, p.y).wet).sort((a, b) => a - b);
      const cut = grids ? w[Math.floor(w.length * 0.7)] : -Infinity;
      const stake = propagationOf(sp) === 'live_stake';
      let n = 0;
      for (const p of all) {
        if (env(p.x, p.y).wet < cut) continue;
        if (hash.conflicts(p.x, p.y, sp.matureSpreadM / 2, 0.35, maxR)) continue;
        hash.add(p.x, p.y, sp.matureSpreadM / 2);
        n++;
        placements.push({
          id: uid(), zoneId: zone.id, speciesId: sp.id, position: frame.toLonLat([p.x, p.y]), layer: e.layer,
          rationale: stake ? 'Live stake driven into the wettest ground along the bank line.' : 'Propagule planted directly into the wettest ground (tide-line proxy).',
        });
      }
      if (n) notes.push(`${sp.commonName}: ${n} ${stake ? 'live stakes' : 'direct-planted propagules'} laid along the wettest ${grids ? '30% of the zone' : 'ground'} — confirm the ${stake ? 'bank line' : 'tidal band'} on site.`);
    }
  };

  // ---- per-layer placement ----
  for (const layer of ['canopy', 'sub_canopy', 'shrub'] as Layer[]) {
    if (layer === 'shrub') placeWetEdge();
    const entries = entriesBy(layer);
    if (!entries.length) continue;
    const avgSpacing = entries.reduce((s, e) => s + spacingFor(speciesById.get(e.speciesId)!) * e.share, 0) / Math.max(1e-6, entries.reduce((s, e) => s + e.share, 0));
    const avgR = entries.reduce((s, e) => s + speciesById.get(e.speciesId)!.matureSpreadM / 2 * e.share, 0) / Math.max(1e-6, entries.reduce((s, e) => s + e.share, 0));
    let pts: Pt[];
    let rowMode = false;
    if (layer === 'canopy' && primary === 'avenue' && elongated) {
      pts = rows(avgSpacing, Math.max(avgR * 0.6, 1.5), 2);
      rowMode = true;
    } else if (layer === 'canopy' && primary === 'open_lawn') {
      pts = lattice(avgSpacing * 2.6, 0.5);
    } else if (primary === 'privacy_screen' && (layer === 'shrub' || layer === 'sub_canopy')) {
      const inset = layer === 'shrub' ? avgSpacing * 0.6 : avgSpacing * 0.5 + 1;
      pts = perimeter(avgSpacing, inset, false);
      if (layer === 'shrub') pts = pts.concat(perimeter(avgSpacing, inset + avgSpacing * 0.85, true));
    } else if (layer === 'canopy') {
      pts = lattice(avgSpacing, 0.4);
      if (weights.canopy < 0.3) pts = pts.filter((p) => noise(p.x / (avgSpacing * 3), p.y / (avgSpacing * 3)) > 0.45);
    } else if (layer === 'sub_canopy') {
      pts = lattice(avgSpacing * 1.15, 0.35).filter((p) => noise(p.x / (avgSpacing * 4) + 7, p.y / (avgSpacing * 4)) > 0.4);
    } else {
      const coverage = Math.min(0.75, Math.max(0.2, weights.shrub * 1.6));
      pts = lattice(avgSpacing, 0.2).filter((p) => noise(p.x / 6 + 13, p.y / 6) > 1 - coverage);
    }
    // collision against higher layers; keep tree trunks back from the boundary so canopies don't spill far outside
    const factor = layer === 'canopy' ? 0.85 : layer === 'sub_canopy' ? 0.55 : 0.35;
    const edgeInset = layer === 'shrub' ? 0.2 : Math.min(avgR * 0.55, Math.max(axis.width * 0.25, 0.5));
    const accepted: Pt[] = [];
    for (const p of pts) {
      if (!rowMode && distToRingEdge(p.x, p.y, ring) < edgeInset) continue;
      if (hash.conflicts(p.x, p.y, avgR, factor, maxR)) continue;
      if ((layer === 'shrub' || (edibleZone && layer === 'sub_canopy')) && inAllelo(p.x, p.y)) {
        alleloDrops++;
        continue;
      }
      accepted.push(p);
    }
    if (!accepted.length && layer !== 'shrub') {
      // tiny zones: at least one plant at the pole of inaccessibility-ish centroid
      const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
      if (inside(cx, cy) && !hash.conflicts(cx, cy, avgR, factor, maxR)) accepted.push({ x: cx, y: cy });
    }
    const existingIndividuals = placements.length;
    if (layer === 'shrub' && existingIndividuals + accepted.length > MAX_SYMBOLS_PER_ZONE) {
      // dense shrub beds are scheduled as massed areas (see BOQ) rather than thousands of symbols
      for (const e of entries) {
        const sp = speciesById.get(e.speciesId)!;
        const s = spacingFor(sp);
        const a = area * Math.min(0.75, Math.max(0.2, weights.shrub * 1.6)) * e.share;
        masses.push({ id: uid(), zoneId: zone.id, speciesId: sp.id, layer, areaM2: Math.round(a), spacingM: s, quantity: Math.ceil(a / (s * s)), polygon: zone.polygon });
      }
      continue;
    }
    const overstory = layer === 'canopy' || layer === 'sub_canopy';
    const fits = overstory ? (p: Pt, e: PaletteEntry) => clearanceAt(p.x, p.y) >= clearanceOf(speciesById.get(e.speciesId)!) : undefined;
    const assigned = assignSpecies(accepted, entries, speciesById, env, rand, rowMode, avgSpacing, fits);
    setbackDrops += accepted.length - assigned.length;
    for (const { p, e } of assigned) {
      const sp = speciesById.get(e.speciesId)!;
      hash.add(p.x, p.y, sp.matureSpreadM / 2);
      maxR = Math.max(maxR, sp.matureSpreadM / 2);
      if (sp.allelopathicRadiusM && sp.allelopathicRadiusM > 0) allelo.push({ x: p.x, y: p.y, r: sp.allelopathicRadiusM });
      placements.push({
        id: uid(),
        zoneId: zone.id,
        speciesId: sp.id,
        position: frame.toLonLat([p.x, p.y]),
        layer,
        rationale: layer === 'shrub' ? '' : e.rationale,
      });
    }
  }

  // ---- hemiparasites within 1.5 m of a host (spec §47–48) ----
  for (let i = placements.length - 1; i >= 0; i--) {
    const pl = placements[i];
    const sp = speciesById.get(pl.speciesId);
    if (!sp?.requiresHost || pl.zoneId !== zone.id || keep.includes(pl)) continue;
    const [x, y] = frame.toLocal(pl.position);
    let host: [number, number] | null = null, best = Infinity;
    for (const h of placements) {
      if (h === pl || h.zoneId !== zone.id || !hostFits(speciesById.get(h.speciesId)!, sp.hostLayer)) continue;
      const [hx, hy] = frame.toLocal(h.position);
      const d = Math.hypot(hx - x, hy - y);
      if (d < best) (best = d), (host = [hx, hy]);
    }
    if (host && best <= 1.5) continue;
    let moved = false;
    if (host) {
      const a0 = Math.atan2(y - host[1], x - host[0]);
      for (let k = 0; k < 8 && !moved; k++) {
        const a = a0 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 4);
        const nx = host[0] + Math.cos(a) * 1.2, ny = host[1] + Math.sin(a) * 1.2;
        if (inside(nx, ny)) {
          placements[i] = { ...pl, position: frame.toLonLat([nx, ny]), rationale: `${pl.rationale ? `${pl.rationale} ` : ''}Planted 1.2 m from its host.`.trim() };
          moved = true;
        }
      }
    }
    if (!moved) placements.splice(i, 1);
  }
  const hostless = palette.entries.filter((e) => speciesById.get(e.speciesId)?.requiresHost && !placements.some((p) => p.speciesId === e.speciesId));
  for (const e of hostless) notes.push(`${speciesById.get(e.speciesId)!.commonName} needs a host plant within 1.5 m and none was placed in this zone.`);
  if (setbackDrops > 0) notes.push(`${setbackDrops} tree position${setbackDrops === 1 ? '' : 's'} left empty to keep trunks clear of structures${zone.hardEdges ? ' and the built zone edge' : ''}.`);

  // ---- groundcover as massed areas ----
  const gc = entriesBy('groundcover');
  let alleloShare = 0;
  if (allelo.length) {
    let hit = 0, tot = 0;
    for (let i = 0; i < 40; i++)
      for (let j = 0; j < 40; j++) {
        const x = minX + ((i + 0.5) / 40) * (maxX - minX), y = minY + ((j + 0.5) / 40) * (maxY - minY);
        if (!inside(x, y)) continue;
        tot++;
        if (inAllelo(x, y)) hit++;
      }
    alleloShare = tot ? hit / tot : 0;
  }
  if (alleloDrops > 0 || (alleloShare > 0.01 && gc.length))
    notes.push(`Allelopathic canopy: lower planting kept out of ${Math.round(alleloShare * 100)}% of the zone under ${[...new Set(allelo.length ? placements.filter((p) => (speciesById.get(p.speciesId)?.allelopathicRadiusM ?? 0) > 0).map((p) => speciesById.get(p.speciesId)!.commonName) : [])].join(', ')}.`);
  if (gc.length) {
    const lawn = zone.intent.includes('open_lawn');
    const coverage = (lawn ? 0.85 : Math.min(0.8, Math.max(0.25, weights.groundcover * 1.5))) * (1 - alleloShare);
    // on slopes, the closest-planted soil-binding (non-lawn) grass goes in as contour hedgerows
    // (vetiver-system style); other groundcovers fill between the rows
    const hedgeSpecies = palette.profile.meanSlopeDeg >= 4 && grids
      ? gc
          .map((e) => speciesById.get(e.speciesId)!)
          .filter((sp) => sp.category === 'grass' && sp.specialUses.includes('erosion_control') && !sp.specialUses.includes('lawn'))
          .sort((a, b) => spacingFor(a) - spacingFor(b))[0]
      : undefined;
    for (const e of gc) {
      const sp = speciesById.get(e.speciesId)!;
      const s = spacingFor(sp);
      if (grids && sp === hedgeSpecies) {
        const lines = contourHedgerows(grids, frame, inside, ring, palette.profile.meanSlopeDeg);
        const lengthM = lines.reduce((sum, l) => sum + polylineLength(l.map((p) => frame.toLocal(p))), 0);
        if (lengthM > 1) {
          masses.push({
            id: uid(), zoneId: zone.id, speciesId: sp.id, layer: 'groundcover', areaM2: Math.round(lengthM), spacingM: s,
            quantity: Math.ceil(lengthM / s), polygon: zone.polygon, lines, lengthM: Math.round(lengthM),
          });
          notes.push(`${sp.commonName} laid out as ${lines.length} contour hedgerows (${Math.round(lengthM)} m) to catch runoff across the slope.`);
          continue;
        }
      }
      const a = area * coverage * e.share;
      if (a < 0.5) continue;
      masses.push({ id: uid(), zoneId: zone.id, speciesId: sp.id, layer: 'groundcover', areaM2: Math.round(a * 10) / 10, spacingM: s, quantity: Math.ceil(a / (s * s)), polygon: zone.polygon });
    }
  }
  return { placements, masses, notes };
}

function polylineLength(pts: [number, number][]): number {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return l;
}

/**
 * Hedgerow lines following the contours inside a zone. Vertical interval follows
 * vetiver-system practice (~1.5 m on moderate slopes, 2 m on steep ground),
 * which keeps rows roughly 3–10 m apart on the ground.
 */
function contourHedgerows(grids: TerrainGrids, frame: LocalFrame, inside: (x: number, y: number) => boolean, ring: [number, number][], meanSlopeDeg: number): LonLat[][] {
  const n = grids.n;
  const vi = meanSlopeDeg > 18 ? 2 : 1.5;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of ring) (minX = Math.min(minX, x)), (maxX = Math.max(maxX, x)), (minY = Math.min(minY, y)), (maxY = Math.max(maxY, y));
  let lo = Infinity, hi = -Infinity;
  const S = 40;
  for (let i = 0; i <= S; i++)
    for (let j = 0; j <= S; j++) {
      const x = minX + (i / S) * (maxX - minX), y = minY + (j / S) * (maxY - minY);
      if (!inside(x, y)) continue;
      const [c, r] = frame.toGrid(frame.toLonLat([x, y]), n);
      const h = bilinear(grids.elevation, n, c, r);
      (lo = Math.min(lo, h)), (hi = Math.max(hi, h));
    }
  if (!Number.isFinite(lo) || hi - lo < vi) return [];
  const step = Math.max(1, (maxX - minX) / 300);
  const lines: LonLat[][] = [];
  for (let level = Math.ceil(lo / vi) * vi; level < hi && lines.length < 400; level += vi) {
    // marching squares on the terrain grid restricted to the zone bbox
    const [c0, r0] = frame.toGrid(frame.toLonLat([minX, maxY]), n);
    const [c1, r1] = frame.toGrid(frame.toLonLat([maxX, minY]), n);
    const segs: [[number, number], [number, number]][] = [];
    for (let r = Math.max(0, Math.floor(r0)); r < Math.min(n - 1, Math.ceil(r1)); r++)
      for (let c = Math.max(0, Math.floor(c0)); c < Math.min(n - 1, Math.ceil(c1)); c++) {
        const v = [grids.elevation[r * n + c], grids.elevation[r * n + c + 1], grids.elevation[(r + 1) * n + c + 1], grids.elevation[(r + 1) * n + c]];
        const corners: [number, number][] = [[c, r], [c + 1, r], [c + 1, r + 1], [c, r + 1]];
        const pts: [number, number][] = [];
        for (let k = 0; k < 4; k++) {
          const a = v[k], b = v[(k + 1) % 4];
          if ((a < level) !== (b < level)) {
            const t = (level - a) / (b - a);
            const [ax, ay] = corners[k], [bx, by] = corners[(k + 1) % 4];
            pts.push([ax + (bx - ax) * t, ay + (by - ay) * t]);
          }
        }
        if (pts.length >= 2) segs.push([pts[0], pts[1]]);
        if (pts.length === 4) segs.push([pts[2], pts[3]]);
      }
    // keep segment pieces inside the zone and chain them into polylines
    const toLocal = ([c, r]: [number, number]) => frame.toLocal(frame.fromGrid(c, r, n));
    const pieces: [number, number][][] = [];
    for (const [a, b] of segs) {
      const pa = toLocal(a), pb = toLocal(b);
      const len = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
      const k = Math.max(1, Math.ceil(len / step));
      let cur: [number, number][] = [];
      for (let t = 0; t <= k; t++) {
        const p: [number, number] = [pa[0] + ((pb[0] - pa[0]) * t) / k, pa[1] + ((pb[1] - pa[1]) * t) / k];
        if (inside(p[0], p[1])) cur.push(p);
        else if (cur.length) (pieces.push(cur), (cur = []));
      }
      if (cur.length > 1) pieces.push(cur);
    }
    for (const chain of chainSegments(pieces, step * 1.5)) {
      if (polylineLength(chain) < 3) continue;
      lines.push(chain.map((p) => frame.toLonLat(p)));
    }
  }
  return lines;
}

function chainSegments(pieces: [number, number][][], tol: number): [number, number][][] {
  const out: [number, number][][] = [];
  const used = new Uint8Array(pieces.length);
  const close = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;
  for (let i = 0; i < pieces.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    let chain = pieces[i].slice();
    let grew = true;
    while (grew) {
      grew = false;
      for (let j = 0; j < pieces.length; j++) {
        if (used[j]) continue;
        const p = pieces[j];
        const head = chain[0], tail = chain[chain.length - 1];
        if (close(tail, p[0])) chain = chain.concat(p.slice(1));
        else if (close(tail, p[p.length - 1])) chain = chain.concat(p.slice(0, -1).reverse());
        else if (close(head, p[p.length - 1])) chain = p.slice(0, -1).concat(chain);
        else if (close(head, p[0])) chain = p.slice(1).reverse().concat(chain);
        else continue;
        used[j] = 1;
        grew = true;
      }
    }
    // thin to ~1 point per step to keep project files small
    out.push(chain.filter((_, k) => k % 2 === 0 || k === chain.length - 1));
  }
  return out;
}

function assignSpecies(
  pts: Pt[],
  entries: PaletteEntry[],
  speciesById: Map<string, SpeciesRecord>,
  env: (x: number, y: number) => { wet: number; sun: number; ero: number },
  rand: () => number,
  rowMode: boolean,
  spacing: number,
  fits: (p: Pt, e: PaletteEntry) => boolean = () => true,
): { p: Pt; e: PaletteEntry }[] {
  if (!pts.length) return [];
  const totalShare = entries.reduce((s, e) => s + e.share, 0) || 1;
  const quota = entries.map((e) => Math.max(1, Math.round((e.share / totalShare) * pts.length)));
  let diff = pts.length - quota.reduce((a, b) => a + b, 0);
  for (let i = 0; diff !== 0 && i < 1000; i++) {
    const k = i % quota.length;
    if (diff > 0) (quota[k]++, diff--);
    else if (quota[k] > 1) (quota[k]--, diff++);
    else if (quota.every((q) => q <= 1)) break;
  }

  if (rowMode) {
    // each avenue row gets one species, alternating by share order
    const order = entries.map((e, i) => i).sort((a, b) => entries[b].share - entries[a].share);
    return pts.map((p) => ({ p, e: entries[order[(p.row ?? 0) % order.length]] })).filter(({ p, e }) => fits(p, e));
  }

  const prefs = entries.map((e) => {
    const sp = speciesById.get(e.speciesId)!;
    return (x: number, y: number) => {
      const v = env(x, y);
      let s = 0;
      if (sp.waterRequirement === 'wetland_aquatic' || sp.waterRequirement === 'high') s += v.wet;
      else if (sp.waterRequirement === 'xeric') s += 1 - v.wet;
      if (sp.sunRequirement !== 'full_sun') s += 1 - Math.min(1, v.sun);
      if (sp.slopeTolerance === 'erosion_control_suited' || sp.specialUses.includes('erosion_control')) s += v.ero;
      return s;
    };
  });
  // drift seeds per species
  const seeds = entries.map((_, j) => {
    const k = Math.max(1, Math.round(quota[j] / 7));
    return Array.from({ length: k }, () => pts[Math.floor(rand() * pts.length)]);
  });
  const pairs: { i: number; j: number; cost: number }[] = [];
  pts.forEach((p, i) => {
    entries.forEach((_, j) => {
      const d = Math.min(...seeds[j].map((s) => Math.hypot(s.x - p.x, s.y - p.y))) / (spacing * 3);
      pairs.push({ i, j, cost: d - prefs[j](p.x, p.y) * 1.2 + rand() * 0.15 });
    });
  });
  pairs.sort((a, b) => a.cost - b.cost);
  const taken = new Int32Array(pts.length).fill(-1);
  const left = quota.slice();
  for (const { i, j } of pairs) {
    if (taken[i] >= 0 || left[j] <= 0 || !fits(pts[i], entries[j])) continue;
    taken[i] = j;
    left[j]--;
  }
  // points left over once quotas are spent go to the first species that fits there; otherwise they stay empty
  const out: { p: Pt; e: PaletteEntry }[] = [];
  pts.forEach((p, i) => {
    const j = taken[i] >= 0 ? taken[i] : entries.findIndex((e) => fits(p, e));
    if (j >= 0) out.push({ p, e: entries[j] });
  });
  return out;
}

function makeValueNoise(rand: () => number, size: number) {
  const table = Array.from({ length: size * size }, () => rand());
  const at = (i: number, j: number) => table[(((i % size) + size) % size) * size + (((j % size) + size) % size)];
  return (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const fx = x - xi, fy = y - yi;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
  };
}

export interface BoqRow {
  speciesId: string;
  scientificName: string;
  commonName: string;
  localName: string;
  layer: Layer;
  size: string;
  spacingM: number;
  quantity: number;
  unit: 'nos' | 'm²';
  areaM2?: number;
  /** running metres of contour hedgerow */
  lengthM?: number;
  zones: string[];
  rate: number;
  amount: number;
  /** stock type when it isn't bagged nursery stock, e.g. "propagules" */
  stock?: string;
  /** setback, stock, replacement and procurement notes (spec §40, §43, §46, §49) */
  notes: string[];
}

const STOCK_LABEL: Record<string, string> = {
  propagule_direct: 'propagules',
  live_stake: 'live stakes',
  truncheon_cutting: 'truncheon cuttings',
  grafted: 'grafted plants',
  air_layer: 'air layers',
  field_grown: 'field-grown stock',
};

export function boqNotes(sp: SpeciesRecord): string[] {
  const out: string[] = [];
  const tree = sp.layer === 'canopy' || sp.layer === 'sub_canopy';
  if (tree) out.push(`Keep ${setbackOf(sp)} m clear of buildings, drains and paving`);
  const prop = propagationOf(sp);
  if (prop === 'propagule_direct') out.push('Direct-planted propagules in tidal mud; no nursery stage');
  else if (prop === 'live_stake') out.push('Live stakes driven into wet bank ground');
  else if (prop === 'truncheon_cutting') out.push('Large cuttings pushed into the ground; cheapest slope greening');
  else if (prop === 'grafted') out.push('Specify grafted stock: seedlings will not come true to type');
  if (sp.monocarpic) out.push(`Flowers once and dies${sp.yearsToFlowering ? ` after ~${sp.yearsToFlowering} years` : ''}; make replacement provision`);
  const avail = availabilityOf(sp);
  if (avail === 'rare' || avail === 'seed_only') out.push(`${avail === 'rare' ? 'Rare in nurseries' : 'Seed only'}: order two planting seasons ahead`);
  const hz = hazardOf(sp);
  if (hz === 'ingestion_lethal' || hz === 'caustic') out.push(`Hazard: ${HAZARD_LABELS[hz].toLowerCase()} — restoration sites without public access only`);
  return out;
}

/** Species needing long procurement lead times (spec §43). */
export function procurementWarnings(rows: BoqRow[], speciesById: Map<string, SpeciesRecord>): string[] {
  return [...new Set(rows.map((r) => r.speciesId))]
    .map((id) => speciesById.get(id))
    .filter((sp): sp is SpeciesRecord => !!sp && (availabilityOf(sp) === 'rare' || availabilityOf(sp) === 'seed_only'))
    .map((sp) => `${sp.scientificName} (${availabilityOf(sp) === 'rare' ? 'rare' : 'seed only'})`);
}

export function boqQuantityLabel(r: BoqRow): string {
  const q = r.quantity.toLocaleString('en-IN');
  if (r.unit === 'm²') return `${q} m²`;
  if (r.lengthM != null) return `${q} (${Math.round(r.lengthM).toLocaleString('en-IN')} m hedgerow)`;
  if (r.areaM2 != null) return `${q} (${Math.round(r.areaM2).toLocaleString('en-IN')} m²)`;
  return q;
}

export function computeBoq(
  placements: PlantPlacement[],
  masses: MassPlanting[],
  speciesById: Map<string, SpeciesRecord>,
  zoneNames: Map<string, string>,
  rates: Record<string, number>,
  language = 'gujarati',
): BoqRow[] {
  const rows = new Map<string, BoqRow>();
  const get = (sp: SpeciesRecord, layer: Layer, unit: 'nos' | 'm²') => {
    const key = `${sp.id}|${unit}`;
    let row = rows.get(key);
    if (!row) {
      row = {
        speciesId: sp.id, scientificName: sp.scientificName, commonName: sp.commonName,
        localName: sp.localNames[language] || sp.localNames.gujarati || sp.localNames.hindi || '', layer, size: sp.plantingSize ?? '',
        spacingM: spacingFor(sp), quantity: 0, unit: 'nos', zones: [], rate: rates[sp.id] ?? 0, amount: 0,
        stock: STOCK_LABEL[propagationOf(sp)], notes: boqNotes(sp),
      };
      rows.set(key, row);
    }
    return row;
  };
  for (const p of placements) {
    const sp = speciesById.get(p.speciesId);
    if (!sp) continue;
    const row = get(sp, p.layer, 'nos');
    row.quantity++;
    const zn = zoneNames.get(p.zoneId);
    if (zn && !row.zones.includes(zn)) row.zones.push(zn);
  }
  for (const m of masses) {
    const sp = speciesById.get(m.speciesId);
    if (!sp) continue;
    // lawn grasses are laid by area (sods/sprigs); everything else, incl. vetiver slips, is counted per plant
    const byArea = sp.specialUses.includes('lawn');
    const row = get(sp, m.layer, 'm²');
    row.unit = byArea ? 'm²' : 'nos';
    row.quantity += byArea ? Math.round(m.areaM2) : m.quantity;
    if (m.lengthM != null) row.lengthM = (row.lengthM ?? 0) + m.lengthM;
    else row.areaM2 = (row.areaM2 ?? 0) + m.areaM2;
    const zn = zoneNames.get(m.zoneId);
    if (zn && !row.zones.includes(zn)) row.zones.push(zn);
  }
  const order: Record<Layer, number> = { canopy: 0, sub_canopy: 1, shrub: 2, groundcover: 3 };
  const list = [...rows.values()];
  for (const r of list) r.amount = Math.round(r.quantity * r.rate);
  return list.sort((a, b) => order[a.layer] - order[b.layer] || a.scientificName.localeCompare(b.scientificName));
}
