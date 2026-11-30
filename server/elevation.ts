// Instant Mode elevation acquisition (Master PRD §9.2B).
// Default: AWS Terrain Tiles (Terrarium PNG, public, no key) — a few tile fetches
// cover a site in well under a second, instead of tens of thousands of point queries.
import { PNG } from 'pngjs';
import { boundsFromCenter, LocalFrame } from '../shared/geo';
import { fillNoData, smooth } from '../shared/terrain';
import type { AppSettings, SiteBounds } from '../shared/types';

export interface ElevationGridResult {
  grid: Float32Array;
  n: number;
  bounds: SiteBounds;
  nativeResolutionM: number;
  sourceDetail: string;
}

const tileCache = new Map<string, Float32Array>();

async function fetchWithRetry(url: string, init?: RequestInit, tries = 3): Promise<Response> {
  let lastErr: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(15000) });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 600 * (i + 1)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

async function terrariumTile(z: number, x: number, y: number): Promise<Float32Array> {
  const key = `${z}/${x}/${y}`;
  const hit = tileCache.get(key);
  if (hit) return hit;
  const res = await fetchWithRetry(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${key}.png`);
  if (!res.ok) throw new Error(`Terrain tile ${key} returned HTTP ${res.status}`);
  const png = PNG.sync.read(Buffer.from(await res.arrayBuffer()));
  const out = new Float32Array(256 * 256);
  for (let i = 0; i < 256 * 256; i++) {
    const o = i * 4;
    out[i] = png.data[o] * 256 + png.data[o + 1] + png.data[o + 2] / 256 - 32768;
  }
  if (tileCache.size > 256) tileCache.delete(tileCache.keys().next().value!);
  tileCache.set(key, out);
  return out;
}

const lonToPx = (lon: number, z: number) => ((lon + 180) / 360) * 256 * 2 ** z;
const latToPx = (lat: number, z: number) => {
  const s = Math.sin((lat * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256 * 2 ** z;
};

async function fromTerrarium(bounds: SiteBounds, n: number): Promise<ElevationGridResult> {
  const lat = (bounds.north + bounds.south) / 2;
  let z = 15;
  while (z > 5 && lonToPx(bounds.east, z) - lonToPx(bounds.west, z) > 2048) z--;
  const px0 = Math.floor(lonToPx(bounds.west, z)) - 1;
  const px1 = Math.ceil(lonToPx(bounds.east, z)) + 1;
  const py0 = Math.floor(latToPx(bounds.north, z)) - 1;
  const py1 = Math.ceil(latToPx(bounds.south, z)) + 1;
  const tiles = new Map<string, Float32Array>();
  const jobs: Promise<void>[] = [];
  for (let tx = Math.floor(px0 / 256); tx <= Math.floor(px1 / 256); tx++)
    for (let ty = Math.floor(py0 / 256); ty <= Math.floor(py1 / 256); ty++)
      jobs.push(terrariumTile(z, tx, ty).then((t) => void tiles.set(`${tx},${ty}`, t)));
  for (let i = 0; i < jobs.length; i += 8) await Promise.all(jobs.slice(i, i + 8));
  const pixel = (px: number, py: number) => {
    const tx = Math.floor(px / 256), ty = Math.floor(py / 256);
    const t = tiles.get(`${tx},${ty}`);
    if (!t) return NaN;
    return t[(py - ty * 256) * 256 + (px - tx * 256)];
  };
  const frame = new LocalFrame(bounds);
  const grid = new Float32Array(n * n);
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      const [lon, la] = frame.fromGrid(c, r, n);
      const fx = lonToPx(lon, z) - 0.5, fy = latToPx(la, z) - 0.5;
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      const ax = fx - x0, ay = fy - y0;
      grid[r * n + c] =
        (pixel(x0, y0) * (1 - ax) + pixel(x0 + 1, y0) * ax) * (1 - ay) + (pixel(x0, y0 + 1) * (1 - ax) + pixel(x0 + 1, y0 + 1) * ax) * ay;
    }
  const pixelM = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** z;
  const nativeResolutionM = Math.max(30, pixelM);
  return { grid, n, bounds, nativeResolutionM, sourceDetail: `AWS Terrain Tiles (Terrarium z${z}, SRTM-derived)` };
}

async function fromPointService(
  bounds: SiteBounds,
  n: number,
  sampleN: number,
  batch: number,
  fetchBatch: (pts: [number, number][]) => Promise<number[]>,
  delayMs: number,
): Promise<Float32Array> {
  const frame = new LocalFrame(bounds);
  const pts: [number, number][] = [];
  for (let r = 0; r < sampleN; r++)
    for (let c = 0; c < sampleN; c++) {
      const [lon, lat] = frame.fromGrid(c, r, sampleN);
      pts.push([lat, lon]);
    }
  const vals: number[] = [];
  for (let i = 0; i < pts.length; i += batch) {
    vals.push(...(await fetchBatch(pts.slice(i, i + batch))));
    if (i + batch < pts.length) await new Promise((r) => setTimeout(r, delayMs));
  }
  const coarse = Float32Array.from(vals);
  const grid = new Float32Array(n * n);
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      const cc = (c / (n - 1)) * (sampleN - 1), rr = (r / (n - 1)) * (sampleN - 1);
      const c0 = Math.min(Math.floor(cc), sampleN - 2), r0 = Math.min(Math.floor(rr), sampleN - 2);
      const fc = cc - c0, fr = rr - r0;
      const i = r0 * sampleN + c0;
      grid[r * n + c] = (coarse[i] * (1 - fc) + coarse[i + 1] * fc) * (1 - fr) + (coarse[i + sampleN] * (1 - fc) + coarse[i + sampleN + 1] * fc) * fr;
    }
  return grid;
}

async function fromOpenTopo(bounds: SiteBounds, n: number): Promise<ElevationGridResult> {
  const grid = await fromPointService(bounds, n, 20, 100, async (pts) => {
    const res = await fetchWithRetry(`https://api.opentopodata.org/v1/srtm30m?locations=${pts.map((p) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`).join('|')}`);
    const json = (await res.json()) as { status: string; results: { elevation: number | null }[]; error?: string };
    if (json.status !== 'OK') throw new Error(json.error ?? 'Open-Topo-Data error');
    return json.results.map((r) => (r.elevation == null ? NaN : r.elevation));
  }, 1100);
  return { grid, n, bounds, nativeResolutionM: 30, sourceDetail: 'Open-Topo-Data SRTM 30 m' };
}

