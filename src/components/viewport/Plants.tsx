// Vegetation — one scene, two render styles (Frontend PRD §6).
// Where the parametric tree-block library is built (tools/tree_blocks), plan view
// draws each species' generated plan symbol and 3D/Sun draws its low-poly block,
// both in the seasonal state for the current month. Otherwise, and while a block
// loads: flat symbols sized to mature spread, and trunk + crown massing.
import type { ThreeEvent } from '@react-three/fiber';
import { useLayoutEffect, useMemo, useRef } from 'react';
import {
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  DynamicDrawUsage,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  CircleGeometry,
  Quaternion,
  RingGeometry,
  Vector3,
  Euler,
  FrontSide,
  Float32BufferAttribute,
} from 'three';
import { setbackOf } from '../../../shared/rules';
import type { Layer, PlantPlacement, SpeciesRecord } from '../../../shared/types';
import { buildPlanGeometry, sceneIndex, seasonForMonth, useBlockIndex, useBlockModel, usePlanItems, type BlockEntry } from '../../lib/blocks';
import { useStudio } from '../../store/studio';
import type { Sampler } from './sampler';

const LAYER_ORDER: Record<Layer, number> = { groundcover: 0, shrub: 1, sub_canopy: 2, canopy: 3 };
const BARE = new Color('#8f8374');

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 1000) / 1000;
}

export function seasonalColor(sp: SpeciesRecord, month: number, jitter: number): { color: Color; bare: boolean; flowering: boolean } {
  const base = new Color(sp.foliageColorHex || '#4f7d3f');
  const bare = sp.deciduousMonths?.includes(month) ?? false;
  const flowering = !!(sp.flowering?.occurs && sp.flowering.months?.includes(month) && sp.flowering.colorHex);
  let color = base.clone();
  if (bare) color = BARE.clone().lerp(base, 0.15);
  if (flowering) color.lerp(new Color(sp.flowering.colorHex!), bare ? 0.85 : 0.5);
  else if (sp.fruiting?.occurs && sp.fruiting.months?.includes(month)) color.offsetHSL(0.01, 0.04, 0.02);
  color.offsetHSL(0, 0, (jitter - 0.5) * 0.07);
  return { color, bare, flowering };
}

interface Group {
  sp: SpeciesRecord;
  items: PlantPlacement[];
}

interface Props {
  sampler: Sampler;
  onPlantDown(e: ThreeEvent<PointerEvent>, id: string): void;
  onPlantClick(e: ThreeEvent<MouseEvent>, id: string): void;
}

type Handlers = { onDown: Props['onPlantDown']; onClick: Props['onPlantClick'] };

export function Plants({ sampler, onPlantDown, onPlantClick }: Props) {
  const placements = useStudio((s) => s.project?.plantPlacements);
  const speciesById = useStudio((s) => s.resolvedById);
  const viewMode = useStudio((s) => s.viewMode);
  const visible = useStudio((s) => s.overlays.plants);
  const setbacks = useStudio((s) => s.overlays.setbacks);
  const month = useStudio((s) => (s.viewMode === 'sun' ? Number(s.sunDate.slice(5, 7)) : s.month));
  const style = useStudio((s) => s.settings.plantStyle ?? 'blocks');
  const blocksKey = useStudio((s) => (s.status?.blocks?.available ? s.status.blocks.generatedAt : null));
  const index = useBlockIndex(style === 'blocks' ? blocksKey : null);

  const groups = useMemo(() => {
    const map = new Map<string, Group>();
    for (const p of placements ?? []) {
      const sp = speciesById.get(p.speciesId);
      if (!sp) continue;
      const g = map.get(sp.id);
      if (g) g.items.push(p);
      else map.set(sp.id, { sp, items: [p] });
    }
    return [...map.values()].sort((a, b) => LAYER_ORDER[a.sp.layer] - LAYER_ORDER[b.sp.layer]);
  }, [placements, speciesById]);

  if (!visible) return null;
  const h = { onDown: onPlantDown, onClick: onPlantClick };
  return (
    <group name="plants">
      {groups.map((g) => {
        const entry = index?.species[g.sp.id];
        return viewMode === 'plan' ? (
          <BlockPlanOr key={g.sp.id} group={g} entry={entry} sampler={sampler} month={month} {...h} />
        ) : (
          <BlockMassingOr key={g.sp.id} group={g} entry={entry} sampler={sampler} month={month} {...h} />
        );
      })}
      {setbacks && groups.filter((g) => g.sp.layer === 'canopy' || g.sp.layer === 'sub_canopy').map((g) => <SetbackRings key={`sb-${g.sp.id}`} group={g} sampler={sampler} plan={viewMode === 'plan'} />)}
    </group>
  );
}

