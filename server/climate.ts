// Climate & Regional Context Engine (Master PRD §9.5).
// Hard numbers come from ten years of ERA5 reanalysis (Open-Meteo, no key);
// Gemini (Search-grounded when available) adds the agro-climatic zone label and narrative.
import type { ClimateProfile } from '../shared/types';
import { generateJson, Type } from './gemini';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const cache = new Map<string, ClimateProfile>();

export async function climateFor(lat: number, lon: number): Promise<ClimateProfile> {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const url =
    `https://archive-api.open-meteo.com/v1/archive?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
    `&start_date=2015-01-01&end_date=2024-12-31&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=auto`;
  const res = await fetch(url, { signal: AbortSignal.timeout(25000) });
  if (!res.ok) throw new Error(`Open-Meteo returned HTTP ${res.status}`);
  const json = (await res.json()) as { daily: { time: string[]; temperature_2m_max: (number | null)[]; temperature_2m_min: (number | null)[]; precipitation_sum: (number | null)[] } };
  const d = json.daily;
  const tmax: number[] = [], tmin: number[] = [];
  const monthRain = new Array(12).fill(0);
  const monthTemp = new Array(12).fill(0);
  const monthCount = new Array(12).fill(0);
  const years = new Set<string>();
  for (let i = 0; i < d.time.length; i++) {
    const m = Number(d.time[i].slice(5, 7)) - 1;
    years.add(d.time[i].slice(0, 4));
    const hi = d.temperature_2m_max[i], lo = d.temperature_2m_min[i], p = d.precipitation_sum[i];
    if (hi != null) tmax.push(hi);
    if (lo != null) tmin.push(lo);
    if (p != null) monthRain[m] += p;
    if (hi != null && lo != null) (monthTemp[m] += (hi + lo) / 2), monthCount[m]++;
  }
  const nYears = years.size || 1;
  const monthlyRainfallMm = monthRain.map((v) => Math.round(v / nYears));
  const monthlyMeanTempC = monthTemp.map((v, i) => Math.round((v / (monthCount[i] || 1)) * 10) / 10);
  const annualRainfallMm = monthlyRainfallMm.reduce((a, b) => a + b, 0);
  const pct = (arr: number[], p: number) => {
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.floor(p * (s.length - 1))] ?? 0;
  };
  const tempRangeC: [number, number] = [Math.round(pct(tmin, 0.02)), Math.round(pct(tmax, 0.98))];
  const meanAnnualTempC = Math.round((monthlyMeanTempC.reduce((a, b) => a + b, 0) / 12) * 10) / 10;

  const profile: ClimateProfile = {
    tempRangeC,
    meanAnnualTempC,
    annualRainfallMm,
    monthlyRainfallMm,
    monthlyMeanTempC,
    rainfallPatternSummary: describeRain(monthlyRainfallMm, annualRainfallMm, lat),
    agroClimaticZone: null,
    koppen: koppen(monthlyMeanTempC, monthlyRainfallMm, lat),
    source: 'ERA5 reanalysis 2015–2024 via Open-Meteo',
    grounded: false,
  };

  try {
    const { data, grounded, model } = await generateJson<{ agroClimaticZone: string; rainfallPatternSummary: string }>(
      'fast',
      `Site at latitude ${lat.toFixed(4)}, longitude ${lon.toFixed(4)}.
Measured climate (2015–2024): annual rainfall ${annualRainfallMm} mm; monthly rainfall mm Jan–Dec ${monthlyRainfallMm.join(', ')}; monthly mean °C ${monthlyMeanTempC.join(', ')}; typical extremes ${tempRangeC[0]}–${tempRangeC[1]} °C; Köppen ${profile.koppen}.
1) agroClimaticZone: if the site is in India, the Planning Commission agro-climatic region name (e.g. "Gujarat Plains and Hills Region (XIII)") plus the ICAR-NARP sub-zone if confidently known; outside India, the nearest equivalent national agro-ecological zone.
2) rainfallPatternSummary: one or two sentences for a landscape designer about rainfall timing, monsoon onset/withdrawal, dry-season length and what it means for plant establishment. Use the measured numbers; do not invent different ones.`,
      {
        type: Type.OBJECT,
        properties: { agroClimaticZone: { type: Type.STRING }, rainfallPatternSummary: { type: Type.STRING } },
        required: ['agroClimaticZone', 'rainfallPatternSummary'],
      },
      { grounded: true, temperature: 0.2 },
    );
    profile.agroClimaticZone = data.agroClimaticZone || null;
    if (data.rainfallPatternSummary) profile.rainfallPatternSummary = data.rainfallPatternSummary;
    profile.grounded = grounded;
    profile.source += ` · zone context by ${model}${grounded ? ' (Search-grounded)' : ''}`;
  } catch {
    /* no key or model unavailable: numeric profile stands on its own */
  }
  cache.set(key, profile);
  return profile;
}

function describeRain(monthly: number[], annual: number, lat: number): string {
  if (annual <= 0) return 'Negligible recorded rainfall.';
  const idx = monthly.map((v, i) => [v, i] as const).sort((a, b) => b[0] - a[0]);
  let acc = 0;
  const wet: number[] = [];
  for (const [v, i] of idx) {
    if (acc >= annual * 0.8) break;
    acc += v;
    wet.push(i);
  }
  wet.sort((a, b) => a - b);
  const share = Math.round((acc / annual) * 100);
  const dry = monthly.map((v, i) => (v < 15 ? i : -1)).filter((i) => i >= 0);
  const monsoon = lat > 5 && lat < 35 && wet.every((m) => m >= 5 && m <= 9);
  return (
    `~${annual} mm a year, ${share}% falling ${rangeLabel(wet)}${monsoon ? ' (south-west monsoon)' : ''}. ` +
    (dry.length ? `${dry.length} dry month${dry.length > 1 ? 's' : ''} (<15 mm) — plan establishment irrigation outside the rains.` : 'Rainfall is spread through most of the year.')
  );
}

function rangeLabel(months: number[]): string {
  if (!months.length) return '';
  if (months.length === 1) return `in ${MONTHS[months[0]]}`;
  const contiguous = months.every((m, i) => i === 0 || m === months[i - 1] + 1);
  return contiguous ? `${MONTHS[months[0]]}–${MONTHS[months[months.length - 1]]}` : `in ${months.map((m) => MONTHS[m]).join(', ')}`;
}

/** Simplified Köppen–Geiger classification from monthly normals. */
export function koppen(t: number[], p: number[], lat: number): string {
  const north = lat >= 0;
  const summer = north ? [3, 4, 5, 6, 7, 8] : [9, 10, 11, 0, 1, 2];
  const winter = north ? [9, 10, 11, 0, 1, 2] : [3, 4, 5, 6, 7, 8];
  const P = p.reduce((a, b) => a + b, 0);
  const Tann = t.reduce((a, b) => a + b, 0) / 12;
  const Tmin = Math.min(...t), Tmax = Math.max(...t);
  const Psum = summer.reduce((s, m) => s + p[m], 0);
  const Pth = 20 * Tann + (Psum >= 0.7 * P ? 280 : Psum >= 0.3 * P ? 140 : 0);
  if (Tmax < 10) return 'E';
  if (P < Pth) return (P < Pth / 2 ? 'BW' : 'BS') + (Tann >= 18 ? 'h' : 'k');
  const Pdry = Math.min(...p);
  if (Tmin >= 18) {
    if (Pdry >= 60) return 'Af';
    if (Pdry >= 100 - P / 25) return 'Am';
    return 'Aw';
  }
  const sDry = Math.min(...summer.map((m) => p[m])), sWet = Math.max(...summer.map((m) => p[m]));
  const wDry = Math.min(...winter.map((m) => p[m])), wWet = Math.max(...winter.map((m) => p[m]));
  const season = sDry < 40 && sDry < wWet / 3 ? 's' : wDry < sWet / 10 ? 'w' : 'f';
  const warm = Tmax >= 22 ? 'a' : t.filter((v) => v >= 10).length >= 4 ? 'b' : 'c';
  return (Tmin > 0 ? 'C' : 'D') + season + warm;
}
