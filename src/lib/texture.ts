// Paints everything that should be "draped" on the terrain into one canvas:
// analysis layer, contours, drainage, zone fills, groundcover hatching.
import { contours as d3contours } from 'd3-contour';
import type { LocalFrame } from '../../shared/geo';
import { niceContourInterval } from '../../shared/terrain';
import type { TerrainGrids } from '../../shared/terrain';
import type { InterventionZone, MassPlanting, SiteBounds, SpeciesRecord } from '../../shared/types';
import type { BaseLayer } from '../store/studio';

type RGB = [number, number, number];

const hex = (h: string): RGB => {
  const v = parseInt(h.replace('#', ''), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
};

function ramp(stops: [number, string][]) {
  const s = stops.map(([t, c]) => [t, hex(c)] as [number, RGB]);
  return (t: number): RGB => {
    if (t <= s[0][0]) return s[0][1];
    for (let i = 1; i < s.length; i++) {
      if (t <= s[i][0]) {
        const k = (t - s[i - 1][0]) / (s[i][0] - s[i - 1][0]);
        const a = s[i - 1][1], b = s[i][1];
        return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
      }
    }
    return s[s.length - 1][1];
  };
}

export const RAMPS = {
  elevation: ramp([[0, '#3f7d5a'], [0.25, '#8fb66e'], [0.5, '#e2d99b'], [0.75, '#c9a071'], [1, '#8e6a52']]),
  wetness: ramp([[0, '#f2efe6'], [0.45, '#cfe0e6'], [0.7, '#7fb3d5'], [1, '#1f5f99']]),
  sun: ramp([[0, '#3d4f7a'], [0.55, '#8f9fb8'], [0.85, '#f3e2a6'], [1, '#f2b94b'], [1.25, '#dd6b2c']]),
  erosion: ramp([[0, '#e8e6de'], [0.35, '#efd9a0'], [0.6, '#e39a55'], [1, '#b3392b']]),
  shaded: ramp([[0, '#d9dccf'], [1, '#c8cdb9']]),
};

export const SLOPE_CLASSES: { max: number; color: string; label: string }[] = [
  { max: 2, color: '#eef1e6', label: '< 2°' },
  { max: 8, color: '#cfe1b4', label: '2–8°' },
  { max: 15, color: '#f0d77a', label: '8–15°' },
  { max: 30, color: '#e5904c', label: '15–30°' },
  { max: 90, color: '#b8412f', label: '> 30°' },
];

export const ASPECT_COLORS = ['#5b7fbf', '#6fa3a8', '#8fbf78', '#d8c95e', '#e39a4c', '#d9695a', '#b56aa6', '#7a6fc0'];

export interface PaintInput {
  grids: TerrainGrids;
  frame: LocalFrame;
  baseLayer: BaseLayer;
  overlays: { contours: boolean; drainage: boolean; zones: boolean };
  drainageLines: [number, number][][];
  zones: InterventionZone[];
  masses: MassPlanting[];
  speciesById: Map<string, SpeciesRecord>;
  selectedZoneId: string | null;
  imagery: HTMLCanvasElement | null;
  planStyle: boolean;
}

export const TEXTURE_SIZE = 2048;

export function paintTerrain(canvas: HTMLCanvasElement, input: PaintInput) {
  const S = canvas.width;
  const ctx = canvas.getContext('2d')!;
  const { grids, frame } = input;
  const n = grids.n;
  ctx.clearRect(0, 0, S, S);

  // ---- base layer at grid resolution, upscaled ----
  const small = document.createElement('canvas');
  small.width = n;
  small.height = n;
  const sctx = small.getContext('2d')!;
  const img = sctx.createImageData(n, n);
  let minE = Infinity, maxE = -Infinity;
  for (let i = 0; i < n * n; i++) (minE = Math.min(minE, grids.elevation[i])), (maxE = Math.max(maxE, grids.elevation[i]));
  const relief = maxE - minE || 1;
  const az = (315 * Math.PI) / 180, alt = (40 * Math.PI) / 180;
  for (let i = 0; i < n * n; i++) {
    const slope = (grids.slope[i] * Math.PI) / 180;
    const aspect = grids.aspect[i] < 0 ? 0 : (grids.aspect[i] * Math.PI) / 180;
    const hs = Math.max(0, Math.cos(alt) * Math.cos(slope) + Math.sin(alt) * Math.sin(slope) * Math.cos(az - aspect));
    const shade = 0.72 + 0.28 * hs;
    let c: RGB;
    switch (input.baseLayer) {
      case 'elevation':
        c = RAMPS.elevation((grids.elevation[i] - minE) / relief).map((v) => v * shade) as RGB;
        break;
      case 'slope': {
        const cls = SLOPE_CLASSES.find((k) => grids.slope[i] < k.max) ?? SLOPE_CLASSES[4];
        c = hex(cls.color).map((v) => v * (0.85 + 0.15 * hs)) as RGB;
        break;
      }
      case 'aspect':
        c = grids.aspect[i] < 0 ? [226, 226, 220] : hex(ASPECT_COLORS[Math.round(grids.aspect[i] / 45) % 8]).map((v) => v * (0.85 + 0.15 * hs)) as RGB;
        break;
      case 'wetness':
        c = RAMPS.wetness(grids.wetness[i]).map((v) => v * (0.9 + 0.1 * hs)) as RGB;
        break;
      case 'sun':
        c = RAMPS.sun(grids.sun[i]);
        break;
      case 'erosion':
        c = RAMPS.erosion(grids.erosion[i]).map((v) => v * (0.88 + 0.12 * hs)) as RGB;
        break;
      default: {
        const t = (grids.elevation[i] - minE) / relief;
        c = RAMPS.shaded(t).map((v) => v * (input.planStyle ? 0.7 + 0.3 * hs : shade)) as RGB;
      }
    }
    const o = i * 4;
    img.data[o] = c[0];
    img.data[o + 1] = c[1];
    img.data[o + 2] = c[2];
    img.data[o + 3] = 255;
  }
  sctx.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // node-registered grid: pixel centres sit on the edges → stretch half a pixel beyond
  const half = S / (n - 1) / 2;
  ctx.drawImage(small, -half, -half, S + 2 * half, S + 2 * half);
  if (input.baseLayer === 'imagery' && input.imagery) ctx.drawImage(input.imagery, 0, 0, S, S);

  const toPx = (lonlat: [number, number]): [number, number] => {
    const [c, r] = frame.toGrid(lonlat, n);
    return [(c / (n - 1)) * S, (r / (n - 1)) * S];
  };
  const pxPerM = S / frame.widthM;

  // ---- contours ----
  if (input.overlays.contours && relief > 0.3) {
    const interval = niceContourInterval(relief);
    const start = Math.ceil(minE / interval) * interval;
    const levels: number[] = [];
    for (let v = start; v <= maxE; v += interval) levels.push(Math.round(v * 1000) / 1000);
    const values = Array.from(grids.elevation);
    const polys = d3contours().size([n, n]).thresholds(levels).smooth(true)(values);
    const dark = input.baseLayer === 'imagery';
    for (const mp of polys) {
      const major = Math.abs(mp.value / (interval * 5) - Math.round(mp.value / (interval * 5))) < 1e-6;
      ctx.strokeStyle = dark ? (major ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.4)') : major ? 'rgba(70,64,50,0.55)' : 'rgba(70,64,50,0.26)';
      ctx.lineWidth = (major ? 4.2 : 2.3) * (S / 2048);
      ctx.beginPath();
      for (const poly of mp.coordinates)
        for (const ring of poly) {
          let first = true;
          for (const [x, y] of ring) {
            // skip the artificial edges d3-contour adds along the grid border
            const onEdge = x <= 0.5 || y <= 0.5 || x >= n - 0.5 || y >= n - 0.5;
            const px = ((x - 0.5) / (n - 1)) * S, py = ((y - 0.5) / (n - 1)) * S;
            if (onEdge) {
              first = true;
              continue;
            }
            if (first) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
            first = false;
          }
        }
      ctx.stroke();
    }
  }

  // ---- drainage ----
  if (input.overlays.drainage) {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const line of input.drainageLines) {
      ctx.beginPath();
      chaikin(line, 3).forEach((p, i) => {
        const [x, y] = toPx(p);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 9 * (S / 2048);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(46,118,178,0.9)';
      ctx.lineWidth = 4.8 * (S / 2048);
      ctx.stroke();
    }
  }

  // ---- zones (later zones win overlaps; keep-outs always win) ----
  if (input.overlays.zones && input.zones.length) {
    const off = document.createElement('canvas');
    off.width = S;
    off.height = S;
    const octx = off.getContext('2d')!;
    const path = (c: CanvasRenderingContext2D, z: InterventionZone) => {
      c.beginPath();
      z.polygon.forEach((p, i) => {
        const [x, y] = toPx(p);
        if (i === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      });
      c.closePath();
    };
    input.zones.forEach((z, zi) => {
      if (z.polygon.length < 3) return;
      octx.clearRect(0, 0, S, S);
      octx.save();
      path(octx, z);
      octx.clip();
      const selected = z.id === input.selectedZoneId;
      if (z.kind === 'keepout') {
        octx.fillStyle = 'rgba(120,124,118,0.28)';
        octx.fillRect(0, 0, S, S);
        hatch(octx, S, 'rgba(90,94,88,0.55)', 14 * (S / 2048), 1.4 * (S / 2048), 45);
      } else {
        const [r, g, b] = hex(z.color);
        octx.fillStyle = `rgba(${r},${g},${b},${selected ? 0.32 : 0.2})`;
        octx.fillRect(0, 0, S, S);
        const masses = input.masses.filter((m) => m.zoneId === z.id && !m.lines);
        if (masses.length) {
          const total = masses.reduce((s, m) => s + m.areaM2, 0);
          const lawn = z.intent.includes('open_lawn');
          const sp = input.speciesById.get(masses.sort((a, b) => b.areaM2 - a.areaM2)[0].speciesId);
          const col = sp?.foliageColorHex ?? '#6f9a52';
          const [cr, cg, cb] = hex(col);
          const density = Math.min(1, total / Math.max(1, effectiveAreaHint(z, frame)));
          if (lawn) stipple(octx, S, `rgba(${cr},${cg},${cb},0.55)`, Math.max(3, 0.6 * pxPerM), density, zi);
          else hatch(octx, S, `rgba(${cr * 0.8},${cg * 0.8},${cb * 0.8},${0.25 + 0.35 * density})`, Math.max(4, 0.9 * pxPerM), 1.1 * (S / 2048), 30);
        }
      }
      octx.restore();
      // erase areas owned by later zones / keep-outs
      octx.save();
      octx.globalCompositeOperation = 'destination-out';
      input.zones.forEach((o, oi) => {
        if (o.polygon.length < 3 || o.id === z.id) return;
        if (z.kind === 'keepout') return;
        if (o.kind === 'keepout' || oi > zi) {
          path(octx, o);
          octx.fill();
        }
      });
      octx.restore();
      ctx.drawImage(off, 0, 0);
    });

    // contour hedgerows (vetiver-system rows) drawn as dashed planting lines
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const m of input.masses) {
      if (!m.lines?.length) continue;
      const sp = input.speciesById.get(m.speciesId);
      const [r, g, b] = hex(sp?.foliageColorHex ?? '#5d7f4a');
      const w = Math.max(3 * (S / 2048), 1.2 * pxPerM);
      ctx.setLineDash([w * 0.9, w * 0.6]);
      ctx.strokeStyle = `rgba(${Math.round(r * 0.7)},${Math.round(g * 0.7)},${Math.round(b * 0.7)},0.9)`;
      ctx.lineWidth = w;
      for (const line of m.lines) {
        ctx.beginPath();
        line.forEach((p, i) => {
          const [x, y] = toPx(p);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

/** Corner-cutting smoothing so D8 staircase flow paths read as natural channels. */
function chaikin(pts: [number, number][], iterations: number): [number, number][] {
  let out = pts;
  for (let k = 0; k < iterations && out.length > 2; k++) {
    const next: [number, number][] = [out[0]];
    for (let i = 0; i < out.length - 1; i++) {
      const [ax, ay] = out[i];
      const [bx, by] = out[i + 1];
      next.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]);
    }
    next.push(out[out.length - 1]);
    out = next;
  }
  return out;
}

function effectiveAreaHint(z: InterventionZone, frame: LocalFrame) {
  const ring = z.polygon.map((p) => frame.toLocal(p));
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
  return Math.abs(a / 2);
}

function hatch(ctx: CanvasRenderingContext2D, S: number, color: string, gap: number, width: number, angleDeg: number) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.translate(S / 2, S / 2);
  ctx.rotate((angleDeg * Math.PI) / 180);
  ctx.beginPath();
  const R = S * 0.75;
  for (let x = -R; x <= R; x += gap) {
    ctx.moveTo(x, -R);
    ctx.lineTo(x, R);
  }
  ctx.stroke();
  ctx.restore();
}

function stipple(ctx: CanvasRenderingContext2D, S: number, color: string, gap: number, density: number, seed: number) {
  ctx.save();
  ctx.fillStyle = color;
  let h = 2166136261 ^ seed;
  const rnd = () => ((h = Math.imul(h ^ (h >>> 13), 1597334677)) >>> 0) / 4294967296;
  const r = Math.max(0.8, gap * 0.14);
  for (let y = 0; y < S; y += gap)
    for (let x = 0; x < S; x += gap) {
      if (rnd() > 0.35 + 0.6 * density) continue;
      ctx.beginPath();
      ctx.arc(x + rnd() * gap, y + rnd() * gap, r, 0, Math.PI * 2);
      ctx.fill();
    }
  ctx.restore();
}

// ---- satellite imagery (Esri World Imagery via server proxy) ----
const imageryCache = new Map<string, Promise<HTMLCanvasElement>>();

export function loadImagery(bounds: SiteBounds, size = TEXTURE_SIZE): Promise<HTMLCanvasElement> {
  const key = `${bounds.north},${bounds.south},${bounds.east},${bounds.west}`;
  const hit = imageryCache.get(key);
  if (hit) return hit;
  const job = (async () => {
    const lonPx = (lon: number, z: number) => ((lon + 180) / 360) * 256 * 2 ** z;
    const latPx = (lat: number, z: number) => {
      const s = Math.sin((lat * Math.PI) / 180);
      return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256 * 2 ** z;
    };
    let z = 19;
    while (z > 3 && lonPx(bounds.east, z) - lonPx(bounds.west, z) > size * 1.2) z--;
    const x0 = lonPx(bounds.west, z), x1 = lonPx(bounds.east, z);
    const y0 = latPx(bounds.north, z), y1 = latPx(bounds.south, z);
    const tiles: Promise<{ img: HTMLImageElement; tx: number; ty: number } | null>[] = [];
    for (let tx = Math.floor(x0 / 256); tx <= Math.floor(x1 / 256); tx++)
      for (let ty = Math.floor(y0 / 256); ty <= Math.floor(y1 / 256); ty++)
        tiles.push(
          new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => resolve({ img, tx, ty });
            img.onerror = () => resolve(null);
            img.src = `/api/tiles/imagery/${z}/${tx}/${ty}`;
          }),
        );
    const loaded = (await Promise.all(tiles)).filter(Boolean) as { img: HTMLImageElement; tx: number; ty: number }[];
    if (!loaded.length) throw new Error('imagery unavailable');
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const sx = size / (x1 - x0), sy = size / (y1 - y0);
    for (const t of loaded) ctx.drawImage(t.img, (t.tx * 256 - x0) * sx, (t.ty * 256 - y0) * sy, 256 * sx + 0.5, 256 * sy + 0.5);
    return canvas;
  })();
  imageryCache.set(key, job);
  job.catch(() => imageryCache.delete(key));
  return job;
}

/** Small legend-ready canvas of one analysis layer (used by the PDF report). */
export function layerSnapshot(grids: TerrainGrids, frame: LocalFrame, layer: BaseLayer, drainageLines: [number, number][][], size = 700): string {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  paintTerrain(c, {
    grids, frame, baseLayer: layer, overlays: { contours: layer === 'elevation', drainage: layer === 'wetness', zones: false },
    drainageLines, zones: [], masses: [], speciesById: new Map(), selectedZoneId: null, imagery: null, planStyle: true,
  });
  return c.toDataURL('image/jpeg', 0.85);
}