async function fromGoogle(bounds: SiteBounds, n: number, key: string): Promise<ElevationGridResult> {
  const grid = await fromPointService(bounds, n, 32, 256, async (pts) => {
    const res = await fetchWithRetry(
      `https://maps.googleapis.com/maps/api/elevation/json?locations=${encodeURIComponent(pts.map((p) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`).join('|'))}&key=${encodeURIComponent(key)}`,
    );
    const json = (await res.json()) as { status: string; results: { elevation: number; resolution: number }[]; error_message?: string };
    if (json.status !== 'OK') throw new Error(json.error_message ?? `Google Elevation API: ${json.status}`);
    return json.results.map((r) => r.elevation);
  }, 50);
  return { grid, n, bounds, nativeResolutionM: 10, sourceDetail: 'Google Elevation API' };
}

export async function fetchElevationGrid(lat: number, lon: number, radiusM: number, s: AppSettings, n = 256) {
  const bounds = boundsFromCenter(lat, lon, radiusM);
  const order: AppSettings['elevationProvider'][] =
    s.elevationProvider === 'google' && s.googleElevationKey
      ? ['google', 'aws_terrain', 'opentopodata']
      : s.elevationProvider === 'opentopodata'
        ? ['opentopodata', 'aws_terrain']
        : ['aws_terrain', 'opentopodata', ...(s.googleElevationKey ? (['google'] as const) : [])];
  const errors: string[] = [];
  for (const p of order) {
    try {
      const r = p === 'google' ? await fromGoogle(bounds, n, s.googleElevationKey) : p === 'opentopodata' ? await fromOpenTopo(bounds, n) : await fromTerrarium(bounds, n);
      const dx = (radiusM * 2) / (n - 1);
      let grid = fillNoData(r.grid, n);
      // soften bilinear facets when the source is much coarser than the analysis grid
      const rad = Math.min(4, Math.floor(r.nativeResolutionM / dx / 4));
      if (rad >= 1) grid = smooth(grid, n, rad);
      const finite = grid.some((v) => v !== 0);
      if (!finite) throw new Error('no elevation values returned');
      if (p !== 'google') errors.push('SRTM-derived elevation is a surface model: in built-up or wooded areas it includes roofs and tree canopy, so slopes and hollows there may reflect structures rather than ground.');
      return { ...r, grid, warnings: errors };
    } catch (e) {
      errors.push(`${p}: ${(e as Error).message}`);
    }
  }
  throw new Error(`All elevation providers failed — ${errors.join('; ')}`);
}
