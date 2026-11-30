import { Line } from '@react-three/drei';
import { useEffect, useMemo, useRef } from 'react';
import { sunPosition } from '../../../shared/sun';
import type { DirectionalLight } from 'three';
import { Object3D, Vector3 } from 'three';
import { useStudio } from '../../store/studio';
import type { Sampler } from './sampler';

/** Approximate civil UTC offset for a site (IST for India; else nearest hour). */
export function utcOffsetHours(lon: number, lat: number): number {
  if (lon > 68 && lon < 97.5 && lat > 6 && lat < 36) return 5.5;
  return Math.round(lon / 15);
}

export function sunDateUTC(dateStr: string, minutes: number, lon: number, lat: number): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, 0) + (minutes / 60 - utcOffsetHours(lon, lat)) * 3600_000);
}

/** direction from ground toward the sun in world space (x east, y up, z south) */
export function sunVector(date: Date, lat: number, lon: number): { v: Vector3; altitude: number; azimuthDeg: number } {
  const p = sunPosition(date, lat, lon);
  return { v: new Vector3(p.east, p.up, -p.north), altitude: p.altitude, azimuthDeg: (((p.azimuth * 180) / Math.PI) % 360 + 360) % 360 };
}

export function SunRig({ sampler }: { sampler: Sampler }) {
  const viewMode = useStudio((s) => s.viewMode);
  const sunDate = useStudio((s) => s.sunDate);
  const sunMinutes = useStudio((s) => s.sunMinutes);
  const light = useRef<DirectionalLight>(null);
  const target = useMemo(() => new Object3D(), []);
  const [lon, lat] = [sampler.frame.lon0, sampler.frame.lat0];
  const R = sampler.size * 0.75;

  const sun = useMemo(() => sunVector(sunDateUTC(sunDate, sunMinutes, lon, lat), lat, lon), [sunDate, sunMinutes, lon, lat]);
  const path = useMemo(() => {
    const pts: Vector3[] = [];
    for (let m = 0; m <= 24 * 60; m += 10) {
      const s = sunVector(sunDateUTC(sunDate, m, lon, lat), lat, lon);
      if (s.altitude > -0.02) pts.push(s.v.clone().multiplyScalar(R));
    }
    return pts;
  }, [sunDate, lon, lat, R]);

  const isSun = viewMode === 'sun';
  const dir = isSun ? sun.v : new Vector3(-0.55, 0.78, -0.35).normalize();
  const up = isSun ? Math.max(0, sun.altitude) : 1;
  const intensity = isSun ? (sun.altitude > 0 ? 0.6 + 2.4 * Math.min(1, Math.sin(sun.altitude) * 1.6) : 0) : 2.2;

  useEffect(() => {
    const l = light.current;
    if (!l) return;
    l.target = target;
    const cam = l.shadow.camera;
    const half = sampler.size * 0.62;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.near = 1;
    cam.far = sampler.size * 4;
    cam.updateProjectionMatrix();
    l.shadow.bias = -0.0004;
    l.shadow.normalBias = 0.6;
  }, [sampler, target]);

  const pos = dir.clone().multiplyScalar(sampler.size * 1.5);
  return (
    <>
      <primitive object={target} />
      <hemisphereLight args={['#f4f6f0', '#8d8676', isSun ? 0.35 + 0.5 * up : 1.1]} />
      <ambientLight intensity={isSun ? 0.15 : 0.35} />
      <directionalLight
        ref={light}
        position={pos}
        intensity={intensity}
        color={isSun && sun.altitude < 0.25 ? '#ffd9a8' : '#fffaf0'}
        castShadow={viewMode !== 'plan'}
        shadow-mapSize-width={4096}
        shadow-mapSize-height={4096}
      />
      {isSun && path.length > 1 && (
        <group>
          <Line points={path} color="#e0a030" lineWidth={1.6} dashed dashSize={R * 0.03} gapSize={R * 0.02} transparent opacity={0.85} />
          {sun.altitude > 0 && (
            <mesh position={sun.v.clone().multiplyScalar(R)}>
              <sphereGeometry args={[sampler.size * 0.018, 20, 14]} />
              <meshBasicMaterial color="#ffc53d" toneMapped={false} />
            </mesh>
          )}
        </group>
      )}
    </>
  );
}
