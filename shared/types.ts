// Core data model shared by client and server. Mirrors Master PRD §10 / §17,
// with a few additions (month arrays, foliage colours, mass plantings) that the
// 3D seasonal view and BOQ need to be computable rather than free text.

export type LonLat = [number, number];

export const SOIL_TYPES = [
  'alluvial',
  'black_regur',
  'red_yellow',
  'laterite',
  'arid_desert',
  'saline_alkaline',
  'peaty_marshy',
  'sandy',
  'loamy',
  'clay',
  'made_up_fill',
  'custom',
] as const;
export type SoilType = (typeof SOIL_TYPES)[number];

export const SOIL_LABELS: Record<SoilType, string> = {
  alluvial: 'Alluvial',
  black_regur: 'Black / Regur',
  red_yellow: 'Red & Yellow',
  laterite: 'Laterite',
  arid_desert: 'Arid / Desert',
  saline_alkaline: 'Saline & Alkaline',
  peaty_marshy: 'Peaty / Marshy',
  sandy: 'Sandy',
  loamy: 'Loamy',
  clay: 'Clay',
  made_up_fill: 'Made-up / Urban fill',
  custom: 'Custom',
};

export const INTENTS = [
  'avenue',
  'privacy_screen',
  'shade',
  'ornamental',
  'edible',
  'erosion_control',
  'bioswale',
  'open_lawn',
] as const;
export type Intent = (typeof INTENTS)[number];

export const INTENT_LABELS: Record<Intent, string> = {
  avenue: 'Avenue / Entry',
  privacy_screen: 'Privacy screen',
  shade: 'Shade',
  ornamental: 'Ornamental / Flowering',
  edible: 'Edible / Orchard',
  erosion_control: 'Erosion control',
  bioswale: 'Bioswale / Wetland',
  open_lawn: 'Open lawn',
};

export type DrainageClass = 'well_drained' | 'moderately_drained' | 'poorly_drained';
export type Compaction = 'low' | 'moderate' | 'high';

export type Layer = 'canopy' | 'sub_canopy' | 'shrub' | 'groundcover';
export const LAYERS: Layer[] = ['canopy', 'sub_canopy', 'shrub', 'groundcover'];
export const LAYER_LABELS: Record<Layer, string> = {
  canopy: 'Canopy',
  sub_canopy: 'Sub-canopy',
  shrub: 'Shrub',
  groundcover: 'Groundcover',
};

export type Category = 'tree' | 'shrub' | 'groundcover' | 'climber' | 'palm' | 'grass' | 'aquatic';
export type Nativity = 'indigenous' | 'keystone' | 'naturalized' | 'exotic_ornamental';
export type WaterRequirement = 'xeric' | 'moderate' | 'high' | 'wetland_aquatic';
export type SunRequirement = 'full_sun' | 'partial_shade' | 'full_shade';
export type SlopeTolerance = 'flat' | 'gentle' | 'steep' | 'erosion_control_suited';
export type GrowthRate = 'slow' | 'moderate' | 'fast';

export const SPECIAL_USES = [
  'avenue_tree',
  'windbreak',
  'screen',
  'hedge',
  'erosion_control',
  'bioswale',
  'fragrant',
  'shade',
  'edible',
  'medicinal',
  'attracts_pollinators',
  'attracts_birds',
  'ornamental_flowering',
  'ornamental_foliage',
  'lawn',
  'sacred',
] as const;
export type SpecialUse = (typeof SPECIAL_USES)[number];

