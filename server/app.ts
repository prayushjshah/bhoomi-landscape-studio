// HTTP API (and production static hosting), shared by the local server (server/index.ts)
// and the Netlify function (netlify/functions/api.ts).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { encodeFloat32, uid } from '../shared/geo';
import { parseMonths, sanitizeSpecies } from '../shared/speciesIO';
import { analyzeTerrain } from '../shared/terrain';
import { BIOGEO_ZONES } from '../shared/types';
import type { Project, SiteData, SpeciesRecord, SpeciesZoneOverride } from '../shared/types';
import { blockStatus, CAD_DIR, cadBlocks, rebuildBlocks, WEB_DIR } from './blocks';
import { climateFor } from './climate';
import { DemError, parseDem } from './dem';
import { fetchElevationGrid } from './elevation';
import { geminiStatus } from './gemini';
import { generateNarrative, generatePalette } from './palette';
import { HOSTED, projects, settings, species, zoneOverrides } from './store';

export const app = express();
const PASSCODE = process.env.BHOOMI_PASSCODE ?? '';
const AUTH_COOKIE = 'bhoomi_auth';
const authToken = PASSCODE ? crypto.createHash('sha256').update(`bhoomi:${PASSCODE}`).digest('hex') : '';

// Netlify invokes the function at /.netlify/functions/api/... when /api/* is rewritten to it
app.use((req, _res, next) => {
  const fn = '/.netlify/functions/api';
  if (req.url.startsWith(fn)) req.url = `/api${req.url.slice(fn.length)}`;
  next();
});

app.use(express.json({ limit: '60mb' }));

const wrap = (fn: (req: Request, res: Response) => Promise<unknown> | unknown) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    await fn(req, res);
  } catch (e) {
    next(e);
  }
};

// ---- auth (optional single-user passcode) ----
app.get('/api/status', async (_req, res) => {
  res.json({ ...geminiStatus(), speciesCount: (await species.all()).length, passcodeRequired: !!PASSCODE, blocks: await blockStatus() });
});

app.post('/api/auth', async (req, res) => {
  if (!PASSCODE) return res.json({ ok: true });
  if (req.body?.passcode !== PASSCODE) return res.status(401).json({ error: 'Incorrect passcode' });
  res.setHeader('Set-Cookie', `${AUTH_COOKIE}=${authToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}`);
  res.json({ ok: true });
});

app.get('/api/share/:token', async (req, res) => {
  const p = await projects.byShareToken(req.params.token);
  if (!p) return res.status(404).json({ error: 'This share link is no longer valid.' });
  const ids = new Set([...p.plantPlacements.map((x) => x.speciesId), ...p.massPlantings.map((x) => x.speciesId), ...Object.values(p.palettes).flatMap((pl) => pl.entries.map((e) => e.speciesId))]);
  res.json({ project: { ...p, shareToken: undefined }, species: (await species.all()).filter((s) => ids.has(s.id)) });
});

