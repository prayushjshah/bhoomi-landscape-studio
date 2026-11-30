/// <reference lib="webworker" />
import { decodeFloat32 } from '../../shared/geo';
import { analyzeTerrain } from '../../shared/terrain';
import type { SiteData } from '../../shared/types';

self.onmessage = (e: MessageEvent<{ id: number; site: SiteData }>) => {
  const { id, site } = e.data;
  try {
    const grid = decodeFloat32(site.elevationGridB64);
    const { grids, summary } = analyzeTerrain(grid, site.demGridResolution, site.boundsWGS84, { nativeResolutionM: site.nativeResolutionM });
    const transfer = [grids.elevation, grids.filled, grids.slope, grids.aspect, grids.flowDir, grids.flowAcc, grids.wetness, grids.sun, grids.erosion, grids.tpi].map((a) => a.buffer);
    (self as unknown as Worker).postMessage({ id, grids, summary }, transfer);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: (err as Error).message });
  }
};