/** Rodgers & Panwar biogeographic zones of India (integration spec §36). */
export const BIOGEO_ZONES = ['trans_himalaya', 'himalaya', 'desert', 'semi_arid', 'western_ghats', 'deccan', 'gangetic', 'north_east', 'coasts', 'islands'] as const;
export type BiogeoZone = (typeof BIOGEO_ZONES)[number];
export const BIOGEO_LABELS: Record<BiogeoZone, string> = {
  trans_himalaya: 'Trans-Himalaya',
  himalaya: 'Himalaya',
  desert: 'Desert',
  semi_arid: 'Semi-arid',
  western_ghats: 'Western Ghats',
  deccan: 'Deccan Peninsula',
  gangetic: 'Gangetic Plain',
  north_east: 'North-East',
  coasts: 'Coasts',
  islands: 'Islands',
};

export type Availability = 'common' | 'regional' | 'rare' | 'seed_only';
export type HazardClass = 'none' | 'mild' | 'contact_irritant' | 'caustic' | 'ingestion_toxic' | 'ingestion_lethal';
export const HAZARD_LABELS: Record<HazardClass, string> = {
  none: 'None',
  mild: 'Mild',
  contact_irritant: 'Contact irritant',
  caustic: 'Caustic',
  ingestion_toxic: 'Toxic if eaten',
  ingestion_lethal: 'Lethal if eaten',
};
export type Propagation = 'seedling_container' | 'grafted' | 'propagule_direct' | 'truncheon_cutting' | 'live_stake' | 'field_grown' | 'air_layer';
export const PROPAGATION_LABELS: Record<Propagation, string> = {
  seedling_container: 'Container seedling',
  grafted: 'Grafted',
  propagule_direct: 'Propagule, direct planted',
  truncheon_cutting: 'Truncheon cutting',
  live_stake: 'Live stake',
  field_grown: 'Field grown',
  air_layer: 'Air layer',
};
export type HostLayer = 'canopy' | 'sub_canopy' | 'any_woody';

export interface SpeciesRecord {
  id: string;
  commonName: string;
  scientificName: string;
  localNames: { gujarati?: string; hindi?: string; [lang: string]: string | undefined };
  category: Category;
  layer: Layer;
  nativityStatus: Nativity;
  matureHeightM: number;
  matureSpreadM: number;
  growthRate: GrowthRate;
  soilTypes: SoilType[];
  soilDrainagePref: DrainageClass | 'any';
  soilPhRange: [number, number];
  waterRequirement: WaterRequirement;
  sunRequirement: SunRequirement;
  slopeTolerance: SlopeTolerance;
  tempRangeC: [number, number];
  rainfallRangeMm: [number, number];
  flowering: { occurs: boolean; season: string; color: string; months: number[]; colorHex?: string };
  fruiting: { occurs: boolean; season: string; wildlifeValue: string; months: number[] };
  /** Months (1-12) when the plant is leafless or mostly bare. Empty for evergreens. */
  deciduousMonths: number[];
  foliageColorHex: string;
  specialUses: SpecialUse[];
  toxicityFlag: boolean;
  invasive?: boolean;
  /** Typical nursery size specification for the BOQ, e.g. "2.4–3 m ht, 45 L bag". */
  plantingSize?: string;
  /** Planting centres in metres. Defaults to matureSpreadM (trees) or a layer default. */
  spacingM?: number;
  notes: string;

  // ---- integration spec, Group A (columns 36–44) ----
  /** Biogeographic zones where the species is native. Empty = not native to India. */
  nativeZones?: BiogeoZone[];
  /** Metres AMSL. Missing = no constraint (0 / 9999). */
  altitudeRangeM?: [number, number];
  /** 1–5; default 2. */
  rootAggression?: number;
  /** Clear distance from structures, drains and paving. Default 0.5 × mature spread. */
  minSetbackM?: number;
  /** 0 none · 1 minor · 2 documented local allergen · 3 major regional aeroallergen. */
  allergenic?: number;
  thorny?: boolean;
  availability?: Availability;

  // ---- integration spec, Group B (columns 45–51) ----
  hazardClass?: HazardClass;
  propagation?: Propagation;
  requiresHost?: boolean;
  hostLayer?: HostLayer;
  monocarpic?: boolean;
  yearsToFlowering?: number;
  allelopathicRadiusM?: number;
  /** Keys of fields that were inferred (from Notes or the spec's named species) rather than supplied — verify these. */
  inferred?: string[];
}

