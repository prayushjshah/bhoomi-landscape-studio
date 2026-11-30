import { INTENTS, SOIL_LABELS, SOIL_TYPES } from '../../../shared/types';
import type { Intent, SoilType } from '../../../shared/types';
import { MONTHS_SHORT } from '../../lib/format';
import type { BaseLayer } from '../../store/studio';
import { useStudio } from '../../store/studio';

export interface Command {
  id: string;
  title: string;
  keywords: string;
  args?: string;
  shortcut?: string;
  group: 'Tools' | 'View' | 'Design' | 'Project';
  run(args: string[]): void | string;
}

const st = () => useStudio.getState();
const selectedZone = () => {
  const s = st();
  return s.selection?.kind === 'zone' ? s.project?.zones.find((z) => z.id === (s.selection as { id: string }).id) : undefined;
};
const needZone = (fn: (id: string) => void) => () => {
  const z = selectedZone();
  if (!z) return 'Select a zone first (click inside one).';
  fn(z.id);
};

function matchSoil(q: string): SoilType | undefined {
  const s = q.toLowerCase();
  return SOIL_TYPES.find((k) => k.startsWith(s) || SOIL_LABELS[k].toLowerCase().includes(s) || (s === 'black' && k === 'black_regur') || (s === 'fill' && k === 'made_up_fill'));
}

function matchIntent(q: string): Intent | undefined {
  const s = q.toLowerCase().replace(/\s+/g, '_');
  return INTENTS.find((i) => i.startsWith(s) || i.includes(s)) ?? (s.startsWith('screen') || s.startsWith('priv') ? 'privacy_screen' : s.startsWith('lawn') ? 'open_lawn' : s.startsWith('swale') || s.startsWith('wet') ? 'bioswale' : s.startsWith('eros') ? 'erosion_control' : undefined);
}

const LAYERS: BaseLayer[] = ['shaded', 'elevation', 'slope', 'aspect', 'wetness', 'sun', 'erosion', 'imagery'];

