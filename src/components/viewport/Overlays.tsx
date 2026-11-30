import { Html, Line } from '@react-three/drei';
import type { ThreeEvent } from '@react-three/fiber';
import { useFrame, useThree } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import type { Group } from 'three';
import { Vector3 } from 'three';
import { ringCentroid } from '../../../shared/geo';
import { labelPoint } from '../../../shared/matching';
import type { InterventionZone, LonLat } from '../../../shared/types';
import { fmtLength } from '../../lib/format';
import { useStudio } from '../../store/studio';
import { ContextToolbar } from '../studio/ContextToolbar';
import type { Sampler } from './sampler';

const EMPTY_ZONES: InterventionZone[] = [];
const EMPTY_LOWPOINTS: import('../../../shared/types').LowPoint[] = [];

export function densify(sampler: Sampler, pts: LonLat[], closed: boolean, lift: number): Vector3[] {
  const out: Vector3[] = [];
  const ring = closed ? [...pts, pts[0]] : pts;
  const step = Math.max(1, sampler.size / 300);
  for (let i = 0; i < ring.length - 1; i++) {
    const [ax, ay] = sampler.frame.toLocal(ring[i]);
    const [bx, by] = sampler.frame.toLocal(ring[i + 1]);
    const len = Math.hypot(bx - ax, by - ay);
    const k = Math.max(1, Math.ceil(len / step));
    for (let t = 0; t < k; t++) {
      const f = t / k;
      out.push(sampler.toWorld(sampler.frame.toLonLat([ax + (bx - ax) * f, ay + (by - ay) * f]), lift));
    }
  }
  if (ring.length) out.push(sampler.toWorld(ring[ring.length - 1], lift));
  return out;
}

/** Keeps handle meshes a constant size on screen regardless of zoom. */
function useScreenScale(ref: React.RefObject<Group | null>, px: number) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const v = useMemo(() => new Vector3(), []);
  useFrame(() => {
    const g = ref.current;
    if (!g) return;
    const cam = camera as import('three').PerspectiveCamera;
    g.children.forEach((c) => {
      c.getWorldPosition(v);
      const d = v.distanceTo(cam.position);
      const worldPerPx = (2 * d * Math.tan(((cam.fov ?? 45) * Math.PI) / 360)) / size.height;
      c.scale.setScalar(worldPerPx * px);
    });
  });
}

interface Props {
  sampler: Sampler;
  onHandleDown(e: ThreeEvent<PointerEvent>, zoneId: string, index: number, kind: 'vertex' | 'mid' | 'move'): void;
  onHandleContext(e: ThreeEvent<MouseEvent>, zoneId: string, index: number): void;
}

export function Overlays({ sampler, onHandleDown, onHandleContext }: Props) {
  const zones = useStudio((s) => s.project?.zones ?? EMPTY_ZONES);
  const selection = useStudio((s) => s.selection);
  const overlays = useStudio((s) => s.overlays);
  const tool = useStudio((s) => s.tool);
  const readOnly = useStudio((s) => s.readOnly);
  const lowPoints = useStudio((s) => s.project?.terrainAnalysis?.lowPoints ?? EMPTY_LOWPOINTS);
  const stale = useStudio((s) => s.staleZones);
  const palettes = useStudio((s) => s.project?.palettes);
  const viewMode = useStudio((s) => s.viewMode);
  const selectedZone = selection?.kind === 'zone' ? zones.find((z) => z.id === selection.id) : undefined;

  return (
    <group name="overlays">
      {overlays.zones &&
        zones.map((z) => (
          <ZoneOutline key={z.id} zone={z} sampler={sampler} selected={z.id === selectedZone?.id} label={overlays.labels} stale={stale.includes(z.id)} hasPalette={!!palettes?.[z.id]} />
        ))}
      {selectedZone && tool === 'select' && !readOnly && <ZoneHandles zone={selectedZone} sampler={sampler} onDown={onHandleDown} onContext={onHandleContext} />}
      {overlays.lowPoints &&
        lowPoints.map((lp, i) =>
          lp.kind === 'minimum' ? null : (
            <LowPointMarker key={i} index={i} position={sampler.toWorld(lp.position, 0)} kind={lp.kind} selected={selection?.kind === 'lowpoint' && selection.index === i} plan={viewMode === 'plan'} />
          ),
        )}
      <Draft sampler={sampler} />
      <Measure sampler={sampler} />
      <PlantSelection sampler={sampler} />
      {selectedZone && !readOnly && (
        <Html position={zoneAnchor(selectedZone, sampler)} center zIndexRange={[25, 20]} style={{ pointerEvents: 'none' }}>
          <div style={{ transform: 'translateY(-58px)', pointerEvents: 'auto' }}>
            <ContextToolbar kind="zone" id={selectedZone.id} />
          </div>
        </Html>
      )}
    </group>
  );
}