// ---- generated plan symbols ----
function BlockPlanOr(props: { group: Group; entry?: BlockEntry; sampler: Sampler; month: number } & Handlers) {
  const items = usePlanItems(props.entry);
  const season = seasonForMonth(props.group.sp, props.month);
  if (!props.entry || !items?.[season]?.length) return <PlanSymbols {...props} />;
  return <BlockPlan {...props} entry={props.entry} items={items[season]} season={season} />;
}

function BlockPlan({ group, entry, sampler, items, season, onDown, onClick }: { group: Group; entry: BlockEntry; sampler: Sampler; items: import('../../lib/blocks').PlanItem[]; season: string } & Handlers) {
  const ref = useRef<InstancedMesh>(null);
  const { sp, items: plants } = group;
  const tree = sp.layer === 'canopy' || sp.layer === 'sub_canopy';
  const order = LAYER_ORDER[sp.layer];
  const geometry = useMemo(() => buildPlanGeometry(items, entry.s / 2, tree), [items, entry, tree]);
  useLayoutEffect(() => () => geometry.dispose(), [geometry]);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new Matrix4();
    const q = new Quaternion();
    const k = sp.matureSpreadM / Math.max(0.1, entry.s);
    const tint = new Color();
    plants.forEach((p, i) => {
      const j = hash(p.id);
      q.setFromEuler(new Euler(0, j * Math.PI * 2, 0));
      m.compose(sampler.toWorld(p.position, 0.3 + order * 0.05), q, new Vector3(k, 1, k));
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, tint.setScalar(0.94 + j * 0.1));
    });
    mesh.count = plants.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [plants, sampler, sp, entry, order, geometry, season]);

  return (
    <instancedMesh
      key={geometry.uuid}
      ref={ref}
      args={[geometry, undefined, plants.length]}
      renderOrder={10 + order * 3}
      frustumCulled={false}
      onPointerDown={(e: ThreeEvent<PointerEvent>) => e.instanceId != null && onDown(e, plants[e.instanceId].id)}
      onClick={(e: ThreeEvent<MouseEvent>) => e.instanceId != null && onClick(e, plants[e.instanceId].id)}
    >
      <meshBasicMaterial vertexColors transparent side={DoubleSide} depthTest={false} depthWrite={false} />
    </instancedMesh>
  );
}

// ---- generated 3D blocks ----
function BlockMassingOr(props: { group: Group; entry?: BlockEntry; sampler: Sampler; month: number } & Handlers) {
  const model = useBlockModel(props.entry);
  const season = seasonForMonth(props.group.sp, props.month);
  const parts = props.entry && model ? model[sceneIndex(props.entry, season)] : null;
  if (!props.entry || !parts?.length) return <Massing {...props} castShadow />;
  return <BlockMassing {...props} entry={props.entry} parts={parts} />;
}

