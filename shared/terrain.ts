// Terrain Intelligence Engine (Master PRD §9.4). Pure functions over a
// node-registered N×N elevation grid (row 0 = north, col 0 = west).
import { sunPosition } from './sun';
import { COMPASS8, COMPASS8_LONG, compassIndex, LocalFrame } from './geo';
import type { LonLat, LowPoint, SiteBounds, TerrainSummary } from './types';

export interface TerrainGrids {
  n: number;
  elevation: Float32Array;
  filled: Float32Array;
  slope: Float32Array; // degrees
  aspect: Float32Array; // degrees clockwise from north, -1 for flat
  flowDir: Int32Array; // downstream cell index, -1 = leaves grid
  flowAcc: Float32Array; // upstream cells incl. self
  wetness: Float32Array; // 0-1 normalised TWI
  sun: Float32Array; // 0-~1.3, 1 = flat open ground
  erosion: Float32Array; // 0-1 terrain-only erosion index
  tpi: Float32Array; // metres above neighbourhood mean (+ridge / -valley)
  streamThreshold: number;
}

export interface TerrainAnalysis {
  grids: TerrainGrids;
  summary: TerrainSummary;
}

const SQ2 = Math.SQRT2;
const NB_DR = [-1, -1, -1, 0, 0, 1, 1, 1];
const NB_DC = [-1, 0, 1, -1, 1, -1, 0, 1];

class MinHeap {
  private idx: Int32Array;
  private pri: Float64Array;
  size = 0;
  constructor(cap: number) {
    this.idx = new Int32Array(cap);
    this.pri = new Float64Array(cap);
  }
  push(i: number, p: number) {
    if (this.size >= this.idx.length) {
      const ni = new Int32Array(this.idx.length * 2);
      ni.set(this.idx);
      const np = new Float64Array(this.pri.length * 2);
      np.set(this.pri);
      this.idx = ni;
      this.pri = np;
    }
    let k = this.size++;
    while (k > 0) {
      const parent = (k - 1) >> 1;
      if (this.pri[parent] <= p) break;
      this.idx[k] = this.idx[parent];
      this.pri[k] = this.pri[parent];
      k = parent;
    }
    this.idx[k] = i;
    this.pri[k] = p;
  }
  pop(): number {
    const top = this.idx[0];
    const lastI = this.idx[--this.size];
    const lastP = this.pri[this.size];
    let k = 0;
    for (;;) {
      let c = 2 * k + 1;
      if (c >= this.size) break;
      if (c + 1 < this.size && this.pri[c + 1] < this.pri[c]) c++;
      if (this.pri[c] >= lastP) break;
      this.idx[k] = this.idx[c];
      this.pri[k] = this.pri[c];
      k = c;
    }
    this.idx[k] = lastI;
    this.pri[k] = lastP;
    return top;
  }
}

/** Replace NaN / nodata by iterative neighbour averaging. */
export function fillNoData(g: Float32Array, n: number, nodata = -9999): Float32Array {
  const out = Float32Array.from(g);
  let missing = 0;
  for (let i = 0; i < out.length; i++) if (!Number.isFinite(out[i]) || out[i] <= nodata + 1 || out[i] < -500) (out[i] = NaN), missing++;
  let guard = 0;
  while (missing > 0 && guard++ < n * 2) {
    const next = Float32Array.from(out);
    missing = 0;
    for (let r = 0; r < n; r++)
      for (let c = 0; c < n; c++) {
        const i = r * n + c;
        if (!Number.isNaN(out[i])) continue;
        let s = 0, k = 0;
        for (let d = 0; d < 8; d++) {
          const rr = r + NB_DR[d], cc = c + NB_DC[d];
          if (rr < 0 || cc < 0 || rr >= n || cc >= n) continue;
          const v = out[rr * n + cc];
          if (!Number.isNaN(v)) (s += v), k++;
        }
        if (k) next[i] = s / k;
        else missing++;
      }
    out.set(next);
  }
  for (let i = 0; i < out.length; i++) if (Number.isNaN(out[i])) out[i] = 0;
  return out;
}