/** Zone-conditional values (spec Part 3): resolved exact (species, site zone) first, else the national row. */
export interface SpeciesZoneOverride {
  speciesId: string;
  biogeoZone: BiogeoZone;
  leaflessMonths?: number[];
  floweringMonths?: number[];
  waterNeed?: WaterRequirement;
}

/** Project-level rule inputs (spec Part 4 step 1). */
export interface SiteRules {
  /** School, hospital, eldercare or dense residential. Default true. */
  sensitiveOccupancy: boolean;
  /** Restoration / CSR brief where scarcity is a reason to plant. */
  conservationIntent: boolean;
  /** Forestry, mine-spoil or habitat work with no public access. */
  restorationOnly: boolean;
  biogeoZones: BiogeoZone[];
  /** 'auto' = looked up from the site location; 'manual' = set by the designer. */
  biogeoSource: 'auto' | 'manual';
  /** Language key for the BOQ local-name column (gujarati, hindi, or an ISO-639 code). */
  boqLanguage: string;
}

export type ZoneKind = 'planting' | 'keepout';

export interface InterventionZone {
  id: string;
  name: string;
  kind: ZoneKind;
  polygon: LonLat[]; // open ring, WGS84
  intent: Intent[];
  soilType: SoilType;
  drainageClass: DrainageClass;
  phOverride: number | null;
  compaction: Compaction;
  createdAt: string;
  color: string;
  /** Children play here: thorny species are excluded; hazard penalties are stronger. */
  playArea?: boolean;
  /** Narrow walks, seating, corridors under 2.5 m: thorny species are excluded. */
  pedestrianIntensive?: boolean;
  /** Zone runs along the site boundary: thorny screening species get a bonus. */
  siteBoundary?: boolean;
  /** Zone edges are built (paving, buildings, drains): tree setbacks apply to the zone edge. */
  hardEdges?: boolean;
}

export interface SiteBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

export interface SiteData {
  source: 'upload' | 'instant';
  sourceDetail: string; // e.g. "AWS Terrain Tiles z15" or file name
  demGridResolution: number; // N for an N×N grid
  /** Row 0 = north edge, column 0 = west edge. Base64 of Float32Array (N*N). */
  elevationGridB64: string;
  boundsWGS84: SiteBounds;
  /** Approx. true resolution of the source data, for honesty about precision. */
  nativeResolutionM: number;
  center: LonLat;
  radiusM?: number;
}

export interface ClimateProfile {
  tempRangeC: [number, number]; // typical coldest-night to hottest-day (p5/p95 of daily)
  meanAnnualTempC: number;
  annualRainfallMm: number;
  monthlyRainfallMm: number[]; // 12
  monthlyMeanTempC: number[]; // 12
  rainfallPatternSummary: string;
  agroClimaticZone: string | null;
  koppen: string | null;
  source: string;
  grounded: boolean;
}

export interface LowPoint {
  position: LonLat;
  elevation: number;
  depthM: number;
  catchmentM2: number;
  kind: 'depression' | 'outlet' | 'minimum';
}

export interface TerrainSummary {
  elevationStats: { min: number; max: number; mean: number; relief: number };
  slopeStats: { meanDeg: number; p90Deg: number; maxDeg: number; classesPct: Record<string, number> };
  fallDirection: string; // e.g. "south to north"
  fallM: number;
  aspectPct: Record<string, number>; // N NE E ...
  drainageLines: LonLat[][];
  lowPoints: LowPoint[];
  steepAreaPct: number;
  erosionRiskPct: number;
  narrative: string[];
  cellSizeM: [number, number];
}

export interface TerrainAnalysisResult extends TerrainSummary {
  climateProfile: ClimateProfile | null;
}