function BlockMassing({ group, entry, sampler, parts, onDown, onClick }: { group: Group; entry: BlockEntry; sampler: Sampler; parts: import('../../lib/blocks').BlockPart[] } & Handlers) {
  const refs = useRef<(InstancedMesh | null)[]>([]);
  const { sp, items } = group;

  useLayoutEffect(() => {
    const m = new Matrix4();
    const q = new Quaternion();
    const kxz = sp.matureSpreadM / Math.max(0.1, entry.s);
    const ky = sp.matureHeightM / Math.max(0.1, entry.h);
    const matrices = items.map((p) => {
      const j = hash(p.id);
      const s = 0.9 + j * 0.2;
      q.setFromEuler(new Euler(0, j * Math.PI * 2, 0));
      return m.compose(sampler.toWorld(p.position, -0.05), q, new Vector3(kxz * s, ky * s, kxz * s)).clone();
    });
    const tint = new Color();
    for (const mesh of refs.current) {
      if (!mesh) continue;
      matrices.forEach((mm, i) => {
        mesh.setMatrixAt(i, mm);
        mesh.setColorAt(i, tint.setScalar(0.93 + hash(items[i].id) * 0.12));
      });
      mesh.count = items.length;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }, [items, sampler, sp, entry, parts]);

  const handlers = {
    onPointerDown: (e: ThreeEvent<PointerEvent>) => e.instanceId != null && onDown(e, items[e.instanceId].id),
    onClick: (e: ThreeEvent<MouseEvent>) => e.instanceId != null && onClick(e, items[e.instanceId].id),
  };
  return (
    <group>
      {parts.map((part, k) => (
        <instancedMesh
          key={`${part.geometry.uuid}-${items.length}`}
          ref={(el) => {
            refs.current[k] = el;
          }}
          args={[part.geometry, part.material, items.length]}
          castShadow
          receiveShadow
          {...handlers}
        />
      ))}
    </group>
  );
}

// ---- setback exclusion rings (spec §40): dashed circle of the species' min setback ----
const dashRing = (() => {
  const g = new BufferGeometry();
  const pos: number[] = [];
  const dashes = 36, w = 0.035;
  for (let k = 0; k < dashes; k++) {
    const a0 = (k / dashes) * Math.PI * 2, a1 = ((k + 0.55) / dashes) * Math.PI * 2;
    const steps = 3;
    for (let s = 0; s < steps; s++) {
      const t0 = a0 + ((a1 - a0) * s) / steps, t1 = a0 + ((a1 - a0) * (s + 1)) / steps;
      const p = (t: number, r: number) => [Math.cos(t) * r, 0, -Math.sin(t) * r];
      const [x0, , z0] = p(t0, 1 - w), [x1, , z1] = p(t0, 1), [x2, , z2] = p(t1, 1), [x3, , z3] = p(t1, 1 - w);
      pos.push(x0, 0, z0, x1, 0, z1, x2, 0, z2, x0, 0, z0, x2, 0, z2, x3, 0, z3);
    }
  }
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  return g;
})();

function SetbackRings({ group, sampler, plan }: { group: Group; sampler: Sampler; plan: boolean }) {
  const ref = useRef<InstancedMesh>(null);
  const { sp, items } = group;
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new Matrix4();
    const r = Math.max(0.3, setbackOf(sp));
    items.forEach((p, i) => mesh.setMatrixAt(i, m.compose(sampler.toWorld(p.position, plan ? 0.5 : 0.15), new Quaternion(), new Vector3(r, 1, r))));
    mesh.count = items.length;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [items, sampler, sp, plan]);
  return (
    <instancedMesh ref={ref} args={[dashRing, undefined, items.length]} renderOrder={30} frustumCulled={false} raycast={() => null}>
      <meshBasicMaterial color="#b4432f" side={DoubleSide} depthTest={!plan} depthWrite={false} transparent opacity={0.9} />
    </instancedMesh>
  );
}

// ---- fallback: procedural symbols and massing ----
const unitCircle = new CircleGeometry(1, 36).rotateX(-Math.PI / 2);
const unitRing = new RingGeometry(0.9, 1, 48).rotateX(-Math.PI / 2);
const trunkDot = new CircleGeometry(1, 12).rotateX(-Math.PI / 2);

