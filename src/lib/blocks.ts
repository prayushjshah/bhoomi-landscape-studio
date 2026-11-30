// Client side of the parametric tree-block library (tools/tree_blocks, built by
// the server into data/blocks/web). Loads the index once per build, and each
// species' plan symbols and low-poly GLB on demand, with caching.
import { useEffect, useState } from 'react';
import { BufferAttribute, BufferGeometry, Color, Mesh, MeshStandardMaterial, ShapeUtils, Vector2, type Material } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { SpeciesRecord } from '../../shared/types';

export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
const SEASONS: Season[] = ['spring', 'summer', 'autumn', 'winter'];

export interface BlockEntry {
  i: number;
  sci: string;
  a: string;
  label: string;
  root: string;
  h: number;
  s: number;
  months: Record<Season, number[]>;
  scenes: Season[];
  glb: string;
  plan: string;
}

interface BlockIndex {
  generatedAt: string;
  count: number;
  species: Record<string, BlockEntry>;
}

export interface PlanItem {
  l: string;
  k: 'p' | 'c';
  p?: number[];
  c?: 1;
  w?: number[];
  x?: number;
  y?: number;
  r?: number;
  f?: string;
}

export interface BlockPart {
  geometry: BufferGeometry;
  material: Material;
}

const BASE = '/api/blocks/files/';
let indexKey = '';
let indexPromise: Promise<BlockIndex | null> | null = null;
const planCache = new Map<string, Promise<Record<Season, PlanItem[]>>>();
const glbCache = new Map<string, Promise<BlockPart[][]>>();

function loadIndex(key: string): Promise<BlockIndex | null> {
  if (indexPromise && key === indexKey) return indexPromise;
  indexKey = key;
  planCache.clear();
  glbCache.clear();
  indexPromise = fetch(`${BASE}index.json`, { cache: 'no-cache', credentials: 'same-origin' })
    .then((r) => (r.ok ? (r.json() as Promise<BlockIndex>) : null))
    .catch(() => null);
  return indexPromise;
}

/** The block index for the current build (`key` = the server's generatedAt, so a rebuild reloads it). */
export function useBlockIndex(key: string | null | undefined): BlockIndex | null {
  const [idx, setIdx] = useState<BlockIndex | null>(null);
  useEffect(() => {
    if (!key) return setIdx(null);
    let live = true;
    void loadIndex(key).then((v) => live && setIdx(v));
    return () => {
      live = false;
    };
  }, [key]);
  return idx;
}

export function usePlanItems(entry: BlockEntry | undefined): Record<Season, PlanItem[]> | null {
  const [v, setV] = useState<Record<Season, PlanItem[]> | null>(null);
  useEffect(() => {
    if (!entry) return setV(null);
    let live = true;
    let p = planCache.get(entry.plan);
    if (!p) {
      p = fetch(`${BASE}${entry.plan}?v=${encodeURIComponent(indexKey)}`, { credentials: 'same-origin' }).then((r) => {
        if (!r.ok) throw new Error(`plan ${r.status}`);
        return r.json();
      });
      planCache.set(entry.plan, p);
    }
    p.then((x) => live && setV(x)).catch(() => live && setV(null));
    return () => {
      live = false;
    };
  }, [entry]);
  return v;
}

const loader = new GLTFLoader();

/** Meshes of each glTF scene (one scene per season), flattened to geometry + material pairs. */
export function useBlockModel(entry: BlockEntry | undefined): BlockPart[][] | null {
  const [v, setV] = useState<BlockPart[][] | null>(null);
  useEffect(() => {
    if (!entry) return setV(null);
    let live = true;
    let p = glbCache.get(entry.glb);
    if (!p) {
      p = loader.loadAsync(`${BASE}${entry.glb}?v=${encodeURIComponent(indexKey)}`).then((gltf) =>
        gltf.scenes.map((scene) => {
          const parts: BlockPart[] = [];
          scene.updateMatrixWorld(true);
          scene.traverse((o) => {
            const m = o as Mesh;
            if (!m.isMesh) return;
            const g = m.geometry.clone().applyMatrix4(m.matrixWorld);
            const src = m.material as MeshStandardMaterial;
            parts.push({ geometry: g, material: new MeshStandardMaterial({ color: src.color, roughness: 0.92, metalness: 0 }) });
          });
          return parts;
        }),
      );
      glbCache.set(entry.glb, p);
    }
    p.then((x) => live && setV(x)).catch(() => live && setV(null));
    return () => {
      live = false;
    };
  }, [entry]);
  return v;
}

// ---- season calendar: same rules as the generator's season_calendar() ----
function largestCyclicBlock(months: number[]): number[] {
  const ms = new Set(months);
  let best: number[] = [];
  for (const start of [...ms].sort((a, b) => a - b)) {
    if (ms.has(((start - 2 + 12) % 12) + 1) && ms.size < 12) continue;
    const run: number[] = [];
    let m = start;
    while (ms.has(m) && run.length < 12) {
      run.push(m);
      m = (m % 12) + 1;
    }
    if (run.length > best.length) best = run;
  }
  return best;
}

