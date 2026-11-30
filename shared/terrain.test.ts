import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boundsFromCenter, LocalFrame } from './geo';
import { computeZoneProfile, hardFilter, rulePalette, indigenousPct } from './matching';
import { generatePlacements } from './placement';
import { SEED_SPECIES } from './seedSpecies';
import { autoMap, IMPORT_FIELDS, normalizeSpecies, parseMonths, speciesToCsv, speciesToRow } from './speciesIO';
import { analyzeTerrain } from './terrain';
import type { InterventionZone } from './types';

const N = 128;
const bounds = boundsFromCenter(23.03, 72.58, 200);
const frame = new LocalFrame(bounds);

/** Plane rising 5 m per 100 m toward the south (so it falls south → north), with a 4 m bowl in the SE quarter. */
function syntheticDem() {
  const g = new Float32Array(N * N);
  for (let r = 0; r < N; r++)
    for (let c = 0; c < N; c++) {
      const [x, y] = frame.toLocal(frame.fromGrid(c, r, N));
      const bowl = -4.0 * Math.exp(-((x - 100) ** 2 + (y + 100) ** 2) / (2 * 25 ** 2));
      g[r * N + c] = 50 - 0.05 * y + bowl;
    }
  return g;
}

test('slope, aspect and fall direction of a tilted plane', () => {
  const { grids, summary } = analyzeTerrain(syntheticDem(), N, bounds);
  const mid = (N >> 1) * N + (N >> 4);
  assert.ok(Math.abs(grids.slope[mid] - Math.atan(0.05) * (180 / Math.PI)) < 0.2, `slope ${grids.slope[mid]}`);
  assert.ok(Math.abs(grids.aspect[mid] - 0) < 3 || Math.abs(grids.aspect[mid] - 360) < 3, `aspect ${grids.aspect[mid]} should face north`);
  assert.equal(summary.fallDirection, 'south to north');
  assert.ok(summary.fallM > 15 && summary.fallM < 25, `fall ${summary.fallM}`);
});

test('sun exposure: flat ≈ 1, south-facing slope sunnier than north-facing', () => {
  const g = new Float32Array(N * N);
  for (let r = 0; r < N; r++)
    for (let c = 0; c < N; c++) {
      const [, y] = frame.toLocal(frame.fromGrid(c, r, N));
      // ridge along the centre line: north half faces north, south half faces south
      g[r * N + c] = 60 - 0.4 * Math.abs(y);
    }
  const { grids } = analyzeTerrain(g, N, bounds);
  const northFace = grids.sun[Math.round(N * 0.25) * N + (N >> 1)];
  const southFace = grids.sun[Math.round(N * 0.75) * N + (N >> 1)];
  assert.ok(southFace > 1 && northFace < 1, `south ${southFace} north ${northFace}`);
  const flat = analyzeTerrain(new Float32Array(N * N).fill(10), N, bounds).grids.sun[(N >> 1) * N + (N >> 1)];
  assert.ok(Math.abs(flat - 1) < 0.02, `flat ${flat}`);
});

test('detects the south-east depression as a low point', () => {
  const { summary } = analyzeTerrain(syntheticDem(), N, bounds);
  const dep = summary.lowPoints.find((p) => p.kind === 'depression');
  assert.ok(dep, 'depression found');
  const [x, y] = frame.toLocal(dep!.position);
  assert.ok(Math.abs(x - 100) < 20 && Math.abs(y + 100) < 30, `depression at ${x},${y}`);
  assert.ok(summary.narrative.some((s) => s.includes('south-east')), summary.narrative.join(' | '));
});