function PlanSymbols({ group, sampler, month, onDown, onClick }: { group: Group; sampler: Sampler; month: number } & Handlers) {
  const fill = useRef<InstancedMesh>(null);
  const ring = useRef<InstancedMesh>(null);
  const dot = useRef<InstancedMesh>(null);
  const { sp, items } = group;
  const tree = sp.layer === 'canopy' || sp.layer === 'sub_canopy';
  const order = LAYER_ORDER[sp.layer];

  useLayoutEffect(() => {
    const m = new Matrix4();
    const q = new Quaternion();
    const r = Math.max(0.25, sp.matureSpreadM / 2);
    items.forEach((p, i) => {
      const pos = sampler.toWorld(p.position, 0.3 + order * 0.05);
      m.compose(pos, q, new Vector3(r, 1, r));
      fill.current?.setMatrixAt(i, m);
      ring.current?.setMatrixAt(i, m);
      const { color } = seasonalColor(sp, month, hash(p.id));
      const light = color.clone().lerp(new Color('#ffffff'), tree ? 0.35 : 0.15);
      fill.current?.setColorAt(i, light);
      ring.current?.setColorAt(i, color.clone().multiplyScalar(tree ? 0.42 : 0.6));
      if (dot.current) {
        const tr = Math.max(0.15, r * 0.07);
        m.compose(pos, q, new Vector3(tr, 1, tr));
        dot.current.setMatrixAt(i, m);
        dot.current.setColorAt(i, color.clone().multiplyScalar(0.45));
      }
    });
    for (const ref of [fill, ring, dot]) {
      if (!ref.current) continue;
      ref.current.count = items.length;
      ref.current.instanceMatrix.needsUpdate = true;
      if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true;
      ref.current.computeBoundingSphere();
    }
  }, [items, sampler, sp, month, tree, order]);

  const handlers = {
    onPointerDown: (e: ThreeEvent<PointerEvent>) => e.instanceId != null && onDown(e, items[e.instanceId].id),
    onClick: (e: ThreeEvent<MouseEvent>) => e.instanceId != null && onClick(e, items[e.instanceId].id),
  };
  const cap = items.length;
  return (
    <group>
      <instancedMesh ref={fill} args={[unitCircle, undefined, cap]} renderOrder={10 + order * 3} frustumCulled={false} {...handlers}>
        <meshBasicMaterial transparent opacity={tree ? 0.6 : 0.85} depthTest={false} depthWrite={false} />
      </instancedMesh>
      <instancedMesh ref={ring} args={[unitRing, undefined, cap]} renderOrder={11 + order * 3} frustumCulled={false} raycast={() => null}>
        <meshBasicMaterial depthTest={false} depthWrite={false} />
      </instancedMesh>
      {tree && (
        <instancedMesh ref={dot} args={[trunkDot, undefined, cap]} renderOrder={12 + order * 3} frustumCulled={false} raycast={() => null}>
          <meshBasicMaterial depthTest={false} depthWrite={false} />
        </instancedMesh>
      )}
    </group>
  );
}

const crownGeo = new IcosahedronGeometry(1, 2);
const trunkGeo = new CylinderGeometry(0.7, 1, 1, 7).translate(0, 0.5, 0);
const palmFrondGeo = new ConeGeometry(1, 1, 9, 1, true).translate(0, -0.5, 0).rotateX(Math.PI);
const grassGeo = new ConeGeometry(1, 1, 8).translate(0, 0.5, 0);

