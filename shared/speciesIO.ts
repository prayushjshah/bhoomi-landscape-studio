// Species import normalisation: turns loosely formatted CSV/JSON rows (after
// the user's field mapping) into valid SpeciesRecords, with warnings.
import { inferGroupB } from './rules';
import { BIOGEO_ZONES, SOIL_TYPES, SPECIAL_USES } from './types';
import type {
  Availability,
  BiogeoZone,
  Category,
  DrainageClass,
  GrowthRate,
  HazardClass,
  HostLayer,
  Layer,
  Nativity,
  Propagation,
  SlopeTolerance,
  SoilType,
  SpecialUse,
  SpeciesRecord,
  SunRequirement,
  WaterRequirement,
} from './types';

export interface ImportField {
  key: string;
  label: string;
  required?: boolean;
  hint?: string;
  aliases: string[];
}

export const IMPORT_FIELDS: ImportField[] = [
  { key: 'id', label: 'ID', hint: 'optional stable id; re-imports update this record', aliases: ['species id', 'plant id', 'uid'] },
  { key: 'scientificName',label: 'Scientific name', required: true, aliases: ['scientific', 'botanical', 'botanical name', 'latin', 'species', 'binomial'] },
  { key: 'commonName', label: 'Common name', required: true, aliases: ['common', 'english name', 'name', 'english'] },
  { key: 'localNames.gujarati', label: 'Gujarati name', aliases: ['gujarati', 'guj', 'local name gujarati'] },
  { key: 'localNames.hindi', label: 'Hindi name', aliases: ['hindi', 'hin', 'local name', 'vernacular'] },
  { key: 'category', label: 'Category', aliases: ['type', 'habit', 'plant type', 'form'] },
  { key: 'layer', label: 'Layer', aliases: ['strata', 'stratum', 'storey'] },
  { key: 'nativityStatus', label: 'Nativity', aliases: ['native', 'nativity', 'origin', 'status', 'native status'] },
  { key: 'matureHeightM', label: 'Mature height (m)', aliases: ['height', 'height m', 'max height', 'mature height'] },
  { key: 'matureSpreadM', label: 'Mature spread (m)', aliases: ['spread', 'canopy', 'width', 'canopy spread', 'crown'] },
  { key: 'growthRate', label: 'Growth rate', aliases: ['growth', 'rate'] },
  { key: 'soilTypes', label: 'Soil types', hint: 'list, e.g. "black; alluvial"', aliases: ['soil', 'soils', 'soil type'] },
  { key: 'soilDrainagePref', label: 'Drainage preference', aliases: ['drainage', 'soil drainage'] },
  { key: 'soilPhMin', label: 'pH min', aliases: ['ph min', 'min ph', 'ph low'] },
  { key: 'soilPhMax', label: 'pH max', aliases: ['ph max', 'max ph', 'ph high'] },
  { key: 'waterRequirement', label: 'Water need', aliases: ['water', 'water requirement', 'irrigation'] },
  { key: 'sunRequirement', label: 'Sun need', aliases: ['sun', 'light', 'exposure', 'sunlight'] },
  { key: 'slopeTolerance', label: 'Slope tolerance', aliases: ['slope'] },
  { key: 'tempMinC', label: 'Min temp (°C)', aliases: ['temp min', 'min temp', 'minimum temperature'] },
  { key: 'tempMaxC', label: 'Max temp (°C)', aliases: ['temp max', 'max temp', 'maximum temperature'] },
  { key: 'rainMinMm', label: 'Min rainfall (mm)', aliases: ['rain min', 'rainfall min', 'min rainfall'] },
  { key: 'rainMaxMm', label: 'Max rainfall (mm)', aliases: ['rain max', 'rainfall max', 'max rainfall'] },
  { key: 'floweringSeason', label: 'Flowering season', hint: 'e.g. "Mar–May"', aliases: ['flowering', 'flowering season', 'flowering time', 'bloom'] },
  { key: 'floweringColor', label: 'Flower colour', aliases: ['flower colour', 'flower color', 'bloom color', 'bloom colour'] },
  { key: 'flowerColorHex', label: 'Flower colour hex', hint: 'e.g. #f4c430 (optional; derived from the colour word if blank)', aliases: ['flower hex', 'flower colour code', 'flower color hex'] },
  { key: 'fruitingSeason', label: 'Fruiting season', aliases: ['fruiting', 'fruiting season', 'fruit'] },
  { key: 'wildlifeValue', label: 'Wildlife value', aliases: ['wildlife', 'fauna', 'birds'] },
  { key: 'deciduous', label: 'Leafless months', hint: 'e.g. "Feb–Apr"; blank or "evergreen" = evergreen', aliases: ['deciduous', 'leafless', 'deciduous months', 'evergreen', 'leaf fall'] },
  { key: 'foliageColorHex', label: 'Foliage colour hex', hint: 'e.g. #3f6b3a — used for plan symbols and 3D', aliases: ['foliage colour', 'foliage color', 'leaf colour', 'leaf color', 'foliage hex'] },
  { key: 'invasive', label: 'Invasive', hint: 'yes = never recommended', aliases: ['invasive', 'weedy'] },
  { key: 'specialUses', label: 'Special uses', hint: 'list', aliases: ['uses', 'use', 'function', 'special uses', 'purpose'] },
  { key: 'toxicityFlag', label: 'Toxic', aliases: ['toxic', 'toxicity', 'poisonous'] },
  { key: 'plantingSize', label: 'Planting size', aliases: ['size', 'nursery size', 'specification'] },
  { key: 'spacingM', label: 'Spacing (m)', aliases: ['spacing', 'centres', 'centers'] },
  { key: 'notes', label: 'Notes', aliases: ['notes', 'remarks', 'description', 'comments'] },
  // integration spec, Group A (36–44)
  { key: 'nativeZones', label: 'Native zones', hint: 'biogeographic zones, e.g. "deccan; semi_arid"', aliases: ['biogeographic zones', 'biogeo zones', 'native range'] },
  { key: 'altitudeMin', label: 'Min altitude (m)', aliases: ['altitude min', 'min elevation', 'elevation min'] },
  { key: 'altitudeMax', label: 'Max altitude (m)', aliases: ['altitude max', 'max elevation', 'elevation max'] },
  { key: 'rootAggression', label: 'Root aggression', hint: '1–5', aliases: ['root aggressiveness', 'roots'] },
  { key: 'minSetbackM', label: 'Min setback (m)', aliases: ['setback', 'setback m', 'distance from structures'] },
  { key: 'allergenic', label: 'Allergenic', hint: '0–3', aliases: ['allergen', 'allergy', 'pollen allergen'] },
  { key: 'thorny', label: 'Thorny', aliases: ['thorns', 'spiny', 'spines'] },
  { key: 'availability', label: 'Availability', hint: 'common / regional / rare / seed_only', aliases: ['nursery availability', 'stock availability'] },
  { key: 'otherLocalNames', label: 'Other local names', hint: '"ta:Name; ml:Name" (ISO-639)', aliases: ['other names', 'vernacular names', 'regional names'] },
  // integration spec, Group B (45–51)
  { key: 'hazardClass', label: 'Hazard class', hint: 'none / mild / contact_irritant / caustic / ingestion_toxic / ingestion_lethal', aliases: ['hazard'] },
  { key: 'propagation', label: 'Propagation method', aliases: ['propagation', 'stock type'] },
  { key: 'requiresHost', label: 'Requires host', aliases: ['host required', 'hemiparasite'] },
  { key: 'hostLayer', label: 'Host layer', aliases: ['host'] },
  { key: 'monocarpic', label: 'Monocarpic', aliases: ['flowers once'] },
  { key: 'yearsToFlowering', label: 'Years to flowering', aliases: ['years to flower'] },
  { key: 'allelopathicRadiusM', label: 'Allelopathic radius (m)', aliases: ['allelopathic', 'allelopathy'] },
];