export const COMMANDS: Command[] = [
  { id: 'select', title: 'Select / navigate', keywords: 'select navigate arrow pointer', shortcut: 'V', group: 'Tools', run: () => st().setTool('select') },
  { id: 'site', title: 'Site input — upload DEM or drop a pin', keywords: 'site upload dem coordinates pin location address', shortcut: 'P', group: 'Tools', run: () => st().setTool('site') },
  {
    id: 'zone', title: 'Draw intervention zone', keywords: 'zone draw polygon area boundary rectangle freehand', args: '[polygon|rect|freehand]', shortcut: 'Z', group: 'Tools',
    run: ([v]) => {
      const variant = v?.startsWith('r') ? 'rectangle' : v?.startsWith('f') ? 'freehand' : 'polygon';
      st().setTool('zone', variant);
      st().set('prompt', { text: variant === 'polygon' ? 'Click to place first point…' : 'Drag across the terrain to draw the zone…' });
    },
  },
  { id: 'keepout', title: 'Draw keep-out area (structures, pools, hardscape)', keywords: 'keepout keep-out exclude building structure pool hardscape', group: 'Tools', run: () => (st().setTool('zone', 'keepout'), st().set('prompt', { text: 'Click to outline the keep-out area…' })) },
  {
    id: 'soil', title: 'Set soil type', keywords: 'soil brush black alluvial laterite clay sandy loam', args: '<type>', shortcut: 'S', group: 'Design',
    run: ([q]) => {
      const soil = q ? matchSoil(q) : undefined;
      const z = selectedZone();
      if (soil && z) {
        st().updateZone(z.id, { soilType: soil });
        return `${z.name} → ${SOIL_LABELS[soil]}`;
      }
      st().setTool('soil', soil);
      return soil ? `Soil brush: ${SOIL_LABELS[soil]} — click a zone` : 'Soil brush active — click a zone';
    },
  },
  {
    id: 'intent', title: 'Toggle design intent on selected zone', keywords: 'intent avenue screen shade ornamental edible erosion bioswale lawn', args: '<intent>', group: 'Design',
    run: ([q]) => {
      const i = q ? matchIntent(q) : undefined;
      if (!i) return 'Intents: avenue, privacy screen, shade, ornamental, edible, erosion control, bioswale, open lawn';
      return needZone((id) => st().toggleIntent(id, i))();
    },
  },
  { id: 'palette', title: 'Generate AI palette + planting for selected zone', keywords: 'palette generate ai species gemini recommend plan planting', group: 'Design', run: needZone((id) => void st().generatePalette(id)) },
  { id: 'place', title: 'Re-place plants in selected zone', keywords: 'place auto placement plants layout regenerate', group: 'Design', run: needZone((id) => st().placeZone(id)) },
  {
    id: 'plant', title: 'Plant tool', keywords: 'plant tree manual swap remove', args: '[auto|manual|swap|remove]', shortcut: 'T', group: 'Tools',
    run: ([v]) => st().setTool('plant', v?.startsWith('m') ? 'manual' : v?.startsWith('s') ? 'swap' : v?.startsWith('r') ? 'remove' : 'auto'),
  },
  {
    id: 'species', title: 'Search species library', keywords: 'species library plants neem peepal search find', args: '[name]', shortcut: 'B', group: 'Design',
    run: (args) => {
      st().set('speciesQuery', args.join(' '));
      st().set('panel', 'species');
    },
  },
  { id: 'import', title: 'Import species dataset (CSV / JSON)', keywords: 'import csv json dataset species upload', group: 'Project', run: () => st().openModal('import') },
  { id: 'plan', title: 'Plan view (top-down)', keywords: 'plan top 2d orthographic', shortcut: '1', group: 'View', run: () => st().setView('plan') },
  { id: '3d', title: '3D perspective view', keywords: '3d perspective orbit massing', shortcut: '2', group: 'View', run: () => st().setView('3d') },
  {
    id: 'sun', title: 'Sun & shadow study', keywords: 'sun shadow study solar path', args: '[mon day] [hh:mm]', shortcut: '3', group: 'View',
    run: (args) => {
      st().setView('sun');
      const text = args.join(' ').toLowerCase();
      const mi = MONTHS_SHORT.findIndex((m) => text.includes(m.toLowerCase()));
      const day = text.match(/\b(\d{1,2})\b(?!:)/);
      const time = text.match(/(\d{1,2}):(\d{2})/) ?? text.match(/\b(\d{1,2})\s*(am|pm)\b/);
      if (mi >= 0) {
        const y = new Date().getFullYear();
        st().set('sunDate', `${y}-${String(mi + 1).padStart(2, '0')}-${String(Math.min(28, Number(day?.[1] ?? 21))).padStart(2, '0')}`);
      }
      if (time) {
        let h = Number(time[1]);
        if (time[2] === 'pm' && h < 12) h += 12;
        const m = time[2] && /^\d+$/.test(time[2]) ? Number(time[2]) : 0;
        st().set('sunMinutes', h * 60 + m);
      }
    },
  },
  {
    id: 'month', title: 'Seasonal view — set month', keywords: 'month season flowering fruiting seasonal', args: '<month>', group: 'View',
    run: ([q]) => {
      const mi = MONTHS_SHORT.findIndex((m) => q && m.toLowerCase().startsWith(q.toLowerCase().slice(0, 3)));
      if (mi < 0) return 'Try: month apr';
      st().set('month', mi + 1);
    },
  },
  { id: 'layers', title: 'Terrain layers panel', keywords: 'layers overlays toggle', shortcut: 'L', group: 'View', run: () => st().togglePanel('layers') },
  {
    id: 'layer', title: 'Show analysis layer', keywords: 'layer slope aspect elevation wetness drainage sun erosion imagery satellite', args: '<slope|aspect|…>', group: 'View',
    run: ([q]) => {
      if (!q) return `Layers: ${LAYERS.join(', ')}`;
      const l = LAYERS.find((x) => x.startsWith(q.toLowerCase())) ?? (q.startsWith('sat') ? 'imagery' : q.startsWith('wet') || q.startsWith('drain') ? 'wetness' : undefined);
      if (!l) return `Unknown layer. Try: ${LAYERS.join(', ')}`;
      st().set('baseLayer', l);
    },
  },
  { id: 'contours', title: 'Toggle contours', keywords: 'contours contour lines', group: 'View', run: () => st().set('overlays', { ...st().overlays, contours: !st().overlays.contours }) },
  { id: 'drainage', title: 'Toggle drainage lines', keywords: 'drainage flow water lines hydrology', group: 'View', run: () => st().set('overlays', { ...st().overlays, drainage: !st().overlays.drainage }) },
  { id: 'fit', title: 'Zoom to site', keywords: 'fit zoom extents site frame home', shortcut: 'F', group: 'View', run: () => st().set('cameraRequest', { kind: 'fit', at: Date.now() }) },
  {
    id: 'exaggeration', title: 'Vertical exaggeration', keywords: 'exaggeration vertical scale relief', args: '<1–5>', group: 'View',
    run: ([q]) => {
      const v = Number(q);
      if (!(v >= 1 && v <= 10)) return 'Give a value between 1 and 10';
      st().set('exaggeration', v);
    },
  },
  { id: 'measure', title: 'Measure distance', keywords: 'measure distance ruler length', shortcut: 'M', group: 'Tools', run: () => st().setTool('measure') },
  { id: 'report', title: 'Site report — terrain, climate & BOQ', keywords: 'report terrain summary climate boq quantities schedule stats', shortcut: 'R', group: 'Project', run: () => st().select({ kind: 'site' }) },
  {
    id: 'export', title: 'Export', keywords: 'export pdf boq csv png snapshot glb share download', args: '[pdf|boq|image|share]', shortcut: 'E', group: 'Project',
    run: ([q]) => st().openModal('export', q?.startsWith('b') || q?.startsWith('c') ? 'boq' : q?.startsWith('p') && q !== 'pdf' ? 'image' : q?.startsWith('i') || q?.startsWith('g') || q === 'png' ? 'image' : q?.startsWith('s') ? 'share' : 'pdf'),
  },
  { id: 'settings', title: 'Settings', keywords: 'settings preferences units api key', group: 'Project', run: () => st().openModal('settings') },
  { id: 'undo', title: 'Undo', keywords: 'undo back', shortcut: 'Ctrl+Z', group: 'Project', run: () => st().undo() },
  { id: 'redo', title: 'Redo', keywords: 'redo forward', shortcut: 'Ctrl+Y', group: 'Project', run: () => st().redo() },
  {
    id: 'delete', title: 'Delete selection', keywords: 'delete remove erase', shortcut: 'Del', group: 'Design',
    run: () => {
      const s = st();
      if (s.selection?.kind === 'zone') s.deleteZone(s.selection.id);
      else if (s.selection?.kind === 'plant') s.removePlant(s.selection.id);
      else return 'Nothing selected';
    },
  },
  {
    id: 'rename', title: 'Rename selected zone or project', keywords: 'rename name title', args: '<name>', group: 'Project',
    run: (args) => {
      const name = args.join(' ').trim();
      if (!name) return 'Type a name after rename';
      const z = selectedZone();
      if (z) st().updateZone(z.id, { name });
      else st().patchProject({ name });
    },
  },
  { id: 'workspace', title: 'Back to workspace', keywords: 'workspace home dashboard projects close', group: 'Project', run: () => (window.location.hash = '') },
];