test('palette + placement for a zone meets indigenous target and places plants inside', () => {
  const { grids, summary } = analyzeTerrain(syntheticDem(), N, bounds);
  const zone: InterventionZone = {
    id: 'zone-test-1', name: 'Entry avenue', kind: 'planting', intent: ['avenue'], soilType: 'black_regur', drainageClass: 'moderately_drained',
    phOverride: null, compaction: 'moderate', createdAt: '', color: '#6aa67a',
    polygon: [frame.toLonLat([-120, -20]), frame.toLonLat([120, -20]), frame.toLonLat([120, 10]), frame.toLonLat([-120, 10])],
  };
  const profile = computeZoneProfile(zone, [zone], grids, frame, summary.lowPoints, summary.drainageLines);
  assert.ok(profile.areaM2 > 6500 && profile.areaM2 < 7900, `area ${profile.areaM2}`);
  const byId = new Map(SEED_SPECIES.map((s) => [s.id, s]));
  const climate = { tempRangeC: [9, 44] as [number, number], meanAnnualTempC: 27, annualRainfallMm: 800, monthlyRainfallMm: [], monthlyMeanTempC: [], rainfallPatternSummary: '', agroClimaticZone: null, koppen: 'BSh', source: '', grounded: false };
  const filter = hardFilter(SEED_SPECIES, zone, profile, climate);
  assert.ok(filter.candidates.length >= 6);
  const entries = rulePalette(zone, profile, filter, [], byId);
  assert.ok(entries.some((e) => e.layer === 'canopy'));
  assert.ok(indigenousPct(entries, byId) >= 60);
  const palette = { zoneId: zone.id, generatedAt: 'x', engine: 'rules' as const, bestEffort: false, relaxed: [], candidateCount: 0, indigenousPct: 0, entries, excludedSpeciesIds: [], designNote: '', profile };
  const { placements, masses } = generatePlacements(zone, [zone], palette, byId, grids, frame);
  const trees = placements.filter((p) => p.layer === 'canopy');
  assert.ok(trees.length >= 10, `canopy ${trees.length}`);
  for (const p of placements) {
    const [x, y] = frame.toLocal(p.position);
    assert.ok(x >= -120.01 && x <= 120.01 && y >= -20.01 && y <= 10.01, `plant outside zone at ${x},${y}`);
  }
  assert.ok(masses.every((m) => m.quantity > 0));
});

test('erosion-control grasses on a slope are laid out as contour hedgerows', () => {
  const g = new Float32Array(N * N);
  for (let r = 0; r < N; r++)
    for (let c = 0; c < N; c++) {
      const [x] = frame.toLocal(frame.fromGrid(c, r, N));
      g[r * N + c] = 100 + 0.25 * x; // 14° slope rising to the east → contours run north–south
    }
  const { grids, summary } = analyzeTerrain(g, N, bounds);
  const zone: InterventionZone = {
    id: 'zone-ero', name: 'Bank', kind: 'planting', intent: ['erosion_control'], soilType: 'red_yellow', drainageClass: 'well_drained',
    phOverride: null, compaction: 'moderate', createdAt: '', color: '#c58b3c',
    polygon: [frame.toLonLat([-60, -60]), frame.toLonLat([60, -60]), frame.toLonLat([60, 60]), frame.toLonLat([-60, 60])],
  };
  const profile = computeZoneProfile(zone, [zone], grids, frame, summary.lowPoints, summary.drainageLines);
  const byId = new Map(SEED_SPECIES.map((s) => [s.id, s]));
  const vetiver = SEED_SPECIES.find((s) => s.id === 'chrysopogon-zizanioides')!;
  const palette = {
    zoneId: zone.id, generatedAt: 'x', engine: 'rules' as const, bestEffort: false, relaxed: [], candidateCount: 1, indigenousPct: 100, excludedSpeciesIds: [], designNote: '', profile,
    entries: [{ speciesId: vetiver.id, layer: 'groundcover' as const, rationale: '', score: 80, locked: false, share: 1 }],
  };
  const { masses } = generatePlacements(zone, [zone], palette, byId, grids, frame);
  const rows = masses.find((m) => m.speciesId === vetiver.id);
  assert.ok(rows?.lines && rows.lines.length >= 8, `hedgerows ${rows?.lines?.length}`);
  // every row should run roughly north–south (along the contour)
  for (const line of rows!.lines!) {
    const xs = line.map((p) => frame.toLocal(p)[0]);
    assert.ok(Math.max(...xs) - Math.min(...xs) < 3, 'row follows the contour');
  }
  assert.ok(rows!.lengthM! > 900 && rows!.quantity > rows!.lengthM!, `length ${rows!.lengthM} qty ${rows!.quantity}`);
});