function Massing({ group, sampler, month, castShadow, onDown, onClick }: { group: Group; sampler: Sampler; month: number; castShadow: boolean } & Handlers) {
  const crown = useRef<InstancedMesh>(null);
  const trunk = useRef<InstancedMesh>(null);
  const { sp, items } = group;
  const kind = sp.category === 'palm' ? 'palm' : sp.category === 'grass' ? 'grass' : sp.layer === 'canopy' || sp.layer === 'sub_canopy' || sp.category === 'tree' ? 'tree' : 'shrub';

  useLayoutEffect(() => {
    const m = new Matrix4();
    const q = new Quaternion();
    const H = Math.max(0.2, sp.matureHeightM) * sampler.exag ** 0; // plants are not exaggerated
    const R = Math.max(0.2, sp.matureSpreadM / 2);
    const trunkColor = new Color('#6e5a47');
    items.forEach((p, i) => {
      const j = hash(p.id);
      const s = 0.88 + j * 0.24;
      const base = sampler.toWorld(p.position, -0.05);
      const { color, bare } = seasonalColor(sp, month, j);
      const rot = q.setFromEuler(new Euler(0, j * Math.PI * 2, 0));
      if (kind === 'tree') {
        const crownH = H * (sp.matureSpreadM > sp.matureHeightM * 0.8 ? 0.34 : 0.42);
        const trunkH = H - crownH * 1.6;
        const tr = Math.max(0.08, R * 0.06);
        m.compose(base, rot, new Vector3(tr * s, Math.max(0.5, trunkH + crownH * 0.6) * s, tr * s));
        trunk.current?.setMatrixAt(i, m);
        trunk.current?.setColorAt(i, trunkColor);
        const cy = base.y + (trunkH + crownH) * s;
        const shrink = bare ? 0.62 : 1;
        m.compose(new Vector3(base.x, cy, base.z), rot, new Vector3(R * s * shrink, crownH * s * shrink, R * s * shrink));
      } else if (kind === 'palm') {
        const tr = Math.max(0.12, R * 0.05);
        m.compose(base, rot, new Vector3(tr, H * s, tr));
        trunk.current?.setMatrixAt(i, m);
        trunk.current?.setColorAt(i, trunkColor);
        m.compose(new Vector3(base.x, base.y + H * s, base.z), rot, new Vector3(R * s, Math.max(0.6, R * 0.45) * s, R * s));
      } else if (kind === 'grass') {
        m.compose(base, rot, new Vector3(R * s, H * s, R * s));
      } else {
        const h = Math.max(0.15, H * 0.5);
        m.compose(new Vector3(base.x, base.y + h * s * 0.9, base.z), rot, new Vector3(R * s, h * s, R * s));
      }
      crown.current?.setMatrixAt(i, m);
      crown.current?.setColorAt(i, color);
    });
    for (const ref of [crown, trunk]) {
      if (!ref.current) continue;
      ref.current.count = items.length;
      ref.current.instanceMatrix.needsUpdate = true;
      if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true;
      ref.current.computeBoundingSphere();
    }
  }, [items, sampler, sp, month, kind]);

  const handlers = {
    onPointerDown: (e: ThreeEvent<PointerEvent>) => e.instanceId != null && onDown(e, items[e.instanceId].id),
    onClick: (e: ThreeEvent<MouseEvent>) => e.instanceId != null && onClick(e, items[e.instanceId].id),
  };
  const geo = kind === 'palm' ? palmFrondGeo : kind === 'grass' ? grassGeo : crownGeo;
  return (
    <group>
      <instancedMesh ref={crown} args={[geo, undefined, items.length]} castShadow={castShadow} receiveShadow instanceMatrix-usage={DynamicDrawUsage} {...handlers}>
        <meshStandardMaterial roughness={0.9} flatShading={kind !== 'shrub'} side={kind === 'palm' ? DoubleSide : FrontSide} />
      </instancedMesh>
      {(kind === 'tree' || kind === 'palm') && (
        <instancedMesh ref={trunk} args={[trunkGeo, undefined, items.length]} castShadow={castShadow} raycast={() => null}>
          <meshStandardMaterial roughness={1} />
        </instancedMesh>
      )}
    </group>
  );
}