/** Which seasonal state of a block to show in a given month, from the species' own leafless window. */
export function seasonForMonth(sp: SpeciesRecord, month: number): Season {
  const leafless = sp.deciduousMonths ?? [];
  if (!leafless.length) return month >= 3 && month <= 5 ? 'spring' : month >= 6 && month <= 8 ? 'summer' : month >= 9 && month <= 11 ? 'autumn' : 'winter';
  const block = largestCyclicBlock(leafless).slice(0, 9);
  if (!block.length) return 'summer';
  const start = block[0], end = block[block.length - 1];
  if (block.includes(month)) return 'winter';
  const after = [(end % 12) + 1, ((end + 1) % 12) + 1];
  const before = [((start - 3 + 12) % 12) + 1, ((start - 2 + 12) % 12) + 1];
  if (after.includes(month)) return 'spring';
  if (before.includes(month)) return 'autumn';
  return 'summer';
}

export function sceneIndex(entry: BlockEntry, season: Season): number {
  const i = (entry.scenes ?? SEASONS).indexOf(season);
  return i >= 0 ? i : 1;
}

// ---- plan symbol geometry ----
const LAYER_ORDER = ['root', 'trunk', 'crown', 'frond', 'crown_winter', 'limb', 'stem_green', 'flower'];
const LAYER_INK: Record<string, string> = {
  crown: '#2f5f36', crown_winter: '#8a8a80', trunk: '#5a4633', limb: '#5b4a3a', stem_green: '#4f7a3a', frond: '#3f6b3a', root: '#7d6a55', flower: '#b0306f',
};

/**
 * One merged, vertex-coloured (RGBA) geometry for a plan symbol, lying in the
 * XZ plane (world X = east, Z = −north), drawn in the SVG sheet's layer order.
 */
export function buildPlanGeometry(items: PlanItem[], radius: number, tree: boolean): BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const c = new Color();
  const push = (x: number, y: number, rgba: [number, number, number, number]) => {
    pos.push(x, 0, -y);
    col.push(...rgba);
    return pos.length / 3 - 1;
  };
  const rgba = (hex: string, a: number, lighten = 0, darken = 1): [number, number, number, number] => {
    c.set(hex);
    if (lighten) c.lerp(new Color('#ffffff'), lighten);
    c.multiplyScalar(darken);
    return [c.r, c.g, c.b, a];
  };
  const lineW = Math.max(0.05, radius * 0.035);
  const ribbon = (pts: number[], widths: number[] | null, closed: boolean, color: [number, number, number, number], minW: number) => {
    const n = pts.length / 2;
    if (n < 2) return;
    const count = closed ? n + 1 : n;
    const at = (i: number) => [pts[(i % n) * 2], pts[(i % n) * 2 + 1]];
    for (let i = 0; i < count - 1; i++) {
      const [ax, ay] = at(i), [bx, by] = at(i + 1);
      const dx = bx - ax, dy = by - ay;
      const l = Math.hypot(dx, dy) || 1;
      const nx = -dy / l, ny = dx / l;
      const wa = Math.max(minW, widths ? widths[i % n] : minW) / 2, wb = Math.max(minW, widths ? widths[(i + 1) % n] : minW) / 2;
      const a0 = push(ax + nx * wa, ay + ny * wa, color), a1 = push(ax - nx * wa, ay - ny * wa, color);
      const b0 = push(bx + nx * wb, by + ny * wb, color), b1 = push(bx - nx * wb, by - ny * wb, color);
      idx.push(a0, b0, a1, a1, b0, b1);
    }
  };
  const disc = (x: number, y: number, r: number, color: [number, number, number, number]) => {
    const c0 = push(x, y, color);
    const seg = 16;
    const first = pos.length / 3;
    for (let k = 0; k < seg; k++) push(x + Math.cos((k / seg) * Math.PI * 2) * r, y + Math.sin((k / seg) * Math.PI * 2) * r, color);
    for (let k = 0; k < seg; k++) idx.push(c0, first + ((k + 1) % seg), first + k);
  };
  const fillPoly = (pts: number[], color: [number, number, number, number]) => {
    const contour: Vector2[] = [];
    for (let i = 0; i < pts.length; i += 2) contour.push(new Vector2(pts[i], pts[i + 1]));
    if (ShapeUtils.isClockWise(contour)) contour.reverse();
    const first = pos.length / 3;
    for (const v of contour) push(v.x, v.y, color);
    for (const [a, b, d] of ShapeUtils.triangulateShape(contour, [])) idx.push(first + a, first + d, first + b);
  };
  const sorted = [...items].sort((a, b) => LAYER_ORDER.indexOf(a.l) - LAYER_ORDER.indexOf(b.l));
  for (const it of sorted) {
    const ink = LAYER_INK[it.l] ?? '#555555';
    if (it.k === 'c') {
      disc(it.x ?? 0, it.y ?? 0, Math.max(it.r ?? 0.05, it.l === 'trunk' ? radius * 0.05 : 0.04), rgba(it.f ?? ink, it.l === 'flower' ? 0.95 : 1));
      continue;
    }
    const pts = it.p ?? [];
    if (it.c && it.f && (it.l === 'crown' || it.l === 'frond')) {
      fillPoly(pts, rgba(it.f, tree ? 0.6 : 0.82, tree ? 0.3 : 0.12));
      ribbon(pts, null, true, rgba(it.f, 1, 0, tree ? 0.45 : 0.6), it.l === 'frond' ? lineW * 0.5 : lineW);
    } else if (it.c && it.f) {
      fillPoly(pts, rgba(it.f, 0.95));
    } else if (it.l === 'crown_winter') {
      ribbon(pts, null, !!it.c, rgba(ink, 0.9), lineW * 0.7);
    } else {
      ribbon(pts, it.w ?? null, !!it.c, rgba(ink, 1), it.l === 'limb' ? radius * 0.02 : lineW);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(col), 4));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}