/** Separable box blur — used to soften resampling facets from coarse sources. */
export function smooth(g: Float32Array, n: number, radius: number): Float32Array {
  if (radius < 1) return g;
  const tmp = new Float32Array(g.length);
  const out = new Float32Array(g.length);
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      let s = 0, k = 0;
      for (let d = -radius; d <= radius; d++) {
        const cc = c + d;
        if (cc >= 0 && cc < n) (s += g[r * n + cc]), k++;
      }
      tmp[r * n + c] = s / k;
    }
  for (let c = 0; c < n; c++)
    for (let r = 0; r < n; r++) {
      let s = 0, k = 0;
      for (let d = -radius; d <= radius; d++) {
        const rr = r + d;
        if (rr >= 0 && rr < n) (s += tmp[rr * n + c]), k++;
      }
      out[r * n + c] = s / k;
    }
  return out;
}

function priorityFlood(elev: Float32Array, n: number, epsilon: number): Float32Array {
  const filled = Float32Array.from(elev);
  const closed = new Uint8Array(n * n);
  const heap = new MinHeap(n * 4);
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      if (r === 0 || c === 0 || r === n - 1 || c === n - 1) {
        const i = r * n + c;
        closed[i] = 1;
        heap.push(i, filled[i]);
      }
    }
  while (heap.size) {
    const i = heap.pop();
    const r = (i / n) | 0;
    const c = i - r * n;
    for (let d = 0; d < 8; d++) {
      const rr = r + NB_DR[d], cc = c + NB_DC[d];
      if (rr < 0 || cc < 0 || rr >= n || cc >= n) continue;
      const j = rr * n + cc;
      if (closed[j]) continue;
      closed[j] = 1;
      if (filled[j] <= filled[i] + epsilon) filled[j] = filled[i] + epsilon;
      heap.push(j, filled[j]);
    }
  }
  return filled;
}

export function analyzeTerrain(
  elevationIn: Float32Array,
  n: number,
  bounds: SiteBounds,
  opts: { nativeResolutionM?: number } = {},
): TerrainAnalysis {
  const frame = new LocalFrame(bounds);
  const dx = frame.widthM / (n - 1);
  const dy = frame.heightM / (n - 1);
  const cellArea = dx * dy;
  const N2 = n * n;
  const elevation = fillNoData(elevationIn, n);

  // --- Slope & aspect (Horn 1981) ---
  const slope = new Float32Array(N2);
  const aspect = new Float32Array(N2);
  const gx = new Float32Array(N2); // dz/d(east)
  const gy = new Float32Array(N2); // dz/d(north)
  const at = (r: number, c: number) => elevation[Math.min(n - 1, Math.max(0, r)) * n + Math.min(n - 1, Math.max(0, c))];
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      const a = at(r - 1, c - 1), b = at(r - 1, c), cc = at(r - 1, c + 1);
      const d = at(r, c - 1), f = at(r, c + 1);
      const g = at(r + 1, c - 1), h = at(r + 1, c), ii = at(r + 1, c + 1);
      const dzdx = (cc + 2 * f + ii - (a + 2 * d + g)) / (8 * dx);
      const dzdy = (a + 2 * b + cc - (g + 2 * h + ii)) / (8 * dy);
      const i = r * n + c;
      gx[i] = dzdx;
      gy[i] = dzdy;
      const s = Math.atan(Math.hypot(dzdx, dzdy)) * (180 / Math.PI);
      slope[i] = s;
      aspect[i] = s < 0.5 ? -1 : ((Math.atan2(-dzdx, -dzdy) * 180) / Math.PI + 360) % 360;
    }

  // --- Hydrology: depression filling + D8 + accumulation ---
  const filledPlain = priorityFlood(elevation, n, 0);
  const filled = priorityFlood(elevation, n, 1e-4);
  const flowDir = new Int32Array(N2).fill(-1);
  const diag = Math.hypot(dx, dy);
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      const i = r * n + c;
      let best = -1, bestDrop = 0;
      for (let d = 0; d < 8; d++) {
        const rr = r + NB_DR[d], cc = c + NB_DC[d];
        if (rr < 0 || cc < 0 || rr >= n || cc >= n) continue;
        const j = rr * n + cc;
        const dist = NB_DR[d] && NB_DC[d] ? diag : NB_DR[d] ? dy : dx;
        const drop = (filled[i] - filled[j]) / dist;
        if (drop > bestDrop) (bestDrop = drop), (best = j);
      }
      flowDir[i] = best;
    }
  const order = new Uint32Array(N2);
  for (let i = 0; i < N2; i++) order[i] = i;
  order.sort((a, b) => filled[b] - filled[a]);
  const flowAcc = new Float32Array(N2).fill(1);
  for (let k = 0; k < N2; k++) {
    const i = order[k];
    const j = flowDir[i];
    if (j >= 0) flowAcc[j] += flowAcc[i];
  }

  // --- Topographic wetness index, normalised ---
  const twi = new Float32Array(N2);
  const contour = (dx + dy) / 2;
  for (let i = 0; i < N2; i++) {
    const tanB = Math.tan(Math.max(slope[i], 0.3) * (Math.PI / 180));
    twi[i] = Math.log((flowAcc[i] * cellArea) / contour / tanB);
  }
  // D8 on filled flats produces parallel banding; a light blur gives a more physical wetness surface
  const twiS = smooth(twi, n, Math.max(1, Math.round(n / 128)));
  const [t5, t95] = percentiles(twiS, [0.05, 0.98]);
  const wetness = new Float32Array(N2);
  for (let i = 0; i < N2; i++) wetness[i] = clamp01((twiS[i] - t5) / (t95 - t5 || 1));

  // --- Topographic position index (≈30 m neighbourhood) ---
  const rad = Math.max(2, Math.round(30 / Math.max(dx, 1e-6)));
  const tpi = new Float32Array(N2);
  const integral = new Float64Array((n + 1) * (n + 1));
  for (let r = 0; r < n; r++) {
    let row = 0;
    for (let c = 0; c < n; c++) {
      row += elevation[r * n + c];
      integral[(r + 1) * (n + 1) + c + 1] = integral[r * (n + 1) + c + 1] + row;
    }
  }
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      const r0 = Math.max(0, r - rad), r1 = Math.min(n, r + rad + 1);
      const c0 = Math.max(0, c - rad), c1 = Math.min(n, c + rad + 1);
      const sum = integral[r1 * (n + 1) + c1] - integral[r0 * (n + 1) + c1] - integral[r1 * (n + 1) + c0] + integral[r0 * (n + 1) + c0];
      tpi[r * n + c] = elevation[r * n + c] - sum / ((r1 - r0) * (c1 - c0));
    }

  // --- Sun exposure: annual-ish insolation proxy with terrain self-shadowing ---
  const sun = computeSunExposure(elevation, gx, gy, n, dx, dy, frame.lat0, frame.lon0);

  // --- Erosion index (terrain only; zone soil factor applied later) ---
  const erosion = new Float32Array(N2);
  for (let i = 0; i < N2; i++) {
    const sf = smoothstep(3, 25, slope[i]);
    const ff = clamp01(Math.log10(flowAcc[i] * cellArea) / 4);
    erosion[i] = clamp01(sf * (0.55 + 0.45 * ff));
  }

  const streamThreshold = Math.max(12, Math.round(Math.max(N2 * 0.015, 2500 / cellArea)));
  const grids: TerrainGrids = { n, elevation, filled, slope, aspect, flowDir, flowAcc, wetness, sun, erosion, tpi, streamThreshold };
  const summary = summarize(grids, frame, filledPlain, dx, dy, opts.nativeResolutionM ?? dx);
  return { grids, summary };
}

