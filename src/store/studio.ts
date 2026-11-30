import { create } from 'zustand';
import { LocalFrame, uid } from '../../shared/geo';
import { checkSpecies, computeZoneProfile, effectiveArea, makeEffectiveTest } from '../../shared/matching';
import { generatePlacements } from '../../shared/placement';
import { resolveSpecies, siteContextOf, siteRulesOf, type SiteContext } from '../../shared/rules';
import type { TerrainGrids } from '../../shared/terrain';
import type {
  AppSettings,
  InterventionZone,
  Intent,
  LonLat,
  MassPlanting,
  PlantPlacement,
  Project,
  ServerStatus,
  SiteData,
  SiteRules,
  SoilType,
  SpeciesRecord,
  SpeciesZoneOverride,
  TerrainSummary,
  ZoneKind,
  ZonePalette,
} from '../../shared/types';
import { api, ApiError } from '../lib/api';

export type ViewMode = 'plan' | '3d' | 'sun';
export type Tool = 'select' | 'site' | 'zone' | 'soil' | 'plant' | 'measure';
export type BaseLayer = 'shaded' | 'elevation' | 'slope' | 'aspect' | 'wetness' | 'sun' | 'erosion' | 'imagery';
export type ZoneVariant = 'polygon' | 'rectangle' | 'freehand' | 'keepout';
export type PlantVariant = 'auto' | 'manual' | 'swap' | 'remove';
export type Selection = { kind: 'zone'; id: string } | { kind: 'plant'; id: string } | { kind: 'site' } | { kind: 'lowpoint'; index: number } | null;
export type Panel = 'layers' | 'species' | null;
export type Modal = 'export' | 'settings' | 'import' | 'site' | null;
export type SiteTab = 'terrain' | 'climate' | 'rules' | 'boq';

export interface Toast {
  id: string;
  text: string;
  tone: 'info' | 'success' | 'warn' | 'error';
  action?: { label: string; run: () => void };
}

export interface CommandPrompt {
  text: string;
  chips?: { label: string; run: () => void }[];
}

interface Snapshot {
  zones: InterventionZone[];
  palettes: Record<string, ZonePalette>;
  plantPlacements: PlantPlacement[];
  massPlantings: MassPlanting[];
}

export const ZONE_COLORS = ['#5f9e6e', '#c58b3c', '#5a86b8', '#b25f7a', '#8a7fc0', '#3f9c93', '#c46a4a', '#7a9a3c'];

interface StudioState {
  status: ServerStatus | null;
  settings: AppSettings;
  species: SpeciesRecord[];
  speciesById: Map<string, SpeciesRecord>;
  /** library with zone-conditional overrides applied for the open project's biogeographic zones */
  resolvedById: Map<string, SpeciesRecord>;
  zoneOverrides: SpeciesZoneOverride[];
  authRequired: boolean;

  project: Project | null;
  readOnly: boolean;
  saveState: 'saved' | 'saving' | 'dirty' | 'error';
  frame: LocalFrame | null;
  grids: TerrainGrids | null;
  analysisSummary: TerrainSummary | null;

  viewMode: ViewMode;
  tool: Tool;
  zoneVariant: ZoneVariant;
  plantVariant: PlantVariant;
  soilBrush: SoilType;
  plantBrush: string | null;
  speciesQuery: string;
  selection: Selection;
  panel: Panel;
  modal: Modal;
  exportTab: 'pdf' | 'boq' | 'image' | 'share';
  siteTab: SiteTab;
  baseLayer: BaseLayer;
  overlays: { contours: boolean; drainage: boolean; lowPoints: boolean; zones: boolean; plants: boolean; labels: boolean; setbacks: boolean };
  exaggeration: number;
  month: number;
  sunDate: string; // yyyy-mm-dd
  sunMinutes: number; // local minutes after midnight
  cursor: { lonlat: LonLat; elevation: number; zoneId: string | null } | null;
  draft: LonLat[];
  measure: LonLat[];
  measureDone: boolean;
  dragging: boolean;
  tasks: { id: string; label: string }[];
  toasts: Toast[];
  prompt: CommandPrompt | null;
  staleZones: string[];
  cameraRequest: { kind: 'fit' | 'zone'; id?: string; at: number } | null;