function zoneAnchor(z: InterventionZone, sampler: Sampler): Vector3 {
  const ring = z.polygon.map((p) => sampler.frame.toLocal(p));
  let maxY = -Infinity;
  for (const [, y] of ring) maxY = Math.max(maxY, y);
  const [cx] = ringCentroid(ring);
  const ll = sampler.frame.toLonLat([cx, maxY]);
  return sampler.toWorld(ll, 2);
}

function ZoneOutline({ zone, sampler, selected, label, stale, hasPalette }: { zone: InterventionZone; sampler: Sampler; selected: boolean; label: boolean; stale: boolean; hasPalette: boolean }) {
  const pts = useMemo(() => (zone.polygon.length >= 2 ? densify(sampler, zone.polygon, true, 0.35) : []), [zone.polygon, sampler]);
  const allZones = useStudio((s) => s.project?.zones ?? EMPTY_ZONES);
  const centroid = useMemo(() => {
    if (zone.polygon.length < 3) return null;
    return sampler.toWorld(labelPoint(zone, allZones, sampler.frame), 1.5);
  }, [zone, allZones, sampler]);
  const plan = useStudio((s) => s.viewMode === 'plan');
  const select = useStudio((s) => s.select);
  if (pts.length < 2) return null;
  const keepout = zone.kind === 'keepout';
  return (
    <group>
      <Line
        points={pts}
        color={selected ? '#1f5c42' : keepout ? '#5f635e' : zone.color}
        lineWidth={selected ? 3.2 : 2}
        dashed={keepout}
        dashSize={2}
        gapSize={1.4}
        depthTest={!plan}
        renderOrder={40}
        transparent
      />
      {label && centroid && (
        <Html position={centroid} center zIndexRange={[20, 10]} style={{ pointerEvents: 'none' }}>
          <button
            onClick={() => select({ kind: 'zone', id: zone.id })}
            style={{ pointerEvents: 'auto' }}
            className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium shadow-sm ring-1 transition-colors ${
              selected ? 'bg-accent text-white ring-accent' : 'glass text-ink ring-line hover:bg-white'
            }`}
          >
            <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full align-middle" style={{ background: keepout ? '#8b8f8a' : zone.color }} />
            {zone.name}
            {stale && hasPalette && <span className="ml-1 text-warn">•</span>}
          </button>
        </Html>
      )}
    </group>
  );
}

function ZoneHandles({ zone, sampler, onDown, onContext }: { zone: InterventionZone; sampler: Sampler; onDown: Props['onHandleDown']; onContext: Props['onHandleContext'] }) {
  const ref = useRef<Group>(null);
  useScreenScale(ref, 1);
  const verts = zone.polygon.map((p) => sampler.toWorld(p, 0.4));
  const mids = zone.polygon.map((p, i) => {
    const q = zone.polygon[(i + 1) % zone.polygon.length];
    return sampler.toWorld([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], 0.4);
  });
  const c = ringCentroid(zone.polygon.map((p) => sampler.frame.toLocal(p)));
  const center = sampler.toWorld(sampler.frame.toLonLat(c), 0.4);
  return (
    <group ref={ref}>
      {verts.map((v, i) => (
        <mesh key={`v${i}`} position={v} renderOrder={60} onPointerDown={(e) => onDown(e, zone.id, i, 'vertex')} onContextMenu={(e) => onContext(e, zone.id, i)}>
          <sphereGeometry args={[6, 16, 12]} />
          <meshBasicMaterial color="#ffffff" depthTest={false} />
          <mesh renderOrder={59}>
            <sphereGeometry args={[7.5, 16, 12]} />
            <meshBasicMaterial color="#1f5c42" depthTest={false} />
          </mesh>
        </mesh>
      ))}
      {mids.map((v, i) => (
        <mesh key={`m${i}`} position={v} renderOrder={58} onPointerDown={(e) => onDown(e, zone.id, i, 'mid')}>
          <sphereGeometry args={[4, 12, 8]} />
          <meshBasicMaterial color="#1f5c42" transparent opacity={0.45} depthTest={false} />
        </mesh>
      ))}
      <mesh position={center} renderOrder={58} onPointerDown={(e) => onDown(e, zone.id, -1, 'move')}>
        <torusGeometry args={[9, 2.2, 8, 24]} />
        <meshBasicMaterial color="#1f5c42" transparent opacity={0.7} depthTest={false} />
      </mesh>
    </group>
  );
}

function LowPointMarker({ index, position, kind, selected, plan }: { index: number; position: Vector3; kind: string; selected: boolean; plan: boolean }) {
  const select = useStudio((s) => s.select);
  return (
    <Html position={[position.x, position.y + (plan ? 0 : 3), position.z]} center zIndexRange={[15, 5]}>
      <button
        title={kind === 'outlet' ? 'Runoff outlet' : 'Natural low point'}
        onClick={() => select({ kind: 'lowpoint', index })}
        className={`flex h-6 w-6 items-center justify-center rounded-full shadow ring-2 transition-transform hover:scale-110 ${selected ? 'bg-water ring-white' : 'bg-white ring-water'}`}
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill={selected ? '#fff' : '#3b7fb8'}>
          {kind === 'outlet' ? <path d="M12 3v12m0 0l-5-5m5 5l5-5M5 21h14" stroke={selected ? '#fff' : '#3b7fb8'} strokeWidth="2.4" fill="none" strokeLinecap="round" /> : <path d="M12 2.5c-3.8 5-6.5 8.6-6.5 12a6.5 6.5 0 0013 0c0-3.4-2.7-7-6.5-12z" />}
        </svg>
      </button>
    </Html>
  );
}

function Draft({ sampler }: { sampler: Sampler }) {
  const draft = useStudio((s) => s.draft);
  const cursor = useStudio((s) => s.cursor);
  const tool = useStudio((s) => s.tool);
  const variant = useStudio((s) => s.zoneVariant);
  const ref = useRef<Group>(null);
  useScreenScale(ref, 1);
  if (tool !== 'zone' || !draft.length) return null;
  const pts = [...draft];
  if (cursor && variant !== 'rectangle' && variant !== 'freehand') pts.push(cursor.lonlat);
  const line = densify(sampler, pts, variant === 'rectangle', 0.5);
  const color = variant === 'keepout' ? '#5f635e' : '#2e6b4e';
  return (
    <group>
      {line.length > 1 && <Line points={line} color={color} lineWidth={2.2} dashed dashSize={1.5} gapSize={1} depthTest={false} renderOrder={70} />}
      <group ref={ref}>
        {(variant === 'polygon' || variant === 'keepout') &&
          draft.map((p, i) => (
            <mesh key={i} position={sampler.toWorld(p, 0.5)} renderOrder={71}>
              <sphereGeometry args={[i === 0 ? 6.5 : 4.5, 12, 8]} />
              <meshBasicMaterial color={i === 0 ? '#ffffff' : color} depthTest={false} />
            </mesh>
          ))}
      </group>
    </group>
  );
}

function Measure({ sampler }: { sampler: Sampler }) {
  const pts = useStudio((s) => s.measure);
  const done = useStudio((s) => s.measureDone);
  const cursor = useStudio((s) => s.cursor);
  const tool = useStudio((s) => s.tool);
  const units = useStudio((s) => s.settings.units);
  if (tool !== 'measure' || !pts.length) return null;
  const all = done || !cursor ? pts : [...pts, cursor.lonlat];
  const line = densify(sampler, all, false, 0.6);
  let plan = 0, surface = 0;
  for (let i = 1; i < all.length; i++) {
    const a = sampler.frame.toLocal(all[i - 1]);
    const b = sampler.frame.toLocal(all[i]);
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    plan += d;
    surface += Math.hypot(d, sampler.elevationAt(all[i]) - sampler.elevationAt(all[i - 1]));
  }
  const last = sampler.toWorld(all[all.length - 1], 2);
  return (
    <group>
      {line.length > 1 && <Line points={line} color="#b4432f" lineWidth={2.4} depthTest={false} renderOrder={72} />}
      <Html position={last} zIndexRange={[50, 40]} style={{ pointerEvents: 'none' }}>
        <div className="glass ml-3 -mt-3 whitespace-nowrap rounded-lg px-2 py-1 text-[11px] shadow-[var(--shadow-float)] ring-1 ring-line tabular">
          <b>{fmtLength(plan, units)}</b>
          <span className="text-ink-3"> plan · {fmtLength(surface, units)} surface</span>
        </div>
      </Html>
    </group>
  );
}

function PlantSelection({ sampler }: { sampler: Sampler }) {
  const selection = useStudio((s) => s.selection);
  const plant = useStudio((s) => (s.selection?.kind === 'plant' ? s.project?.plantPlacements.find((p) => p.id === (s.selection as { id: string }).id) : undefined));
  const sp = useStudio((s) => (plant ? s.speciesById.get(plant.speciesId) : undefined));
  const readOnly = useStudio((s) => s.readOnly);
  const plan = useStudio((s) => s.viewMode === 'plan');
  if (selection?.kind !== 'plant' || !plant || !sp) return null;
  const pos = sampler.toWorld(plant.position, 0.6);
  const r = Math.max(0.4, sp.matureSpreadM / 2);
  return (
    <group>
      <mesh position={pos} rotation={[-Math.PI / 2, 0, 0]} renderOrder={80}>
        <ringGeometry args={[r * 1.02, r * 1.02 + Math.max(0.25, r * 0.08), 48]} />
        <meshBasicMaterial color="#1f5c42" depthTest={false} />
      </mesh>
      {!readOnly && (
        <Html position={[pos.x, pos.y + (plan ? 0 : sp.matureHeightM), pos.z]} center zIndexRange={[25, 20]} style={{ pointerEvents: 'none' }}>
          <div style={{ transform: 'translateY(-48px)', pointerEvents: 'auto' }}>
            <ContextToolbar kind="plant" id={plant.id} />
          </div>
        </Html>
      )}
    </group>
  );
}
