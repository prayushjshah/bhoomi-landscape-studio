import { useMemo } from 'react';
import { Vector3 } from 'three';
import { bilinear, type LocalFrame } from '../../../shared/geo';
import type { TerrainGrids } from '../../../shared/terrain';
import type { LonLat } from '../../../shared/types';
import { useStudio } from '../../store/studio';

export interface Sampler {
  frame: LocalFrame;
  grids: TerrainGrids;
  minElev: number;
  exag: number;
  /** world Y of the ground at a lon/lat */
  groundY(lonlat: LonLat): number;
  elevationAt(lonlat: LonLat): number;
  toWorld(lonlat: LonLat, lift?: number): Vector3;
  fromWorld(p: { x: number; z: number }): LonLat;
  size: number;
}

export function makeSampler(frame: LocalFrame, grids: TerrainGrids, exag: number): Sampler {
  let minElev = Infinity;
  for (let i = 0; i < grids.elevation.length; i++) minElev = Math.min(minElev, grids.elevation[i]);
  const elevationAt = (ll: LonLat) => {
    const [c, r] = frame.toGrid(ll, grids.n);
    return bilinear(grids.elevation, grids.n, c, r);
  };
  const groundY = (ll: LonLat) => (elevationAt(ll) - minElev) * exag;
  return {
    frame,
    grids,
    minElev,
    exag,
    groundY,
    elevationAt,
    toWorld(ll, lift = 0) {
      const [x, y] = frame.toLocal(ll);
      return new Vector3(x, groundY(ll) + lift, -y);
    },
    fromWorld(p) {
      return frame.toLonLat([p.x, -p.z]);
    },
    size: Math.max(frame.widthM, frame.heightM),
  };
}

export function useSampler(): Sampler | null {
  const frame = useStudio((s) => s.frame);
  const grids = useStudio((s) => s.grids);
  const exag = useStudio((s) => s.exaggeration);
  return useMemo(() => (frame && grids ? makeSampler(frame, grids, exag) : null), [frame, grids, exag]);
}
