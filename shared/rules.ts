// Integration-spec rules shared by matching, placement, BOQ and the UI:
// spec defaults for columns 36–51, site context, Group B inference, and
// zone-conditional overrides (spec Part 3).
import { lookupBiogeo } from './biogeo';
import type { BiogeoZone, HazardClass, Project, SiteRules, SpeciesRecord, SpeciesZoneOverride } from './types';
import { BIOGEO_LABELS } from './types';

export const ALT_TOLERANCE = 300;
export const ALT_TOLERANCE_RELAXED = 600;
export const HARD_EXCLUDE_HAZARDS: HazardClass[] = ['ingestion_lethal', 'caustic'];

/** What the matching engine needs to know about the site as a whole. */
export interface SiteContext {
  biogeoZones: BiogeoZone[];
  sensitiveOccupancy: boolean;
  conservationIntent: boolean;
  restorationOnly: boolean;
}

export const DEFAULT_SITE_CONTEXT: SiteContext = { biogeoZones: [], sensitiveOccupancy: true, conservationIntent: false, restorationOnly: false };

export function defaultSiteRules(lat?: number, lon?: number): SiteRules {
  return {
    sensitiveOccupancy: true,
    conservationIntent: false,
    restorationOnly: false,
    biogeoZones: lat != null && lon != null ? lookupBiogeo(lat, lon) : [],
    biogeoSource: 'auto',
    boqLanguage: 'gujarati',
  };
}

/** The project's rules, with defaults filled for projects made before the rule system existed. */
export function siteRulesOf(p: Pick<Project, 'siteRules' | 'location' | 'siteData'>): SiteRules {
  const [lon, lat] = p.siteData?.center ?? [p.location.lon, p.location.lat];
  const base = defaultSiteRules(lat, lon);
  if (!p.siteRules) return base;
  const r = { ...base, ...p.siteRules };
  if (r.biogeoSource === 'auto') r.biogeoZones = base.biogeoZones;
  return r;
}

export function siteContextOf(rules: SiteRules): SiteContext {
  return { biogeoZones: rules.biogeoZones, sensitiveOccupancy: rules.sensitiveOccupancy, conservationIntent: rules.conservationIntent, restorationOnly: rules.restorationOnly };
}

// ---- column defaults (spec Part 1) ----
export const altitudeRangeOf = (sp: SpeciesRecord): [number, number] => sp.altitudeRangeM ?? [0, 9999];
export const setbackOf = (sp: SpeciesRecord): number => (sp.minSetbackM != null && sp.minSetbackM >= 0 ? sp.minSetbackM : 0.5 * sp.matureSpreadM);
export const rootAggressionOf = (sp: SpeciesRecord): number => sp.rootAggression ?? 2;
export const allergenicOf = (sp: SpeciesRecord): number => sp.allergenic ?? 0;
export const availabilityOf = (sp: SpeciesRecord) => sp.availability ?? 'regional';
export const hazardOf = (sp: SpeciesRecord): HazardClass => sp.hazardClass ?? (sp.toxicityFlag ? 'ingestion_toxic' : 'none');
export const propagationOf = (sp: SpeciesRecord) => sp.propagation ?? 'seedling_container';
export const isWoody = (sp: SpeciesRecord) => sp.layer !== 'groundcover' && sp.category !== 'grass' && sp.category !== 'aquatic';

/** Required clear distance from a structure or hard edge to the trunk (spec §39–40). */
export function clearanceOf(sp: SpeciesRecord): number {
  return Math.max(setbackOf(sp), 0.55 * (sp.matureSpreadM / 2));
}

export function passesAltitude(sp: SpeciesRecord, altitude: number, tol = ALT_TOLERANCE): boolean {
  const [lo, hi] = altitudeRangeOf(sp);
  return lo - tol <= altitude && altitude <= hi + tol;
}

export function isNationalNative(sp?: SpeciesRecord): boolean {
  return !!sp && (sp.nativityStatus === 'indigenous' || sp.nativityStatus === 'keystone');
}

export function isSiteNative(sp: SpeciesRecord | undefined, site: SiteContext): boolean {
  if (!sp || !isNationalNative(sp) || !site.biogeoZones.length) return false;
  return (sp.nativeZones ?? []).some((z) => site.biogeoZones.includes(z));
}

export function siteNativeZoneLabel(sp: SpeciesRecord, site: SiteContext): string | null {
  const z = (sp.nativeZones ?? []).find((x) => site.biogeoZones.includes(x));
  return z ? BIOGEO_LABELS[z] : null;
}