const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const GENERIC_WORDS = new Set(['name', 'type', 'use', 'rate', 'size', 'form', 'status', 'local', 'min', 'max', 'season', 'colour', 'color', 'hex', 'id']);

const isYes = (v: unknown) => /^(y|yes|true|1|toxic|poisonous|invasive)$/i.test(String(v ?? '').trim());

/** One import row per species, using the template column labels — the exact inverse of normalizeSpecies. */
export function speciesToRow(sp: SpeciesRecord): Record<string, string> {
  const months = (m: number[]) => m.map((x) => MONTH_NAMES[x - 1][0].toUpperCase() + MONTH_NAMES[x - 1].slice(1)).join('; ');
  const v: Record<string, string | number | undefined> = {
    id: sp.id,
    scientificName: sp.scientificName,
    commonName: sp.commonName,
    'localNames.gujarati': sp.localNames.gujarati,
    'localNames.hindi': sp.localNames.hindi,
    category: sp.category,
    layer: sp.layer,
    nativityStatus: sp.nativityStatus,
    matureHeightM: sp.matureHeightM,
    matureSpreadM: sp.matureSpreadM,
    growthRate: sp.growthRate,
    soilTypes: sp.soilTypes.join('; '),
    soilDrainagePref: sp.soilDrainagePref,
    soilPhMin: sp.soilPhRange[0],
    soilPhMax: sp.soilPhRange[1],
    waterRequirement: sp.waterRequirement,
    sunRequirement: sp.sunRequirement,
    slopeTolerance: sp.slopeTolerance,
    tempMinC: sp.tempRangeC[0],
    tempMaxC: sp.tempRangeC[1],
    rainMinMm: sp.rainfallRangeMm[0],
    rainMaxMm: sp.rainfallRangeMm[1],
    floweringSeason: months(sp.flowering.months),
    floweringColor: sp.flowering.color,
    flowerColorHex: sp.flowering.colorHex,
    fruitingSeason: months(sp.fruiting.months),
    wildlifeValue: sp.fruiting.wildlifeValue,
    deciduous: sp.deciduousMonths.length ? months(sp.deciduousMonths) : 'evergreen',
    foliageColorHex: sp.foliageColorHex,
    invasive: sp.invasive ? 'yes' : 'no',
    specialUses: sp.specialUses.join('; '),
    toxicityFlag: sp.toxicityFlag ? 'yes' : 'no',
    plantingSize: sp.plantingSize,
    spacingM: sp.spacingM,
    notes: sp.notes,
    nativeZones: sp.nativeZones?.join('; '),
    altitudeMin: sp.altitudeRangeM?.[0],
    altitudeMax: sp.altitudeRangeM?.[1],
    rootAggression: sp.rootAggression,
    minSetbackM: sp.minSetbackM,
    allergenic: sp.allergenic,
    thorny: sp.thorny == null ? undefined : sp.thorny ? 'yes' : 'no',
    availability: sp.availability,
    otherLocalNames: Object.entries(sp.localNames)
      .filter(([k, v]) => k !== 'gujarati' && k !== 'hindi' && v)
      .map(([k, v]) => `${k}:${v}`)
      .join('; '),
    // inferred values are written back only when verified (i.e. not listed in `inferred`)
    hazardClass: supplied(sp, 'hazardClass'),
    propagation: supplied(sp, 'propagation'),
    requiresHost: supplied(sp, 'requiresHost') == null ? undefined : sp.requiresHost ? 'yes' : 'no',
    hostLayer: supplied(sp, 'hostLayer'),
    monocarpic: supplied(sp, 'monocarpic') == null ? undefined : sp.monocarpic ? 'yes' : 'no',
    yearsToFlowering: supplied(sp, 'yearsToFlowering'),
    allelopathicRadiusM: supplied(sp, 'allelopathicRadiusM'),
  };
  const row: Record<string, string> = {};
  for (const f of IMPORT_FIELDS) row[f.label] = v[f.key] == null ? '' : String(v[f.key]);
  return row;
}

