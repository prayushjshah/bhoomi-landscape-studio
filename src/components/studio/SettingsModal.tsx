import { useState } from 'react';
import type { AppSettings } from '../../../shared/types';
import { api } from '../../lib/api';
import { useStudio } from '../../store/studio';
import { Badge, Button, Field, inputClass, Modal, Section, Segmented, Select } from '../ui/primitives';
import { TreeBlocksSettings, ZoneOverridesImport } from './RulesBits';

export function SettingsModal() {
  const open = useStudio((s) => s.modal === 'settings');
  const openModal = useStudio((s) => s.openModal);
  const settings = useStudio((s) => s.settings);
  const status = useStudio((s) => s.status);
  const project = useStudio((s) => s.project);
  const speciesCount = useStudio((s) => s.species.length);
  const saveSettings = useStudio((s) => s.saveSettings);
  const toast = useStudio((s) => s.toast);
  const [key, setKey] = useState(settings.googleElevationKey);

  const save = async (patch: Partial<AppSettings>) => {
    try {
      await saveSettings(patch);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  return (
    <Modal open={open} onClose={() => openModal(null)} title="Settings" width={560}>
      <div className="-mx-5">
        <Section title="Units">
          <Segmented value={settings.units} onChange={(v) => void save({ units: v })} options={[{ value: 'metric', label: 'Metric (m, ha, °C)' }, { value: 'imperial', label: 'Imperial (ft, ac, °F)' }]} />
        </Section>
        <Section title="Elevation data (Instant Mode)">
          <div className="grid gap-3">
            <Field label="Provider" hint="Falls back automatically if the chosen provider is unavailable.">
              <Select<AppSettings['elevationProvider']>
                value={settings.elevationProvider}
                onChange={(v) => void save({ elevationProvider: v })}
                options={[
                  { value: 'aws_terrain', label: 'AWS Terrain Tiles — SRTM, no key, fastest' },
                  { value: 'opentopodata', label: 'Open-Topo-Data — SRTM 30 m, no key, slower' },
                  { value: 'google', label: 'Google Elevation API — needs key' },
                ]}
              />
            </Field>
            <Field label="Google Elevation API key" hint="Stored on this machine’s Bhoomi server only.">
              <div className="flex gap-2">
                <input type="password" autoComplete="off" className={inputClass} value={key} onChange={(e) => setKey(e.target.value)} placeholder="AIza…" />
                <Button onClick={() => void save({ googleElevationKey: key }).then(() => toast('Key saved', 'success'))}>Save</Button>
              </div>
            </Field>
            <Field label="Default vertical exaggeration">
              <Select value={String(settings.verticalExaggeration)} onChange={(v) => (void save({ verticalExaggeration: Number(v) }), useStudio.getState().set('exaggeration', Number(v)))} options={['1', '1.5', '2', '3', '5'].map((v) => ({ value: v, label: `×${v}` }))} />
            </Field>
          </div>
        </Section>
        <TreeBlocksSettings />
        <Section title="AI">
          <div className="flex items-center justify-between text-[12.5px]">
            <span>Gemini</span>
            {status?.geminiConfigured ? <Badge tone="accent">Connected</Badge> : <Badge tone="warn">Not configured</Badge>}
          </div>
          {status?.geminiConfigured ? (
            <p className="mt-1.5 text-[12px] text-ink-3">
              Palette ranking: <span className="font-mono">{status.reasoningModel}</span> · climate & narrative: <span className="font-mono">{status.fastModel}</span>
            </p>
          ) : (
            <p className="mt-1.5 text-[12px] leading-relaxed text-ink-3">
              Add <span className="font-mono">GEMINI_API_KEY</span> to <span className="font-mono">bhoomi/.env</span> and restart the server. Until then palettes are ranked by the built-in, fully explainable rules engine.
            </p>
          )}
        </Section>
        <Section title="Data management">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="text-[12.5px]">
                Species library <span className="text-ink-3">· {speciesCount.toLocaleString()} records</span>
              </div>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => openModal('import')}>
                  Import…
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={async () => {
                    if (!confirm('Restore the 48 sample species? This replaces the current library, including imported and edited records.')) return;
                    await api.resetSpecies();
                    await useStudio.getState().refreshSpecies();
                    toast('Sample species restored', 'success');
                  }}
                >
                  Restore samples
                </Button>
              </div>
            </div>
            <ZoneOverridesImport />
            {project?.siteData && (
              <div className="flex items-center justify-between gap-3">
                <div className="text-[12.5px]">
                  Site terrain for <b>{project.name}</b>
                  <div className="text-[11.5px] text-ink-3">{project.siteData.sourceDetail}</div>
                </div>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => {
                    if (!confirm('Clear this project’s terrain data? Zones and planting are kept but need new terrain to display.')) return;
                    useStudio.getState().patchProject({ siteData: null, terrainAnalysis: null });
                    useStudio.setState({ grids: null, frame: null, analysisSummary: null, modal: null });
                  }}
                >
                  Clear DEM
                </Button>
              </div>
            )}
          </div>
        </Section>
      </div>
    </Modal>
  );
}
