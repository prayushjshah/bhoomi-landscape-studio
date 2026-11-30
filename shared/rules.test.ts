// Integration-spec rules: biogeo lookup, hard filters, ranking, native share,
// placement constraints, Group B inference and BOQ notes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lookupBiogeo } from './biogeo';
import { boundsFromCenter, LocalFrame } from './geo';
import { checkSpecies, computeZoneProfile, hardFilter, rulePalette, scoreSpecies, siteNativePct } from './matching';
import { computeBoq, generatePlacements, procurementWarnings } from './placement';
import { DEFAULT_SITE_CONTEXT, inferGroupB, inferHazard, setbackOf, type SiteContext } from './rules';
import { SEED_SPECIES } from './seedSpecies';
import { autoMap, normalizeSpecies, speciesToCsv } from './speciesIO';
import { analyzeTerrain } from './terrain';
import type { InterventionZone, SpeciesRecord, ZonePalette, ZoneProfile } from './types';

const N = 96;
const bounds = boundsFromCenter(23.03, 72.58, 150);
const frame = new LocalFrame(bounds);
const flat = (h: number) => analyzeTerrain(new Float32Array(N * N).fill(h), N, bounds);

const neem = SEED_SPECIES.find((s) => s.id === 'azadirachta-indica')!;
const zone = (over: Partial<InterventionZone> = {}, w = 60, h = 40): InterventionZone => ({
  id: 'z1', name: 'Z', kind: 'planting', intent: ['shade'], soilType: 'black_regur', drainageClass: 'moderately_drained', phOverride: null, compaction: 'moderate',
  createdAt: '', color: '#000', polygon: [frame.toLonLat([-w / 2, -h / 2]), frame.toLonLat([w / 2, -h / 2]), frame.toLonLat([w / 2, h / 2]), frame.toLonLat([-w / 2, h / 2])],
  ...over,
});
const profileOf = (z: InterventionZone, zones: InterventionZone[] = [z], elev = 50): ZoneProfile => {
  const { grids, summary } = flat(elev);
  return computeZoneProfile(z, zones, grids, frame, summary.lowPoints, summary.drainageLines);
};
const semiArid: SiteContext = { ...DEFAULT_SITE_CONTEXT, biogeoZones: ['semi_arid'] };

test('biogeographic lookup for known cities', () => {
  assert.deepEqual(lookupBiogeo(23.0225, 72.5714), ['semi_arid']);
  assert.deepEqual(lookupBiogeo(34.15, 77.58), ['trans_himalaya']);
  assert.ok(lookupBiogeo(9.93, 76.27).includes('western_ghats') && lookupBiogeo(9.93, 76.27).includes('coasts'));
  assert.deepEqual(lookupBiogeo(26.14, 91.74), ['north_east']);
  assert.deepEqual(lookupBiogeo(12.97, 77.59), ['deccan']);
  assert.deepEqual(lookupBiogeo(11.62, 92.73), ['islands']);
  assert.deepEqual(lookupBiogeo(51.5, -0.1), []);
});

test('altitude filter: ±300 m hard, relaxed to 600 m, never beyond', () => {
  const deodar: SpeciesRecord = { ...neem, id: 'cedrus-deodara', scientificName: 'Cedrus deodara', altitudeRangeM: [1200, 3000], soilTypes: ['black_regur'] };
  const z = zone();
  const p = profileOf(z);
  assert.ok(checkSpecies(deodar, z, p, null).includes('altitude'), 'plains site rejects a Himalayan conifer');
  const near = { ...deodar, id: 'near', altitudeRangeM: [500, 2000] as [number, number] }; // 450 m above the site: fails ±300, passes ±600
  const pool = [deodar, near, ...SEED_SPECIES.filter((s) => s.layer === 'canopy').slice(0, 2)];
  const f = hardFilter(pool, z, p, null);
  assert.ok(!f.candidates.some((s) => s.id === 'cedrus-deodara'), 'never relaxed past 600 m');
  if (f.relaxed.includes('altitude')) assert.ok(f.candidates.some((s) => s.id === 'near'));
  assert.equal(f.rejectedCounts.altitude, f.relaxed.includes('altitude') ? 1 : 2);
});

