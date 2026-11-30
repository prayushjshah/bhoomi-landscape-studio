import { AnimatePresence, motion } from 'motion/react';
import { FileUp, MapPin } from 'lucide-react';
import { useEffect } from 'react';
import { useStudio } from '../../store/studio';
import { Spinner } from '../ui/primitives';
import { Viewport } from '../viewport/Viewport';
import { BottomBar } from './BottomBar';
import { COMMANDS } from './commands';
import { ExportModal } from './ExportModal';
import { IconRail } from './IconRail';
import { ImportDialog } from './ImportDialog';
import { Inspector } from './Inspector';
import { LayersFlyout } from './LayersFlyout';
import { SettingsModal } from './SettingsModal';
import { SiteInputModal } from './SiteInputModal';
import { SpeciesDrawer } from './SpeciesDrawer';
import { SunPanel } from './SunPanel';
import { TopBar } from './TopBar';

export function Studio() {
  const project = useStudio((s) => s.project);
  const panel = useStudio((s) => s.panel);
  const hasSite = !!project?.siteData;
  const analysing = useStudio((s) => hasSite && !s.grids);
  const readOnly = useStudio((s) => s.readOnly);
  useShortcuts();

  return (
    <div className="flex h-full flex-col overflow-hidden bg-paper">
      <TopBar />
      <div className="relative flex min-h-0 flex-1 max-md:flex-col">
        {!readOnly && <IconRail />}
        <main className="relative min-h-0 min-w-0 flex-1 overflow-hidden" aria-label="Viewport">
          <Viewport />
          {!hasSite && !readOnly && <EmptyState />}
          {analysing && (
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="glass flex items-center gap-2.5 rounded-full px-4 py-2 text-[12.5px] text-ink-2 shadow-[var(--shadow-float)] ring-1 ring-line">
                <Spinner /> Building terrain model…
              </div>
            </div>
          )}
          <AnimatePresence>{panel === 'layers' && hasSite && <LayersFlyout key="layers" />}</AnimatePresence>
          <Inspector />
          <AnimatePresence>{panel === 'species' && <SpeciesDrawer key="species" />}</AnimatePresence>
          <SunPanel />
          {hasSite && <CompassBadge />}
        </main>
      </div>
      <BottomBar />
      <SiteInputModal />
      <ExportModal />
      <SettingsModal />
      <ImportDialog />
    </div>
  );
}

function EmptyState() {
  const openModal = useStudio((s) => s.openModal);
  return (
    <div className="absolute inset-0 flex items-center justify-center p-6">
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="max-w-md text-center">
        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-[18px] bg-white shadow-[var(--shadow-float)] ring-1 ring-line">
          <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden>
            <path d="M3 24c5-2 8-7 13-7s8 4 13 3" fill="none" stroke="#2e6b4e" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M3 28.5c5-1.5 8-4.5 13-4.5s8 3 13 2.5" fill="none" stroke="#9cc5ad" strokeWidth="2" strokeLinecap="round" />
            <circle cx="21" cy="9" r="3.4" fill="#2e6b4e" />
            <path d="M21 12.5v4.5" stroke="#2e6b4e" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </div>
        <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Start with the land</h1>
        <p className="mt-2 text-[13.5px] leading-relaxed text-ink-2">Drop a pin for an instant terrain read — slope, drainage, sun and climate in seconds — or bring a surveyed DEM.</p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          <button onClick={() => openModal('site')} className="inline-flex h-10 items-center gap-2 rounded-[12px] bg-accent px-5 text-[13.5px] font-medium text-white shadow-[0_1px_2px_rgba(0,0,0,0.15)] hover:bg-accent-strong">
            <MapPin size={16} /> Enter coordinates
          </button>
          <button onClick={() => openModal('site')} className="inline-flex h-10 items-center gap-2 rounded-[12px] bg-white px-5 text-[13.5px] font-medium text-ink ring-1 ring-line-strong hover:bg-paper">
            <FileUp size={16} /> Upload DEM
          </button>
        </div>
        <p className="mt-5 text-[11.5px] text-ink-3">
          Tip: press <kbd className="rounded bg-black/[0.06] px-1 font-mono">/</kbd> anywhere to type a command.
        </p>
      </motion.div>
    </div>
  );
}

function CompassBadge() {
  const viewMode = useStudio((s) => s.viewMode);
  if (viewMode !== 'plan') return null;
  return (
    <div className="pointer-events-none absolute top-3 left-3 z-10 flex h-10 w-10 flex-col items-center justify-center rounded-full bg-white/80 text-[9px] font-bold text-ink shadow-[var(--shadow-float)] ring-1 ring-line max-md:hidden" aria-label="North is up">
      <svg width="12" height="16" viewBox="0 0 12 16" aria-hidden>
        <path d="M6 0l5 14-5-3-5 3z" fill="#1c1f1c" />
        <path d="M6 0v11l5 3z" fill="#8a908a" />
      </svg>
      N
    </div>
  );
}

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable]')) return;
      const s = useStudio.getState();
      if (s.modal) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        s.redo();
        return;
      }
      if (mod) return;
      if (e.key === 'Escape') {
        if (s.draft.length) s.set('draft', []);
        else if (s.tool !== 'select') s.setTool('select');
        else if (s.panel) s.set('panel', null);
        else s.select(null);
        s.set('prompt', null);
        return;
      }
      if (e.key === 'Enter') {
        if (s.tool === 'zone' && s.draft.length >= 3 && (s.zoneVariant === 'polygon' || s.zoneVariant === 'keepout')) {
          const zone = s.addZone(s.draft, s.zoneVariant === 'keepout' ? 'keepout' : 'planting');
          s.set('draft', []);
          s.setTool('select');
          if (zone) s.set('prompt', { text: `${zone.name} created — set its intent in the toolbar above it` });
        } else if (s.tool === 'measure' && s.measure.length >= 2) s.set('measureDone', true);
        return;
      }
      if (e.key === 'Backspace' && s.tool === 'zone' && s.draft.length) {
        e.preventDefault();
        s.set('draft', s.draft.slice(0, -1));
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && s.selection && !s.readOnly) {
        if (s.selection.kind === 'zone') s.deleteZone(s.selection.id);
        else if (s.selection.kind === 'plant') s.removePlant(s.selection.id);
        return;
      }
      const key = e.key.toUpperCase();
      const cmd = COMMANDS.find((c) => c.shortcut === key);
      if (!cmd) return;
      if (s.readOnly && !['1', '2', '3', 'L', 'F', 'R', 'B'].includes(key)) return;
      if (!s.project?.siteData && !['P', 'B'].includes(key)) return;
      e.preventDefault();
      cmd.run([]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
