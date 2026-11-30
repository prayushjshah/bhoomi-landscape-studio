import { Box, Check, Copy, FileDown, FileJson, FileText, Image as ImageIcon, Link2, PenTool, Table2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { computeBoq } from '../../../shared/placement';
import { siteRulesOf } from '../../../shared/rules';
import { api } from '../../lib/api';
import { exportBoqPdf, exportGlb, exportPlanPdf, exportSnapshot } from '../../lib/exportPdf';
import { download, slugify } from '../../lib/format';
import { useStudio } from '../../store/studio';
import { Button, Modal, Segmented, Spinner, Toggle } from '../ui/primitives';
import { downloadBoqCsv } from './SiteReport';

export function ExportModal() {
  const open = useStudio((s) => s.modal === 'export');
  const tab = useStudio((s) => s.exportTab);
  const set = useStudio((s) => s.set);
  const openModal = useStudio((s) => s.openModal);
  return (
    <Modal open={open} onClose={() => openModal(null)} title="Export" subtitle="Client-ready deliverables from the current plan." width={560}>
      <div className="mb-4">
        <Segmented
          value={tab}
          onChange={(v) => set('exportTab', v)}
          options={[
            { value: 'pdf', label: 'Plan sheet' },
            { value: 'boq', label: 'BOQ' },
            { value: 'image', label: 'Image & 3D' },
            { value: 'share', label: 'Share' },
          ]}
        />
      </div>
      {tab === 'pdf' && <PdfTab />}
      {tab === 'boq' && <BoqTab />}
      {tab === 'image' && <ImageTab />}
      {tab === 'share' && <ShareTab />}
    </Modal>
  );
}

function useRunner() {
  const [busy, setBusy] = useState<string | null>(null);
  const toast = useStudio((s) => s.toast);
  const run = async (label: string, fn: (progress: (m: string) => void) => Promise<void>, done?: string) => {
    setBusy(label);
    const end = useStudio.getState().startTask(label);
    try {
      await fn((m) => setBusy(m));
      if (done) toast(done, 'success');
    } catch (e) {
      toast(`Export failed: ${(e as Error).message}`, 'error');
    } finally {
      end();
      setBusy(null);
    }
  };
  return { busy, run };
}

function PdfTab() {
  const [schedule, setSchedule] = useState(true);
  const [analysis, setAnalysis] = useState(true);
  const { busy, run } = useRunner();
  const hasPlants = useStudio((s) => !!s.project && (s.project.plantPlacements.length > 0 || s.project.massPlantings.length > 0));
  return (
    <div>
      <div className="mb-4 flex gap-4 rounded-[14px] bg-paper p-4">
        <div className="flex h-[92px] w-[130px] shrink-0 overflow-hidden rounded-md bg-white shadow ring-1 ring-line">
          <div className="m-1.5 flex-1 rounded-sm bg-[repeating-linear-gradient(45deg,#e3efe7_0_4px,#f3f7f4_4px_8px)]" />
          <div className="w-8 space-y-1 border-l border-line p-1">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-1 rounded bg-black/10" />
            ))}
          </div>
        </div>
        <div className="text-[12.5px] leading-relaxed text-ink-2">
          <div className="mb-1 font-medium text-ink">A3 landscape drawing set</div>
          Planting plan at a standard scale with zone labels, plant codes, legend, north arrow and scale bar, plus an AI-written design narrative.
        </div>
      </div>
      <div className="mb-4 space-y-2.5">
        <label className="flex items-center justify-between text-[12.5px]">
          Planting schedule & narrative sheet
          <Toggle checked={schedule} onChange={setSchedule} />
        </label>
        <label className="flex items-center justify-between text-[12.5px]">
          Site analysis sheet (slope, drainage, sun, climate)
          <Toggle checked={analysis} onChange={setAnalysis} />
        </label>
      </div>
      {!hasPlants && <p className="mb-3 text-[12px] text-warn">No planting yet — the sheet will show zones and terrain only.</p>}
      <Button variant="primary" className="w-full" disabled={!!busy} onClick={() => run('Building PDF plan sheet…', (progress) => exportPlanPdf({ includeSchedule: schedule, includeAnalysis: analysis, onProgress: progress }), 'PDF plan sheet downloaded')}>
        {busy ? <Spinner /> : <FileDown size={15} />}
        {busy ?? 'Download PDF'}
      </Button>
    </div>
  );
}

