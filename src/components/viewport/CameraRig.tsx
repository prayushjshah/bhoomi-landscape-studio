import { CameraControls } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import CameraControlsImpl from 'camera-controls';
import { useEffect, useRef } from 'react';
import { Box3, MathUtils, PerspectiveCamera, Vector3 } from 'three';
import { useStudio } from '../../store/studio';
import type { Sampler } from './sampler';

const PLAN_FOV = 1.2;
const PERSPECTIVE_FOV = 38;
const A = CameraControlsImpl.ACTION;

/**
 * One camera for every view. "Plan" is the same perspective camera animated to
 * straight-down with a very narrow field of view (dolly-zoom), which reads as
 * orthographic while letting Plan ↔ 3D transitions stay continuous.
 */
export function CameraRig({ sampler }: { sampler: Sampler }) {
  const ref = useRef<CameraControlsImpl>(null);
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const viewMode = useStudio((s) => s.viewMode);
  const tool = useStudio((s) => s.tool);
  const zoneVariant = useStudio((s) => s.zoneVariant);
  const dragging = useStudio((s) => s.dragging);
  const cameraRequest = useStudio((s) => s.cameraRequest);
  const targetFov = useRef(viewMode === 'plan' ? PLAN_FOV : PERSPECTIVE_FOV);
  const first = useRef(true);

  // view mode transitions
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    c.normalizeRotations();
    if (viewMode === 'plan') {
      targetFov.current = PLAN_FOV;
      c.minPolarAngle = 0;
      c.maxPolarAngle = 0;
      c.minAzimuthAngle = 0;
      c.maxAzimuthAngle = 0;
      void c.rotateTo(0, 0, !first.current);
    } else {
      targetFov.current = PERSPECTIVE_FOV;
      c.minPolarAngle = 0;
      c.maxPolarAngle = Math.PI * 0.49;
      c.minAzimuthAngle = -Infinity;
      c.maxAzimuthAngle = Infinity;
      if (c.polarAngle < 0.2) void c.rotateTo(-0.55, viewMode === 'sun' ? 0.95 : 1.02, !first.current);
    }
    if (first.current) {
      camera.fov = targetFov.current;
      camera.updateProjectionMatrix();
    }
    first.current = false;
  }, [viewMode, camera]);

  // mouse mapping per mode / tool
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const freeDraw = tool === 'zone' && (zoneVariant === 'rectangle' || zoneVariant === 'freehand');
    if (viewMode === 'plan') {
      c.mouseButtons.left = freeDraw ? A.NONE : A.TRUCK;
      c.mouseButtons.right = A.TRUCK;
      c.touches.one = freeDraw ? A.NONE : A.TOUCH_TRUCK;
    } else {
      c.mouseButtons.left = freeDraw ? A.NONE : A.ROTATE;
      c.mouseButtons.right = A.TRUCK;
      c.touches.one = freeDraw ? A.NONE : A.TOUCH_ROTATE;
    }
    c.mouseButtons.middle = A.DOLLY;
    c.mouseButtons.wheel = A.DOLLY;
    c.touches.two = A.TOUCH_DOLLY_TRUCK;
    c.enabled = !dragging;
  }, [viewMode, tool, zoneVariant, dragging]);

  // fit requests
  useEffect(() => {
    const c = ref.current;
    if (!c || !cameraRequest) return;
    const box = new Box3();
    if (cameraRequest.kind === 'zone' && cameraRequest.id) {
      const z = useStudio.getState().project?.zones.find((x) => x.id === cameraRequest.id);
      z?.polygon.forEach((p) => box.expandByPoint(sampler.toWorld(p)));
      box.expandByScalar(sampler.size * 0.03);
    } else {
      const w = sampler.frame.widthM / 2, h = sampler.frame.heightM / 2;
      box.set(new Vector3(-w, 0, -h), new Vector3(w, sampler.grids ? 1 : 0, h));
    }
    if (box.isEmpty()) return;
    const smooth = Date.now() - cameraRequest.at < 5000;
    // a deliberate fit supersedes any in-flight Plan↔3D field-of-view animation; otherwise the
    // per-frame dolly compensation would rescale the distance we are about to set
    if (Math.abs(camera.fov - targetFov.current) > 0.01) {
      camera.fov = targetFov.current;
      camera.updateProjectionMatrix();
    }
    // camera-controls' fitToBox ignores depth when looking straight down, so fit the footprint ourselves
    const size = box.getSize(new Vector3());
    const center = box.getCenter(new Vector3());
    center.y = sampler.groundY(sampler.fromWorld(center));
    const aspect = camera.aspect || 1;
    const fov = MathUtils.degToRad(targetFov.current);
    const planView = useStudio.getState().viewMode === 'plan';
    const extent = planView ? Math.max(size.z, size.x / aspect) : Math.max(size.x, size.z) * 0.75;
    const dist = (extent * (planView ? 1.12 : 1.25)) / (2 * Math.tan(fov / 2));
    const polar = planView ? 0 : c.polarAngle || 1.02;
    const azimuth = planView ? 0 : c.azimuthAngle;
    const pos = new Vector3().setFromSphericalCoords(dist, Math.max(polar, 1e-4), azimuth).add(center);
    void c.setLookAt(pos.x, pos.y, pos.z, center.x, center.y, center.z, smooth);
  }, [cameraRequest, sampler, camera]);

  useFrame((_, dt) => {
    const c = ref.current;
    if (!c) return;    if (Math.abs(camera.fov - targetFov.current) > 0.01) {
      const next = MathUtils.damp(camera.fov, targetFov.current, 7, Math.min(dt, 0.05));
      const snap = Math.abs(next - targetFov.current) < 0.02 ? targetFov.current : next;
      const ratio = Math.tan(MathUtils.degToRad(camera.fov) / 2) / Math.tan(MathUtils.degToRad(snap) / 2);
      camera.fov = snap;
      camera.updateProjectionMatrix();
      void c.dollyTo(c.distance * ratio, false);
    }
    const d = c.distance;
    const near = Math.max(0.05, d * 0.02);
    const far = d * 4 + sampler.size * 6;
    if (Math.abs(camera.near - near) / near > 0.2 || Math.abs(camera.far - far) / far > 0.2) {
      camera.near = near;
      camera.far = far;
      camera.updateProjectionMatrix();
    }
  });

  return (
    <CameraControls
      ref={ref}
      makeDefault
      smoothTime={0.28}
      draggingSmoothTime={0.08}
      dollyToCursor
      minDistance={2}
      maxDistance={sampler.size * 400}
      dollySpeed={0.6}
      truckSpeed={1}
    />
  );
}
