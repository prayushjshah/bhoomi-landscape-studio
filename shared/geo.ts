import type { LonLat, SiteBounds } from './types';

const DEG = Math.PI / 180;

/** Metres per degree at a latitude (WGS84 series approximation). */
export function metersPerDegree(lat: number): { lon: number; lat: number } {
  const p = lat * DEG;
  return {
    lat: 111132.92 - 559.82 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p),
    lon: 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p),
  };
}

/** Local tangent-plane frame centred on the site: x east, y north, metres. */
export class LocalFrame {
  readonly lon0: number;
  readonly lat0: number;
  readonly mx: number;
  readonly my: number;
  constructor(readonly bounds: SiteBounds) {
    this.lon0 = (bounds.west + bounds.east) / 2;
    this.lat0 = (bounds.north + bounds.south) / 2;
    const m = metersPerDegree(this.lat0);
    this.mx = m.lon;
    this.my = m.lat;
  }
  toLocal([lon, lat]: LonLat): [number, number] {
    return [(lon - this.lon0) * this.mx, (lat - this.lat0) * this.my];
  }
  toLonLat([x, y]: [number, number]): LonLat {
    return [this.lon0 + x / this.mx, this.lat0 + y / this.my];
  }
  get widthM() {
    return (this.bounds.east - this.bounds.west) * this.mx;
  }
  get heightM() {
    return (this.bounds.north - this.bounds.south) * this.my;
  }
  /** Fractional grid coordinates (col, row) for a node-registered N×N grid. */
  toGrid([lon, lat]: LonLat, n: number): [number, number] {
    const b = this.bounds;
    return [((lon - b.west) / (b.east - b.west)) * (n - 1), ((b.north - lat) / (b.north - b.south)) * (n - 1)];
  }
  fromGrid(col: number, row: number, n: number): LonLat {
    const b = this.bounds;
    return [b.west + (col / (n - 1)) * (b.east - b.west), b.north - (row / (n - 1)) * (b.north - b.south)];
  }
}

export function boundsFromCenter(lat: number, lon: number, radiusM: number): SiteBounds {
  const m = metersPerDegree(lat);
  return {
    north: lat + radiusM / m.lat,
    south: lat - radiusM / m.lat,
    east: lon + radiusM / m.lon,
    west: lon - radiusM / m.lon,
  };
}

export function bilinear(grid: ArrayLike<number>, n: number, col: number, row: number): number {
  const c = Math.min(Math.max(col, 0), n - 1);
  const r = Math.min(Math.max(row, 0), n - 1);
  const c0 = Math.min(Math.floor(c), n - 2);
  const r0 = Math.min(Math.floor(r), n - 2);
  const fc = c - c0;
  const fr = r - r0;
  const i = r0 * n + c0;
  const a = grid[i];
  const b = grid[i + 1];
  const d = grid[i + n];
  const e = grid[i + n + 1];
  return (a * (1 - fc) + b * fc) * (1 - fr) + (d * (1 - fc) + e * fc) * fr;
}

export function pointInRing(x: number, y: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi) inside = !inside;
  }
  return inside;
}

export function ringArea(ring: [number, number][]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
  return Math.abs(a / 2);
}

export function ringCentroid(ring: [number, number][]): [number, number] {
  let x = 0;
  let y = 0;
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    x += (ring[j][0] + ring[i][0]) * f;
    y += (ring[j][1] + ring[i][1]) * f;
    a += f;
  }
  if (Math.abs(a) < 1e-9) {
    const n = ring.length || 1;
    return [ring.reduce((s, p) => s + p[0], 0) / n, ring.reduce((s, p) => s + p[1], 0) / n];
  }
  return [x / (3 * a), y / (3 * a)];
}

export function ringPerimeter(ring: [number, number][]): number {
  let p = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) p += Math.hypot(ring[i][0] - ring[j][0], ring[i][1] - ring[j][1]);
  return p;
}

export function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function distToRingEdge(x: number, y: number, ring: [number, number][]): number {
  let d = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    d = Math.min(d, distToSegment(x, y, ring[j][0], ring[j][1], ring[i][0], ring[i][1]));
  }
  return d;
}

export function ringsIntersect(a: [number, number][], b: [number, number][]): boolean {
  if (a.some((p) => pointInRing(p[0], p[1], b)) || b.some((p) => pointInRing(p[0], p[1], a))) return true;
  for (let i = 0, j = a.length - 1; i < a.length; j = i++) {
    for (let k = 0, l = b.length - 1; k < b.length; l = k++) {
      if (segmentsCross(a[j], a[i], b[l], b[k])) return true;
    }
  }
  return false;
}

function segmentsCross(p1: number[], p2: number[], p3: number[], p4: number[]): boolean {
  const d = (p2[0] - p1[0]) * (p4[1] - p3[1]) - (p2[1] - p1[1]) * (p4[0] - p3[0]);
  if (Math.abs(d) < 1e-12) return false;
  const u = ((p3[0] - p1[0]) * (p4[1] - p3[1]) - (p3[1] - p1[1]) * (p4[0] - p3[0])) / d;
  const v = ((p3[0] - p1[0]) * (p2[1] - p1[1]) - (p3[1] - p1[1]) * (p2[0] - p1[0])) / d;
  return u > 0 && u < 1 && v > 0 && v < 1;
}

/** Oriented minimum-area bounding rectangle via rotating the hull edges. Returns long-axis angle (rad). */
export function principalAxis(ring: [number, number][]): { angle: number; length: number; width: number } {
  let best = { angle: 0, length: 0, width: 0, area: Infinity };
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const ang = Math.atan2(ring[i][1] - ring[j][1], ring[i][0] - ring[j][0]);
    const c = Math.cos(-ang);
    const s = Math.sin(-ang);
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const [x, y] of ring) {
      const u = x * c - y * s;
      const v = x * s + y * c;
      minU = Math.min(minU, u); maxU = Math.max(maxU, u);
      minV = Math.min(minV, v); maxV = Math.max(maxV, v);
    }
    const w = maxU - minU;
    const h = maxV - minV;
    if (w * h < best.area) {
      best = w >= h ? { angle: ang, length: w, width: h, area: w * h } : { angle: ang + Math.PI / 2, length: h, width: w, area: w * h };
    }
  }
  return best;
}

export const COMPASS8 = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const COMPASS8_LONG = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export function compassIndex(deg: number): number {
  return Math.round((((deg % 360) + 360) % 360) / 45) % 8;
}

/** Seeded PRNG (mulberry32) so auto-placement is reproducible per zone. */
export function rng(seed: string | number): () => number {
  let h = typeof seed === 'number' ? seed : 1779033703;
  if (typeof seed === 'string') for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 3432918353) ^ (h >>> 13);
  return () => {
    h |= 0;
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function encodeFloat32(arr: Float32Array): string {
  const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function decodeFloat32(b64: string): Float32Array {
  let bytes: Uint8Array;
  if (typeof Buffer !== 'undefined') bytes = new Uint8Array(Buffer.from(b64, 'base64'));
  else {
    const s = atob(b64);
    bytes = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  }
  return new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4));
}