  past: Snapshot[];
  future: Snapshot[];

  init(): Promise<void>;
  refreshSpecies(): Promise<void>;
  refreshStatus(): Promise<void>;
  siteContext(): SiteContext;
  updateSiteRules(patch: Partial<SiteRules>): void;
  openProject(id: string): Promise<void>;
  openShared(token: string): Promise<void>;
  closeProject(): void;
  patchProject(patch: Partial<Project>, opts?: { history?: boolean }): void;
  setSite(site: SiteData, summary: TerrainSummary, address?: string): void;
  runAnalysis(): Promise<void>;
  loadClimate(force?: boolean): Promise<void>;

  set<K extends keyof StudioState>(key: K, value: StudioState[K]): void;
  setTool(tool: Tool, variant?: string): void;
  setView(mode: ViewMode): void;
  select(sel: Selection): void;
  togglePanel(panel: Exclude<Panel, null>): void;
  openModal(modal: Modal, tab?: StudioState['exportTab']): void;

  addZone(polygon: LonLat[], kind: ZoneKind): InterventionZone | null;
  updateZone(id: string, patch: Partial<InterventionZone>, opts?: { history?: boolean }): void;
  setZonePolygon(id: string, polygon: LonLat[], commit: boolean): void;
  deleteZone(id: string): void;
  toggleIntent(id: string, intent: Intent): void;

  generatePalette(zoneId: string, opts?: { place?: boolean }): Promise<void>;
  placeZone(zoneId: string): void;
  toggleLock(zoneId: string, speciesId: string): void;
  excludeSpecies(zoneId: string, speciesId: string): Promise<void>;
  swapPaletteSpecies(zoneId: string, fromId: string, toId: string): void;

  addPlant(speciesId: string, position: LonLat): void;
  movePlant(id: string, position: LonLat, commit: boolean): void;
  swapPlant(id: string, speciesId: string): void;
  removePlant(id: string): void;
  toggleZonePlants(zoneId: string): void;
  togglePlantLock(id: string): void;

  pushHistory(): void;
  undo(): void;
  redo(): void;

  toast(text: string, tone?: Toast['tone'], action?: Toast['action']): void;
  dismissToast(id: string): void;
  startTask(label: string): () => void;
  saveSettings(patch: Partial<AppSettings>): Promise<void>;
  zoneAt(lonlat: LonLat): InterventionZone | null;
}

const today = new Date();
const worker = typeof window !== 'undefined' ? new Worker(new URL('../lib/terrainWorker.ts', import.meta.url), { type: 'module' }) : null;
let workerSeq = 0;
let statusTimer: ReturnType<typeof setTimeout> | null = null;

function snapshot(p: Project): Snapshot {
  return structuredClone({ zones: p.zones, palettes: p.palettes, plantPlacements: p.plantPlacements, massPlantings: p.massPlantings });
}