function computeSunExposure(
  elev: Float32Array,
  gx: Float32Array,
  gy: Float32Array,
  n: number,
  dx: number,
  dy: number,
  lat: number,
  lon: number,
): Float32Array {
  const N2 = n * n;
  const year = 2025;
  const suns: { e: number; nn: number; u: number; tanAlt: number }[] = [];
  const utcOffsetH = lon / 15;
  for (const [m, d] of [[2, 21], [5, 21], [8, 22], [11, 21]]) {
    for (let h = 7; h <= 17; h += 1.5) {
      const date = new Date(Date.UTC(year, m, d, 0, 0, 0) + (h - utcOffsetH) * 3600_000);
      const p = sunPosition(date, lat, lon);
      if (p.altitude <= 0.05) continue;
      suns.push({ e: p.east, nn: p.north, u: p.up, tanAlt: Math.tan(p.altitude) });
    }
  }
  let flatSum = 0;
  for (const s of suns) flatSum += s.u;
  let maxElev = -Infinity;
  for (let i = 0; i < N2; i++) maxElev = Math.max(maxElev, elev[i]);
  const out = new Float32Array(N2);
  const stride = n > 128 ? 2 : 1;
  const step = Math.max(dx, dy) * 1.5;
  for (let r = 0; r < n; r += stride)
    for (let c = 0; c < n; c += stride) {
      const i = r * n + c;
      const nx = -gx[i], ny = -gy[i];
      const len = Math.hypot(nx, ny, 1);
      let sum = 0;
      for (const s of suns) {
        let inc = (nx * s.e + ny * s.nn + s.u) / len;
        if (inc <= 0) continue;
        // march toward the sun to test terrain shadowing
        const h0 = elev[i];
        const hl = Math.hypot(s.e, s.nn) || 1;
        const ue = s.e / hl, un = s.nn / hl;
        for (let t = step; t < step * 60; t += step) {
          const rayH = h0 + t * s.tanAlt;
          if (rayH > maxElev) break;
          const cc = c + (ue * t) / dx;
          const rr = r - (un * t) / dy;
          if (cc < 0 || rr < 0 || cc > n - 1 || rr > n - 1) break;
          if (elev[Math.round(rr) * n + Math.round(cc)] > rayH + 0.25) {
            inc = 0;
            break;
          }
        }
        sum += inc;
      }
      out[i] = flatSum ? sum / flatSum : 1;
    }
  if (stride > 1)
    for (let r = 0; r < n; r++)
      for (let c = 0; c < n; c++) {
        if (r % stride === 0 && c % stride === 0) continue;
        const r0 = Math.min(r - (r % stride), n - 1 - ((n - 1) % stride));
        const c0 = Math.min(c - (c % stride), n - 1 - ((n - 1) % stride));
        out[r * n + c] = out[r0 * n + c0];
      }
  return out;
}

