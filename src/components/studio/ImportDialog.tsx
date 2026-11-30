import Papa from 'papaparse';
import { FileSpreadsheet } from 'lucide-react';
import { useMemo, useState } from 'react';
import { autoMap, IMPORT_FIELDS, normalizeSpecies } from '../../../shared/speciesIO';
import type { SpeciesRecord } from '../../../shared/types';
import { api } from '../../lib/api';
import { useStudio } from '../../store/studio';
import { Badge, Button, cx, Modal, Segmented } from '../ui/primitives';

type Row = Record<string, unknown>;

export function ImportDialog() {
  const open = useStudio((s) => s.modal === 'import');
  const openModal = useStudio((s) => s.openModal);
  const toast = useStudio((s) => s.toast);
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [structured, setStructured] = useState(false);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<'upsert' | 'append' | 'replace'>('upsert');
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);

  const reset = () => {
    setRows([]);
    setHeaders([]);
    setFileName('');
    setMapping({});
    setStructured(false);
  };
  const close = () => {
    reset();
    openModal(null);
  };

  const load = async (file: File) => {
    setFileName(file.name);
    const text = await file.text();
    if (file.name.toLowerCase().endsWith('.json') || text.trim().startsWith('[') || text.trim().startsWith('{')) {
      try {
        const json = JSON.parse(text);
        const list: Row[] = Array.isArray(json) ? json : Array.isArray(json.species) ? json.species : [];
        if (!list.length) throw new Error('No array of species found');
        const isStructured = list.every((r) => typeof r === 'object' && r && 'scientificName' in r && ('soilTypes' in r || 'layer' in r));
        setStructured(isStructured);
        setRows(list);
        const hs = [...new Set(list.slice(0, 50).flatMap((r) => Object.keys(r)))];
        setHeaders(hs);
        setMapping(autoMap(hs));
      } catch (e) {
        toast(`Could not read JSON: ${(e as Error).message}`, 'error');
        reset();
      }
      return;
    }
    const parsed = Papa.parse<Row>(text, { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim() });
    if (!parsed.data.length) {
      toast('No rows found in the CSV.', 'error');
      reset();
      return;
    }
    setStructured(false);
    setRows(parsed.data);
    setHeaders(parsed.meta.fields ?? []);
    setMapping(autoMap(parsed.meta.fields ?? []));
  };

  const preview = useMemo(() => {
    if (!rows.length) return { records: [] as SpeciesRecord[], warnings: 0, invalid: 0, sample: [] as { rec: SpeciesRecord; w: string[] }[] };
    if (structured) return { records: rows as unknown as SpeciesRecord[], warnings: 0, invalid: rows.filter((r) => !r.scientificName).length, sample: [] };
    let warnings = 0, invalid = 0;
    const records: SpeciesRecord[] = [];
    const sample: { rec: SpeciesRecord; w: string[] }[] = [];
    for (const r of rows) {
      const mapped: Row = {};
      for (const [field, col] of Object.entries(mapping)) if (col) mapped[field] = r[col];
      const { record, warnings: w } = normalizeSpecies(mapped);
      if (!record) {
        invalid++;
        continue;
      }
      if (w.length) warnings++;
      records.push(record);
      if (sample.length < 4) sample.push({ rec: record, w });
    }
    return { records, warnings, invalid, sample };
  }, [rows, mapping, structured]);

  const run = async () => {
    if (mode === 'replace' && !confirm(`Replace the entire library (${useStudio.getState().species.length} species) with ${preview.records.length} imported species?`)) return;
    setBusy(true);
    try {
      const res = await api.importSpecies(preview.records, mode);
      await useStudio.getState().refreshSpecies();
      toast(`Imported: ${res.added} added, ${res.updated} updated · library now ${res.total.toLocaleString()} species`, 'success');
      close();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const mappedRequired = IMPORT_FIELDS.filter((f) => f.required).every((f) => mapping[f.key]);

  return (
    <Modal
      open={open}
      onClose={close}
      width={720}
      title="Import species dataset"
      subtitle="CSV or JSON. Column names don’t need to match — map them below. Seasons like “Mar–May” become month data automatically."
      footer={
        rows.length > 0 && (
          <>
            <span className="mr-auto text-[12px] text-ink-3">
              {preview.records.length.toLocaleString()} ready{preview.warnings ? ` · ${preview.warnings} with defaults filled` : ''}
              {preview.invalid ? ` · ${preview.invalid} skipped (no scientific name)` : ''}
            </span>
            <Segmented<'upsert' | 'append' | 'replace'> size="sm" value={mode} onChange={setMode} options={[{ value: 'upsert', label: 'Merge', title: 'Update matching scientific names, add new' }, { value: 'append', label: 'Append' }, { value: 'replace', label: 'Replace all' }]} />
            <Button variant="primary" disabled={busy || !preview.records.length || (!structured && !mappedRequired)} onClick={run}>
              Import {preview.records.length.toLocaleString()}
            </Button>
          </>
        )
      }
    >
      {!rows.length ? (
        <label
          onDragOver={(e) => (e.preventDefault(), setDrag(true))}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            const f = e.dataTransfer.files[0];
            if (f) void load(f);
          }}
          className={cx('flex cursor-pointer flex-col items-center justify-center gap-2 rounded-[14px] border-2 border-dashed py-12 text-center transition-colors', drag ? 'border-accent bg-accent-soft/50' : 'border-line-strong hover:border-accent-line')}
        >
          <FileSpreadsheet size={28} className="text-ink-3" />
          <span className="text-[13px] font-medium">Drop a CSV or JSON file, or click to choose</span>
          <span className="max-w-sm text-[12px] text-ink-3">Your 2,500+ species export works as-is. Required: scientific and common name; everything else is optional and defaults sensibly.</span>
          <input type="file" accept=".csv,.json,.tsv,.txt" className="hidden" onChange={(e) => e.target.files?.[0] && void load(e.target.files[0])} />
        </label>
      ) : (
        <div>
          <div className="mb-3 flex items-center justify-between">
            <span className="text-[12.5px]">
              <b>{fileName}</b> · {rows.length.toLocaleString()} rows · {headers.length} columns
            </span>
            <Button size="sm" variant="ghost" onClick={reset}>
              Choose another file
            </Button>
          </div>
          {structured ? (
            <p className="rounded-[10px] bg-accent-soft p-3 text-[12.5px] text-accent">This JSON already uses Bhoomi’s species schema — no mapping needed. Records are validated on import.</p>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2">
                {IMPORT_FIELDS.map((f) => (
                  <label key={f.key} className="flex items-center gap-2 text-[12px]">
                    <span className={cx('w-36 shrink-0 truncate', f.required ? 'font-medium text-ink' : 'text-ink-2')} title={f.hint}>
                      {f.label}
                      {f.required && <span className="text-danger"> *</span>}
                    </span>
                    <select
                      value={mapping[f.key] ?? ''}
                      onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value })}
                      className={cx('h-7 min-w-0 flex-1 rounded-[8px] bg-white px-1.5 text-[12px] ring-1 outline-none', mapping[f.key] ? 'ring-accent-line' : 'ring-line-strong text-ink-3')}
                    >
                      <option value="">— not mapped —</option>
                      {headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              {preview.sample.length > 0 && (
                <div className="mt-4">
                  <div className="mb-1.5 text-[11px] font-semibold tracking-[0.05em] text-ink-3 uppercase">Preview</div>
                  <div className="overflow-x-auto rounded-[10px] ring-1 ring-line">
                    <table className="w-full text-[11.5px]">
                      <thead className="bg-paper text-left text-ink-3">
                        <tr>
                          <th className="px-2 py-1.5">Species</th>
                          <th className="px-2 py-1.5">Layer</th>
                          <th className="px-2 py-1.5">Nativity</th>
                          <th className="px-2 py-1.5">Soils</th>
                          <th className="px-2 py-1.5">Flowers</th>
                          <th className="px-2 py-1.5">Notes</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.sample.map(({ rec, w }) => (
                          <tr key={rec.id} className="border-t border-line">
                            <td className="px-2 py-1.5">
                              {rec.commonName} <i className="text-ink-3">{rec.scientificName}</i>
                            </td>
                            <td className="px-2 py-1.5">{rec.layer}</td>
                            <td className="px-2 py-1.5">{rec.nativityStatus}</td>
                            <td className="px-2 py-1.5">{rec.soilTypes.length}</td>
                            <td className="px-2 py-1.5">{rec.flowering.months.join(',') || '—'}</td>
                            <td className="px-2 py-1.5">{w.length ? <Badge tone="warn" title={w.join('\n')}>{w.length} default{w.length > 1 ? 's' : ''}</Badge> : <Badge tone="accent">ok</Badge>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