// ---- Group B inference (spec Part 5 step 4) ----
const PROPAGULE_GENERA = ['rhizophora', 'bruguiera', 'ceriops', 'kandelia'];
const TRUNCHEON = ['lannea coromandelica', 'garuga pinnata', 'commiphora caudata'];
const LIVE_STAKE = ['salix tetrasperma', 'salix alba', 'salix denticulata'];
const HOST_REQUIRED = ['santalum album', 'strombosia ceylanica', 'ximenia americana'];
const MONOCARPIC: Record<string, number> = { 'corypha umbraculifera': 30, 'caryota urens': 15, 'arenga wightii': 12, 'wallichia disticha': 10 };
const ALLELOPATHIC = ['juglans regia', 'pinus roxburghii', 'pinus kesiya', 'eucalyptus tereticornis', 'casuarina equisetifolia', 'acacia auriculiformis'];

const binomial = (sp: SpeciesRecord) => sp.scientificName.toLowerCase().split(/\s+/).slice(0, 2).join(' ');

export function inferHazard(sp: SpeciesRecord): HazardClass {
  const n = sp.notes ?? '';
  if (/\b(severely toxic|lethal|fatal poisoning|high fatality|suicide tree)\b/i.test(n) && sp.toxicityFlag) return 'ingestion_lethal';
  if (/^\s*(severely\s+)?caustic\b|severe blistering/i.test(n)) return 'caustic';
  if (/\bcaustic\b|irritat|dermatitis|react to the sap|blister/i.test(n)) return 'contact_irritant';
  if (sp.toxicityFlag) return /\bmild(ly)?\b/i.test(n) ? 'mild' : 'ingestion_toxic';
  return 'none';
}

/**
 * Fills Group B columns the data did not supply, from the species the spec names
 * and from phrases in Notes. Every filled key is listed in `inferred` so the UI can
 * ask for verification. Supplied values are never overwritten.
 */
export function inferGroupB(sp: SpeciesRecord): SpeciesRecord {
  const out: SpeciesRecord = { ...sp };
  const inferred = new Set(sp.inferred ?? []);
  const b = binomial(sp);
  const genus = b.split(' ')[0];
  const fill = <K extends keyof SpeciesRecord>(k: K, v: SpeciesRecord[K] | undefined) => {
    if (out[k] !== undefined || v === undefined) return;
    out[k] = v;
    inferred.add(k);
  };
  const hz = inferHazard(sp);
  if (out.hazardClass === undefined && hz === 'none') out.hazardClass = 'none'; // the plain default needs no verification
  else fill('hazardClass', hz);
  const prop =
    PROPAGULE_GENERA.includes(genus) ? 'propagule_direct'
    : TRUNCHEON.includes(b) || genus === 'erythrina' ? 'truncheon_cutting'
    : LIVE_STAKE.includes(b) ? 'live_stake'
    : /\bgraft(ed|ing)?\b/i.test(sp.notes ?? '') ? 'grafted'
    : undefined;
  fill('propagation', prop);
  if (HOST_REQUIRED.includes(b)) {
    fill('requiresHost', true);
    fill('hostLayer', 'any_woody');
  }
  if (b in MONOCARPIC) {
    fill('monocarpic', true);
    fill('yearsToFlowering', MONOCARPIC[b]);
  }
  // radius not given in the spec: assume the canopy drip line
  if (ALLELOPATHIC.includes(b)) fill('allelopathicRadiusM', Math.round(sp.matureSpreadM / 2));
  out.inferred = inferred.size ? [...inferred] : undefined;
  return out;
}

/** Drops "inferred" marks on plain defaults (records inferred before that rule existed). */
export function tidyInferred(sp: SpeciesRecord): SpeciesRecord {
  if (!(sp.hazardClass === 'none' && sp.inferred?.includes('hazardClass'))) return sp;
  const inferred = sp.inferred.filter((k) => k !== 'hazardClass');
  return { ...sp, inferred: inferred.length ? inferred : undefined };
}

// ---- zone-conditional overrides (spec Part 3) ----
export function resolveSpecies(sp: SpeciesRecord, zones: BiogeoZone[], overrides: SpeciesZoneOverride[] | undefined): SpeciesRecord {
  if (!overrides?.length || !zones.length) return sp;
  const o = overrides.find((x) => x.speciesId === sp.id && zones.includes(x.biogeoZone));
  if (!o) return sp;
  return {
    ...sp,
    deciduousMonths: o.leaflessMonths ?? sp.deciduousMonths,
    flowering: o.floweringMonths ? { ...sp.flowering, months: o.floweringMonths, occurs: o.floweringMonths.length > 0 || sp.flowering.occurs } : sp.flowering,
    waterRequirement: o.waterNeed ?? sp.waterRequirement,
  };
}
