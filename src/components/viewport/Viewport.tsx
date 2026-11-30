import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { ACESFilmicToneMapping, Mesh, OrthographicCamera, PCFSoftShadowMap, Raycaster, Vector2, Vector3, WebGLRenderTarget } from 'three';
import { pointInRing } from '../../../shared/geo';
import type { LonLat } from '../../../shared/types';
import { useStudio, viewportApi } from '../../store/studio';
import { CameraRig } from './CameraRig';
import { Overlays } from './Overlays';
import { Plants } from './Plants';
import { useSampler, type Sampler } from './sampler';
import { SunRig } from './SunRig';
import { TerrainMesh } from './TerrainMesh';

export function Viewport() {
  const hasGrids = useStudio((s) => !!s.grids);
  return (
    <div className="viewport-bg absolute inset-0">
      {hasGrids && (
        <Canvas
          shadows={{ type: PCFSoftShadowMap }}
          dpr={[1, 2]}
          gl={{ preserveDrawingBuffer: true, antialias: true, toneMapping: ACESFilmicToneMapping, toneMappingExposure: 1.05 }}
          camera={{ fov: 38, near: 0.5, far: 50000, position: [0, 800, 1] }}
          onPointerMissed={() => {
            const s = useStudio.getState();
            if (s.tool === 'select') s.select(null);
          }}
          onCreated={({ gl }) => {
            viewportApi.canvas = gl.domElement;
          }}
        >
          <SceneRoot />
        </Canvas>
      )}
    </div>
  );
}

function SceneRoot() {
  const sampler = useSampler();
  if (!sampler) return null;
  return <Scene sampler={sampler} />;
}

