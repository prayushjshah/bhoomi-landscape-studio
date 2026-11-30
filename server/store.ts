// JSON document store with two backends behind one async API:
//  - files (local): one file per project, one for the species library, one for
//    settings, under data/. Writes are atomic (temp file + rename). A fresh
//    data/ folder is filled from seed-data/ (tracked in the repo) on first run.
//  - Netlify Blobs (hosted, BHOOMI_STORE=blobs): the same documents as blob keys.
//    On first use the hosted store is seeded from netlify/seed (the library and
//    projects copied in at deploy time).
import fs from 'node:fs';
import path from 'node:path';
import { inferGroupB, tidyInferred } from '../shared/rules';
import { SEED_SPECIES } from '../shared/seedSpecies';
import type { AppSettings, Project, ProjectListItem, SpeciesRecord, SpeciesZoneOverride } from '../shared/types';

export const HOSTED = process.env.BHOOMI_STORE === 'blobs';
const DATA_DIR = path.resolve(process.env.BHOOMI_DATA_DIR ?? path.join(process.cwd(), 'data'));
export const BLOCKS_DIR = path.join(DATA_DIR, 'blocks');

interface Backend {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
  /** keys under a prefix, e.g. "projects/" */
  list(prefix: string): Promise<string[]>;
}

// ---- local files ----
/** The full library and demo projects tracked in the repo (seed-data/), copied into a fresh data/ folder. */
export const SEED_DATA_DIR = path.resolve(process.env.BHOOMI_SEED_DIR ?? path.join(process.cwd(), 'seed-data'));

function seedLocalData() {
  if (fs.existsSync(path.join(DATA_DIR, 'species.json')) || !fs.existsSync(path.join(SEED_DATA_DIR, 'species.json'))) return;
  fs.cpSync(SEED_DATA_DIR, DATA_DIR, { recursive: true, force: false });
  console.log(`Data: first run, copied the library and demo projects from ${path.relative(process.cwd(), SEED_DATA_DIR) || SEED_DATA_DIR}`);
}

