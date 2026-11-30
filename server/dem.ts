// DEM upload parsing (Master PRD §9.2A): GeoTIFF, ESRI ASCII grid, XYZ/CSV points.
// Everything is resampled onto a node-registered WGS84 N×N analysis grid.
import { fromArrayBuffer } from 'geotiff';
import Papa from 'papaparse';
import proj4 from 'proj4';
import { LocalFrame, metersPerDegree } from '../shared/geo';
import { fillNoData } from '../shared/terrain';
import type { SiteBounds } from '../shared/types';

export class DemError extends Error {
  constructor(message: string, readonly code: 'CORRUPT' | 'UNSUPPORTED' | 'CRS_UNKNOWN' | 'EMPTY') {
    super(message);
  }
}

export interface DemOptions {
  /** "EPSG:32643", a bare EPSG number, or a proj4 string. */
  crs?: string;
  /** If CRS is unknown, treat the raster as local metres centred on this point. */
  anchor?: { lat: number; lon: number };
}

export interface DemResult {
  grid: Float32Array;
  n: number;
  bounds: SiteBounds;
  nativeResolutionM: number;
  sourceDetail: string;
  warnings: string[];
  sourceSize: [number, number];
}

type ToLonLat = (x: number, y: number) => [number, number];
type FromLonLat = (lon: number, lat: number) => [number, number];

const KNOWN: Record<number, string> = {
  4326: '+proj=longlat +datum=WGS84 +no_defs',
  4269: '+proj=longlat +datum=NAD83 +no_defs',
  3857: '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +no_defs',
  900913: '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +no_defs',
  7755: '+proj=lcc +lat_0=24 +lon_0=80 +lat_1=12.472955 +lat_2=35.172804 +x_0=4000000 +y_0=4000000 +datum=WGS84 +units=m +no_defs',
};

export function resolveCrs(input: string | number | undefined): string | null {
  if (input == null || input === '') return null;
  const s = String(input).trim();
  if (s.startsWith('+proj')) return s;
  const m = s.match(/(\d{4,6})/);
  if (!m) return null;
  const code = Number(m[1]);
  if (KNOWN[code]) return KNOWN[code];
  if (code >= 32601 && code <= 32660) return `+proj=utm +zone=${code - 32600} +datum=WGS84 +units=m +no_defs`;
  if (code >= 32701 && code <= 32760) return `+proj=utm +zone=${code - 32700} +south +datum=WGS84 +units=m +no_defs`;
  return null;
}

function transforms(crs: string | null, anchor: DemOptions['anchor'], centre: [number, number]): { to: ToLonLat; from: FromLonLat; geographic: boolean } | null {
  if (crs) {
    const geographic = crs.includes('longlat');
    if (geographic) return { to: (x, y) => [x, y], from: (lon, lat) => [lon, lat], geographic };
    const p = proj4(crs, 'EPSG:4326');
    return { to: (x, y) => p.forward([x, y]) as [number, number], from: (lon, lat) => p.inverse([lon, lat]) as [number, number], geographic };
  }
  if (anchor) {
    const m = metersPerDegree(anchor.lat);
    return {
      to: (x, y) => [anchor.lon + (x - centre[0]) / m.lon, anchor.lat + (y - centre[1]) / m.lat],
      from: (lon, lat) => [centre[0] + (lon - anchor.lon) * m.lon, centre[1] + (lat - anchor.lat) * m.lat],
      geographic: false,
    };
  }
  return null;
}

interface Raster {
  data: ArrayLike<number>;
  width: number;
  height: number;
  /** projected/geo extent of pixel edges */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  nodata: number | null;
}

function looksGeographic(x0: number, y0: number, x1: number, y1: number) {
  return Math.abs(x0) <= 180 && Math.abs(x1) <= 180 && Math.abs(y0) <= 90 && Math.abs(y1) <= 90 && Math.abs(x1 - x0) < 5;
}