export const useStudio = create<StudioState>((set, get) => ({
  status: null,
  settings: { units: 'metric', elevationProvider: 'aws_terrain', googleElevationKey: '', verticalExaggeration: 1 },
  species: [],
  speciesById: new Map(),
  resolvedById: new Map(),
  zoneOverrides: [],
  authRequired: false,

  project: null,
  readOnly: false,
  saveState: 'saved',
  frame: null,
  grids: null,
  analysisSummary: null,

  viewMode: 'plan',
  tool: 'select',
  zoneVariant: 'polygon',
  plantVariant: 'auto',
  soilBrush: 'black_regur',
  plantBrush: null,
  speciesQuery: '',
  selection: null,
  panel: null,
  modal: null,
  exportTab: 'pdf',
  siteTab: 'terrain',
  baseLayer: 'shaded',
  overlays: { contours: true, drainage: true, lowPoints: true, zones: true, plants: true, labels: true, setbacks: false },
  exaggeration: 1,
  month: today.getMonth() + 1,
  sunDate: today.toISOString().slice(0, 10),
  sunMinutes: 15 * 60,
  cursor: null,
  draft: [],
  measure: [],
  measureDone: false,
  dragging: false,
  tasks: [],
  toasts: [],
  prompt: null,
  staleZones: [],
  cameraRequest: null,
  past: [],
  future: [],

  async init() {
    try {
      const [status, settings] = await Promise.all([api.status(), api.settings()]);
      set({ status, settings, exaggeration: settings.verticalExaggeration || 1 });
      await get().refreshSpecies();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) set({ authRequired: true });
      else get().toast(`Could not reach the Bhoomi server — ${(e as Error).message}`, 'error');
    }
  },

  async refreshSpecies() {
    const [species, zoneOverrides] = await Promise.all([api.species(), api.zoneOverrides().catch(() => [] as SpeciesZoneOverride[])]);
    set({ species, speciesById: new Map(species.map((s) => [s.id, s])), zoneOverrides });
    resolveLibrary();
    void get().refreshStatus();
  },

  async refreshStatus() {
    try {
      const status = await api.status();
      set({ status });
      // the server rebuilds tree blocks a few seconds after the library changes; follow it until done
      const b = status.blocks;
      if (b && (b.building || (b.stale && b.python && !b.error))) {
        if (statusTimer) clearTimeout(statusTimer);
        statusTimer = setTimeout(() => void get().refreshStatus(), 3000);
      }
    } catch {
      /* offline: keep the last status */
    }
  },

  siteContext() {
    const p = get().project;
    return p ? siteContextOf(siteRulesOf(p)) : siteContextOf(siteRulesOf({ location: { lat: 0, lon: 0, address: '' }, siteData: null }));
  },

  updateSiteRules(patch) {
    const p = get().project;
    if (!p || get().readOnly) return;
    const siteRules = { ...siteRulesOf(p), ...patch };
    const withPalettes = Object.keys(p.palettes);
    set({ project: { ...p, siteRules }, saveState: 'dirty', staleZones: [...new Set([...get().staleZones, ...withPalettes])] });
    resolveLibrary();
  },

  async openProject(id) {
    const end = get().startTask('Opening project…');
    try {
      const project = await api.project(id);
      set({
        project,
        readOnly: false,
        saveState: 'saved',
        selection: null,
        tool: 'select',
        panel: null,
        modal: null,
        draft: [],
        measure: [],
        past: [],
        future: [],
        staleZones: [],
        frame: project.siteData ? new LocalFrame(project.siteData.boundsWGS84) : null,
        grids: null,
        analysisSummary: null,
        viewMode: 'plan',
        cameraRequest: { kind: 'fit', at: Date.now() },
      });
      resolveLibrary();
      if (project.siteData) await get().runAnalysis();
    } finally {
      end();
    }
  },

  async openShared(token) {
    const end = get().startTask('Opening shared plan…');
    try {
      const { project, species } = await api.shared(token);
      set({
        project,
        readOnly: true,
        species,
        speciesById: new Map(species.map((s) => [s.id, s])),
        frame: project.siteData ? new LocalFrame(project.siteData.boundsWGS84) : null,
        viewMode: '3d',
        cameraRequest: { kind: 'fit', at: Date.now() },
      });
      resolveLibrary();
      if (project.siteData) await get().runAnalysis();
    } catch (e) {
      get().toast((e as Error).message, 'error');
    } finally {
      end();
    }
  },

  closeProject() {
    set({ project: null, grids: null, frame: null, analysisSummary: null, selection: null, panel: null, modal: null, past: [], future: [] });
  },

  patchProject(patch, opts) {
    const p = get().project;
    if (!p || get().readOnly) return;
    if (opts?.history) get().pushHistory();
    set({ project: { ...p, ...patch }, saveState: 'dirty' });
  },

  setSite(site, summary, address) {
    const p = get().project;
    if (!p) return;
    const [lon, lat] = site.center;
    const prevClimate = p.terrainAnalysis?.climateProfile;
    const movedFar = Math.abs(p.location.lat - lat) > 0.2 || Math.abs(p.location.lon - lon) > 0.2;
    set({
      project: {
        ...p,
        siteData: site,
        terrainAnalysis: { ...summary, climateProfile: movedFar || !p.siteData ? null : prevClimate ?? null },
        location: { lat, lon, address: address ?? p.location.address },
      },
      frame: new LocalFrame(site.boundsWGS84),
      saveState: 'dirty',
      cameraRequest: { kind: 'fit', at: Date.now() },
      tool: 'select',
      selection: null,
    });
    resolveLibrary();
    void get().runAnalysis();
    void get().loadClimate(movedFar || !prevClimate);
  },

  async runAnalysis() {
    const site = get().project?.siteData;
    if (!site || !worker) return;
    const end = get().startTask('Analyzing slope, drainage and sun exposure…');
    const id = ++workerSeq;
    try {
      const result = await new Promise<{ grids: TerrainGrids; summary: TerrainSummary }>((resolve, reject) => {
        const onMsg = (e: MessageEvent) => {
          if (e.data.id !== id) return;
          worker.removeEventListener('message', onMsg);
          if (e.data.error) reject(new Error(e.data.error));
          else resolve(e.data);
        };
        worker.addEventListener('message', onMsg);
        worker.postMessage({ id, site });
      });
      const cur = get().project;
      if (cur?.siteData !== site) return;
      // keep the persisted summary in step with the engine version that just ran
      const stored = cur.terrainAnalysis;
      const changed = !stored || JSON.stringify({ ...stored, climateProfile: null }) !== JSON.stringify({ ...result.summary, climateProfile: null });
      set({
        grids: result.grids,
        analysisSummary: result.summary,
        ...(changed && !get().readOnly ? { project: { ...cur, terrainAnalysis: { ...result.summary, climateProfile: stored?.climateProfile ?? null } }, saveState: 'dirty' as const } : {}),
      });
    } catch (e) {
      get().toast(`Terrain analysis failed: ${(e as Error).message}`, 'error');
    } finally {
      end();
    }
  },

  async loadClimate(force) {
    const p = get().project;
    if (!p?.siteData || get().readOnly) return;
    if (p.terrainAnalysis?.climateProfile && !force) return;
    const end = get().startTask('Reading ten years of regional climate…');
    try {
      const [lon, lat] = p.siteData.center;
      const climate = await api.climate(lat, lon);
      const cur = get().project;
      if (!cur?.terrainAnalysis) return;
      set({ project: { ...cur, terrainAnalysis: { ...cur.terrainAnalysis, climateProfile: climate } }, saveState: 'dirty' });
    } catch (e) {
      get().toast(`Climate lookup unavailable (${(e as Error).message}). Species climate filters are skipped until it loads.`, 'warn', {
        label: 'Retry',
        run: () => void get().loadClimate(true),
      });
    } finally {
      end();
    }
  },

  set(key, value) {
    set({ [key]: value } as Partial<StudioState>);
  },

  setTool(tool, variant) {
    const patch: Partial<StudioState> = { tool, draft: [], prompt: null };
    if (tool === 'zone') {
      patch.zoneVariant = (variant as ZoneVariant) ?? get().zoneVariant;
      if (get().viewMode === 'sun') patch.viewMode = 'plan';
    }
    if (tool === 'plant' && variant) patch.plantVariant = variant as PlantVariant;
    if (tool === 'soil' && variant) patch.soilBrush = variant as SoilType;
    if (tool === 'measure') Object.assign(patch, { measure: [], measureDone: false });
    if (tool === 'site') patch.modal = 'site';
    set(patch);
  },

  setView(mode) {
    set({ viewMode: mode });
  },

  select(sel) {
    set({ selection: sel });
  },

  togglePanel(panel) {
    set({ panel: get().panel === panel ? null : panel });
  },

  openModal(modal, tab) {
    set({ modal, ...(tab ? { exportTab: tab } : {}) });
  },

  addZone(polygon, kind) {
    const p = get().project;
    if (!p || polygon.length < 3) return null;
    get().pushHistory();
    const plantingCount = p.zones.filter((z) => z.kind === 'planting').length;
    const restorationOnly = siteRulesOf(p).restorationOnly;
    const lastSoil = [...p.zones].reverse().find((z) => z.kind === 'planting')?.soilType;
    const zone: InterventionZone = {
      id: uid(),
      name: kind === 'keepout' ? `Keep-out ${p.zones.filter((z) => z.kind === 'keepout').length + 1}` : `Zone ${String.fromCharCode(65 + (plantingCount % 26))}`,
      kind,
      polygon,
      intent: [],
      soilType: lastSoil ?? get().soilBrush,
      drainageClass: 'moderately_drained',
      phOverride: null,
      compaction: 'moderate',
      createdAt: new Date().toISOString(),
      color: kind === 'keepout' ? '#8b8f8a' : ZONE_COLORS[plantingCount % ZONE_COLORS.length],
      // spec §39–40: assume built edges (paving, walls, drains) unless the designer says otherwise
      ...(kind === 'planting' ? { hardEdges: !restorationOnly } : {}),
    };
    const zones = [...p.zones, zone];
    // overlap warning (most recent wins)
    const frame = get().frame;
    let overlapped: string[] = [];
    if (frame && kind === 'planting') {
      overlapped = p.zones
        .filter((z) => z.kind === 'planting' && effectiveArea(z, zones, frame) < effectiveArea(z, p.zones, frame) - 1)
        .map((z) => z.name);
    }
    // plants now covered by a later zone or keep-out are removed
    let placements = p.plantPlacements;
    if (frame) {
      const tests = new Map(p.zones.map((z) => [z.id, makeEffectiveTest(z, zones, frame)]));
      placements = placements.filter((pl) => {
        const t = tests.get(pl.zoneId);
        if (!t) return false;
        const [x, y] = frame.toLocal(pl.position);
        return t(x, y);
      });
    }
    set({ project: { ...p, zones, plantPlacements: placements }, saveState: 'dirty', selection: { kind: 'zone', id: zone.id } });
    if (overlapped.length) get().toast(`${zone.name} overlaps ${overlapped.join(', ')} — the newest zone takes priority in the overlap.`, 'warn');
    if (placements.length !== p.plantPlacements.length && kind === 'keepout') get().toast(`Removed ${p.plantPlacements.length - placements.length} plants inside the keep-out area.`, 'info');
    return zone;
  },

  updateZone(id, patch, opts) {
    const p = get().project;
    if (!p) return;
    if (opts?.history !== false) get().pushHistory();
    const zones = p.zones.map((z) => (z.id === id ? { ...z, ...patch } : z));
    const conditionChanged = ['soilType', 'drainageClass', 'phOverride', 'compaction', 'intent', 'playArea', 'pedestrianIntensive', 'siteBoundary', 'hardEdges'].some((k) => k in patch);
    const stale = conditionChanged && p.palettes[id] ? [...new Set([...get().staleZones, id])] : get().staleZones;
    set({ project: { ...p, zones }, saveState: 'dirty', staleZones: stale });
  },

  setZonePolygon(id, polygon, commit) {
    const p = get().project;
    const frame = get().frame;
    if (!p) return;
    const zones = p.zones.map((z) => (z.id === id ? { ...z, polygon } : z));
    if (!commit) {
      set({ project: { ...p, zones } });
      return;
    }
    let placements = p.plantPlacements;
    if (frame) {
      const tests = new Map(zones.map((z) => [z.id, makeEffectiveTest(z, zones, frame)]));
      placements = placements.filter((pl) => {
        const [x, y] = frame.toLocal(pl.position);
        return pl.manual || tests.get(pl.zoneId)?.(x, y);
      });
    }
    const hasPlan = p.palettes[id] || p.plantPlacements.some((pl) => pl.zoneId === id);
    set({ project: { ...p, zones, plantPlacements: placements }, saveState: 'dirty', staleZones: hasPlan ? [...new Set([...get().staleZones, id])] : get().staleZones });
  },

  deleteZone(id) {
    const p = get().project;
    if (!p) return;
    get().pushHistory();
    const palettes = { ...p.palettes };
    delete palettes[id];
    set({
      project: {
        ...p,
        zones: p.zones.filter((z) => z.id !== id),
        palettes,
        plantPlacements: p.plantPlacements.filter((pl) => pl.zoneId !== id),
        massPlantings: p.massPlantings.filter((m) => m.zoneId !== id),
      },
      selection: null,
      saveState: 'dirty',
    });
  },

  toggleIntent(id, intent) {
    const z = get().project?.zones.find((x) => x.id === id);
    if (!z) return;
    get().updateZone(id, { intent: z.intent.includes(intent) ? z.intent.filter((i) => i !== intent) : [...z.intent, intent] });
  },

  async generatePalette(zoneId, opts) {
    const s = get();
    const p = s.project;
    const zone = p?.zones.find((z) => z.id === zoneId);
    if (!p || !zone || !s.grids || !s.frame || !p.terrainAnalysis) {
      s.toast('Terrain analysis is still running — try again in a moment.', 'info');
      return;
    }
    if (!s.species.length) {
      s.toast('The species library is empty. Import your dataset or restore the sample species first.', 'warn', { label: 'Open library', run: () => get().set('panel', 'species') });
      return;
    }
    const prev = p.palettes[zoneId];
    const lockedIds = prev?.entries.filter((e) => e.locked).map((e) => e.speciesId) ?? [];
    const excludedIds = prev?.excludedSpeciesIds ?? [];
    const profile = computeZoneProfile(zone, p.zones, s.grids, s.frame, p.terrainAnalysis.lowPoints, p.terrainAnalysis.drainageLines);
    const end = s.startTask(s.status?.geminiConfigured ? `Gemini is ranking species for ${zone.name}…` : `Matching species to ${zone.name}…`);
    try {
      const palette = await api.palette({
        zone,
        profile,
        climate: p.terrainAnalysis.climateProfile,
        lockedIds,
        excludedIds,
        siteSummary: p.terrainAnalysis.narrative,
        site: s.siteContext(),
      });
      const cur = get().project!;
      get().pushHistory();
      set({
        project: { ...cur, palettes: { ...cur.palettes, [zoneId]: palette } },
        saveState: 'dirty',
        staleZones: get().staleZones.filter((z) => z !== zoneId),
      });
      if (palette.bestEffort) get().toast(`${zone.name}: few species passed every filter (${palette.relaxed.join(', ')} relaxed). Best-effort palette — please review.`, 'warn');
      if (opts?.place !== false) get().placeZone(zoneId);
    } catch (e) {
      get().toast(`Palette generation failed: ${(e as Error).message}`, 'error', { label: 'Retry', run: () => void get().generatePalette(zoneId, opts) });
    } finally {
      end();
    }
  },

  placeZone(zoneId) {
    const s = get();
    const p = s.project;
    const zone = p?.zones.find((z) => z.id === zoneId);
    const palette = p?.palettes[zoneId];
    if (!p || !zone || !palette || !s.frame) return;
    s.pushHistory();
    const keep = p.plantPlacements.filter((pl) => pl.zoneId === zoneId && (pl.manual || pl.locked));
    const { placements, masses, notes } = generatePlacements(zone, p.zones, palette, s.resolvedById, s.grids, s.frame, keep);
    set({
      project: {
        ...p,
        plantPlacements: [...p.plantPlacements.filter((pl) => pl.zoneId !== zoneId), ...placements],
        massPlantings: [...p.massPlantings.filter((m) => m.zoneId !== zoneId), ...masses],
      },
      saveState: 'dirty',
      staleZones: s.staleZones.filter((z) => z !== zoneId),
    });
    notes.forEach((n) => get().toast(n, 'info'));
  },

  toggleLock(zoneId, speciesId) {
    const p = get().project;
    const pal = p?.palettes[zoneId];
    if (!p || !pal) return;
    get().pushHistory();
    set({
      project: { ...p, palettes: { ...p.palettes, [zoneId]: { ...pal, entries: pal.entries.map((e) => (e.speciesId === speciesId ? { ...e, locked: !e.locked } : e)) } } },
      saveState: 'dirty',
    });
  },

  async excludeSpecies(zoneId, speciesId) {
    const p = get().project;
    const pal = p?.palettes[zoneId];
    if (!p || !pal) return;
    set({
      project: {
        ...p,
        palettes: { ...p.palettes, [zoneId]: { ...pal, excludedSpeciesIds: [...new Set([...pal.excludedSpeciesIds, speciesId])], entries: pal.entries.filter((e) => e.speciesId !== speciesId) } },
      },
    });
    await get().generatePalette(zoneId);
  },

  swapPaletteSpecies(zoneId, fromId, toId) {
    const s = get();
    const p = s.project;
    const pal = p?.palettes[zoneId];
    const sp = s.speciesById.get(toId);
    const zone = p?.zones.find((z) => z.id === zoneId);
    if (!p || !pal || !sp || !zone) return;
    s.pushHistory();
    const fails = checkSpecies(s.resolvedById.get(toId) ?? sp, zone, pal.profile, p.terrainAnalysis?.climateProfile ?? null, s.siteContext());
    const entries = pal.entries.map((e) =>
      e.speciesId === fromId
        ? { ...e, speciesId: toId, layer: sp.layer, locked: true, rationale: fails.length ? `Designer override — note ${fails.join(', ')} mismatch with this zone.` : 'Designer selection; compatible with the zone’s soil, climate, slope and moisture.' }
        : e,
    );
    const placements = p.plantPlacements.map((pl) => (pl.zoneId === zoneId && pl.speciesId === fromId ? { ...pl, speciesId: toId, layer: sp.layer } : pl));
    const masses = p.massPlantings.map((m) => (m.zoneId === zoneId && m.speciesId === fromId ? { ...m, speciesId: toId } : m));
    set({ project: { ...p, palettes: { ...p.palettes, [zoneId]: { ...pal, entries } }, plantPlacements: placements, massPlantings: masses }, saveState: 'dirty' });
  },

  addPlant(speciesId, position) {
    const s = get();
    const p = s.project;
    const sp = s.speciesById.get(speciesId);
    if (!p || !sp) return;
    const zone = s.zoneAt(position);
    if (!zone) {
      s.toast('Plants can only be placed inside a planting zone.', 'info');
      return;
    }
    s.pushHistory();
    const pl: PlantPlacement = { id: uid(), zoneId: zone.id, speciesId, position, layer: sp.layer, rationale: 'Placed manually.', manual: true };
    set({ project: { ...p, plantPlacements: [...p.plantPlacements, pl] }, saveState: 'dirty' });
  },

  movePlant(id, position, commit) {
    const p = get().project;
    if (!p) return;
    if (commit) get().pushHistory();
    set({ project: { ...p, plantPlacements: p.plantPlacements.map((pl) => (pl.id === id ? { ...pl, position, manual: commit ? true : pl.manual } : pl)) }, saveState: 'dirty' });
  },

  swapPlant(id, speciesId) {
    const s = get();
    const p = s.project;
    const sp = s.speciesById.get(speciesId);
    if (!p || !sp) return;
    s.pushHistory();
    set({ project: { ...p, plantPlacements: p.plantPlacements.map((pl) => (pl.id === id ? { ...pl, speciesId, layer: sp.layer, manual: true, rationale: 'Swapped by designer.' } : pl)) }, saveState: 'dirty' });
  },

  removePlant(id) {
    const p = get().project;
    if (!p) return;
    get().pushHistory();
    const sel = get().selection;
    set({ project: { ...p, plantPlacements: p.plantPlacements.filter((pl) => pl.id !== id) }, saveState: 'dirty', selection: sel?.kind === 'plant' && sel.id === id ? null : sel });
  },

  toggleZonePlants(zoneId) {
    const p = get().project;
    if (!p) return;
    const any = p.plantPlacements.some((pl) => pl.zoneId === zoneId && !pl.locked);
    get().pushHistory();
    set({ project: { ...p, plantPlacements: p.plantPlacements.map((pl) => (pl.zoneId === zoneId ? { ...pl, locked: any } : pl)) }, saveState: 'dirty' });
  },

  togglePlantLock(id) {
    const p = get().project;
    if (!p) return;
    get().pushHistory();
    set({ project: { ...p, plantPlacements: p.plantPlacements.map((pl) => (pl.id === id ? { ...pl, locked: !pl.locked } : pl)) }, saveState: 'dirty' });
  },

  pushHistory() {
    const p = get().project;
    if (!p) return;
    set({ past: [...get().past.slice(-59), snapshot(p)], future: [] });
  },

  undo() {
    const { past, project } = get();
    if (!past.length || !project) return;
    const prev = past[past.length - 1];
    set({ project: { ...project, ...prev }, past: past.slice(0, -1), future: [snapshot(project), ...get().future], saveState: 'dirty' });
    get().toast('Undone', 'info');
  },

  redo() {
    const { future, project } = get();
    if (!future.length || !project) return;
    const next = future[0];
    set({ project: { ...project, ...next }, future: future.slice(1), past: [...get().past, snapshot(project)], saveState: 'dirty' });
  },

  toast(text, tone = 'info', action) {
    const id = uid();
    set({ toasts: [...get().toasts.slice(-3), { id, text, tone, action }] });
    setTimeout(() => get().dismissToast(id), tone === 'error' || action ? 9000 : 4500);
  },

  dismissToast(id) {
    set({ toasts: get().toasts.filter((t) => t.id !== id) });
  },

  startTask(label) {
    const id = uid();
    set({ tasks: [...get().tasks, { id, label }] });
    return () => set({ tasks: get().tasks.filter((t) => t.id !== id) });
  },

  async saveSettings(patch) {
    const settings = await api.saveSettings(patch);
    set({ settings });
  },

  zoneAt(lonlat) {
    const { project, frame } = get();
    if (!project || !frame) return null;
    const [x, y] = frame.toLocal(lonlat);
    for (let i = project.zones.length - 1; i >= 0; i--) {
      const z = project.zones[i];
      if (z.polygon.length < 3) continue;
      if (z.kind === 'keepout') continue;
      if (makeEffectiveTest(z, project.zones, frame)(x, y)) return z;
    }
    return null;
  },
}));

