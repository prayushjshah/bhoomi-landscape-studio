// Regenerates docs/species-template.csv (the sample species) and the blank template from the current import columns.
import fs from 'node:fs';
import { SEED_SPECIES } from '../shared/seedSpecies';
import { IMPORT_FIELDS, speciesToCsv } from '../shared/speciesIO';

const bom = String.fromCharCode(0xfeff);
fs.writeFileSync('docs/species-template.csv', bom + speciesToCsv(SEED_SPECIES) + '\r\n');
const esc = (s: string) => (/[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
fs.writeFileSync('docs/species-template-blank.csv', bom + IMPORT_FIELDS.map((f) => esc(f.label)).join(',') + '\r\n');
console.log(`${IMPORT_FIELDS.length} columns`);