function supplied<K extends keyof SpeciesRecord>(sp: SpeciesRecord, k: K): SpeciesRecord[K] | undefined {
  return sp.inferred?.includes(k) ? undefined : sp[k];
}

export function speciesToCsv(list: SpeciesRecord[]): string {
  const esc = (s: string) => (/[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const header = IMPORT_FIELDS.map((f) => esc(f.label)).join(',');
  return [header, ...list.map((sp) => Object.values(speciesToRow(sp)).map(esc).join(','))].join('\r\n');
}

export function autoMap(headers: string[]): Record<string, string> {
  const map: Record<string, string> = {};
  const used = new Set<string>();
  // exact header matches first, across all fields, so a loose match can't steal another field's column
  for (const f of IMPORT_FIELDS) {
    const cands = [f.key, f.label, ...f.aliases].map(norm);
    const exact = headers.find((h) => !used.has(h) && cands.includes(norm(h)));
    if (exact) {
      map[f.key] = exact;
      used.add(exact);
    }
  }
  for (const f of IMPORT_FIELDS) {
    if (map[f.key]) continue;
    const cands = [f.key, f.label, ...f.aliases].map(norm);
    // whole-word match first (so "Local name (Guj)" → Gujarati), then loose substring for longer aliases
    const words = headers.find((h) => !used.has(h) && cands.some((c) => !c.includes(' ') && !GENERIC_WORDS.has(c) && norm(h).split(' ').includes(c)));
    const partial = words ?? headers.find((h) => !used.has(h) && cands.some((c) => c.length > 3 && norm(h).includes(c)));
    if (partial) {
      map[f.key] = partial;
      used.add(partial);
    }
  }
  return map;
}

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const SEASON_MONTHS: Record<string, number[]> = {
  summer: [3, 4, 5, 6], spring: [2, 3, 4], monsoon: [6, 7, 8, 9], rainy: [6, 7, 8, 9], autumn: [9, 10, 11],
  'post monsoon': [10, 11], winter: [11, 12, 1, 2], 'year round': [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 'throughout': [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
};

export function parseMonths(input: unknown): number[] {
  if (Array.isArray(input)) return input.map(Number).filter((m) => m >= 1 && m <= 12);
  const s = norm(input);
  if (!s) return [];
  for (const [k, v] of Object.entries(SEASON_MONTHS)) if (s === k || s.startsWith(k)) return v;
  const found: number[] = [];
  const tokens = String(input).toLowerCase().match(/[a-z]{3,}|\d{1,2}/g) ?? [];
  const idx = tokens.map((t) => (/^\d+$/.test(t) ? Number(t) : MONTH_NAMES.indexOf(t.slice(0, 3)) + 1)).filter((m) => m >= 1 && m <= 12);
  const ranged = /(-|–|—|\bto\b)/i.test(String(input)) && idx.length === 2;
  if (ranged) {
    let m = idx[0];
    for (let g = 0; g < 12; g++) {
      found.push(m);
      if (m === idx[1]) break;
      m = (m % 12) + 1;
    }
    return found;
  }
  return [...new Set(idx)];
}

function pick<T extends string>(value: unknown, options: Record<T, string[]>, fallback: T): [T, boolean] {
  const s = norm(value);
  if (!s) return [fallback, false];
  const entries = Object.entries(options) as [T, string[]][];
  // exact enum values first, so "partial_shade" never falls into full_shade's "shade" keyword
  for (const [k] of entries) if (norm(k) === s) return [k, true];
  for (const [k, words] of entries) if (words.some((w) => s.includes(w))) return [k, true];
  return [fallback, false];
}

const COLOR_HEX: Record<string, string> = {
  red: '#d7263d', scarlet: '#e0301e', crimson: '#b0103a', orange: '#f08a24', yellow: '#f4c430', golden: '#e6b422', white: '#f7f5ee', cream: '#f3e9c6',
  pink: '#e87ea1', magenta: '#c2185b', purple: '#8e44ad', violet: '#7d5ba6', lavender: '#b39ddb', blue: '#3f6fd8', mauve: '#b784a7', green: '#9fbf6a', greenish: '#b5c98a', maroon: '#7b1e3a',
};

export function colorToHex(name: string): string | undefined {
  const hex = String(name ?? '').trim().match(/^#?([0-9a-f]{6})$/i);
  if (hex) return `#${hex[1].toLowerCase()}`;
  const s = norm(name);
  const key = Object.keys(COLOR_HEX).find((k) => s.includes(k));
  return key ? COLOR_HEX[key] : undefined;
}

const num = (v: unknown, d: number) => {
  const n = parseFloat(String(v ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : d;
};
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : String(v ?? '').split(/[;,|/]+/)).map((x) => x.trim()).filter(Boolean);
const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const SOIL_WORDS: Record<SoilType, string[]> = {
  alluvial: ['alluv'], black_regur: ['black', 'regur', 'cotton', 'vertisol'], red_yellow: ['red', 'yellow'], laterite: ['laterit'], arid_desert: ['arid', 'desert'],
  saline_alkaline: ['salin', 'alkal', 'sodic', 'usar'], peaty_marshy: ['peat', 'marsh'], sandy: ['sand'], loamy: ['loam'], clay: ['clay'], made_up_fill: ['fill', 'made', 'urban', 'rubble'], custom: [],
};

export function normalizeSpecies(raw: Record<string, unknown>, existingId?: string): { record: SpeciesRecord | null; warnings: string[] } {
  const w: string[] = [];
  const get = (k: string) => raw[k];
  const scientificName = String(get('scientificName') ?? '').trim();
  const commonName = String(get('commonName') ?? '').trim() || scientificName;
  if (!scientificName) return { record: null, warnings: ['missing scientific name'] };

  const height = num(get('matureHeightM'), NaN);
  const [category, catOk] = pick<Category>(get('category'), {
    tree: ['tree'], shrub: ['shrub', 'bush', 'hedge'], groundcover: ['ground', 'herb', 'creeper'], climber: ['climb', 'vine', 'liana'], palm: ['palm'], grass: ['grass', 'bamboo', 'sedge'], aquatic: ['aquatic', 'water', 'marginal'],
  }, Number.isFinite(height) ? (height > 5 ? 'tree' : height > 0.6 ? 'shrub' : 'groundcover') : 'shrub');
  if (!catOk && get('category')) w.push(`category "${get('category')}" not recognised`);
  const matureHeightM = Number.isFinite(height) ? height : category === 'tree' ? 10 : category === 'shrub' ? 2 : 0.3;
  if (!Number.isFinite(height)) w.push('height missing — defaulted');
  const [layerPicked, layerOk] = pick<Layer>(get('layer'), { canopy: ['canopy', 'upper', 'emergent'], sub_canopy: ['sub', 'under', 'middle', 'small tree'], shrub: ['shrub'], groundcover: ['ground', 'herb', 'lower'] }, 'shrub');
  const layer: Layer = layerOk ? layerPicked : matureHeightM >= 10 ? 'canopy' : matureHeightM >= 4 ? 'sub_canopy' : matureHeightM >= 0.5 ? 'shrub' : 'groundcover';
  const [nativityStatus, natOk] = pick<Nativity>(get('nativityStatus'), {
    keystone: ['keystone'], indigenous: ['indigen', 'native', 'endemic', 'yes', 'true'], naturalized: ['natural'], exotic_ornamental: ['exotic', 'introduc', 'ornamental', 'no', 'false'],
  }, 'indigenous');
  if (!natOk) w.push('nativity missing — assumed indigenous');

  const soils = list(get('soilTypes'))
    .map((s) => (Object.entries(SOIL_WORDS) as [SoilType, string[]][]).find(([k, words]) => norm(s) === norm(k) || words.some((x) => norm(s).includes(x)))?.[0])
    .filter((s): s is SoilType => !!s && s !== 'custom');
  if (!soils.length) w.push('no recognised soil types — all soils assumed');

  const [waterRequirement] = pick<WaterRequirement>(get('waterRequirement'), { wetland_aquatic: ['wet', 'aquatic', 'bog', 'marsh'], xeric: ['xer', 'low', 'drought', 'dry'], high: ['high', 'heavy'], moderate: ['mod', 'medium', 'average'] }, 'moderate');
  const [sunRequirement] = pick<SunRequirement>(get('sunRequirement'), { full_shade: ['full shade', 'deep shade', 'shade'], partial_shade: ['part', 'semi', 'half', 'dapple'], full_sun: ['full', 'sun'] }, 'full_sun');
  const [slopeTolerance] = pick<SlopeTolerance>(get('slopeTolerance'), { erosion_control_suited: ['erosion', 'stabil'], steep: ['steep', 'high'], gentle: ['gentle', 'moderate', 'medium'], flat: ['flat', 'level', 'low'] }, 'gentle');
  const [growthRate] = pick<GrowthRate>(get('growthRate'), { fast: ['fast', 'rapid', 'quick'], slow: ['slow'], moderate: ['mod', 'medium', 'average'] }, 'moderate');
  const [soilDrainagePref] = pick<DrainageClass | 'any'>(get('soilDrainagePref'), { poorly_drained: ['poor', 'water', 'wet'], well_drained: ['well', 'free', 'good'], moderately_drained: ['mod', 'medium'], any: ['any', 'all', 'tolerant'] }, 'any');

  const flowerMonths = parseMonths(get('floweringSeason'));
  const fruitMonths = parseMonths(get('fruitingSeason'));
  const fColor = String(get('floweringColor') ?? '').trim();
  const deciduousRaw = String(get('deciduous') ?? '').toLowerCase();
  const deciduousMonths = /evergreen|^no$|false/.test(deciduousRaw) ? [] : parseMonths(deciduousRaw).length ? parseMonths(deciduousRaw) : /decid|yes|true/.test(deciduousRaw) ? [3, 4] : [];

  const uses = list(get('specialUses'))
    .map((u) => {
      // pick the use sharing the most words ("attracts birds" → attracts_birds, not attracts_pollinators)
      const words = norm(u).split(' ');
      let best: string | undefined, bestScore = 0;
      for (const k of SPECIAL_USES as readonly string[]) {
        const kw = k.split('_');
        const shared = kw.filter((w) => words.some((x) => x === w || (w.length > 4 && x.startsWith(w.slice(0, 5))))).length;
        const score = shared === kw.length ? shared + 1 : shared;
        if (score > bestScore) (bestScore = score), (best = k);
      }
      return best;
    })
    .filter((u): u is SpecialUse => !!u);

  const spread = num(get('matureSpreadM'), NaN);
  const otherNames: Record<string, string> = {};
  for (const part of String(get('otherLocalNames') ?? '').split(/[;|]+/)) {
    const m = part.trim().match(/^([a-z]{2,3})\s*:\s*(.+)$/i);
    if (m) otherNames[m[1].toLowerCase()] = m[2].trim();
  }
  const opt = (k: string) => {
    const v = get(k);
    return v == null || String(v).trim() === '' ? undefined : v;
  };
  const optNum = (k: string) => {
    const v = opt(k);
    const n = v === undefined ? NaN : num(v, NaN);
    return Number.isFinite(n) ? n : undefined;
  };
  const optBool = (k: string) => (opt(k) === undefined ? undefined : isYes(get(k)));
  const zones = list(get('nativeZones'))
    .map((z) => norm(z).replace(/ /g, '_'))
    .filter((z): z is BiogeoZone => (BIOGEO_ZONES as readonly string[]).includes(z));
  const altMin = optNum('altitudeMin'), altMax = optNum('altitudeMax');
  const enumOf = <T extends string>(k: string, values: readonly T[]) => {
    const v = opt(k);
    if (v === undefined) return undefined;
    const n = norm(v).replace(/ /g, '_');
    const hit = values.find((x) => x === n);
    if (!hit) w.push(`${k} "${v}" not recognised`);
    return hit;
  };
  const record: SpeciesRecord = {
    id: existingId ?? (String(get('id') ?? '').trim() ? slug(String(get('id'))) : slug(scientificName)),
    commonName,
    scientificName,
    localNames: {
      ...(get('localNames.gujarati') ? { gujarati: String(get('localNames.gujarati')) } : {}),
      ...(get('localNames.hindi') ? { hindi: String(get('localNames.hindi')) } : {}),
      ...otherNames,
    },
    category,
    layer,
    nativityStatus,
    matureHeightM,
    matureSpreadM: Number.isFinite(spread) ? spread : Math.max(0.3, matureHeightM * 0.7),
    growthRate,
    soilTypes: soils.length ? [...new Set(soils)] : SOIL_TYPES.filter((s) => s !== 'custom'),
    soilDrainagePref,
    soilPhRange: [num(get('soilPhMin'), 5.5), num(get('soilPhMax'), 8.0)],
    waterRequirement,
    sunRequirement,
    slopeTolerance,
    tempRangeC: [num(get('tempMinC'), 5), num(get('tempMaxC'), 45)],
    rainfallRangeMm: [num(get('rainMinMm'), 300), num(get('rainMaxMm'), 2500)],
    flowering: {
      occurs: flowerMonths.length > 0 || !!fColor,
      season: String(get('floweringSeason') ?? ''),
      color: fColor,
      months: flowerMonths,
      colorHex: colorToHex(String(get('flowerColorHex') ?? '')) ?? colorToHex(fColor),
    },
    fruiting: { occurs: fruitMonths.length > 0, season: String(get('fruitingSeason') ?? ''), wildlifeValue: String(get('wildlifeValue') ?? ''), months: fruitMonths },
    deciduousMonths,
    foliageColorHex: colorToHex(String(get('foliageColorHex') ?? '')) ?? (category === 'grass' ? '#8faa5a' : layer === 'canopy' ? '#3f6b3a' : '#4f7d3f'),
    specialUses: [...new Set(uses)],
    toxicityFlag: isYes(get('toxicityFlag')),
    invasive: isYes(get('invasive')) || undefined,
    plantingSize: get('plantingSize') ? String(get('plantingSize')) : undefined,
    spacingM: Number.isFinite(num(get('spacingM'), NaN)) ? num(get('spacingM'), NaN) : undefined,
    notes: String(get('notes') ?? ''),
    nativeZones: opt('nativeZones') === undefined ? undefined : zones,
    altitudeRangeM: altMin !== undefined || altMax !== undefined ? [altMin ?? 0, altMax ?? 9999] : undefined,
    rootAggression: optNum('rootAggression'),
    minSetbackM: optNum('minSetbackM'),
    allergenic: optNum('allergenic'),
    thorny: optBool('thorny'),
    availability: enumOf<Availability>('availability', ['common', 'regional', 'rare', 'seed_only']),
    hazardClass: enumOf<HazardClass>('hazardClass', ['none', 'mild', 'contact_irritant', 'caustic', 'ingestion_toxic', 'ingestion_lethal']),
    propagation: enumOf<Propagation>('propagation', ['seedling_container', 'grafted', 'propagule_direct', 'truncheon_cutting', 'live_stake', 'field_grown', 'air_layer']),
    requiresHost: optBool('requiresHost'),
    hostLayer: enumOf<HostLayer>('hostLayer', ['canopy', 'sub_canopy', 'any_woody']),
    monocarpic: optBool('monocarpic'),
    yearsToFlowering: optNum('yearsToFlowering'),
    allelopathicRadiusM: optNum('allelopathicRadiusM'),
  };
  // spec §45: column 32 stays populated for backward compatibility
  if (record.hazardClass) record.toxicityFlag = record.toxicityFlag || record.hazardClass !== 'none';
  for (const k of Object.keys(record) as (keyof SpeciesRecord)[]) if (record[k] === undefined) delete record[k];
  return { record: inferGroupB(record), warnings: w };
}

/** Validates an already-structured record (JSON import / CRUD), filling safe defaults. */
export function sanitizeSpecies(r: Partial<SpeciesRecord>): SpeciesRecord | null {
  if (!r.scientificName) return null;
  const base = normalizeSpecies({ scientificName: r.scientificName, commonName: r.commonName, matureHeightM: r.matureHeightM, category: r.category, layer: r.layer, nativityStatus: r.nativityStatus }).record!;
  const defined = Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  const merged = { ...base, ...defined, id: r.id || base.id } as SpeciesRecord;
  merged.localNames = merged.localNames ?? {};
  merged.soilTypes = (merged.soilTypes ?? []).filter((s) => (SOIL_TYPES as readonly string[]).includes(s)) as SoilType[];
  if (!merged.soilTypes.length) merged.soilTypes = base.soilTypes;
  merged.specialUses = (merged.specialUses ?? []).filter((s) => (SPECIAL_USES as readonly string[]).includes(s)) as SpecialUse[];
  merged.flowering = { ...base.flowering, ...(merged.flowering ?? {}) };
  merged.flowering.months = merged.flowering.months?.length ? merged.flowering.months : parseMonths(merged.flowering.season);
  merged.fruiting = { ...base.fruiting, ...(merged.fruiting ?? {}) };
  merged.fruiting.months = merged.fruiting.months?.length ? merged.fruiting.months : parseMonths(merged.fruiting.season);
  merged.deciduousMonths = merged.deciduousMonths ?? [];
  merged.foliageColorHex = merged.foliageColorHex || base.foliageColorHex;
  if (!merged.flowering.colorHex && merged.flowering.color) merged.flowering.colorHex = colorToHex(merged.flowering.color);
  if (merged.nativeZones) merged.nativeZones = merged.nativeZones.filter((z) => (BIOGEO_ZONES as readonly string[]).includes(z));
  // the base record's inferences belong to a record without the supplied fields; start from what the caller sent
  // inferred values are recomputed from the current Notes; supplied values are kept
  const groupB = ['hazardClass', 'propagation', 'requiresHost', 'hostLayer', 'monocarpic', 'yearsToFlowering', 'allelopathicRadiusM'] as const;
  for (const k of groupB) if (r[k] === undefined || r.inferred?.includes(k)) delete merged[k];
  const keep = (r.inferred ?? []).filter((k) => !(groupB as readonly string[]).includes(k));
  merged.inferred = keep.length ? keep : undefined;
  return inferGroupB(merged);
}