function summarize(g: TerrainGrids, frame: LocalFrame, filledPlain: Float32Array, dx: number, dy: number, nativeRes: number): TerrainSummary {
  const { n, elevation, slope, aspect, flowAcc, flowDir, erosion } = g;
  const N2 = n * n;
  const cellArea = dx * dy;
  let min = Infinity, max = -Infinity, sum = 0, minI = 0;
  for (let i = 0; i < N2; i++) {
    const v = elevation[i];
    if (v < min) (min = v), (minI = i);
    if (v > max) max = v;
    sum += v;
  }
  const mean = sum / N2;

  // slope stats
  const classes = { 'Flat <2°': 0, 'Gentle 2–8°': 0, 'Moderate 8–15°': 0, 'Steep 15–30°': 0, 'Very steep >30°': 0 };
  let slopeSum = 0, maxSlope = 0, steep = 0, eroding = 0;
  for (let i = 0; i < N2; i++) {
    const s = slope[i];
    slopeSum += s;
    maxSlope = Math.max(maxSlope, s);
    if (s < 2) classes['Flat <2°']++;
    else if (s < 8) classes['Gentle 2–8°']++;
    else if (s < 15) classes['Moderate 8–15°']++;
    else if (s < 30) classes['Steep 15–30°']++;
    else classes['Very steep >30°']++;
    if (s >= 15) steep++;
    if (erosion[i] > 0.5) eroding++;
  }
  const classesPct: Record<string, number> = {};
  for (const [k, v] of Object.entries(classes)) classesPct[k] = round1((v / N2) * 100);
  const [p90] = percentiles(slope, [0.9]);

  const aspectPct: Record<string, number> = { N: 0, NE: 0, E: 0, SE: 0, S: 0, SW: 0, W: 0, NW: 0, Flat: 0 };
  for (let i = 0; i < N2; i++) {
    if (aspect[i] < 0) aspectPct.Flat++;
    else aspectPct[COMPASS8[compassIndex(aspect[i])]]++;
  }
  for (const k of Object.keys(aspectPct)) aspectPct[k] = round1((aspectPct[k] / N2) * 100);

  // plane fit for overall fall
  let sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0;
  const halfW = frame.widthM / 2, halfH = frame.heightM / 2;
  for (let r = 0; r < n; r += 2)
    for (let c = 0; c < n; c += 2) {
      const x = (c / (n - 1)) * frame.widthM - halfW;
      const y = halfH - (r / (n - 1)) * frame.heightM;
      const z = elevation[r * n + c] - mean;
      sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z;
    }
  const det = sxx * syy - sxy * sxy || 1;
  const a = (sxz * syy - syz * sxy) / det;
  const b = (syz * sxx - sxz * sxy) / det;
  const downDeg = ((Math.atan2(-a, -b) * 180) / Math.PI + 360) % 360;
  const grad = Math.hypot(a, b);
  const ue = Math.abs(Math.sin((downDeg * Math.PI) / 180));
  const un = Math.abs(Math.cos((downDeg * Math.PI) / 180));
  const fallM = grad * (ue * frame.widthM + un * frame.heightM);
  const downIdx = compassIndex(downDeg);
  const fallDirection = `${COMPASS8_LONG[(downIdx + 4) % 8]} to ${COMPASS8_LONG[downIdx]}`;

  // drainage lines
  const isStream = (i: number) => flowAcc[i] >= g.streamThreshold;
  const hasStreamParent = new Uint8Array(N2);
  for (let i = 0; i < N2; i++) if (isStream(i) && flowDir[i] >= 0) hasStreamParent[flowDir[i]] = 1;
  const visited = new Uint8Array(N2);
  const lines: LonLat[][] = [];
  const heads: number[] = [];
  const onBorder = (i: number) => {
    const r = (i / n) | 0, c = i - r * n;
    return r === 0 || c === 0 || r === n - 1 || c === n - 1;
  };
  for (let i = 0; i < N2; i++) if (isStream(i) && !hasStreamParent[i] && !onBorder(i)) heads.push(i);
  heads.sort((p, q) => filledPlain[q] - filledPlain[p]);
  for (const h of heads) {
    const pts: LonLat[] = [];
    let i = h;
    let guard = 0;
    while (i >= 0 && guard++ < N2) {
      const r = (i / n) | 0;
      pts.push(frame.fromGrid(i - r * n, r, n));
      // stop where water leaves the site so flow doesn't trace along the grid edge
      if (visited[i] || onBorder(i)) break;
      visited[i] = 1;
      i = flowDir[i];
    }
    if (pts.length >= Math.max(4, n * 0.06)) lines.push(simplifyLine(pts, 1e-6));
  }
  lines.sort((p, q) => q.length - p.length);
  const drainageLines = lines.slice(0, 80);

  // low points: depressions + outlet + minimum
  const lowPoints: LowPoint[] = [];
  const depth = new Float32Array(N2);
  for (let i = 0; i < N2; i++) depth[i] = filledPlain[i] - elevation[i];
  const seen = new Uint8Array(N2);
  const minCells = Math.max(3, Math.round(25 / cellArea));
  for (let i = 0; i < N2; i++) {
    if (seen[i] || depth[i] < 0.02) continue;
    const stack = [i];
    seen[i] = 1;
    let count = 0, deepest = i, maxAcc = 0;
    while (stack.length) {
      const k = stack.pop()!;
      count++;
      if (depth[k] > depth[deepest]) deepest = k;
      maxAcc = Math.max(maxAcc, flowAcc[k]);
      const r = (k / n) | 0, c = k - r * n;
      for (let d = 0; d < 8; d++) {
        const rr = r + NB_DR[d], cc = c + NB_DC[d];
        if (rr < 0 || cc < 0 || rr >= n || cc >= n) continue;
        const j = rr * n + cc;
        if (!seen[j] && depth[j] >= 0.02) (seen[j] = 1), stack.push(j);
      }
    }
    if (depth[deepest] >= 0.15 && count >= minCells) {
      const r = (deepest / n) | 0;
      lowPoints.push({
        position: frame.fromGrid(deepest - r * n, r, n),
        elevation: round2(elevation[deepest]),
        depthM: round2(depth[deepest]),
        catchmentM2: Math.round(maxAcc * cellArea),
        kind: 'depression',
      });
    }
  }
  lowPoints.sort((p, q) => q.catchmentM2 * q.depthM - p.catchmentM2 * p.depthM);
  lowPoints.splice(5);
  let outlet = -1;
  for (let i = 0; i < N2; i++) if (flowDir[i] < 0 && (outlet < 0 || flowAcc[i] > flowAcc[outlet])) outlet = i;
  if (outlet >= 0 && flowAcc[outlet] > g.streamThreshold) {
    const r = (outlet / n) | 0;
    lowPoints.push({ position: frame.fromGrid(outlet - r * n, r, n), elevation: round2(elevation[outlet]), depthM: 0, catchmentM2: Math.round(flowAcc[outlet] * cellArea), kind: 'outlet' });
  }
  {
    const r = (minI / n) | 0;
    lowPoints.push({ position: frame.fromGrid(minI - r * n, r, n), elevation: round2(min), depthM: 0, catchmentM2: Math.round(flowAcc[minI] * cellArea), kind: 'minimum' });
  }

  // narrative
  const relief = max - min;
  const narrative: string[] = [];
  if (relief < 1.5 && grad < 0.004) {
    narrative.push(`The site is essentially level — only ${relief.toFixed(1)} m of relief across ${Math.round(frame.widthM)} × ${Math.round(frame.heightM)} m.`);
  } else {
    narrative.push(`This site falls roughly ${fallM.toFixed(1)} m from ${fallDirection}, with ${relief.toFixed(1)} m of total relief (${min.toFixed(1)}–${max.toFixed(1)} m).`);
  }
  narrative.push(`Mean slope is ${(slopeSum / N2).toFixed(1)}°; ${round1((steep / N2) * 100)}% of the area is steeper than 15°.`);
  const dep = lowPoints.find((p) => p.kind === 'depression');
  const primaryLow = dep ?? lowPoints.find((p) => p.kind === 'outlet') ?? lowPoints[lowPoints.length - 1];
  if (primaryLow) {
    const where = describeLocation(frame.toLocal(primaryLow.position), frame.widthM, frame.heightM);
    narrative.push(
      dep
        ? `A natural low point in the ${where} (≈${dep.depthM.toFixed(1)} m deep, draining ~${formatArea(dep.catchmentM2)}) is a strong candidate for water-retention or rain-garden planting.`
        : `Surface water collects toward the ${where} (draining ~${formatArea(primaryLow.catchmentM2)}); this is the natural spot for a bioswale or retention planting.`,
    );
  }
  if (drainageLines.length) narrative.push(`${drainageLines.length} concentrated drainage path${drainageLines.length > 1 ? 's' : ''} detected — keep these corridors planted or swaled rather than paved.`);
  if (eroding / N2 > 0.05) narrative.push(`${round1((eroding / N2) * 100)}% of the site shows elevated erosion risk on bare ground; prioritise deep-rooted, slope-stabilising species there.`);
  if (nativeRes > dx * 3)
    narrative.push(`Elevation source resolution is ~${Math.round(nativeRes)} m, so features smaller than that are interpolated — treat fine-scale slope and drainage as indicative.`);

  return {
    elevationStats: { min: round2(min), max: round2(max), mean: round2(mean), relief: round2(relief) },
    slopeStats: { meanDeg: round1(slopeSum / N2), p90Deg: round1(p90), maxDeg: round1(maxSlope), classesPct },
    fallDirection,
    fallM: round1(fallM),
    aspectPct,
    drainageLines,
    lowPoints,
    steepAreaPct: round1((steep / N2) * 100),
    erosionRiskPct: round1((eroding / N2) * 100),
    narrative,
    cellSizeM: [round2(dx), round2(dy)],
  };
}