function resampleRaster(r: Raster, crs: string | null, opts: DemOptions, n: number, label: string, warnings: string[]): DemResult {
  const centre: [number, number] = [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2];
  let effectiveCrs = crs;
  if (!effectiveCrs && !opts.anchor && looksGeographic(r.x0, r.y0, r.x1, r.y1)) {
    effectiveCrs = KNOWN[4326];
    warnings.push('No CRS metadata found; coordinates look like longitude/latitude, so WGS84 was assumed.');
  }
  const tf = transforms(effectiveCrs, opts.anchor, centre);
  if (!tf) {
    throw new DemError(
      'This DEM has no recognisable coordinate reference system. Enter its EPSG code (e.g. 32643 for UTM 43N), or give the site centre so it can be placed as local metres.',
      'CRS_UNKNOWN',
    );
  }
  if (!effectiveCrs && opts.anchor) warnings.push('CRS unknown — raster placed as local metres around the coordinates you supplied.');

  // inner WGS84 box of the transformed extent so every output node lands on data
  const edge: [number, number][] = [];
  for (let t = 0; t <= 1.0001; t += 0.1) {
    edge.push(tf.to(r.x0 + t * (r.x1 - r.x0), r.y0), tf.to(r.x0 + t * (r.x1 - r.x0), r.y1), tf.to(r.x0, r.y0 + t * (r.y1 - r.y0)), tf.to(r.x1, r.y0 + t * (r.y1 - r.y0)));
  }
  const lons = edge.map((p) => p[0]), lats = edge.map((p) => p[1]);
  if (lons.some((v) => !Number.isFinite(v)) || lats.some((v) => Math.abs(v) > 90)) {
    throw new DemError('The DEM coordinates could not be projected to latitude/longitude. Check the CRS.', 'CRS_UNKNOWN');
  }
  const west = Math.max(tf.to(r.x0, r.y0)[0], tf.to(r.x0, r.y1)[0]);
  const east = Math.min(tf.to(r.x1, r.y0)[0], tf.to(r.x1, r.y1)[0]);
  const south = Math.max(tf.to(r.x0, r.y0)[1], tf.to(r.x1, r.y0)[1]);
  const north = Math.min(tf.to(r.x0, r.y1)[1], tf.to(r.x1, r.y1)[1]);
  if (!(east > west && north > south)) throw new DemError('The DEM extent is empty after reprojection.', 'EMPTY');
  const bounds = { north, south, east, west };
  const frame = new LocalFrame(bounds);
  const spanKm = Math.max(frame.widthM, frame.heightM) / 1000;
  if (spanKm > 40 || Math.abs(north) > 84) {
    throw new DemError(
      `The DEM would cover about ${Math.round(spanKm).toLocaleString()} km, which is not a site — its georeferencing or CRS is probably wrong. Enter the correct EPSG code, or give the site centre.`,
      'CRS_UNKNOWN',
    );
  }
  const grid = new Float32Array(n * n);
  const px = (r.x1 - r.x0) / r.width, py = (r.y1 - r.y0) / r.height;
  let valid = 0;
  const sample = (col: number, row: number) => {
    const c = Math.min(Math.max(Math.round(col), 0), r.width - 1);
    const rr = Math.min(Math.max(Math.round(row), 0), r.height - 1);
    return r.data[rr * r.width + c];
  };
  for (let row = 0; row < n; row++)
    for (let col = 0; col < n; col++) {
      const [lon, lat] = frame.fromGrid(col, row, n);
      const [x, y] = tf.from(lon, lat);
      const fc = (x - r.x0) / px - 0.5;
      const fr = (r.y1 - y) / py - 0.5;
      const c0 = Math.floor(fc), r0 = Math.floor(fr);
      const ac = fc - c0, ar = fr - r0;
      const vals = [sample(c0, r0), sample(c0 + 1, r0), sample(c0, r0 + 1), sample(c0 + 1, r0 + 1)];
      const bad = vals.some((v) => !Number.isFinite(v) || (r.nodata != null && Math.abs(v - r.nodata) < 1e-6) || v < -1000 || v > 9000);
      const v = bad ? NaN : (vals[0] * (1 - ac) + vals[1] * ac) * (1 - ar) + (vals[2] * (1 - ac) + vals[3] * ac) * ar;
      grid[row * n + col] = v;
      if (!bad) valid++;
    }
  if (valid < n * n * 0.05) throw new DemError('The DEM contains almost no valid elevation values (all nodata).', 'EMPTY');
  if (valid < n * n * 0.9) warnings.push(`${Math.round((1 - valid / (n * n)) * 100)}% of the site had no data and was interpolated.`);
  const mLat = metersPerDegree((north + south) / 2);
  const nativeResolutionM = tf.geographic ? Math.abs(px) * mLat.lon : Math.abs(px);
  return {
    grid: fillNoData(grid, n),
    n,
    bounds,
    nativeResolutionM: Math.round(nativeResolutionM * 100) / 100,
    sourceDetail: label,
    warnings,
    sourceSize: [r.width, r.height],
  };
}

