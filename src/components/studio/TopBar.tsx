import { ChevronLeft, CloudCheck, CloudOff, FileBarChart2, Loader2, Maximize2, Redo2, Settings, Share2, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { useStudio } from '../../store/studio';
import { IconButton, Segmented } from '../ui/primitives';

export function TopBar() {
  const project = useStudio((s) => s.project);
  const viewMode = useStudio((s) => s.viewMode);
  const setView = useStudio((s) => s.setView);
  const saveState = useStudio((s) => s.saveState);
  const readOnly = useStudio((s) => s.readOnly);
  const patchProject = useStudio((s) => s.patchProject);
  const openModal = useStudio((s) => s.openModal);
  const select = useStudio((s) => s.select);
  const selection = useStudio((s) => s.selection);
  const canUndo = useStudio((s) => s.past.length > 0);
  const canRedo = useStudio((s) => s.future.length > 0);
  const undo = useStudio((s) => s.undo);
  const redo = useStudio((s) => s.redo);
  const set = useStudio((s) => s.set);
  const hasSite = useStudio((s) => !!s.project?.siteData);
  const [editing, setEditing] = useState(false);

  return (
    <header className="glass relative z-40 flex h-12 shrink-0 items-center gap-2 border-b border-line px-2 md:px-3">
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {!readOnly && (
          <IconButton label="Back to workspace" onClick={() => (window.location.hash = '')}>
            <ChevronLeft size={18} />
          </IconButton>
        )}
        <span className="hidden text-[13px] font-semibold tracking-[-0.01em] text-accent sm:inline">Bhoomi</span>
        <span className="hidden text-ink-4 sm:inline">·</span>
        {editing && !readOnly ? (
          <input
            autoFocus
            defaultValue={project?.name}
            onBlur={(e) => {
              setEditing(false);
              const v = e.target.value.trim();
              if (v && v !== project?.name) patchProject({ name: v });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              if (e.key === 'Escape') setEditing(false);
            }}
            className="h-7 min-w-0 rounded-md bg-white px-1.5 text-[13px] font-medium ring-2 ring-accent/50 outline-none"
          />
        ) : (
          <button onDoubleClick={() => setEditing(true)} onClick={() => hasSite && select(selection?.kind === 'site' ? null : { kind: 'site' })} title="Click for site report · double-click to rename" className="min-w-0 truncate rounded-md px-1.5 py-0.5 text-[13px] font-medium text-ink hover:bg-black/[0.04]">
            {project?.name}
          </button>
        )}
        {readOnly ? (
          <span className="rounded-full bg-black/[0.06] px-2 py-0.5 text-[11px] text-ink-2">Read-only share</span>
        ) : (
          <span className="flex items-center text-ink-3" title={{ saved: 'All changes saved', saving: 'Saving…', dirty: 'Unsaved changes', error: 'Could not save — will retry on next change' }[saveState]}>
            {saveState === 'saving' || saveState === 'dirty' ? <Loader2 size={13} className={saveState === 'saving' ? 'animate-spin' : ''} /> : saveState === 'error' ? <CloudOff size={14} className="text-danger" /> : <CloudCheck size={14} />}
          </span>
        )}
      </div>

      {hasSite && (
        <Segmented
          value={viewMode}
          onChange={setView}
          options={[
            { value: 'plan', label: 'Plan', title: 'Top-down plan (1)' },
            { value: '3d', label: '3D', title: 'Perspective (2)' },
            { value: 'sun', label: 'Sun', title: 'Sun & shadow study (3)' },
          ]}
        />
      )}

      <div className="flex flex-1 items-center justify-end gap-0.5">
        {!readOnly && (
          <>
            <IconButton label="Undo (Ctrl+Z)" disabled={!canUndo} onClick={undo} className="max-sm:hidden">
              <Undo2 size={16} />
            </IconButton>
            <IconButton label="Redo (Ctrl+Y)" disabled={!canRedo} onClick={redo} className="max-sm:hidden">
              <Redo2 size={16} />
            </IconButton>
          </>
        )}
        {hasSite && (
          <IconButton label="Site report & BOQ (R)" active={selection?.kind === 'site'} onClick={() => select(selection?.kind === 'site' ? null : { kind: 'site' })}>
            <FileBarChart2 size={16} />
          </IconButton>
        )}
        {hasSite && (
          <IconButton label="Zoom to site (F)" onClick={() => set('cameraRequest', { kind: 'fit', at: Date.now() })} className="max-sm:hidden">
            <Maximize2 size={15} />
          </IconButton>
        )}
        {!readOnly && (
          <IconButton label="Settings" onClick={() => openModal('settings')}>
            <Settings size={16} />
          </IconButton>
        )}
        {hasSite && !readOnly && (
          <button onClick={() => openModal('export', 'share')} className="ml-1 inline-flex h-8 items-center gap-1.5 rounded-[9px] bg-accent px-3 text-[12.5px] font-medium text-white hover:bg-accent-strong">
            <Share2 size={14} />
            <span className="max-sm:hidden">Share</span>
          </button>
        )}
      </div>
    </header>
  );
}