function describeLocation([x, y]: [number, number], w: number, h: number): string {
  const fx = x / (w / 2), fy = y / (h / 2);
  const ns = fy > 0.33 ? 'north' : fy < -0.33 ? 'south' : '';
  const ew = fx > 0.33 ? 'east' : fx < -0.33 ? 'west' : '';
  const edge = Math.max(Math.abs(fx), Math.abs(fy)) > 0.75;
  if (!ns && !ew) return 'centre of the site';
  if (ns && ew) return `${ns}-${ew} ${edge ? 'corner' : 'quarter'}`;
  return `${ns || ew}ern ${edge ? 'edge' : 'part of the site'}`;
}

function simplifyLine(pts: LonLat[], tol: number): LonLat[] {
  if (pts.length <= 2) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let md = 0, mi = -1;
    for (let i = s + 1; i < e; i++) {
      const d = perpDist(pts[i], pts[s], pts[e]);
      if (d > md) (md = d), (mi = i);
    }
    if (md > tol && mi > 0) {
      keep[mi] = 1;
      stack.push([s, mi], [mi, e]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

function perpDist(p: LonLat, a: LonLat, b: LonLat) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l = Math.hypot(dx, dy) || 1e-12;
  return Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / l;
}

export function percentiles(arr: ArrayLike<number>, ps: number[]): number[] {
  const step = Math.max(1, Math.floor(arr.length / 20000));
  const sample: number[] = [];
  for (let i = 0; i < arr.length; i += step) if (Number.isFinite(arr[i])) sample.push(arr[i]);
  sample.sort((a, b) => a - b);
  return ps.map((p) => sample[Math.min(sample.length - 1, Math.max(0, Math.floor(p * (sample.length - 1))))] ?? 0);
}

export function niceContourInterval(relief: number): number {
  const target = relief / 14;
  const steps = [0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100];
  return steps.find((s) => s >= target) ?? 100;
}

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const round1 = (v: number) => Math.round(v * 10) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;
export function formatArea(m2: number): string {
  return m2 >= 10000 ? `${(m2 / 10000).toFixed(2)} ha` : `${Math.round(m2).toLocaleString('en-IN')} m²`;
}