async function parseGeoTiff(buf: Buffer, name: string, opts: DemOptions, n: number): Promise<DemResult> {
  const warnings: string[] = [];
  let image;
  try {
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    const tiff = await fromArrayBuffer(ab);
    image = await tiff.getImage();
  } catch (e) {
    throw new DemError(`Could not read "${name}" as a GeoTIFF (${(e as Error).message}).`, 'CORRUPT');
  }
  const width = image.getWidth();
  const height = image.getHeight();
  let bbox: number[];
  try {
    bbox = image.getBoundingBox();
  } catch {
    throw new DemError('This TIFF has no georeferencing (no tie points or transform). Export it as a GeoTIFF.', 'UNSUPPORTED');
  }
  const keys = (image.getGeoKeys?.() ?? {}) as Record<string, number>;
  const epsg = opts.crs ? undefined : keys.ProjectedCSTypeGeoKey && keys.ProjectedCSTypeGeoKey !== 32767 ? keys.ProjectedCSTypeGeoKey : keys.GeographicTypeGeoKey;
  // an explicit anchor means "treat as local metres" — ignore whatever CRS tags the file carries
  let crs = resolveCrs(opts.crs ?? (opts.anchor ? undefined : epsg));
  if (!crs && !opts.anchor && epsg && epsg !== 32767) warnings.push(`EPSG:${epsg} is not in the built-in list.`);
  const maxSide = 1024;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const rw = Math.max(2, Math.round(width * scale));
  const rh = Math.max(2, Math.round(height * scale));
  const rasters = (await image.readRasters({ samples: [0], width: rw, height: rh, resampleMethod: 'bilinear' })) as unknown as ArrayLike<number>[];
  const nodata = image.getGDALNoData();
  if (scale < 1) warnings.push(`Large raster (${width}×${height}) read at ${rw}×${rh} for analysis.`);
  if (!crs && !opts.anchor && !looksGeographic(bbox[0], bbox[1], bbox[2], bbox[3])) crs = null;
  const result = resampleRaster(
    { data: rasters[0], width: rw, height: rh, x0: bbox[0], y0: bbox[1], x1: bbox[2], y1: bbox[3], nodata },
    crs,
    opts,
    n,
    `${name} (GeoTIFF ${width}×${height}${opts.anchor ? ', placed by site centre' : epsg ? `, EPSG:${epsg}` : ''})`,
    warnings,
  );
  if (scale < 1) result.nativeResolutionM = Math.round((result.nativeResolutionM * scale) * 100) / 100;
  return result;
}

function parseAsc(text: string, name: string, opts: DemOptions, n: number): DemResult {
  const lines = text.split(/\r?\n/);
  const header: Record<string, number> = {};
  let i = 0;
  for (; i < Math.min(lines.length, 10); i++) {
    const m = lines[i].trim().match(/^([a-zA-Z_]+)\s+(-?[\d.eE+-]+)$/);
    if (!m) break;
    header[m[1].toLowerCase()] = Number(m[2]);
  }
  const { ncols, nrows } = header;
  const cellsize = header.cellsize ?? header.dx;
  if (!ncols || !nrows || !cellsize) throw new DemError('Missing ncols/nrows/cellsize header — not a valid ESRI ASCII grid.', 'CORRUPT');
  const data = new Float32Array(ncols * nrows);
  let k = 0;
  for (; i < lines.length && k < data.length; i++) {
    const parts = lines[i].trim().split(/\s+/);
    for (const p of parts) if (p !== '' && k < data.length) data[k++] = Number(p);
  }
  if (k < data.length * 0.98) throw new DemError(`Expected ${data.length} values but found ${k}.`, 'CORRUPT');
  const xll = header.xllcorner ?? (header.xllcenter != null ? header.xllcenter - cellsize / 2 : 0);
  const yll = header.yllcorner ?? (header.yllcenter != null ? header.yllcenter - cellsize / 2 : 0);
  const crs = resolveCrs(opts.crs);
  return resampleRaster(
    { data, width: ncols, height: nrows, x0: xll, y0: yll, x1: xll + ncols * cellsize, y1: yll + nrows * cellsize, nodata: header.nodata_value ?? null },
    crs,
    opts,
    n,
    `${name} (ESRI ASCII ${ncols}×${nrows})`,
    [],
  );
}

