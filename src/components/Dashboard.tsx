import { motion } from 'motion/react';
import { Copy, FileJson, MoreHorizontal, Pencil, Plus, Trash2, TreeDeciduous, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Project, ProjectListItem } from '../../shared/types';
import { api } from '../lib/api';
import { download, relativeTime, slugify } from '../lib/format';
import { useStudio } from '../store/studio';
import { Badge, Button, cx, inputClass, Spinner } from './ui/primitives';

export function Dashboard() {
  const [items, setItems] = useState<ProjectListItem[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const status = useStudio((s) => s.status);
  const speciesCount = useStudio((s) => s.species.length);
  const toast = useStudio((s) => s.toast);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = () => api.projects().then(setItems).catch((e) => (toast((e as Error).message, 'error'), setItems([])));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const create = async () => {
    const p = await api.createProject(name.trim() || 'Untitled site');
    window.location.hash = `#/project/${p.id}`;
  };

  const importFile = async (f: File) => {
    try {
      const data = JSON.parse(await f.text()) as Project;
      if (!data.zones || !('siteData' in data)) throw new Error('Not a Bhoomi project file');
      const p = await api.createProject(data.name ?? 'Imported project');
      await api.saveProject({ ...data, id: p.id, createdAt: p.createdAt, updatedAt: p.updatedAt, shareToken: undefined });
      toast(`Imported ${data.name}`, 'success');
      void load();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <header className="glass sticky top-0 z-10 border-b border-line">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-5">
          <div className="flex items-center gap-2.5">
            <Logo />
            <div>
              <div className="text-[15px] font-semibold tracking-[-0.015em]">Bhoomi</div>
              <div className="-mt-0.5 text-[11px] text-ink-3">Landscape Intelligence Studio</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="hidden text-[11.5px] text-ink-3 sm:inline">
              {speciesCount.toLocaleString()} species · {status?.geminiConfigured ? 'Gemini on' : 'rules engine'}
            </span>
            <input ref={fileRef} type="file" accept=".json" className="hidden" onChange={(e) => e.target.files?.[0] && void importFile(e.target.files[0])} />
            <Button variant="ghost" size="sm" onClick={() => fileRef.current?.click()}>
              <Upload size={13} /> Import
            </Button>
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus size={15} /> New project
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 py-8">
        <div className="mb-6 flex items-end justify-between">
          <div>
            <h1 className="text-[26px] font-semibold tracking-[-0.025em]">Projects</h1>
            <p className="mt-1 text-[13px] text-ink-2">Terrain-literate planting plans, from site read to 3D massing.</p>
          </div>
        </div>

        {creating && (
          <motion.form
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            onSubmit={(e) => (e.preventDefault(), void create())}
            className="mb-6 flex max-w-lg items-center gap-2 rounded-[14px] bg-white p-2 shadow-[var(--shadow-float)] ring-1 ring-line"
          >
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Project name — e.g. Riverside Villa, Bopal" className={cx(inputClass, 'h-9 ring-0 focus:ring-0')} onKeyDown={(e) => e.key === 'Escape' && setCreating(false)} />
            <Button type="button" variant="ghost" onClick={() => setCreating(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Create
            </Button>
          </motion.form>
        )}

        {items === null ? (
          <div className="flex justify-center py-20 text-ink-3">
            <Spinner size={20} />
          </div>
        ) : items.length === 0 && !creating ? (
          <div className="mx-auto max-w-md py-16 text-center">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-[18px] bg-white shadow-[var(--shadow-float)] ring-1 ring-line">
              <TreeDeciduous size={26} className="text-accent" />
            </div>
            <h2 className="text-[18px] font-semibold tracking-[-0.015em]">No projects yet</h2>
            <p className="mt-2 text-[13px] leading-relaxed text-ink-2">Create a project, drop a pin on your site and Bhoomi will read its slope, drainage, sun and climate before suggesting a native-first planting plan.</p>
            <Button variant="primary" className="mt-5" onClick={() => setCreating(true)}>
              <Plus size={15} /> New project
            </Button>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((p, i) => (
              <ProjectCard key={p.id} item={p} index={i} onChanged={load} />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}

function ProjectCard({ item, index, onChanged }: { item: ProjectListItem; index: number; onChanged(): void }) {
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const toast = useStudio((s) => s.toast);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setMenu(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [menu]);

  const rename = async (name: string) => {
    setRenaming(false);
    if (!name.trim() || name === item.name) return;
    const p = await api.project(item.id);
    await api.saveProject({ ...p, name: name.trim() });
    onChanged();
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, delay: Math.min(index, 8) * 0.03 }}
      className="group relative rounded-[16px] bg-white shadow-[var(--shadow-float)] ring-1 ring-line transition-shadow hover:shadow-[var(--shadow-pop)]"
    >
      <a href={`#/project/${item.id}`} className="block overflow-hidden rounded-t-[16px]" aria-label={`Open ${item.name}`}>
        <div className="viewport-bg relative aspect-[16/10] overflow-hidden">
          {item.thumbnail ? (
            <img src={item.thumbnail} alt="" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]" />
          ) : (
            <div className="flex h-full items-center justify-center text-[12px] text-ink-3">{item.hasSite ? 'Open to render preview' : 'No site yet'}</div>
          )}
        </div>
      </a>
      <div className="flex items-start justify-between gap-2 p-3.5">
        <div className="min-w-0">
          {renaming ? (
            <input autoFocus defaultValue={item.name} className={cx(inputClass, 'h-7')} onBlur={(e) => void rename(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
          ) : (
            <a href={`#/project/${item.id}`} className="block truncate text-[14px] font-semibold tracking-[-0.01em]">
              {item.name}
            </a>
          )}
          <div className="mt-0.5 truncate text-[12px] text-ink-3">{item.address || 'No location'}</div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Badge>{relativeTime(item.updatedAt)}</Badge>
            {item.zoneCount > 0 && <Badge tone="accent">{item.zoneCount} zones</Badge>}
            {item.plantCount > 0 && <Badge>{item.plantCount.toLocaleString('en-IN')} plants</Badge>}
          </div>
        </div>
        <div ref={ref} className="relative">
          <button aria-label="Project actions" onClick={() => setMenu((m) => !m)} className="flex h-7 w-7 items-center justify-center rounded-[8px] text-ink-3 hover:bg-black/[0.05] hover:text-ink">
            <MoreHorizontal size={16} />
          </button>
          {menu && (
            <div className="absolute right-0 bottom-full z-20 mb-1 w-44 rounded-[12px] bg-white p-1 shadow-[var(--shadow-pop)] ring-1 ring-line">
              <MenuItem icon={<Pencil size={13} />} label="Rename" onClick={() => (setMenu(false), setRenaming(true))} />
              <MenuItem
                icon={<Copy size={13} />}
                label="Duplicate"
                onClick={async () => {
                  setMenu(false);
                  await api.duplicateProject(item.id);
                  onChanged();
                }}
              />
              <MenuItem
                icon={<FileJson size={13} />}
                label="Download file"
                onClick={async () => {
                  setMenu(false);
                  const p = await api.project(item.id);
                  download(`${slugify(p.name)}.bhoomi.json`, JSON.stringify({ ...p, shareToken: undefined }), 'application/json');
                }}
              />
              <MenuItem
                icon={<Trash2 size={13} />}
                label="Delete"
                danger
                onClick={async () => {
                  setMenu(false);
                  if (!confirm(`Delete “${item.name}”? Its terrain, zones and plan will be removed.`)) return;
                  await api.deleteProject(item.id);
                  toast(`Deleted ${item.name}`, 'info');
                  onChanged();
                }}
              />
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
}

function MenuItem({ icon, label, onClick, danger }: { icon: React.ReactNode; label: string; onClick(): void; danger?: boolean }) {
  return (
    <button onClick={onClick} className={cx('flex w-full items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[12.5px]', danger ? 'text-danger hover:bg-danger-soft' : 'text-ink hover:bg-paper')}>
      {icon}
      {label}
    </button>
  );
}

export function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="9" fill="#2e6b4e" />
      <path d="M6 22.5c3.6-1.6 6-4.8 10-4.8s6.4 3 10 2.2" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
      <path d="M6 26c3.6-1 6-3 10-3s6.4 2 10 1.6" fill="none" stroke="#9cc5ad" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="20.5" cy="10" r="3" fill="#fff" />
      <path d="M20.5 13v3.6" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
