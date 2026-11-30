import type { SiteContext } from '../../shared/rules';
import type { AppSettings, BlockStatus, ClimateProfile, InterventionZone, Project, ProjectListItem, ServerStatus, SiteData, SpeciesRecord, SpeciesZoneOverride, TerrainSummary, ZonePalette, ZoneProfile } from '../../shared/types';

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body instanceof FormData || body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* non-json */
  }
  if (!res.ok) {
    const j = json as { error?: string; code?: string } | null;
    if (res.status === 401 && j?.error === 'auth_required') window.dispatchEvent(new CustomEvent('bhoomi:auth-required'));
    throw new ApiError(j?.error ?? `Request failed (${res.status})`, res.status, j?.code);
  }
  return json as T;
}

export interface SiteAcquisition {
  siteData: SiteData;
  summary: TerrainSummary;
  warnings: string[];
  fetchMs?: number;
  analysisMs: number;
  sourceSize?: [number, number];
}

export const api = {
  status: () => req<ServerStatus>('GET', '/api/status'),
  auth: (passcode: string) => req<{ ok: boolean }>('POST', '/api/auth', { passcode }),
  projects: () => req<ProjectListItem[]>('GET', '/api/projects'),
  createProject: (name: string) => req<Project>('POST', '/api/projects', { name }),
  project: (id: string) => req<Project>('GET', `/api/projects/${id}`),
  saveProject: (p: Project) => req<{ updatedAt: string }>('PUT', `/api/projects/${p.id}`, p),
  duplicateProject: (id: string) => req<Project>('POST', `/api/projects/${id}/duplicate`),
  deleteProject: (id: string) => req<{ ok: boolean }>('DELETE', `/api/projects/${id}`),
  share: (id: string, revoke = false) => req<{ token: string | null }>('POST', `/api/projects/${id}/share`, { revoke }),
  shared: (token: string) => req<{ project: Project; species: SpeciesRecord[] }>('GET', `/api/share/${encodeURIComponent(token)}`),
  instantSite: (lat: number, lon: number, radiusM: number) => req<SiteAcquisition>('POST', '/api/site/instant', { lat, lon, radiusM }),
  uploadSite: (file: File, opts: { crs?: string; anchorLat?: number; anchorLon?: number }) => {
    const fd = new FormData();
    fd.append('file', file);
    if (opts.crs) fd.append('crs', opts.crs);
    if (opts.anchorLat != null && opts.anchorLon != null) {
      fd.append('anchorLat', String(opts.anchorLat));
      fd.append('anchorLon', String(opts.anchorLon));
    }
    return req<SiteAcquisition>('POST', '/api/site/upload', fd);
  },
  climate: (lat: number, lon: number) => req<ClimateProfile>('POST', '/api/climate', { lat, lon }),
  geocode: (q: string, near?: { lat: number; lon: number }) =>
    req<{ lat: number; lon: number; label: string }[]>('GET', `/api/geocode?q=${encodeURIComponent(q)}${near ? `&lat=${near.lat}&lon=${near.lon}` : ''}`),
  species: () => req<SpeciesRecord[]>('GET', '/api/species'),
  createSpecies: (s: Partial<SpeciesRecord>) => req<SpeciesRecord>('POST', '/api/species', s),
  updateSpecies: (s: SpeciesRecord) => req<SpeciesRecord>('PUT', `/api/species/${s.id}`, s),
  deleteSpecies: (id: string) => req<{ ok: boolean }>('DELETE', `/api/species/${id}`),
  importSpecies: (records: Partial<SpeciesRecord>[], mode: 'append' | 'upsert' | 'replace') =>
    req<{ added: number; updated: number; total: number }>('POST', '/api/species/import', { records, mode }),
  resetSpecies: () => req<{ total: number }>('POST', '/api/species/reset'),
  palette: (body: { zone: InterventionZone; profile: ZoneProfile; climate: ClimateProfile | null; lockedIds: string[]; excludedIds: string[]; siteSummary?: string[]; site?: SiteContext }) =>
    req<ZonePalette>('POST', '/api/palette', body),
  zoneOverrides: () => req<SpeciesZoneOverride[]>('GET', '/api/species-overrides'),
  saveZoneOverrides: (list: SpeciesZoneOverride[], mode: 'upsert' | 'replace') => req<{ total: number }>('POST', '/api/species-overrides', { list, mode }),
  rebuildBlocks: () => req<BlockStatus>('POST', '/api/blocks/rebuild'),
  cadBlocks: (speciesIds: string[]) => req<{ files: { name: string; url: string }[] }>('POST', '/api/blocks/cad', { speciesIds }),
  narrative: (body: unknown) => req<{ narrative: string; engine: 'gemini' | 'rules' }>('POST', '/api/narrative', body),
  settings: () => req<AppSettings>('GET', '/api/settings'),
  saveSettings: (s: Partial<AppSettings>) => req<AppSettings>('PUT', '/api/settings', s),
};
