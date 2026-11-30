import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { AlertTriangle, FileUp, LocateFixed, MapPin, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Circle, MapContainer, Marker, Rectangle, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { boundsFromCenter, decodeFloat32 } from '../../../shared/geo';
import { api, ApiError, type SiteAcquisition } from '../../lib/api';
import { fmtElev, fmtLength } from '../../lib/format';
import { RAMPS } from '../../lib/texture';
import { useStudio } from '../../store/studio';
import { Button, cx, Field, inputClass, Modal, Segmented, Spinner } from '../ui/primitives';
import { Disclaimer } from './SiteReport';

const pinIcon = L.divIcon({
  className: '',
  html: '<div style="width:22px;height:22px;border-radius:50% 50% 50% 0;background:#2e6b4e;transform:rotate(-45deg);box-shadow:0 2px 6px rgba(0,0,0,.35);border:2px solid white"></div>',
  iconSize: [22, 22],
  iconAnchor: [11, 22],
});

export function SiteInputModal() {
  const open = useStudio((s) => s.modal === 'site');
  const project = useStudio((s) => s.project);
  const openModal = useStudio((s) => s.openModal);
  const [tab, setTab] = useState<'instant' | 'upload'>('instant');
  const [preview, setPreview] = useState<SiteAcquisition | null>(null);
  const close = () => {
    setPreview(null);
    openModal(null);
    useStudio.getState().setTool('select');
  };
  const commit = (acq: SiteAcquisition, address?: string) => {
    const s = useStudio.getState();
    if (s.project?.zones.length) s.toast('Existing zones were kept — check they still sit on the new terrain.', 'info');
    s.setSite(acq.siteData, acq.summary, address);
    acq.warnings.slice(0, 2).forEach((w) => s.toast(w, 'warn'));
    setPreview(null);
    openModal(null);
  };
  return (
    <Modal
      open={open}
      onClose={close}
      width={880}
      title={project?.siteData ? 'Replace site terrain' : 'Site input'}
      subtitle="Drop a pin for an instant terrain read, or upload a surveyed DEM for higher precision."
    >
      <div className="mb-3">
        <Segmented value={tab} onChange={(v) => (setTab(v), setPreview(null))} options={[{ value: 'instant', label: 'Instant — pin or search' }, { value: 'upload', label: 'Upload DEM' }]} />
      </div>
      {tab === 'instant' ? <InstantTab onCommit={commit} /> : <UploadTab preview={preview} setPreview={setPreview} onCommit={commit} onSwitchInstant={() => setTab('instant')} />}
    </Modal>
  );
}

function InstantTab({ onCommit }: { onCommit(a: SiteAcquisition, address?: string): void }) {
  const project = useStudio((s) => s.project);
  const units = useStudio((s) => s.settings.units);
  const [center, setCenter] = useState<[number, number]>(() => (project?.siteData ? [project.siteData.center[1], project.siteData.center[0]] : [project?.location.lat ?? 23.0225, project?.location.lon ?? 72.5714]));
  const [radius, setRadius] = useState(project?.siteData?.radiusM ?? 200);
  const [pinned, setPinned] = useState(!!project?.siteData);
  const [q, setQ] = useState(project?.location.address ?? '');
  const [results, setResults] = useState<{ lat: number; lon: number; label: string }[]>([]);
  const [address, setAddress] = useState(project?.location.address ?? '');
  const [latlonText, setLatlonText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [imagery, setImagery] = useState(true);
  const t0 = useRef(0);

  useEffect(() => {
    if (q.trim().length < 3 || q === address) return setResults([]);
    const id = setTimeout(() => {
      api.geocode(q, { lat: center[0], lon: center[1] }).then(setResults).catch(() => setResults([]));
    }, 350);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const bounds = useMemo(() => {
    const b = boundsFromCenter(center[0], center[1], radius);
    return [
      [b.south, b.west],
      [b.north, b.east],
    ] as [[number, number], [number, number]];
  }, [center, radius]);

  const go = async () => {
    setBusy(true);
    setErr(null);
    t0.current = performance.now();
    try {
      const acq = await api.instantSite(center[0], center[1], radius);
      onCommit(acq, address || `${center[0].toFixed(5)}, ${center[1].toFixed(5)}`);
      useStudio.getState().toast(`Terrain ready in ${((performance.now() - t0.current) / 1000).toFixed(1)} s — ${acq.siteData.sourceDetail}`, 'success');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const applyLatLon = () => {
    const m = latlonText.match(/(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)/);
    if (!m) return setErr('Enter coordinates as “lat, lon”, e.g. 23.0395, 72.5660');
    const lat = Number(m[1]), lon = Number(m[2]);
    if (Math.abs(lat) > 85 || Math.abs(lon) > 180) return setErr('Coordinates out of range');
    setErr(null);
    setCenter([lat, lon]);
    setPinned(true);
    setAddress('');
    setResults([]);
  };

  return (
    <div className="grid gap-4 md:grid-cols-[1fr_260px]">
      <div className="relative h-[440px] overflow-hidden rounded-[14px] ring-1 ring-line max-md:h-[320px]">
        <MapContainer center={center} zoom={pinned ? 16 : 13} className="h-full w-full" zoomControl={false} attributionControl>
          {imagery ? (
            <TileLayer url="/api/tiles/imagery/{z}/{x}/{y}" maxZoom={19} attribution="Imagery © Esri, Maxar, Earthstar Geographics" />
          ) : (
            <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" maxZoom={19} attribution="© OpenStreetMap contributors" />
          )}
          <ClickToPin onPin={(ll) => (setCenter(ll), setPinned(true), setAddress(''), setResults([]))} />
          <Recenter center={center} />
          {pinned && (
            <>
              <Marker position={center} icon={pinIcon} draggable eventHandlers={{ dragend: (e) => setCenter([(e.target as L.Marker).getLatLng().lat, (e.target as L.Marker).getLatLng().lng]) }} />
              <Circle center={center} radius={radius} pathOptions={{ color: '#ffffff', weight: 1, dashArray: '4 4', fill: false }} />
              <Rectangle bounds={bounds} pathOptions={{ color: '#2e6b4e', weight: 2, fillOpacity: 0.08 }} />
            </>
          )}
        </MapContainer>
        <div className="absolute top-3 left-3 z-[500] w-[min(360px,calc(100%-24px))]">
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-3" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search an address or place" className={cx(inputClass, 'h-9 pl-8 shadow-[var(--shadow-float)]')} aria-label="Search place" />
          </div>
          {results.length > 0 && (
            <ul className="mt-1 overflow-hidden rounded-[10px] bg-white shadow-[var(--shadow-pop)] ring-1 ring-line">
              {results.map((r, i) => (
                <li key={i}>
                  <button
                    onClick={() => {
                      setCenter([r.lat, r.lon]);
                      setPinned(true);
                      setAddress(r.label);
                      setQ(r.label);
                      setResults([]);
                    }}
                    className="flex w-full items-start gap-2 px-3 py-2 text-left text-[12.5px] hover:bg-paper"
                  >
                    <MapPin size={13} className="mt-0.5 shrink-0 text-ink-3" />
                    {r.label}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="absolute right-3 bottom-3 z-[500]">
          <Segmented size="sm" value={imagery ? 'sat' : 'map'} onChange={(v) => setImagery(v === 'sat')} options={[{ value: 'sat', label: 'Satellite' }, { value: 'map', label: 'Map' }]} />
        </div>
        {!pinned && <div className="pointer-events-none absolute inset-x-0 bottom-3 z-[400] text-center"><span className="glass rounded-full px-3 py-1 text-[12px] shadow">Click the map to drop a pin</span></div>}
      </div>
      <div className="flex flex-col gap-3">
        <Field label="Coordinates" hint="or paste “lat, lon”">
          <div className="flex gap-1.5">
            <input className={inputClass} value={latlonText} placeholder={`${center[0].toFixed(5)}, ${center[1].toFixed(5)}`} onChange={(e) => setLatlonText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && applyLatLon()} />
            <Button size="sm" onClick={applyLatLon}>
              Set
            </Button>
          </div>
        </Field>
        <Button
          size="sm"
          variant="ghost"
          className="justify-start"
          onClick={() =>
            navigator.geolocation?.getCurrentPosition(
              (p) => (setCenter([p.coords.latitude, p.coords.longitude]), setPinned(true)),
              () => setErr('Location permission was not granted.'),
            )
          }
        >
          <LocateFixed size={13} /> Use my location
        </Button>
        <Field label="Analysis radius" hint={`Site square ${fmtLength(radius * 2, units)} × ${fmtLength(radius * 2, units)} · 256×256 grid (${(radius * 2 / 255).toFixed(1)} m cells)`}>
          <div className="flex items-center gap-2">
            <input type="range" className="range flex-1" min={50} max={1500} step={10} value={radius} style={{ ['--fill' as string]: `${((radius - 50) / 1450) * 100}%` }} onChange={(e) => setRadius(Number(e.target.value))} />
            <span className="w-14 text-right text-[12px] font-medium tabular">{fmtLength(radius, units, 0)}</span>
          </div>
        </Field>
        {err && (
          <div className="flex gap-1.5 rounded-[10px] bg-danger-soft p-2.5 text-[12px] text-danger">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {err}
          </div>
        )}
        <div className="mt-auto space-y-2">
          <Button variant="primary" className="w-full" disabled={!pinned || busy} onClick={go}>
            {busy ? <Spinner /> : null}
            {busy ? 'Fetching terrain…' : 'Analyse this site'}
          </Button>
          <p className="text-[11px] leading-relaxed text-ink-3">Elevation from AWS Terrain Tiles (SRTM ~30 m) — good for a site read; upload a survey DEM for detailed grading work.</p>
        </div>
      </div>
    </div>
  );
}

function ClickToPin({ onPin }: { onPin(ll: [number, number]): void }) {
  useMapEvents({ click: (e) => onPin([e.latlng.lat, e.latlng.lng]) });
  return null;
}

function Recenter({ center }: { center: [number, number] }) {
  const map = useMap();
  const last = useRef(center);
  useEffect(() => {
    if (last.current[0] === center[0] && last.current[1] === center[1]) return;
    last.current = center;
    map.flyTo(center, Math.max(map.getZoom(), 16), { duration: 0.6 });
  }, [center, map]);
  return null;
}

function UploadTab({ preview, setPreview, onCommit, onSwitchInstant }: { preview: SiteAcquisition | null; setPreview(p: SiteAcquisition | null): void; onCommit(a: SiteAcquisition): void; onSwitchInstant(): void }) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ message: string; code?: string } | null>(null);
  const [crs, setCrs] = useState('');
  const [anchor, setAnchor] = useState('');
  const [drag, setDrag] = useState(false);
  const units = useStudio((s) => s.settings.units);

  const parse = async (f: File, opts: { crs?: string; anchor?: string } = {}) => {
    if (f.size > 50 * 1024 * 1024) return setErr({ message: 'File is larger than 50 MB.', code: 'TOO_LARGE' });
    setFile(f);
    setBusy(true);
    setErr(null);
    setPreview(null);
    try {
      const m = (opts.anchor ?? '').match(/(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)/);
      const acq = await api.uploadSite(f, { crs: opts.crs || undefined, anchorLat: m ? Number(m[1]) : undefined, anchorLon: m ? Number(m[2]) : undefined });
      setPreview(acq);
    } catch (e) {
      setErr({ message: (e as Error).message, code: e instanceof ApiError ? e.code : undefined });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-4 md:grid-cols-[1fr_260px]">
      <div>
        {!preview ? (
          <label
            onDragOver={(e) => (e.preventDefault(), setDrag(true))}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              const f = e.dataTransfer.files[0];
              if (f) void parse(f, { crs, anchor });
            }}
            className={cx('flex h-[440px] cursor-pointer flex-col items-center justify-center gap-2 rounded-[14px] border-2 border-dashed text-center transition-colors max-md:h-[260px]', drag ? 'border-accent bg-accent-soft/50' : 'border-line-strong hover:border-accent-line')}
          >
            {busy ? (
              <>
                <Spinner size={22} />
                <span className="text-[13px] font-medium">Reading {file?.name}…</span>
                <span className="text-[12px] text-ink-3">Reprojecting and resampling to the analysis grid</span>
              </>
            ) : (
              <>
                <FileUp size={28} className="text-ink-3" />
                <span className="text-[13px] font-medium">Drop a DEM here, or click to choose</span>
                <span className="text-[12px] text-ink-3">GeoTIFF (.tif) · ESRI ASCII (.asc) · XYZ / CSV points — up to 50 MB</span>
              </>
            )}
            <input type="file" accept=".tif,.tiff,.asc,.xyz,.csv,.txt" className="hidden" onChange={(e) => e.target.files?.[0] && void parse(e.target.files[0], { crs, anchor })} />
          </label>
        ) : (
          <DemPreview acq={preview} />
        )}
      </div>
      <div className="flex flex-col gap-3">
        <Field label="CRS override (optional)" hint="EPSG code if the file lacks metadata, e.g. 32643 (UTM 43N)">
          <input className={inputClass} value={crs} placeholder="auto-detect" onChange={(e) => setCrs(e.target.value)} />
        </Field>
        {err?.code === 'CRS_UNKNOWN' && (
          <Field label="…or place by site centre" hint="Raster treated as local metres around this point">
            <input className={inputClass} value={anchor} placeholder="lat, lon" onChange={(e) => setAnchor(e.target.value)} />
          </Field>
        )}
        {err && (
          <div className="rounded-[10px] bg-danger-soft p-2.5 text-[12px] text-danger">
            <div className="flex gap-1.5">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {err.message}
            </div>
            <div className="mt-2 flex gap-2">
              {file && err.code === 'CRS_UNKNOWN' && (
                <Button size="sm" onClick={() => void parse(file, { crs, anchor })}>
                  Retry
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={onSwitchInstant}>
                Use Instant Mode instead
              </Button>
            </div>
          </div>
        )}
        {preview && (
          <div className="space-y-1 text-[12px] text-ink-2">
            <div className="font-medium text-ink">{preview.siteData.sourceDetail}</div>
            <div>
              Relief {fmtElev(preview.summary.elevationStats.min, units)} – {fmtElev(preview.summary.elevationStats.max, units)}
            </div>
            <div>Resolution ~{preview.siteData.nativeResolutionM} m</div>
            {preview.warnings.map((w, i) => (
              <div key={i} className="text-warn">
                {w}
              </div>
            ))}
          </div>
        )}
        <div className="mt-auto space-y-2">
          {preview && (
            <>
              <Button variant="primary" className="w-full" onClick={() => onCommit(preview)}>
                Use this terrain
              </Button>
              <Button variant="ghost" size="sm" className="w-full" onClick={() => setPreview(null)}>
                Choose a different file
              </Button>
            </>
          )}
          <Disclaimer />
        </div>
      </div>
    </div>
  );
}

function DemPreview({ acq }: { acq: SiteAcquisition }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const n = acq.siteData.demGridResolution;
    const g = decodeFloat32(acq.siteData.elevationGridB64);
    c.width = n;
    c.height = n;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(n, n);
    const { min, max } = acq.summary.elevationStats;
    for (let i = 0; i < n * n; i++) {
      const [r, gg, b] = RAMPS.elevation((g[i] - min) / (max - min || 1));
      img.data.set([r, gg, b, 255], i * 4);
    }
    ctx.putImageData(img, 0, 0);
  }, [acq]);
  const { widthM, heightM } = useMemo(() => {
    const b = acq.siteData.boundsWGS84;
    const lat = (b.north + b.south) / 2;
    return { widthM: (b.east - b.west) * 111320 * Math.cos((lat * Math.PI) / 180), heightM: (b.north - b.south) * 110574 };
  }, [acq]);
  return (
    <div className="relative flex h-[440px] items-center justify-center overflow-hidden rounded-[14px] bg-paper ring-1 ring-line max-md:h-[260px]">
      <canvas ref={ref} className="max-h-full max-w-full rounded-md shadow" style={{ imageRendering: 'auto', aspectRatio: `${widthM} / ${heightM}`, height: '92%' }} />
      <span className="glass absolute top-3 left-3 rounded-full px-2.5 py-1 text-[11.5px] shadow">
        Heightmap preview · {Math.round(widthM)} × {Math.round(heightM)} m
      </span>
    </div>
  );
}