function parseXyz(text: string, name: string, opts: DemOptions, n: number): DemResult {
  const warnings: string[] = [];
  const parsed = Papa.parse<string[]>(text.trim(), { skipEmptyLines: true, delimiter: '' });
  let rows = parsed.data.filter((r) => r.length >= 3);
  if (!rows.length && text.trim()) rows = text.trim().split(/\r?\n/).map((l) => l.trim().split(/\s+/));
  if (!rows.length) throw new DemError('No rows found in the XYZ/CSV file.', 'EMPTY');
  let ix = 0, iy = 1, iz = 2;
  const first = rows[0].map((h) => h.toLowerCase().trim());
  if (first.some((h) => Number.isNaN(Number(h)))) {
    const find = (re: RegExp, d: number) => {
      const j = first.findIndex((h) => re.test(h));
      return j >= 0 ? j : d;
    };
    ix = find(/^(lon|long|longitude|lng|x|east|easting)$/, 0);
    iy = find(/^(lat|latitude|y|north|northing)$/, 1);
    iz = find(/^(z|elev|elevation|height|alt|altitude|h|rl)$/, 2);
    rows = rows.slice(1);
  }
  const xs: number[] = [], ys: number[] = [], zs: number[] = [];
  for (const r of rows) {
    const x = Number(r[ix]), y = Number(r[iy]), z = Number(r[iz]);
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) xs.push(x), ys.push(y), zs.push(z);
  }
  if (xs.length < 16) throw new DemError('Fewer than 16 valid x,y,z points found.', 'EMPTY');
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let k = 0; k < xs.length; k++) (minX = Math.min(minX, xs[k])), (maxX = Math.max(maxX, xs[k])), (minY = Math.min(minY, ys[k])), (maxY = Math.max(maxY, ys[k]));
  let crs = resolveCrs(opts.crs);
  if (!crs && !opts.anchor) {
    if (looksGeographic(minX, minY, maxX, maxY)) crs = KNOWN[4326];
    else throw new DemError('Point coordinates are projected but no CRS was given. Enter an EPSG code (e.g. 32643).', 'CRS_UNKNOWN');
  }
  const tf = transforms(crs, opts.anchor, [(minX + maxX) / 2, (minY + maxY) / 2])!;
  const lonlat = xs.map((x, k) => tf.to(x, ys[k]));
  let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
  for (const [lo, la] of lonlat) (west = Math.min(west, lo)), (east = Math.max(east, lo)), (south = Math.min(south, la)), (north = Math.max(north, la));
  const bounds = { north, south, east, west };
  const frame = new LocalFrame(bounds);
  const sum = new Float64Array(n * n), cnt = new Uint32Array(n * n);
  lonlat.forEach((p, k) => {
    const [c, r] = frame.toGrid(p, n);
    const i = Math.round(r) * n + Math.round(c);
    sum[i] += zs[k];
    cnt[i]++;
  });
  const grid = new Float32Array(n * n);
  let filled = 0;
  for (let i = 0; i < grid.length; i++) {
    grid[i] = cnt[i] ? sum[i] / cnt[i] : NaN;
    if (cnt[i]) filled++;
  }
  if (filled < n * n * 0.5) warnings.push(`Points were sparse (${xs.length.toLocaleString()} points); ${Math.round((1 - filled / (n * n)) * 100)}% of grid cells were interpolated.`);
  const area = frame.widthM * frame.heightM;
  return {
    grid: fillNoData(grid, n),
    n,
    bounds,
    nativeResolutionM: Math.round(Math.sqrt(area / xs.length) * 100) / 100,
    sourceDetail: `${name} (${xs.length.toLocaleString()} XYZ points)`,
    warnings,
    sourceSize: [xs.length, 1],
  };
}

export async function parseDem(buf: Buffer, name: string, opts: DemOptions, n = 256): Promise<DemResult> {
  if (!buf.length) throw new DemError('The uploaded file is empty.', 'EMPTY');
  const lower = name.toLowerCase();
  const isTiff = /\.(tif|tiff)$/.test(lower) || (buf[0] === 0x49 && buf[1] === 0x49) || (buf[0] === 0x4d && buf[1] === 0x4d);
  if (/\.(dxf|las|laz|dwg)$/.test(lower)) throw new DemError('CAD contours and LiDAR point clouds are not supported in v1. Export a GeoTIFF DEM instead.', 'UNSUPPORTED');
  if (isTiff) return parseGeoTiff(buf, name, opts, n);
  const head = buf.subarray(0, 4096).toString('utf8');
  if (/\0/.test(head)) throw new DemError('Unrecognised binary file. Supported: GeoTIFF, ESRI ASCII (.asc), XYZ/CSV.', 'UNSUPPORTED');
  const text = buf.toString('utf8');
  if (/^\s*ncols/i.test(text) || lower.endsWith('.asc')) return parseAsc(text, name, opts, n);
  return parseXyz(text, name, opts, n);
}