test('species import normalisation and column auto-mapping', () => {
  const map = autoMap(['Botanical Name', 'English Name', 'Local name (Guj)', 'Habit', 'Native?', 'Height m', 'Canopy spread', 'Soil', 'Uses']);
  assert.equal(map['localNames.gujarati'], 'Local name (Guj)');
  assert.equal(map.commonName, 'English Name');
  const { record } = normalizeSpecies({ scientificName: 'Cordia dichotoma', commonName: 'Indian Cherry', matureHeightM: '10', soilTypes: 'black cotton; alluvial; red', specialUses: 'shade, edible, attracts birds', nativityStatus: 'Native', floweringSeason: 'Mar-Apr' });
  assert.deepEqual(record!.soilTypes, ['black_regur', 'alluvial', 'red_yellow']);
  assert.deepEqual(record!.specialUses, ['shade', 'edible', 'attracts_birds']);
  assert.equal(record!.layer, 'canopy');
  assert.deepEqual(record!.flowering.months, [3, 4]);
});

test('species CSV template round-trips every sample species without loss', () => {
  const csv = speciesToCsv(SEED_SPECIES);
  const [header, ...lines] = csv.split('\r\n');
  const headers = header.split(',');
  const map = autoMap(headers);
  for (const f of IMPORT_FIELDS) assert.equal(map[f.key], f.label, `column ${f.label} maps to ${f.key}`);
  assert.equal(lines.length, SEED_SPECIES.length);
  for (const sp of SEED_SPECIES) {
    const row = speciesToRow(sp);
    const mapped: Record<string, unknown> = {};
    for (const [key, col] of Object.entries(map)) mapped[key] = row[col];
    const { record, warnings } = normalizeSpecies(mapped);
    assert.deepEqual(warnings, [], `${sp.id} warnings`);
    const pick = (s: typeof sp) => ({
      id: s.id, commonName: s.commonName, scientificName: s.scientificName, localNames: s.localNames, category: s.category, layer: s.layer,
      nativityStatus: s.nativityStatus, matureHeightM: s.matureHeightM, matureSpreadM: s.matureSpreadM, growthRate: s.growthRate,
      soilTypes: s.soilTypes, soilDrainagePref: s.soilDrainagePref, soilPhRange: s.soilPhRange, waterRequirement: s.waterRequirement,
      sunRequirement: s.sunRequirement, slopeTolerance: s.slopeTolerance, tempRangeC: s.tempRangeC, rainfallRangeMm: s.rainfallRangeMm,
      floweringMonths: s.flowering.months, flowerHex: s.flowering.colorHex?.toLowerCase(), fruitingMonths: s.fruiting.months, deciduousMonths: s.deciduousMonths,
      foliageColorHex: s.foliageColorHex.toLowerCase(), specialUses: [...s.specialUses].sort(), toxicityFlag: s.toxicityFlag, invasive: !!s.invasive,
      plantingSize: s.plantingSize, spacingM: s.spacingM, notes: s.notes,
    });
    assert.deepEqual(pick(record!), pick(sp), sp.id);
  }
});

test('month parsing', () => {
  assert.deepEqual(parseMonths('Mar–May'), [3, 4, 5]);
  assert.deepEqual(parseMonths('Nov to Feb'), [11, 12, 1, 2]);
  assert.deepEqual(parseMonths('Oct'), [10]);
  assert.deepEqual(parseMonths('monsoon'), [6, 7, 8, 9]);
});