export function fuzzyScore(text: string, query: string): number {
  const t = text.toLowerCase();
  const q = query.toLowerCase();
  if (!q) return 1;
  if (t.startsWith(q)) return 100 - t.length * 0.01;
  const wordStart = t.split(/[\s/—-]+/).some((w) => w.startsWith(q));
  if (wordStart) return 70;
  if (t.includes(q)) return 50;
  let ti = 0, score = 0;
  for (const ch of q) {
    const idx = t.indexOf(ch, ti);
    if (idx < 0) return 0;
    score += idx === ti ? 3 : 1;
    ti = idx + 1;
  }
  return score > q.length * 1.6 ? 10 + score : 0;
}

export function searchCommands(input: string): { cmd: Command; args: string[]; score: number }[] {
  const [head = '', ...args] = input.trim().split(/\s+/);
  if (!head) return COMMANDS.slice(0, 9).map((cmd) => ({ cmd, args: [], score: 1 }));
  return COMMANDS.map((cmd) => {
    const idScore = fuzzyScore(cmd.id, head) * 1.3;
    const kw = Math.max(...cmd.keywords.split(' ').map((k) => fuzzyScore(k, head))) * 0.8;
    const title = fuzzyScore(cmd.title, input.trim()) * 0.6;
    return { cmd, args, score: Math.max(idScore, kw, title) };
  })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);
}
