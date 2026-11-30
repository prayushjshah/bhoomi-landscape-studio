import type { ThreeEvent } from '@react-three/fiber';
import { useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BufferAttribute, BufferGeometry, CanvasTexture, DoubleSide, Mesh, PlaneGeometry, SRGBColorSpace } from 'three';
import { bilinear } from '../../../shared/geo';
import { loadImagery, paintTerrain, TEXTURE_SIZE } from '../../lib/texture';
import { useStudio } from '../../store/studio';
import type { Sampler } from './sampler';

export const BASE_DEPTH = 6;

interface Props {
  sampler: Sampler;
  meshRef: React.RefObject<Mesh | null>;
  onPointerDown(e: ThreeEvent<PointerEvent>): void;
  onPointerMove(e: ThreeEvent<PointerEvent>): void;
  onPointerUp(e: ThreeEvent<PointerEvent>): void;
  onClick(e: ThreeEvent<MouseEvent>): void;
  onDoubleClick(e: ThreeEvent<MouseEvent>): void;
}

export function TerrainMesh({ sampler, meshRef, ...handlers }: Props) {
  const gl = useThree((s) => s.gl);
  const { frame, grids, exag, minElev } = sampler;
  const viewMode = useStudio((s) => s.viewMode);
  const baseLayer = useStudio((s) => s.baseLayer);
  const overlays = useStudio((s) => s.overlays);
  const zones = useStudio((s) => s.project?.zones);
  const masses = useStudio((s) => s.project?.massPlantings);
  const drainage = useStudio((s) => s.project?.terrainAnalysis?.drainageLines ?? s.analysisSummary?.drainageLines);
  const speciesById = useStudio((s) => s.speciesById);
  const selection = useStudio((s) => s.selection);
  const [imagery, setImagery] = useState<HTMLCanvasElement | null>(null);
  const toast = useStudio((s) => s.toast);

  const geometry = useMemo(() => {
    const n = grids.n;
    const segs = Math.min(n - 1, 199);
    const g = new PlaneGeometry(frame.widthM, frame.heightM, segs, segs);
    g.rotateX(-Math.PI / 2);
    const pos = g.attributes.position as BufferAttribute;
    for (let i = 0; i <= segs; i++)
      for (let j = 0; j <= segs; j++) {
        const k = i * (segs + 1) + j;
        const h = bilinear(grids.elevation, n, (j / segs) * (n - 1), (i / segs) * (n - 1));
        pos.setY(k, (h - minElev) * exag);
      }
    g.computeVertexNormals();
    return g;
  }, [grids, frame, exag, minElev]);

  const base = useMemo(() => {
    const n = grids.n;
    const segs = Math.min(n - 1, 199);
    const W = frame.widthM, H = frame.heightM;
    const verts: number[] = [];
    const idx: number[] = [];
    const edge = (pts: [number, number, number][]) => {
      const start = verts.length / 3;
      for (const [x, y, z] of pts) verts.push(x, y, z, x, -BASE_DEPTH, z);
      for (let i = 0; i < pts.length - 1; i++) {
        const a = start + i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    };
    const h = (c: number, r: number) => (bilinear(grids.elevation, n, c, r) - minElev) * exag;
    const north: [number, number, number][] = [], south: [number, number, number][] = [], west: [number, number, number][] = [], east: [number, number, number][] = [];
    for (let t = 0; t <= segs; t++) {
      const f = t / segs;
      north.push([-W / 2 + f * W, h(f * (n - 1), 0), -H / 2]);
      south.push([W / 2 - f * W, h((1 - f) * (n - 1), n - 1), H / 2]);
      west.push([-W / 2, h(0, (1 - f) * (n - 1)), H / 2 - f * H]);
      east.push([W / 2, h(n - 1, f * (n - 1)), -H / 2 + f * H]);
    }
    [north, east, south, west].forEach(edge);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(verts), 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }, [grids, frame, exag, minElev]);

  const canvas = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = TEXTURE_SIZE;
    c.height = TEXTURE_SIZE;
    return c;
  }, []);
  const texture = useMemo(() => {
    const t = new CanvasTexture(canvas);
    t.colorSpace = SRGBColorSpace;
    t.anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
    return t;
  }, [canvas, gl]);

  useEffect(() => {
    if (baseLayer !== 'imagery') return;
    let alive = true;
    loadImagery(frame.bounds)
      .then((c) => alive && setImagery(c))
      .catch(() => {
        toast('Satellite imagery could not be loaded for this site.', 'warn');
        useStudio.getState().set('baseLayer', 'shaded');
      });
    return () => {
      alive = false;
    };
  }, [baseLayer, frame, toast]);

  const selectedZoneId = selection?.kind === 'zone' ? selection.id : null;
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      paintTerrain(canvas, {
        grids,
        frame,
        baseLayer,
        overlays,
        drainageLines: drainage ?? [],
        zones: zones ?? [],
        masses: masses ?? [],
        speciesById,
        selectedZoneId,
        imagery,
        planStyle: viewMode === 'plan',
      });
      texture.needsUpdate = true;
    });
    return () => cancelAnimationFrame(id);
  }, [canvas, texture, grids, frame, baseLayer, overlays, drainage, zones, masses, speciesById, selectedZoneId, imagery, viewMode]);

  const plan = viewMode === 'plan';
  const localRef = useRef<Mesh>(null);
  return (
    <group>
      <mesh
        ref={(m) => {
          localRef.current = m;
          meshRef.current = m;
        }}
        name="terrain"
        geometry={geometry}
        receiveShadow
        castShadow={viewMode === 'sun'}
        onPointerDown={handlers.onPointerDown}
        onPointerMove={handlers.onPointerMove}
        onPointerUp={handlers.onPointerUp}
        onClick={handlers.onClick}
        onDoubleClick={handlers.onDoubleClick}
      >
        {plan ? <meshBasicMaterial map={texture} /> : <meshStandardMaterial map={texture} roughness={0.95} metalness={0} />}
      </mesh>
      <mesh name="terrain-base" geometry={base} receiveShadow>
        <meshStandardMaterial color="#c9c2b4" roughness={1} side={DoubleSide} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -BASE_DEPTH, 0]}>
        <planeGeometry args={[frame.widthM, frame.heightM]} />
        <meshStandardMaterial color="#b8b1a3" side={DoubleSide} />
      </mesh>
    </group>
  );
}
