import type { AppSettings, Nativity } from '../../shared/types';

export type Units = AppSettings['units'];

export function fmtLength(m: number, units: Units, digits = 1): string {
  if (units === 'imperial') {
    const ft = m * 3.28084;
    return ft >= 5280 ? `${(ft / 5280).toFixed(2)} mi` : `${ft.toFixed(ft < 10 ? digits : 0)} ft`;
  }
  return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${m.toFixed(m < 10 ? digits : 0)} m`;
}

export function fmtElev(m: number, units: Units): string {
  return units === 'imperial' ? `${(m * 3.28084).toFixed(1)} ft` : `${m.toFixed(1)} m`;
}

export function fmtArea(m2: number, units: Units): string {
  if (units === 'imperial') {
    const ft2 = m2 * 10.7639;
    return ft2 >= 43560 ? `${(ft2 / 43560).toFixed(2)} ac` : `${Math.round(ft2).toLocaleString()} ft²`;
  }
  return m2 >= 10000 ? `${(m2 / 10000).toFixed(2)} ha` : `${Math.round(m2).toLocaleString('en-IN')} m²`;
}

export function fmtTemp(c: number, units: Units): string {
  return units === 'imperial' ? `${Math.round((c * 9) / 5 + 32)}°F` : `${Math.round(c)}°C`;
}

export function fmtRain(mm: number, units: Units): string {
  return units === 'imperial' ? `${(mm / 25.4).toFixed(1)} in` : `${Math.round(mm)} mm`;
}

export function relativeTime(iso: string): string {
  const d = (Date.now() - new Date(iso).getTime()) / 1000;
  if (d < 60) return 'just now';
  if (d < 3600) return `${Math.floor(d / 60)} min ago`;
  if (d < 86400) return `${Math.floor(d / 3600)} h ago`;
  if (d < 86400 * 7) return `${Math.floor(d / 86400)} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const NATIVITY_LABEL: Record<Nativity, string> = {
  indigenous: 'Indigenous',
  keystone: 'Keystone',
  naturalized: 'Naturalized',
  exotic_ornamental: 'Exotic',
};

export function speciesCode(scientificName: string): string {
  const [g = '', s = ''] = scientificName.replace(/[^A-Za-z ]/g, '').split(/\s+/);
  return (g.slice(0, 2) + s.slice(0, 2)).toUpperCase();
}

export function monthsLabel(months: number[]): string {
  if (!months.length) return '—';
  const sorted = [...months].sort((a, b) => a - b);
  // detect wrap-around runs like 11,12,1,2
  const runs: number[][] = [];
  for (const m of sorted) {
    const last = runs[runs.length - 1];
    if (last && m === last[last.length - 1] + 1) last.push(m);
    else runs.push([m]);
  }
  if (runs.length > 1 && runs[0][0] === 1 && runs[runs.length - 1].slice(-1)[0] === 12) {
    const first = runs.shift()!;
    runs[runs.length - 1].push(...first);
  }
  return runs.map((r) => (r.length === 1 ? MONTHS_SHORT[r[0] - 1] : `${MONTHS_SHORT[r[0] - 1]}–${MONTHS_SHORT[r[r.length - 1] - 1]}`)).join(', ');
}

export function download(filename: string, data: Blob | string, type = 'text/plain') {
  const blob = typeof data === 'string' ? new Blob([data], { type }) : data;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'bhoomi';
