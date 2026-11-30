// Packs the data for the hosted app: the built studio gets the tree-block
// library (dist/blocks), and the function gets the full species library, zone
// overrides, all projects and the block index header (netlify/seed).
// Works from a fresh clone too (e.g. a Netlify build connected to the Git repo):
// data/ is filled from seed-data/, and the tree blocks are generated with Python.
import fs from 'node:fs';
import path from 'node:path';
import { rebuildBlocks } from '../server/blocks';
import { projects as projectStore, species as speciesStore, zoneOverrides } from '../server/store';

const root = process.cwd();
const seed = path.join(root, 'netlify', 'seed');
const web = path.join(root, 'data', 'blocks', 'web');
if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) throw new Error('Run `npm run build` first.');

const species = await speciesStore.all();
const list = await projectStore.list();
const projects = (await Promise.all(list.map((p) => projectStore.get(p.id)))).filter(Boolean);
const overrides = await zoneOverrides.all();

fs.rmSync(seed, { recursive: true, force: true });
fs.mkdirSync(seed, { recursive: true });
fs.writeFileSync(path.join(seed, 'species.json'), JSON.stringify(species));
fs.writeFileSync(path.join(seed, 'projects.json'), JSON.stringify(projects));
if (overrides.length) fs.writeFileSync(path.join(seed, 'species-zone-overrides.json'), JSON.stringify(overrides));

// build the tree-block library when it is missing or older than the library
const readIdx = () => (fs.existsSync(path.join(web, 'index.json')) ? JSON.parse(fs.readFileSync(path.join(web, 'index.json'), 'utf8')) : null);
const status = await rebuildBlocksIfNeeded();
async function rebuildBlocksIfNeeded() {
  const { blockStatus } = await import('../server/blocks');
  const st = await blockStatus();
  if (st.available && !st.stale) return st;
  if (!st.python) {
    console.warn('Python 3.8+ not found: cannot build tree blocks; the hosted app will use simple massing.');
    return st;
  }
  console.log('tree blocks: building from the species library…');
  return rebuildBlocks();
}
if (status.error) console.warn(`tree blocks: ${status.error}`);

const idx = readIdx();
if (idx) {
  fs.writeFileSync(path.join(seed, 'blocks-meta.json'), JSON.stringify({ generatedAt: idx.generatedAt, libraryHash: idx.libraryHash, count: idx.count }));
  fs.rmSync(path.join(root, 'dist', 'blocks'), { recursive: true, force: true });
  fs.cpSync(web, path.join(root, 'dist', 'blocks'), { recursive: true });
  console.log(`tree blocks: ${idx.count} species copied to dist/blocks`);
} else console.warn('No tree-block library — the hosted app will use simple massing.');
console.log(`seed: ${species.length} species, ${projects.length} projects`);