app.use('/api', (req, res, next) => {
  if (!PASSCODE) return next();
  const cookie = req.headers.cookie?.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${AUTH_COOKIE}=`));
  if (cookie?.slice(AUTH_COOKIE.length + 1) === authToken) return next();
  res.status(401).json({ error: 'auth_required' });
});

// ---- projects ----
app.get('/api/projects', async (_req, res) => res.json(await projects.list()));

app.post('/api/projects', async (req, res) => {
  const now = new Date().toISOString();
  const p: Project = {
    id: uid(),
    name: String(req.body?.name || 'Untitled site').slice(0, 120),
    location: { lat: 23.0225, lon: 72.5714, address: '' },
    createdAt: now,
    updatedAt: now,
    siteData: null,
    zones: [],
    terrainAnalysis: null,
    palettes: {},
    plantPlacements: [],
    massPlantings: [],
    boqRates: {},
  };
  res.json(await projects.save(p));
});

app.get('/api/projects/:id', async (req, res) => {
  const p = await projects.get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Project not found' });
  res.json(p);
});

app.put('/api/projects/:id', async (req, res) => {
  const existing = await projects.get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Project not found' });
  const body = req.body as Project;
  const next: Project = { ...existing, ...body, id: existing.id, createdAt: existing.createdAt, shareToken: existing.shareToken, updatedAt: new Date().toISOString() };
  res.json({ updatedAt: (await projects.save(next)).updatedAt });
});

app.post('/api/projects/:id/duplicate', async (req, res) => {
  const p = await projects.get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Project not found' });
  const now = new Date().toISOString();
  const copy: Project = { ...structuredClone(p), id: uid(), name: `${p.name} (copy)`, createdAt: now, updatedAt: now, shareToken: undefined };
  res.json(await projects.save(copy));
});

app.delete('/api/projects/:id', async (req, res) => {
  await projects.remove(req.params.id);
  res.json({ ok: true });
});

app.post('/api/projects/:id/share', async (req, res) => {
  const p = await projects.get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Project not found' });
  if (req.body?.revoke) p.shareToken = undefined;
  else p.shareToken = p.shareToken ?? crypto.randomBytes(12).toString('base64url');
  await projects.save(p);
  res.json({ token: p.shareToken ?? null });
});

// ---- site acquisition ----
function siteResponse(r: { grid: Float32Array; n: number; bounds: SiteData['boundsWGS84']; nativeResolutionM: number; sourceDetail: string }, source: SiteData['source'], extra: Partial<SiteData>) {
  const t0 = Date.now();
  const { summary } = analyzeTerrain(r.grid, r.n, r.bounds, { nativeResolutionM: r.nativeResolutionM });
  const siteData: SiteData = {
    source,
    sourceDetail: r.sourceDetail,
    demGridResolution: r.n,
    elevationGridB64: encodeFloat32(r.grid),
    boundsWGS84: r.bounds,
    nativeResolutionM: r.nativeResolutionM,
    center: [(r.bounds.west + r.bounds.east) / 2, (r.bounds.north + r.bounds.south) / 2],
    ...extra,
  };
  return { siteData, summary, analysisMs: Date.now() - t0 };
}

app.post(
  '/api/site/instant',
  wrap(async (req, res) => {
    const lat = Number(req.body?.lat), lon = Number(req.body?.lon);
    const radiusM = Math.min(3000, Math.max(40, Number(req.body?.radiusM ?? 200)));
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85 || Math.abs(lon) > 180) return res.status(400).json({ error: 'Invalid coordinates' });
    const t0 = Date.now();
    const r = await fetchElevationGrid(lat, lon, radiusM, await settings.get());
    const out = siteResponse(r, 'instant', { radiusM, center: [lon, lat] });
    res.json({ ...out, warnings: r.warnings, fetchMs: Date.now() - t0 });
  }),
);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

app.post(
  '/api/site/upload',
  upload.single('file'),
  wrap(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No file received', code: 'EMPTY' });
    const anchor = req.body.anchorLat && req.body.anchorLon ? { lat: Number(req.body.anchorLat), lon: Number(req.body.anchorLon) } : undefined;
    try {
      const r = await parseDem(req.file.buffer, req.file.originalname, { crs: req.body.crs || undefined, anchor });
      res.json({ ...siteResponse(r, 'upload', {}), warnings: r.warnings, sourceSize: r.sourceSize });
    } catch (e) {
      if (e instanceof DemError) return res.status(422).json({ error: e.message, code: e.code });
      throw e;
    }
  }),
);

app.post(
  '/api/climate',
  wrap(async (req, res) => {
    const lat = Number(req.body?.lat), lon = Number(req.body?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return res.status(400).json({ error: 'Invalid coordinates' });
    res.json(await climateFor(lat, lon));
  }),
);

let lastGeocode = 0;
app.get(
  '/api/geocode',
  wrap(async (req, res) => {
    const q = String(req.query.q ?? '').trim();
    if (q.length < 3) return res.json([]);
    const wait = Math.max(0, lastGeocode + 250 - Date.now());
    if (wait) await new Promise((r) => setTimeout(r, wait));
    lastGeocode = Date.now();
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6${req.query.lat ? `&lat=${req.query.lat}&lon=${req.query.lon}` : ''}`;
    const r = await fetch(url, { headers: { 'User-Agent': 'Bhoomi-Landscape-Studio/1.0' }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return res.status(502).json({ error: 'Place search unavailable' });
    const json = (await r.json()) as { features: { geometry: { coordinates: [number, number] }; properties: Record<string, string> }[] };
    res.json(
      json.features.map((f) => {
        const p = f.properties;
        const label = [p.name, p.street && p.housenumber ? `${p.housenumber} ${p.street}` : p.street, p.district, p.city, p.state, p.country].filter(Boolean);
        return { lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], label: [...new Set(label)].join(', ') };
      }),
    );
  }),
);