export interface PlantPlacement {
  id: string;
  zoneId: string;
  speciesId: string;
  position: LonLat;
  layer: Layer;
  rationale: string;
  locked?: boolean;
  manual?: boolean;
}

/** Groundcover / massed shrubs rendered as hatched area rather than symbols. */
export interface MassPlanting {
  id: string;
  zoneId: string;
  speciesId: string;
  layer: Layer;
  areaM2: number;
  spacingM: number;
  quantity: number;
  polygon: LonLat[]; // area actually covered
  /** Contour hedgerows (e.g. vetiver on slopes): planted along these lines instead of across the area. */
  lines?: LonLat[][];
  lengthM?: number;
}

export interface PaletteEntry {
  speciesId: string;
  layer: Layer;
  rationale: string;
  score: number;
  locked: boolean;
  share: number; // 0-1 share of its layer
}

export interface ZoneProfile {
  zoneId: string;
  areaM2: number;
  meanSlopeDeg: number;
  p90SlopeDeg: number;
  slopeClass: SlopeTolerance;
  dominantAspect: string;
  sunExposure: number; // 0-1 relative to flat open ground
  sunClass: SunRequirement;
  wetness: number; // 0-1 normalised topographic wetness
  hydroClass: 'dry' | 'mesic' | 'wet';
  erosionRisk: number; // 0-1
  meanElevation: number;
  containsLowPoint: boolean;
  drainageLineLengthM: number;
  /** narrow dimension of the zone's oriented bounding box, metres */
  widthM?: number;
  /** distance from the zone to the nearest keep-out (building, structure), metres */
  structureDistanceM?: number;
}

export interface ZonePalette {
  zoneId: string;
  generatedAt: string;
  engine: 'gemini' | 'rules';
  model?: string;
  bestEffort: boolean;
  relaxed: string[];
  candidateCount: number;
  indigenousPct: number;
  entries: PaletteEntry[];
  excludedSpeciesIds: string[];
  /** share of the palette native to this site's biogeographic zone(s); null when the site's zones are unknown */
  siteNativePct?: number | null;
  /** species removed by each hard filter at the final relaxation step */
  rejectedCounts?: Record<string, number>;
  designNote: string;
  profile: ZoneProfile;
}

export interface Project {
  id: string;
  name: string;
  location: { lat: number; lon: number; address: string };
  createdAt: string;
  updatedAt: string;
  thumbnail?: string; // small JPEG data URL
  siteData: SiteData | null;
  zones: InterventionZone[];
  terrainAnalysis: TerrainAnalysisResult | null;
  palettes: Record<string, ZonePalette>;
  plantPlacements: PlantPlacement[];
  massPlantings: MassPlanting[];
  boqRates: Record<string, number>;
  siteRules?: SiteRules;
  designNarrative?: string;
  shareToken?: string;
}

export interface ProjectListItem {
  id: string;
  name: string;
  address: string;
  updatedAt: string;
  thumbnail?: string;
  hasSite: boolean;
  zoneCount: number;
  plantCount: number;
}

export interface AppSettings {
  units: 'metric' | 'imperial';
  elevationProvider: 'aws_terrain' | 'opentopodata' | 'google';
  googleElevationKey: string;
  verticalExaggeration: number;
  /** 'blocks' = generated parametric tree blocks where available; 'massing' = simple procedural shapes */
  plantStyle?: 'blocks' | 'massing';
}

export interface ServerStatus {
  geminiConfigured: boolean;
  reasoningModel: string;
  fastModel: string;
  speciesCount: number;
  passcodeRequired: boolean;
  blocks?: BlockStatus;
}

export interface BlockStatus {
  available: boolean;
  count: number;
  generatedAt: string | null;
  /** the species library changed since the blocks were built */
  stale: boolean;
  building: boolean;
  error: string | null;
  python: string | null;
}