function fileBackend(): Backend {
  const file = (key: string) => path.join(DATA_DIR, `${key}.json`);
  fs.mkdirSync(path.join(DATA_DIR, 'projects'), { recursive: true });
  seedLocalData();
  return {
    async get<T>(key: string) {
      try {
        return JSON.parse(fs.readFileSync(file(key), 'utf8')) as T;
      } catch {
        return null;
      }
    },
    async set(key, value) {
      const f = file(key);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      const tmp = `${f}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(value));
      fs.renameSync(tmp, f);
    },
    async del(key) {
      fs.rmSync(file(key), { force: true });
    },
    async list(prefix) {
      const dir = path.join(DATA_DIR, prefix);
      if (!fs.existsSync(dir)) return [];
      return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => `${prefix}${f.slice(0, -5)}`);
    },
  };
}

// ---- Netlify Blobs ----
async function blobBackend(): Promise<Backend> {
  const { getStore } = await import('@netlify/blobs');
  // strong consistency where the environment supports it (read-after-write across instances), else the default
  let store = getStore({ name: 'bhoomi', consistency: 'strong' });
  const run = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (e) {
      if (!/uncachedEdgeURL|consistency/i.test((e as Error).message)) throw e;
      store = getStore({ name: 'bhoomi' });
      return fn();
    }
  };
  return {
    async get<T>(key: string) {
      return ((await run(() => store.get(key, { type: 'json' }))) as T | null) ?? null;
    },
    async set(key, value) {
      await run(() => store.setJSON(key, value));
    },
    async del(key) {
      await run(() => store.delete(key));
    },
    async list(prefix) {
      const { blobs } = await run(() => store.list({ prefix }));
      return blobs.map((b) => b.key);
    },
  };
}

/** Files deployed alongside the function (netlify.toml included_files). */
export function seedFile(name: string): string | null {
  for (const base of [process.cwd(), process.env.LAMBDA_TASK_ROOT ?? '', path.resolve(process.cwd(), '..')]) {
    const f = path.join(base, 'netlify', 'seed', name);
    if (base && fs.existsSync(f)) return f;
  }
  return null;
}
const readSeed = <T>(name: string): T | null => {
  const f = seedFile(name);
  return f ? (JSON.parse(fs.readFileSync(f, 'utf8')) as T) : null;
};

let backendPromise: Promise<Backend> | null = null;
function backend(): Promise<Backend> {
  if (!backendPromise)
    backendPromise = (async () => {
      if (!HOSTED) return fileBackend();
      const b = await blobBackend();
      // first run of a fresh site: copy in the library and projects deployed with it
      if (!(await b.get('species'))) {
        const lib = readSeed<SpeciesRecord[]>('species.json');
        await b.set('species', lib?.length ? lib : structuredClone(SEED_SPECIES).map(inferGroupB));
        const overrides = readSeed<SpeciesZoneOverride[]>('species-zone-overrides.json');
        if (overrides) await b.set('species-zone-overrides', overrides);
        for (const p of readSeed<Project[]>('projects.json') ?? []) await b.set(`projects/${p.id}`, p);
      }
      return b;
    })().catch((e) => {
      backendPromise = null;
      throw e;
    });
  return backendPromise;
}

const safeId = (id: string) => /^[a-zA-Z0-9-]{6,64}$/.test(id);

export const projects = {
  async list(): Promise<ProjectListItem[]> {
    const b = await backend();
    const all = await Promise.all((await b.list('projects/')).map((k) => b.get<Project>(k)));
    return all
      .filter((p): p is Project => !!p)
      .map((p) => ({
        id: p.id,
        name: p.name,
        address: p.location?.address ?? '',
        updatedAt: p.updatedAt,
        thumbnail: p.thumbnail,
        hasSite: !!p.siteData,
        zoneCount: p.zones?.filter((z) => z.kind === 'planting').length ?? 0,
        plantCount: (p.plantPlacements?.length ?? 0) + (p.massPlantings?.reduce((s, m) => s + m.quantity, 0) ?? 0),
      }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },
  async get(id: string): Promise<Project | null> {
    if (!safeId(id)) return null;
    return (await backend()).get<Project>(`projects/${id}`);
  },
  async save(p: Project): Promise<Project> {
    if (!safeId(p.id)) throw new Error('Invalid project id');
    await (await backend()).set(`projects/${p.id}`, p);
    return p;
  },
  async remove(id: string) {
    if (!safeId(id)) return;
    await (await backend()).del(`projects/${id}`);
  },
  async byShareToken(token: string): Promise<Project | null> {
    const b = await backend();
    for (const k of await b.list('projects/')) {
      const p = await b.get<Project>(k);
      if (p?.shareToken && p.shareToken === token) return p;
    }
    return null;
  },
};

// hosted functions may run as several instances: only trust the cache briefly there
let speciesCache: { list: SpeciesRecord[]; at: number } | null = null;
const CACHE_MS = HOSTED ? 5000 : Infinity;
const speciesListeners: (() => void)[] = [];

export const species = {
  async all(): Promise<SpeciesRecord[]> {
    if (speciesCache && Date.now() - speciesCache.at < CACHE_MS) return speciesCache.list;
    const b = await backend();
    let list = await b.get<SpeciesRecord[]>('species');
    if (!list) {
      list = structuredClone(SEED_SPECIES).map(inferGroupB);
      await b.set('species', list);
    } else if (list.some((s) => !('hazardClass' in s) || tidyInferred(s) !== s)) {
      // library saved before the integration-spec columns: infer Group B once
      list = list.map((s) => tidyInferred('hazardClass' in s ? s : inferGroupB(s)));
      await b.set('species', list);
    }
    speciesCache = { list, at: Date.now() };
    return list;
  },
  async replaceAll(list: SpeciesRecord[]) {
    await (await backend()).set('species', list);
    speciesCache = { list, at: Date.now() };
    for (const fn of speciesListeners) fn();
  },
  onChange(fn: () => void) {
    speciesListeners.push(fn);
  },
  async upsert(rec: SpeciesRecord) {
    const list = [...(await species.all())];
    const i = list.findIndex((s) => s.id === rec.id);
    if (i >= 0) list[i] = rec;
    else list.push(rec);
    await species.replaceAll(list);
    return rec;
  },
  async remove(id: string) {
    await species.replaceAll((await species.all()).filter((s) => s.id !== id));
  },
  async reset() {
    await species.replaceAll(structuredClone(SEED_SPECIES).map(inferGroupB));
  },
};

export const zoneOverrides = {
  async all(): Promise<SpeciesZoneOverride[]> {
    return (await (await backend()).get<SpeciesZoneOverride[]>('species-zone-overrides')) ?? [];
  },
  async replaceAll(list: SpeciesZoneOverride[]) {
    await (await backend()).set('species-zone-overrides', list);
  },
};

const DEFAULT_SETTINGS: AppSettings = { units: 'metric', elevationProvider: 'aws_terrain', googleElevationKey: '', verticalExaggeration: 1, plantStyle: 'blocks' };

export const settings = {
  async get(): Promise<AppSettings> {
    return { ...DEFAULT_SETTINGS, ...((await (await backend()).get<Partial<AppSettings>>('settings')) ?? {}) };
  },
  async save(s: Partial<AppSettings>): Promise<AppSettings> {
    const merged = { ...(await settings.get()), ...s };
    await (await backend()).set('settings', merged);
    return merged;
  },
};