const tileCache = new Map<string, Buffer>();
app.get(
  '/api/tiles/imagery/:z/:x/:y',
  wrap(async (req, res) => {
    const { z, x, y } = req.params;
    if (![z, x, y].every((v) => /^\d+$/.test(String(v)))) return res.status(400).end();
    const key = `${z}/${y}/${x}`;
    let buf = tileCache.get(key);
    if (!buf) {
      const r = await fetch(`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${key}`, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) return res.status(r.status).end();
      buf = Buffer.from(await r.arrayBuffer());
      if (tileCache.size > 600) tileCache.delete(tileCache.keys().next().value!);
      tileCache.set(key, buf);
    }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=604800');
    res.send(buf);
  }),
);

// ---- species library ----
app.get('/api/species', async (_req, res) => res.json(await species.all()));

app.post('/api/species', async (req, res) => {
  const rec = sanitizeSpecies(req.body as Partial<SpeciesRecord>);
  if (!rec) return res.status(400).json({ error: 'Scientific name is required' });
  if (!req.body.id) {
    let id = rec.id;
    for (let k = 2; (await species.all()).some((s) => s.id === id); k++) id = `${rec.id}-${k}`;
    rec.id = id;
  }
  res.json(await species.upsert(rec));
});

app.put('/api/species/:id', async (req, res) => {
  const rec = sanitizeSpecies({ ...(req.body as Partial<SpeciesRecord>), id: req.params.id });
  if (!rec) return res.status(400).json({ error: 'Scientific name is required' });
  res.json(await species.upsert(rec));
});

app.delete('/api/species/:id', async (req, res) => {
  await species.remove(req.params.id);
  res.json({ ok: true });
});

app.post('/api/species/import', async (req, res) => {
  const mode: 'append' | 'upsert' | 'replace' = req.body?.mode ?? 'upsert';
  const incoming = (Array.isArray(req.body?.records) ? req.body.records : []).map((r: Partial<SpeciesRecord>) => sanitizeSpecies(r)).filter(Boolean) as SpeciesRecord[];
  if (!incoming.length) return res.status(400).json({ error: 'No valid species records in the import.' });
  let list = mode === 'replace' ? [] : [...(await species.all())];
  let added = 0, updated = 0;
  for (const rec of incoming) {
    const i = list.findIndex((s) => s.id === rec.id || s.scientificName.toLowerCase() === rec.scientificName.toLowerCase());
    if (i >= 0 && mode !== 'append') {
      list[i] = { ...rec, id: list[i].id };
      updated++;
    } else {
      let id = rec.id;
      for (let k = 2; list.some((s) => s.id === id); k++) id = `${rec.id}-${k}`;
      list.push({ ...rec, id });
      added++;
    }
  }
  await species.replaceAll(list);
  res.json({ added, updated, total: list.length });
});

// zone-conditional values (spec Part 3)
app.get('/api/species-overrides', async (_req, res) => res.json(await zoneOverrides.all()));