/** Applies zone-conditional overrides (spec Part 3) for the open project's biogeographic zones. */
function resolveLibrary() {
  const { species, zoneOverrides, project } = useStudio.getState();
  const zones = project ? siteRulesOf(project).biogeoZones : [];
  useStudio.setState({ resolvedById: new Map(species.map((sp) => [sp.id, resolveSpecies(sp, zones, zoneOverrides)])) });
}

// ---- autosave ----
let saveTimer: ReturnType<typeof setTimeout> | null = null;
useStudio.subscribe((state, prev) => {
  if (state.project === prev.project || !state.project || state.readOnly || state.saveState !== 'dirty') return;
  if (state.dragging) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const p = useStudio.getState().project;
    if (!p) return;
    useStudio.setState({ saveState: 'saving' });
    try {
      const thumb = captureThumbnail();
      const toSave = thumb ? { ...p, thumbnail: thumb } : p;
      await api.saveProject(toSave);
      if (useStudio.getState().project?.id === p.id && useStudio.getState().saveState === 'saving') useStudio.setState({ saveState: 'saved' });
    } catch {
      useStudio.setState({ saveState: 'error' });
    }
  }, 1200);
});

let lastThumb = 0;
export const viewportApi: {
  canvas: HTMLCanvasElement | null;
  getExportRoot?: () => import('three').Object3D | undefined;
  snapshot?: (opts: { width: number; height: number; plan: boolean; bounds?: { minX: number; maxX: number; minY: number; maxY: number } }) => Promise<{ dataUrl: string; metersPerPixel: number; minX: number; maxY: number }>;
} = { canvas: null };

function captureThumbnail(): string | undefined {
  const c = viewportApi.canvas;
  if (!c || Date.now() - lastThumb < 15000 || !c.width) return undefined;
  lastThumb = Date.now();
  const w = 480, h = Math.round((480 * c.height) / c.width);
  const off = document.createElement('canvas');
  off.width = w;
  off.height = Math.min(h, 320);
  const ctx = off.getContext('2d')!;
  ctx.drawImage(c, 0, (c.height - (off.height * c.width) / w) / 2, c.width, (off.height * c.width) / w, 0, 0, w, off.height);
  try {
    return off.toDataURL('image/jpeg', 0.7);
  } catch {
    return undefined;
  }
}