function BoqTab() {
  const project = useStudio((s) => s.project);
  const speciesById = useStudio((s) => s.speciesById);
  const { busy, run } = useRunner();
  if (!project) return null;
  const rows = computeBoq(project.plantPlacements, project.massPlantings, speciesById, new Map(project.zones.map((z) => [z.id, z.name])), project.boqRates, siteRulesOf(project).boqLanguage);
  const python = useStudio.getState().status?.blocks?.python;
  const cad = async () => {
    const ids = [...new Set(rows.map((r) => r.speciesId))];
    const { files } = await api.cadBlocks(ids);
    for (const f of files) {
      const a = document.createElement('a');
      a.href = f.url;
      a.download = f.name;
      a.click();
      await new Promise((r) => setTimeout(r, 400));
    }
  };
  return (
    <div>
      <p className="mb-4 text-[12.5px] text-ink-2">
        {rows.length} line items · {rows.reduce((a, r) => a + r.quantity, 0).toLocaleString('en-IN')} plants. Add unit rates in the Site report → Quantities tab to include costs.
      </p>
      <div className="grid grid-cols-2 gap-2">
        <Button disabled={!rows.length} onClick={() => downloadBoqCsv()}>
          <Table2 size={14} /> CSV (Excel)
        </Button>
        <Button disabled={!rows.length || !!busy} onClick={() => run('Building BOQ PDF…', () => exportBoqPdf(), 'BOQ PDF downloaded')}>
          {busy ? <Spinner /> : <FileText size={14} />} PDF schedule
        </Button>
      </div>
      <div className="mt-3 flex items-center justify-between gap-3 rounded-[12px] p-3 ring-1 ring-line">
        <div>
          <div className="text-[12.5px] font-medium">CAD tree blocks</div>
          <div className="text-[12px] text-ink-3">DXF plan + elevation block libraries for this plan’s {new Set(rows.map((r) => r.speciesId)).size} species, 4 seasons each (layers BH_*)</div>
        </div>
        <Button disabled={!rows.length || !!busy || !python} title={python ? undefined : 'Needs Python 3.8+ on the server'} onClick={() => run('Generating CAD blocks…', cad, 'DXF block libraries downloaded')}>
          <PenTool size={14} /> DXF
        </Button>
      </div>
    </div>
  );
}

function ImageTab() {
  const { busy, run } = useRunner();
  const viewMode = useStudio((s) => s.viewMode);
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3 rounded-[12px] ring-1 ring-line p-3">
        <div>
          <div className="text-[12.5px] font-medium">Snapshot of current view</div>
          <div className="text-[12px] text-ink-3">PNG at 2× the viewport resolution ({viewMode === '3d' ? '3D' : viewMode} mode)</div>
        </div>
        <Button disabled={!!busy} onClick={() => run('Rendering snapshot…', () => exportSnapshot(2), 'Snapshot downloaded')}>
          <ImageIcon size={14} /> PNG
        </Button>
      </div>
      <div className="flex items-center justify-between gap-3 rounded-[12px] ring-1 ring-line p-3">
        <div>
          <div className="text-[12.5px] font-medium">3D massing model</div>
          <div className="text-[12px] text-ink-3">GLB with terrain and the vegetation as shown (tree blocks or massing) — opens in Rhino 8, Blender, SketchUp (via plugin)</div>
        </div>
        <Button disabled={!!busy} onClick={() => run('Exporting GLB…', () => exportGlb(), 'GLB downloaded')}>
          {busy ? <Spinner /> : <Box size={14} />} GLB
        </Button>
      </div>
    </div>
  );
}

function ShareTab() {
  const project = useStudio((s) => s.project);
  const toast = useStudio((s) => s.toast);
  const [token, setToken] = useState<string | null>(project?.shareToken ?? null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => setToken(project?.shareToken ?? null), [project?.id, project?.shareToken]);
  if (!project) return null;
  const url = token ? `${window.location.origin}${window.location.pathname}#/share/${token}` : '';
  const toggle = async (revoke: boolean) => {
    setBusy(true);
    try {
      const res = await api.share(project.id, revoke);
      setToken(res.token);
      useStudio.setState((s) => ({ project: s.project && { ...s.project, shareToken: res.token ?? undefined } }));
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const local = /localhost|127\.0\.0\.1/.test(window.location.hostname);
  return (
    <div className="space-y-4">
      <div>
        <div className="mb-1.5 text-[12.5px] font-medium">Read-only link</div>
        {token ? (
          <>
            <div className="flex gap-2">
              <input readOnly value={url} className="h-8 min-w-0 flex-1 rounded-[9px] bg-paper px-2.5 font-mono text-[11.5px] ring-1 ring-line" onFocus={(e) => e.target.select()} />
              <Button
                onClick={async () => {
                  await navigator.clipboard.writeText(url);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
              >
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <span className="text-[11.5px] text-ink-3">Viewers can orbit, inspect plants and read the report — no editing.</span>
              <Button size="sm" variant="ghost" className="text-danger" disabled={busy} onClick={() => toggle(true)}>
                Revoke
              </Button>
            </div>
            {local && <p className="mt-2 text-[11.5px] text-warn">This studio is running on your computer, so the link only opens where this server is reachable (same machine or network).</p>}
          </>
        ) : (
          <Button variant="primary" disabled={busy} onClick={() => toggle(false)}>
            <Link2 size={14} /> Create share link
          </Button>
        )}
      </div>
      <div className="border-t border-line pt-4">
        <div className="mb-1.5 text-[12.5px] font-medium">Project file</div>
        <p className="mb-2 text-[12px] text-ink-3">Full backup including terrain, zones, palettes and planting — re-import from the workspace.</p>
        <Button onClick={() => download(`${slugify(project.name)}.bhoomi.json`, JSON.stringify({ ...project, shareToken: undefined }), 'application/json')}>
          <FileJson size={14} /> Download .bhoomi.json
        </Button>
      </div>
    </div>
  );
}
