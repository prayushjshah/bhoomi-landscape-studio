// Parametric tree blocks (tools/tree_blocks): builds the viewport library from
// the live species library with the Python generator, keeps it in step with
// library edits, and makes per-project CAD (DXF) block sets on request.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { speciesToCsv } from '../shared/speciesIO';
import type { BlockStatus } from '../shared/types';
import { BLOCKS_DIR, HOSTED, seedFile, species } from './store';

const GENERATOR = path.resolve(process.cwd(), 'tools/tree_blocks/bhoomi_tree_blocks.py');
export const WEB_DIR = path.join(BLOCKS_DIR, 'web');
export const CAD_DIR = path.join(BLOCKS_DIR, 'cad');
const LIBRARY_CSV = path.join(BLOCKS_DIR, 'library.csv');

let python: string[] | null | undefined;
let building = false;
let lastError: string | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

/** The Python 3 interpreter to run the generator with: BHOOMI_PYTHON, then python, py -3, python3. */
function findPython(): string[] | null {
  if (HOSTED) return null; // serverless functions have no Python; the library is prebuilt at deploy time
  if (python !== undefined) return python;
  const candidates = [process.env.BHOOMI_PYTHON ? [process.env.BHOOMI_PYTHON] : null, ['python'], ['py', '-3'], ['python3']].filter(Boolean) as string[][];
  python = null;
  for (const c of candidates) {
    const r = spawnSync(c[0], [...c.slice(1), '-c', 'import sys; assert sys.version_info >= (3, 8)'], { timeout: 8000 });
    if (r.status === 0) {
      python = c;
      break;
    }
  }
  return python;
}

async function libraryCsv(): Promise<{ csv: string; hash: string }> {
  const csv = speciesToCsv(await species.all());
  return { csv, hash: crypto.createHash('sha1').update(csv).digest('hex').slice(0, 16) };
}

function readIndex(): { generatedAt: string; libraryHash: string; count: number } | null {
  try {
    // hosted: the deploy step copies the index's header next to the function
    const f = HOSTED ? seedFile('blocks-meta.json') : path.join(WEB_DIR, 'index.json');
    return f ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
  } catch {
    return null;
  }
}

export async function blockStatus(): Promise<BlockStatus> {
  const idx = readIndex();
  const py = findPython();
  return {
    available: !!idx,
    count: idx?.count ?? 0,
    generatedAt: idx?.generatedAt ?? null,
    stale: !idx || idx.libraryHash !== (await libraryCsv()).hash,
    building,
    error: lastError,
    python: py ? py.join(' ') : null,
  };
}

function run(args: string[]): Promise<{ code: number; out: string }> {
  const py = findPython();
  if (!py) return Promise.reject(new Error('Python 3.8+ was not found. Install it, or set BHOOMI_PYTHON to its path.'));
  if (!fs.existsSync(GENERATOR)) return Promise.reject(new Error(`Generator not found at ${GENERATOR}`));
  return new Promise((resolve, reject) => {
    const child = spawn(py[0], [...py.slice(1), GENERATOR, ...args], { cwd: path.dirname(GENERATOR), env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, out }));
  });
}

/** Rebuilds the viewport library (low-poly GLB + plan symbols) from the current species library. */
export async function rebuildBlocks(): Promise<BlockStatus> {
  if (building) return blockStatus();
  building = true;
  lastError = null;
  try {
    fs.mkdirSync(BLOCKS_DIR, { recursive: true });
    if (HOSTED) throw new Error('Tree blocks are built at deploy time on the hosted app; run a rebuild locally and redeploy.');
    const { csv, hash } = await libraryCsv();
    fs.writeFileSync(LIBRARY_CSV, csv);
    const t0 = Date.now();
    const jobs = String(Math.max(1, Math.min(8, (await import('node:os')).cpus().length - 1)));
    const r = await run(['--csv', LIBRARY_CSV, '--out', BLOCKS_DIR, '--formats', 'web', '--lod', 'low', '--no-validate', '--jobs', jobs, '--library-hash', hash]);
    const idx = readIndex();
    if (!idx || idx.libraryHash !== hash) throw new Error(r.out.trim().split('\n').slice(-6).join('\n') || `generator exited with code ${r.code}`);
    console.log(`Tree blocks: ${idx.count} species built in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  } catch (e) {
    lastError = (e as Error).message;
    console.error(`Tree blocks: ${lastError}`);
  } finally {
    building = false;
  }
  return blockStatus();
}

/** Rebuild shortly after the library changes (imports and edits often come in bursts). */
export function scheduleRebuild(delayMs = 3000) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    if (findPython()) void rebuildBlocks();
  }, delayMs);
}

export async function initBlocks() {
  species.onChange(() => scheduleRebuild());
  const st = await blockStatus();
  if (st.stale && st.python) scheduleRebuild(1500);
  else if (!st.python) console.log('Tree blocks: Python 3 not found — the viewport uses simple massing.');
}

/** DXF plan + elevation block libraries (and SVG sheets) for the given species. */
export async function cadBlocks(ids: string[]): Promise<{ files: { name: string; url: string }[] }> {
  if (HOSTED) throw new Error('DXF block export needs the local Bhoomi server (it runs the Python generator).');
  const all = new Set((await species.all()).map((s) => s.id));
  const list = [...new Set(ids)].filter((id) => all.has(id) && !id.includes(','));
  if (!list.length) throw new Error('No known species to export.');
  const { csv, hash } = await libraryCsv();
  const key = crypto.createHash('sha1').update(`${hash}|${list.sort().join(',')}`).digest('hex').slice(0, 16);
  const out = path.join(CAD_DIR, key);
  if (!fs.existsSync(path.join(out, 'dxf', 'bhoomi_tree_blocks_plan.dxf'))) {
    fs.mkdirSync(out, { recursive: true });
    const csvPath = path.join(out, 'library.csv');
    fs.writeFileSync(csvPath, csv);
    const r = await run(['--csv', csvPath, '--out', out, '--formats', 'dxf,svg,json', '--only', list.join(','), '--jobs', '1', '--no-validate']);
    if (!fs.existsSync(path.join(out, 'dxf', 'bhoomi_tree_blocks_plan.dxf'))) throw new Error(r.out.trim().split('\n').slice(-4).join('\n') || 'CAD export failed');
  }
  const url = (rel: string) => `/api/blocks/cad-files/${key}/${rel}`;
  return {
    files: [
      { name: 'bhoomi_tree_blocks_plan.dxf', url: url('dxf/bhoomi_tree_blocks_plan.dxf') },
      { name: 'bhoomi_tree_blocks_elevation.dxf', url: url('dxf/bhoomi_tree_blocks_elevation.dxf') },
    ],
  };
}