test('hazard, thorny and setback hard filters', () => {
  const z = zone({ playArea: true, hardEdges: true }, 60, 12);
  const p = profileOf(z);
  const lethal = { ...neem, id: 'cerbera', hazardClass: 'ingestion_lethal' as const };
  assert.ok(checkSpecies(lethal, z, p, null).includes('hazard'));
  assert.ok(!checkSpecies(lethal, z, p, null, { ...DEFAULT_SITE_CONTEXT, restorationOnly: true }).includes('hazard'), 'allowed on no-access restoration sites');
  assert.ok(checkSpecies({ ...neem, thorny: true }, z, p, null).includes('thorny'));
  assert.ok(checkSpecies({ ...neem, minSetbackM: 8 }, z, p, null).includes('setback'), '8 m setback in a ~12 m wide built-edge zone');
  assert.ok(!checkSpecies({ ...neem, minSetbackM: 8 }, { ...z, hardEdges: false }, p, null).includes('setback'));
});

test('site-native ranking and the 60% site-native / 85% national rule', () => {
  const z = zone({}, 120, 80);
  const p = profileOf(z);
  const local = { ...neem, id: 'local', nativityStatus: 'indigenous' as const, nativeZones: ['semi_arid' as const] };
  const distant = { ...neem, id: 'distant', nativityStatus: 'indigenous' as const, nativeZones: ['western_ghats' as const] };
  assert.equal(scoreSpecies(local, z, p, semiArid).score - scoreSpecies(distant, z, p, semiArid).score, 8, '+15 vs +7');
  assert.match(scoreSpecies(local, z, p, semiArid).reasons.join(' '), /native to the Semi-arid biogeographic zone/);
  const lib = SEED_SPECIES.map((s, i) => ({ ...s, nativeZones: s.nativityStatus === 'indigenous' || s.nativityStatus === 'keystone' ? (i % 2 ? ['semi_arid' as const] : ['western_ghats' as const]) : [] }));
  const byId = new Map(lib.map((s) => [s.id, s]));
  const entries = rulePalette(z, p, hardFilter(lib, z, p, null, [], semiArid), [], byId, semiArid);
  const pct = siteNativePct(entries, byId, semiArid)!;
  assert.ok(pct >= 60, `site-native ${pct}%`);
});

test('allergen, availability and root penalties follow the spec tables', () => {
  const z = zone({ hardEdges: true });
  const p = profileOf(z);
  const base = scoreSpecies({ ...neem, availability: 'common', rootAggression: 2 }, z, p).score;
  assert.equal(base - scoreSpecies({ ...neem, availability: 'common', rootAggression: 2, allergenic: 3 }, z, p).score, 30);
  assert.equal(base - scoreSpecies({ ...neem, availability: 'common', rootAggression: 2, allergenic: 3 }, z, p, { ...DEFAULT_SITE_CONTEXT, sensitiveOccupancy: false }).score, 10);
  assert.equal(base - scoreSpecies({ ...neem, availability: 'seed_only', rootAggression: 2 }, z, p).score, 22);
  assert.equal(scoreSpecies({ ...neem, availability: 'rare', rootAggression: 2 }, z, p, { ...DEFAULT_SITE_CONTEXT, conservationIntent: true }).score - base, 10);
  assert.equal(base - scoreSpecies({ ...neem, availability: 'common', rootAggression: 5 }, z, p).score, 18);
});

test('placement keeps trunks clear of keep-outs by the species setback', () => {
  const z = zone({ intent: ['shade'] }, 100, 60);
  const keepout: InterventionZone = { ...zone({}, 20, 20), id: 'k1', kind: 'keepout' };
  const zones = [z, keepout];
  const { grids } = flat(50);
  const p = profileOf(z, zones);
  const tree = { ...neem, minSetbackM: 8 };
  const byId = new Map([[tree.id, tree]]);
  const palette: ZonePalette = {
    zoneId: z.id, generatedAt: 'x', engine: 'rules', bestEffort: false, relaxed: [], candidateCount: 1, indigenousPct: 100, excludedSpeciesIds: [], designNote: '', profile: p,
    entries: [{ speciesId: tree.id, layer: 'canopy', rationale: '', score: 70, locked: false, share: 1 }],
  };
  const { placements } = generatePlacements(z, zones, palette, byId, grids, frame);
  assert.ok(placements.length > 0);
  for (const pl of placements) {
    const [x, y] = frame.toLocal(pl.position);
    const d = Math.max(Math.abs(x) - 10, Math.abs(y) - 10);
    assert.ok(d >= 8 - 0.01, `trunk ${d.toFixed(2)} m from the keep-out`);
  }
});