app.post('/api/species-overrides', async (req, res) => {
  const known = new Set((await species.all()).map((s) => s.id));
  const incoming = (Array.isArray(req.body?.list) ? req.body.list : [])
    .map((o: Record<string, unknown>): SpeciesZoneOverride | null => {
      const id = String(o.speciesId ?? '').trim();
      const zone = String(o.biogeoZone ?? '').trim().toLowerCase().replace(/\s+/g, '_');
      if (!known.has(id) || !(BIOGEO_ZONES as readonly string[]).includes(zone)) return null;
      const months = (v: unknown) => (v == null || v === '' ? undefined : Array.isArray(v) ? v.map(Number) : parseMonths(v));
      const water = String(o.waterNeed ?? '').trim();
      return {
        speciesId: id,
        biogeoZone: zone as SpeciesZoneOverride['biogeoZone'],
        leaflessMonths: /evergreen/i.test(String(o.leaflessMonths ?? '')) ? [] : months(o.leaflessMonths),
        floweringMonths: months(o.floweringMonths),
        waterNeed: ['xeric', 'moderate', 'high', 'wetland_aquatic'].includes(water) ? (water as SpeciesZoneOverride['waterNeed']) : undefined,
      };
    })
    .filter(Boolean) as SpeciesZoneOverride[];
  const list = req.body?.mode === 'replace' ? [] : await zoneOverrides.all();
  for (const o of incoming) {
    const i = list.findIndex((x) => x.speciesId === o.speciesId && x.biogeoZone === o.biogeoZone);
    if (i >= 0) list[i] = o;
    else list.push(o);
  }
  await zoneOverrides.replaceAll(list);
  res.json({ total: list.length, accepted: incoming.length });
});

app.post('/api/species/reset', async (_req, res) => {
  await species.reset();
  res.json({ total: (await species.all()).length });
});

// ---- AI ----
app.post(
  '/api/palette',
  wrap(async (req, res) => {
    const body = req.body;
    if (!body?.zone || !body?.profile) return res.status(400).json({ error: 'zone and profile are required' });
    const all = await species.all();
    if (!all.length) return res.status(409).json({ error: 'The species library is empty. Import species or restore the sample set first.', code: 'NO_SPECIES' });
    res.json(
      await generatePalette(
        { zone: body.zone, profile: body.profile, climate: body.climate ?? null, lockedIds: body.lockedIds ?? [], excludedIds: body.excludedIds ?? [], siteSummary: body.siteSummary, site: body.site },
        all,
        await zoneOverrides.all(),
      ),
    );
  }),
);

app.post(
  '/api/narrative',
  wrap(async (req, res) => {
    res.json(await generateNarrative(req.body));
  }),
);

// ---- parametric tree blocks ----
app.get('/api/blocks/status', async (_req, res) => res.json(await blockStatus()));
app.post('/api/blocks/rebuild', wrap(async (_req, res) => res.json(await rebuildBlocks())));
app.post(
  '/api/blocks/cad',
  wrap(async (req, res) => {
    try {
      res.json(await cadBlocks(Array.isArray(req.body?.speciesIds) ? req.body.speciesIds.map(String) : []));
    } catch (e) {
      res.status(422).json({ error: (e as Error).message });
    }
  }),
);
if (!HOSTED) app.use('/api/blocks/files', express.static(WEB_DIR, { maxAge: '1h', setHeaders: (res, file) => file.endsWith('index.json') && res.setHeader('Cache-Control', 'no-cache') }));
app.use('/api/blocks/cad-files', express.static(CAD_DIR, { setHeaders: (res, file) => res.setHeader('Content-Disposition', `attachment; filename="${path.basename(file)}"`) }));

// ---- settings ----
app.get('/api/settings', async (_req, res) => res.json(await settings.get()));
app.put('/api/settings', async (req, res) => res.json(await settings.save(req.body ?? {})));

app.use('/api', async (_req, res) => res.status(404).json({ error: 'Not found' }));

// ---- production static hosting ----
const dist = path.resolve(process.cwd(), 'dist');
if (process.env.NODE_ENV === 'production' && !HOSTED && fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api).*/, async (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const e = err as Error & { code?: string };
  if (e?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'File is larger than 50 MB.', code: 'TOO_LARGE' });
  console.error(err);
  res.status(500).json({ error: e?.message ?? 'Server error' });
});