function Scene({ sampler }: { sampler: Sampler }) {
  const terrainRef = useRef<Mesh | null>(null);
  const { gl, scene, camera, size } = useThree();
  const drag = useRef<null | { kind: 'vertex' | 'mid' | 'move' | 'plant' | 'rect' | 'freehand'; zoneId?: string; index?: number; plantId?: string; start?: LonLat; origin?: LonLat[]; moved: boolean }>(null);
  const raycaster = useRef(new Raycaster());

  // ---- snapshot / export API ----
  useEffect(() => {
    viewportApi.snapshot = async ({ width, height, plan, bounds }) => {
      const b = bounds ?? { minX: -sampler.frame.widthM / 2, maxX: sampler.frame.widthM / 2, minY: -sampler.frame.heightM / 2, maxY: sampler.frame.heightM / 2 };
      const bw = b.maxX - b.minX, bh = b.maxY - b.minY;
      const aspect = width / height;
      let hw = bw / 2, hh = bh / 2;
      if (hw / hh > aspect) hh = hw / aspect;
      else hw = hh * aspect;
      const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
      const cam = plan ? new OrthographicCamera(-hw, hw, hh, -hh, 1, sampler.size * 20) : (camera.clone() as typeof camera);
      if (plan) {
        cam.position.set(cx, sampler.size * 5, -cy);
        cam.up.set(0, 0, -1);
        cam.lookAt(cx, 0, -cy);
      } else {
        (cam as import('three').PerspectiveCamera).aspect = aspect;
      }
      cam.updateProjectionMatrix();
      const rt = new WebGLRenderTarget(width, height, { samples: 4 });
      const prevBg = scene.background;
      gl.setRenderTarget(rt);
      gl.setClearColor(plan ? '#ffffff' : '#e4e7e2', 1);
      gl.clear();
      gl.render(scene, cam);
      const px = new Uint8Array(width * height * 4);
      gl.readRenderTargetPixels(rt, 0, 0, width, height, px);
      gl.setRenderTarget(null);
      gl.setClearColor('#000000', 0);
      scene.background = prevBg;
      rt.dispose();
      const c = document.createElement('canvas');
      c.width = width;
      c.height = height;
      const ctx = c.getContext('2d')!;
      const data = ctx.createImageData(width, height);
      for (let y = 0; y < height; y++) data.data.set(px.subarray((height - y - 1) * width * 4, (height - y) * width * 4), y * width * 4);
      ctx.putImageData(data, 0, 0);
      return { dataUrl: c.toDataURL(plan ? 'image/jpeg' : 'image/png', 0.92), metersPerPixel: (hw * 2) / width, minX: cx - hw, maxY: cy + hh };
    };
    viewportApi.getExportRoot = () => scene.getObjectByName('export-root');    return () => {
      viewportApi.snapshot = undefined;
      viewportApi.getExportRoot = undefined;
    };
  }, [gl, scene, camera, sampler]);

  // ---- helpers ----
  const lonlatFromEvent = (e: { point: Vector3 }): LonLat => sampler.fromWorld(e.point);
  const pickTerrain = (clientX: number, clientY: number): LonLat | null => {
    const mesh = terrainRef.current;
    if (!mesh) return null;
    const rect = gl.domElement.getBoundingClientRect();
    const ndc = new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.current.setFromCamera(ndc, camera);
    const hit = raycaster.current.intersectObject(mesh, false)[0];
    return hit ? sampler.fromWorld(hit.point) : null;
  };
  const worldPerPixel = (at: Vector3) => {
    const cam = camera as import('three').PerspectiveCamera;
    return (2 * at.distanceTo(cam.position) * Math.tan((cam.fov * Math.PI) / 360)) / size.height;
  };

  // global pointer handling for drags (captured on window so leaving the mesh doesn't drop them)
  useEffect(() => {
    const move = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const ll = pickTerrain(ev.clientX, ev.clientY);
      if (!ll) return;
      d.moved = true;
      const s = useStudio.getState();
      const zone = d.zoneId ? s.project?.zones.find((z) => z.id === d.zoneId) : undefined;
      if ((d.kind === 'vertex' || d.kind === 'mid') && zone && d.index != null) {
        const poly = zone.polygon.slice();
        poly[d.index] = ll;
        s.setZonePolygon(zone.id, poly, false);
      } else if (d.kind === 'move' && zone && d.start && d.origin) {
        const dLon = ll[0] - d.start[0], dLat = ll[1] - d.start[1];
        s.setZonePolygon(zone.id, d.origin.map(([lo, la]) => [lo + dLon, la + dLat] as LonLat), false);
      } else if (d.kind === 'plant' && d.plantId) {
        s.movePlant(d.plantId, ll, false);
      } else if (d.kind === 'rect' && d.start) {
        const [a, b] = [d.start, ll];
        s.set('draft', [a, [b[0], a[1]], b, [a[0], b[1]]]);
      } else if (d.kind === 'freehand') {
        const last = s.draft[s.draft.length - 1];
        if (!last) return;
        const [x0, y0] = sampler.frame.toLocal(last);
        const [x1, y1] = sampler.frame.toLocal(ll);
        if (Math.hypot(x1 - x0, y1 - y0) > sampler.size / 250) s.set('draft', [...s.draft, ll]);
      }
      s.set('cursor', { lonlat: ll, elevation: sampler.elevationAt(ll), zoneId: s.zoneAt(ll)?.id ?? null });
    };
    const up = () => {
      const d = drag.current;
      if (!d) return;
      drag.current = null;
      const s = useStudio.getState();
      s.set('dragging', false);
      const zone = d.zoneId ? s.project?.zones.find((z) => z.id === d.zoneId) : undefined;
      if ((d.kind === 'vertex' || d.kind === 'mid' || d.kind === 'move') && zone) {
        if (d.moved) {
          // push the pre-drag state so undo restores it
          const cur = zone.polygon;
          s.setZonePolygon(zone.id, d.origin!, false);
          s.pushHistory();
          s.setZonePolygon(zone.id, cur, true);
        } else if (d.kind === 'mid') {
          s.setZonePolygon(zone.id, d.origin!, false);
        }
      } else if (d.kind === 'plant' && d.plantId && d.moved) {
        const p = s.project?.plantPlacements.find((x) => x.id === d.plantId);
        if (p) {
          const target = p.position;
          s.movePlant(d.plantId, d.origin![0], false);
          s.movePlant(d.plantId, target, true);
        }
      } else if (d.kind === 'rect') {
        if (s.draft.length === 4) finishZone(s.draft);
        s.set('draft', []);
      } else if (d.kind === 'freehand') {
        if (s.draft.length >= 3) finishZone(simplify(s.draft, sampler));
        s.set('draft', []);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sampler, camera, gl]);

  const finishZone = (pts: LonLat[]) => {
    const s = useStudio.getState();
    const kind = s.zoneVariant === 'keepout' ? 'keepout' : 'planting';
    const zone = s.addZone(pts, kind);
    s.set('draft', []);
    if (!zone) return;
    s.setTool('select');
    if (kind === 'planting') {
      s.set('prompt', {
        text: `${zone.name} created — what is its design intent?`,
        chips: [
          ...(['avenue', 'privacy_screen', 'shade', 'ornamental', 'edible', 'erosion_control', 'bioswale', 'open_lawn'] as const).map((i) => ({
            label: i.replace('_', ' '),
            run: () => useStudio.getState().toggleIntent(zone.id, i),
          })),
        ],
      });
    }
  };

  // ---- terrain events ----
  const onPointerMove = (e: ThreeEvent<PointerEvent>) => {
    if (drag.current) return;
    const ll = lonlatFromEvent(e);
    const s = useStudio.getState();
    s.set('cursor', { lonlat: ll, elevation: sampler.elevationAt(ll), zoneId: s.zoneAt(ll)?.id ?? null });
  };

  const onPointerDown = (e: ThreeEvent<PointerEvent>) => {
    const s = useStudio.getState();
    if (e.button !== 0 || s.readOnly) return;
    if (s.tool === 'zone' && (s.zoneVariant === 'rectangle' || s.zoneVariant === 'freehand')) {
      e.stopPropagation();
      const ll = lonlatFromEvent(e);
      drag.current = { kind: s.zoneVariant === 'rectangle' ? 'rect' : 'freehand', start: ll, moved: false };
      s.set('draft', [ll]);
      s.set('dragging', true);
    }
  };

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 5) return;
    const s = useStudio.getState();
    const ll = lonlatFromEvent(e);
    if (s.readOnly) {
      const z = s.zoneAt(ll);
      s.select(z ? { kind: 'zone', id: z.id } : null);
      return;
    }
    switch (s.tool) {
      case 'select': {
        const z = s.zoneAt(ll) ?? keepoutAt(ll);
        s.select(z ? { kind: 'zone', id: z.id } : null);
        break;
      }
      case 'zone': {
        if (s.zoneVariant === 'rectangle' || s.zoneVariant === 'freehand') return;
        const pts = s.draft;
        if (pts.length >= 3) {
          const first = sampler.toWorld(pts[0]);
          if (first.distanceTo(e.point) < worldPerPixel(first) * 12) {
            finishZone(pts);
            return;
          }
        }
        s.set('draft', [...pts, ll]);
        s.set('prompt', { text: pts.length === 0 ? 'Click to place the next point…' : pts.length < 2 ? 'Keep clicking to outline the zone…' : 'Click the first point, double-click or press Enter to close the boundary' });
        break;
      }
      case 'soil': {
        const z = s.zoneAt(ll);
        if (z) {
          s.updateZone(z.id, { soilType: s.soilBrush });
          s.toast(`${z.name} soil set to ${s.soilBrush.replace(/_/g, ' ')}`, 'success');
        }
        break;
      }
      case 'plant': {
        const z = s.zoneAt(ll);
        if (s.plantVariant === 'auto') {
          if (!z) return s.toast('Click inside a planting zone to auto-place its palette.', 'info');
          if (s.project?.palettes[z.id]) s.placeZone(z.id);
          else void s.generatePalette(z.id);
          s.select({ kind: 'zone', id: z.id });
        } else if (s.plantVariant === 'manual') {
          const brush = s.plantBrush ?? (z && s.project?.palettes[z.id]?.entries[0]?.speciesId);
          if (!brush) return s.toast('Choose a species to place from the Species Library first.', 'info', { label: 'Open library', run: () => useStudio.getState().set('panel', 'species') });
          s.addPlant(brush, ll);
        }
        break;
      }
      case 'measure': {
        if (s.measureDone) s.set('measureDone', false), s.set('measure', [ll]);
        else s.set('measure', [...s.measure, ll]);
        break;
      }
    }
  };

  const keepoutAt = (ll: LonLat) => {
    const s = useStudio.getState();
    const [x, y] = sampler.frame.toLocal(ll);
    return [...(s.project?.zones ?? [])].reverse().find((z) => z.kind === 'keepout' && pointInRing(x, y, z.polygon.map((p) => sampler.frame.toLocal(p)))) ?? null;
  };

  const onDoubleClick = (e: ThreeEvent<MouseEvent>) => {
    const s = useStudio.getState();
    if (s.tool === 'zone' && s.draft.length >= 3) {
      e.stopPropagation();
      finishZone(s.draft);
    } else if (s.tool === 'measure' && s.measure.length >= 2) {
      s.set('measureDone', true);
    } else if (s.tool === 'select') {
      const z = s.zoneAt(lonlatFromEvent(e));
      if (z) s.set('cameraRequest', { kind: 'zone', id: z.id, at: Date.now() });
    }
  };

  // ---- plant & handle events ----
  const onPlantDown = (e: ThreeEvent<PointerEvent>, id: string) => {
    const s = useStudio.getState();
    if (e.button !== 0 || s.readOnly) return;
    if (s.tool === 'select' && s.selection?.kind === 'plant' && s.selection.id === id) {
      e.stopPropagation();
      const p = s.project?.plantPlacements.find((x) => x.id === id);
      if (!p) return;
      drag.current = { kind: 'plant', plantId: id, origin: [p.position], moved: false };
      s.set('dragging', true);
    }
  };

  const onPlantClick = (e: ThreeEvent<MouseEvent>, id: string) => {
    if (e.delta > 5) return;
    const s = useStudio.getState();
    if (s.tool === 'select' || s.readOnly) {
      e.stopPropagation();
      s.select({ kind: 'plant', id });
    } else if (s.tool === 'plant') {
      if (s.plantVariant === 'remove') {
        e.stopPropagation();
        s.removePlant(id);
      } else if (s.plantVariant === 'swap') {
        e.stopPropagation();
        if (!s.plantBrush) return s.toast('Pick the replacement species in the Species Library first.', 'info', { label: 'Open library', run: () => useStudio.getState().set('panel', 'species') });
        s.swapPlant(id, s.plantBrush);
      }
    }
  };

  const onHandleDown = (e: ThreeEvent<PointerEvent>, zoneId: string, index: number, kind: 'vertex' | 'mid' | 'move') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const s = useStudio.getState();
    const zone = s.project?.zones.find((z) => z.id === zoneId);
    if (!zone) return;
    const origin = zone.polygon.slice();
    let idx = index;
    if (kind === 'mid') {
      const a = zone.polygon[index], b = zone.polygon[(index + 1) % zone.polygon.length];
      const poly = zone.polygon.slice();
      poly.splice(index + 1, 0, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
      s.setZonePolygon(zoneId, poly, false);
      idx = index + 1;
    }
    drag.current = { kind, zoneId, index: idx, origin, start: lonlatFromEvent(e), moved: false };
    s.set('dragging', true);
  };

  const onHandleContext = (e: ThreeEvent<MouseEvent>, zoneId: string, index: number) => {
    e.stopPropagation();
    (e.nativeEvent as MouseEvent).preventDefault();
    const s = useStudio.getState();
    const zone = s.project?.zones.find((z) => z.id === zoneId);
    if (!zone || zone.polygon.length <= 3) return;
    s.pushHistory();
    s.setZonePolygon(zoneId, zone.polygon.filter((_, i) => i !== index), true);
  };

  return (
    <>
      <CameraRig sampler={sampler} />
      <SunRig sampler={sampler} />
      <group name="export-root">
        <TerrainMesh
          sampler={sampler}
          meshRef={terrainRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={() => {}}
          onClick={onClick}
          onDoubleClick={onDoubleClick}
        />
        <Plants sampler={sampler} onPlantDown={onPlantDown} onPlantClick={onPlantClick} />
      </group>
      <Overlays sampler={sampler} onHandleDown={onHandleDown} onHandleContext={onHandleContext} />
    </>
  );
}

function simplify(pts: LonLat[], sampler: Sampler): LonLat[] {
  const tol = sampler.size / 400;
  const local = pts.map((p) => sampler.frame.toLocal(p));
  const keep = new Uint8Array(local.length);
  keep[0] = keep[local.length - 1] = 1;
  const stack: [number, number][] = [[0, local.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let md = 0, mi = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = local[i], [ax, ay] = local[a], [bx, by] = local[b];
      const l = Math.hypot(bx - ax, by - ay) || 1e-9;
      const d = Math.abs((by - ay) * px - (bx - ax) * py + bx * ay - by * ax) / l;
      if (d > md) (md = d), (mi = i);
    }
    if (md > tol && mi > 0) {
      keep[mi] = 1;
      stack.push([a, mi], [mi, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}