test('Group B inference from notes and the spec’s named species', () => {
  const cerbera = { ...neem, scientificName: 'Cerbera odollam', toxicityFlag: true, notes: 'SEVERELY TOXIC — the kernel is among the most common agents of fatal poisoning in Kerala.' };
  assert.equal(inferHazard(cerbera), 'ingestion_lethal');
  assert.equal(inferHazard({ ...neem, toxicityFlag: true, notes: 'CAUSTIC — the black sap causes severe blistering dermatitis.' }), 'caustic');
  assert.equal(inferHazard({ ...neem, toxicityFlag: true, notes: 'Milky latex is caustic and irritates skin and eyes.' }), 'contact_irritant');
  const rhizophora = inferGroupB({ ...neem, scientificName: 'Rhizophora mucronata', notes: '' });
  assert.equal(rhizophora.propagation, 'propagule_direct');
  assert.ok(rhizophora.inferred?.includes('propagation'));
  const sandal = inferGroupB({ ...neem, scientificName: 'Santalum album' });
  assert.equal(sandal.requiresHost, true);
  const supplied = inferGroupB({ ...neem, scientificName: 'Santalum album', requiresHost: false });
  assert.equal(supplied.requiresHost, false, 'supplied values are never overwritten');
});

test('Group A columns import from the master-sheet headers', () => {
  const headers = ['Scientific name', 'Common name', 'Native zones', 'Min altitude (m)', 'Max altitude (m)', 'Root aggression', 'Min setback (m)', 'Allergenic', 'Thorny', 'Availability', 'Other local names'];
  const map = autoMap(headers);
  for (const h of headers.slice(2)) assert.ok(Object.values(map).includes(h), `${h} mapped`);
  const raw: Record<string, unknown> = {};
  const row = ['Holoptelea integrifolia', 'Indian Elm', 'semi_arid; deccan', '0', '1200', '3', '4', '3', 'no', 'common', 'ta:Aya; ml:Aval'];
  for (const [k, col] of Object.entries(map)) raw[k] = row[headers.indexOf(col)];
  const { record } = normalizeSpecies(raw);
  assert.deepEqual(record!.nativeZones, ['semi_arid', 'deccan']);
  assert.deepEqual(record!.altitudeRangeM, [0, 1200]);
  assert.equal(record!.allergenic, 3);
  assert.equal(record!.thorny, false);
  assert.equal(record!.localNames.ta, 'Aya');
  assert.equal(setbackOf(record!), 4);
  const csv = speciesToCsv([record!]);
  assert.match(csv, /semi_arid; deccan/);
  assert.match(csv, /ta:Aya; ml:Aval/);
});

test('BOQ notes: setback, stock type, monocarpic and procurement', () => {
  const palm: SpeciesRecord = { ...neem, id: 'corypha', scientificName: 'Corypha umbraculifera', monocarpic: true, yearsToFlowering: 30, availability: 'rare', propagation: 'seedling_container', localNames: { ta: 'Kudai panai' } };
  const byId = new Map([[palm.id, palm]]);
  const rows = computeBoq([{ id: 'p', zoneId: 'z', speciesId: palm.id, position: [0, 0], layer: 'canopy', rationale: '' }], [], byId, new Map([['z', 'Z']]), {}, 'ta');
  assert.equal(rows[0].localName, 'Kudai panai');
  assert.ok(rows[0].notes.some((n) => /replacement provision/.test(n)));
  assert.ok(rows[0].notes.some((n) => /clear of buildings/.test(n)));
  assert.deepEqual(procurementWarnings(rows, byId), ['Corypha umbraculifera (rare)']);
});
