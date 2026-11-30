// Imports a species CSV into the running Bhoomi server exactly as the Import
// dialog does (auto-mapped headers, normalised rows, Merge mode).
//   npx tsx scripts/importSpecies.ts <file.csv> [--replace] [--api http://localhost:8787]
import fs from 'node:fs';
import Papa from 'papaparse';
import { autoMap, normalizeSpecies } from '../shared/speciesIO';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const api = args.includes('--api') ? args[args.indexOf('--api') + 1] : 'http://localhost:8787';
if (!file) throw new Error('usage: tsx scripts/importSpecies.ts <file.csv> [--replace]');
const text = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
const { data, meta } = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: true });
const map = autoMap(meta.fields ?? []);
const unmapped = (meta.fields ?? []).filter((h) => !Object.values(map).includes(h));
const records = [];
const warnings = new Map<string, number>();
for (const row of data) {
  const raw: Record<string, unknown> = {};
  for (const [key, col] of Object.entries(map)) raw[key] = row[col];
  const { record, warnings: w } = normalizeSpecies(raw);
  for (const x of w) warnings.set(x.replace(/".*"/, '"…"'), (warnings.get(x.replace(/".*"/, '"…"')) ?? 0) + 1);
  if (record) records.push(record);
}
console.log(`${records.length} rows parsed · ${Object.keys(map).length} columns mapped${unmapped.length ? ` · unmapped: ${unmapped.join(', ')}` : ''}`);
for (const [w, n] of warnings) console.log(`  warning ×${n}: ${w}`);
const res = await fetch(`${api}/api/species/import`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ records, mode: args.includes('--replace') ? 'replace' : 'upsert' }) });
console.log(res.status, await res.text());
