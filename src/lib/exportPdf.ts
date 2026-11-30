import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { ringArea, ringCentroid } from '../../shared/geo';
import { isNative, labelPoint } from '../../shared/matching';
import { boqQuantityLabel, computeBoq, procurementWarnings } from '../../shared/placement';
import { siteRulesOf } from '../../shared/rules';
import { INTENT_LABELS, LAYER_LABELS, LAYERS, SOIL_LABELS } from '../../shared/types';
import type { SpeciesRecord } from '../../shared/types';
import { useStudio, viewportApi } from '../store/studio';
import { api } from './api';
import { download, MONTHS_SHORT, slugify, speciesCode } from './format';
import { layerSnapshot, SLOPE_CLASSES } from './texture';

const NICE_SCALES = [100, 200, 250, 500, 750, 1000, 1250, 2000, 2500, 5000, 10000, 20000, 25000, 50000];
const INK: [number, number, number] = [28, 31, 28];
const MUTED: [number, number, number] = [120, 126, 120];
const ACCENT: [number, number, number] = [46, 107, 78];
const DISCLAIMER = 'Design-intelligence aid only — not a certified hydrological, geotechnical or structural survey. Verify levels, drainage and soils on site before construction.';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function withView<T>(mode: 'plan' | '3d', fn: () => Promise<T>): Promise<T> {
  const s = useStudio.getState();
  const prev = s.viewMode;
  const prevSel = s.selection;
  s.select(null);
  if (prev !== mode) {
    s.setView(mode);
    await wait(900);
  } else await wait(120);
  try {
    return await fn();
  } finally {
    if (prev !== mode) s.setView(prev);
    s.select(prevSel);
  }
}

/** jsPDF's built-in Helvetica only encodes WinAnsi; map common typographic glyphs outside it. */
const PDF_GLYPHS: Record<string, string> = { '≈': '~', '≥': '>=', '≤': '<=', '→': '->', '₹': 'Rs.', '−': '-', '‑': '-', ' ': ' ', ' ': ' ' };
export function pdfSafe(s: string): string {
  return s.replace(/[≈≥≤→₹−‑  ]/g, (c) => PDF_GLYPHS[c] ?? c).replace(/[^\x00-ÿ–—‘’“”•…€]/g, '');
}

function makeDoc(format: 'a3' | 'a4', orientation: 'landscape' | 'portrait'): jsPDF {
  const doc = new jsPDF({ orientation, unit: 'mm', format });
  const text = doc.text.bind(doc);
  const split = doc.splitTextToSize.bind(doc);
  const width = doc.getTextWidth.bind(doc);
  const clean = (t: string | string[]) => (Array.isArray(t) ? t.map((x) => pdfSafe(String(x))) : pdfSafe(String(t)));
  doc.text = ((t: string | string[], ...rest: unknown[]) => (text as (...a: unknown[]) => jsPDF)(clean(t), ...rest)) as typeof doc.text;
  doc.splitTextToSize = ((t: string, ...rest: unknown[]) => (split as (...a: unknown[]) => string[])(pdfSafe(String(t)), ...rest)) as typeof doc.splitTextToSize;
  doc.getTextWidth = ((t: string) => width(pdfSafe(String(t)))) as typeof doc.getTextWidth;
  return doc;
}

function hexRgb(h: string): [number, number, number] {
  const v = parseInt(h.replace('#', ''), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

export interface PdfOptions {
  includeSchedule: boolean;
  includeAnalysis: boolean;
  onProgress?(msg: string): void;
}

export async function exportPlanPdf(opts: PdfOptions) {
  const s = useStudio.getState();
  const p = s.project;
  const frame = s.frame;
  const grids = s.grids;
  if (!p || !frame || !grids || !viewportApi.snapshot) throw new Error('Open a project with terrain first');
  const ta = p.terrainAnalysis;
  const speciesById = s.speciesById;
  const zoneNames = new Map(p.zones.map((z) => [z.id, z.name]));
  const boq = computeBoq(p.plantPlacements, p.massPlantings, speciesById, zoneNames, p.boqRates, siteRulesOf(p).boqLanguage);

  // ---- plan extent at a standard drawing scale ----
  const planW = 290, planH = 262;
  const planting = p.zones.filter((z) => z.polygon.length >= 3);
  let minX = -frame.widthM / 2, maxX = frame.widthM / 2, minY = -frame.heightM / 2, maxY = frame.heightM / 2;
  if (planting.length) {
    minX = minY = Infinity;
    maxX = maxY = -Infinity;
    for (const z of planting)
      for (const pt of z.polygon) {
        const [x, y] = frame.toLocal(pt);
        (minX = Math.min(minX, x)), (maxX = Math.max(maxX, x)), (minY = Math.min(minY, y)), (maxY = Math.max(maxY, y));
      }
    const pad = Math.max(maxX - minX, maxY - minY) * 0.12 + 8;
    (minX -= pad), (maxX += pad), (minY -= pad), (maxY += pad);
  }
  const needed = Math.max((maxX - minX) / planW, (maxY - minY) / planH) * 1000;
  const scale = NICE_SCALES.find((k) => k >= needed) ?? Math.ceil(needed / 1000) * 1000;
  const mPerMm = scale / 1000;
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const bounds = { minX: cx - (planW * mPerMm) / 2, maxX: cx + (planW * mPerMm) / 2, minY: cy - (planH * mPerMm) / 2, maxY: cy + (planH * mPerMm) / 2 };

  opts.onProgress?.('Rendering plan at print resolution…');
  const imgW = 2900, imgH = Math.round((2900 * planH) / planW);
  const shot = await withView('plan', () => viewportApi.snapshot!({ width: imgW, height: imgH, plan: true, bounds }));
  const pxToMm = planW / imgW;
  const toPage = (x: number, y: number): [number, number] => [12 + ((x - shot.minX) / shot.metersPerPixel) * pxToMm, 12 + ((shot.maxY - y) / shot.metersPerPixel) * pxToMm];

  opts.onProgress?.('Writing design narrative…');
  const trees = boq.filter((r) => r.layer === 'canopy' || r.layer === 'sub_canopy').reduce((a, r) => a + r.quantity, 0);
  const shrubs = boq.filter((r) => r.layer === 'shrub').reduce((a, r) => a + r.quantity, 0);
  const gcArea = p.massPlantings.filter((m) => m.layer === 'groundcover').reduce((a, m) => a + m.areaM2, 0);
  const usedSpecies = [...new Set(boq.map((r) => r.speciesId))].map((id) => speciesById.get(id)!).filter(Boolean);
  const nativePct = usedSpecies.length ? Math.round((usedSpecies.filter(isNative).length / usedSpecies.length) * 100) : 0;
  let narrative = p.designNarrative ?? '';
  try {
    const res = await api.narrative({
      projectName: p.name,
      address: p.location.address,
      siteNarrative: ta?.narrative ?? [],
      climate: ta?.climateProfile ?? null,
      zones: p.zones
        .filter((z) => z.kind === 'planting')
        .map((z) => ({
          name: z.name,
          intents: z.intent.map((i) => INTENT_LABELS[i]),
          areaM2: p.palettes[z.id]?.profile.areaM2 ?? ringArea(z.polygon.map((pt) => frame.toLocal(pt))),
          species: (p.palettes[z.id]?.entries ?? []).map((e) => speciesById.get(e.speciesId)?.commonName ?? ''),
        })),
      totals: { trees, shrubs, groundcoverM2: gcArea, indigenousPct: nativePct },
    });
    narrative = res.narrative;
    useStudio.getState().patchProject({ designNarrative: narrative });
  } catch {
    /* keep previous */
  }

  opts.onProgress?.('Composing sheets…');
  const doc = makeDoc('a3', 'landscape');
  const date = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

  // ===== Sheet 1: planting plan =====
  sheetFrame(doc, p.name, 'L-01 Planting plan', date, `1:${scale} @ A3`);
  doc.addImage(shot.dataUrl, 'JPEG', 12, 12, planW, planH, undefined, 'FAST');
  doc.setDrawColor(200);
  doc.setLineWidth(0.2);
  doc.rect(12, 12, planW, planH);

  // zone labels
  doc.setFontSize(7.5);
  for (const z of p.zones) {
    if (z.polygon.length < 3) continue;
    const [zx, zy] = frame.toLocal(labelPoint(z, p.zones, frame));
    const [px, py] = toPage(zx, zy);
    if (px < 14 || px > 300 || py < 14 || py > 272) continue;
    const label = z.kind === 'keepout' ? z.name : `${z.name}${z.intent.length ? ` · ${z.intent.map((i) => INTENT_LABELS[i]).join(', ')}` : ''}`;
    const w = doc.getTextWidth(label) + 4;
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(px - w / 2, py - 3, w, 5, 1.2, 1.2, 'F');
    doc.setTextColor(...INK);
    doc.setFont('helvetica', 'bold');
    doc.text(label, px, py + 0.7, { align: 'center' });
  }
  // tree codes
  const treeP = p.plantPlacements.filter((pl) => pl.layer === 'canopy' || pl.layer === 'sub_canopy');
  if (treeP.length <= 700) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(scale <= 250 ? 4.5 : 3.6);
    doc.setTextColor(40, 44, 40);
    for (const pl of treeP) {
      const sp = speciesById.get(pl.speciesId);
      if (!sp) continue;
      const [x, y] = frame.toLocal(pl.position);
      const [px, py] = toPage(x, y);
      if (px < 13 || px > 301 || py < 13 || py > 273) continue;
      doc.text(speciesCode(sp.scientificName), px, py + 2.6, { align: 'center' });
    }
  }
  // north arrow
  doc.setFillColor(...INK);
  doc.triangle(292, 18, 288.5, 28, 292, 25.5, 'F');
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...INK);
  doc.triangle(292, 18, 295.5, 28, 292, 25.5, 'FD');
  doc.setFontSize(8);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...INK);
  doc.text('N', 292, 16.5, { align: 'center' });
  // scale bar
  const barM = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find((m) => m / mPerMm >= 30) ?? 1000;
  const barMm = barM / mPerMm;
  const bx = 18, by = 268;
  doc.setFillColor(255, 255, 255);
  doc.rect(bx - 3, by - 6, barMm + 20, 10, 'F');
  for (let i = 0; i < 4; i++) {
    doc.setFillColor(...(i % 2 ? ([255, 255, 255] as [number, number, number]) : INK));
    doc.rect(bx + (i * barMm) / 4, by, barMm / 4, 1.6, 'FD');
  }
  doc.setFontSize(6.5);
  doc.setFont('helvetica', 'normal');
  doc.text('0', bx, by - 1.2, { align: 'center' });
  doc.text(`${barM} m`, bx + barMm, by - 1.2, { align: 'center' });
  doc.text(`1:${scale}`, bx + barMm + 6, by + 1.6);

  // right column: legend
  let y = 64;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...INK);
  doc.text('Planting legend', 310, y);
  y += 5;
  const legendRows = LAYERS.flatMap((layer) => usedSpecies.filter((sp) => sp.layer === layer).map((sp) => ({ sp, layer })));
  const rowH = legendRows.length > 26 ? 5.2 : 6.4;
  let lastLayer = '';
  for (const { sp, layer } of legendRows) {
    if (y > 232) {
      doc.setFontSize(6.5);
      doc.setTextColor(...MUTED);
      doc.text('… see planting schedule (sheet L-02)', 310, y);
      break;
    }
    if (layer !== lastLayer) {
      lastLayer = layer;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.5);
      doc.setTextColor(...MUTED);
      doc.text(LAYER_LABELS[layer].toUpperCase(), 310, y + 1);
      y += 4;
    }
    legendRow(doc, sp, y, boq.filter((r) => r.speciesId === sp.id).reduce((a, r) => a + r.quantity, 0), rowH);
    y += rowH;
  }
  // stats
  const statY = 240;
  doc.setDrawColor(225);
  doc.line(310, statY - 4, 408, statY - 4);
  doc.setFontSize(7);
  doc.setTextColor(...MUTED);
  doc.setFont('helvetica', 'normal');
  const stats: [string, string][] = [
    ['Trees', trees.toLocaleString('en-IN')],
    ['Shrubs', shrubs.toLocaleString('en-IN')],
    ['Groundcover', `${Math.round(gcArea).toLocaleString('en-IN')} m²`],
    ['Indigenous species', `${nativePct}%`],
  ];
  stats.forEach(([k, v], i) => {
    const sx = 310 + (i % 2) * 50, sy = statY + Math.floor(i / 2) * 9;
    doc.setTextColor(...MUTED);
    doc.text(k, sx, sy);
    doc.setTextColor(...INK);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text(v, sx, sy + 4);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
  });

  // ===== Sheet 2: schedule =====
  if (opts.includeSchedule) {
    doc.addPage('a3', 'landscape');
    sheetFrame(doc, p.name, 'L-02 Planting schedule', date, 'NTS');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...INK);
    doc.text('Planting schedule / Bill of quantities', 14, 20);
    autoTable(doc, {
      startY: 25,
      margin: { left: 14, right: 118 },
      head: [['Code', 'Botanical name', 'Common / local name', 'Layer', 'Nursery size', 'Spacing', 'Qty', 'Rate (Rs.)', 'Amount (Rs.)', 'Zones', 'Notes']],
      body: boq.map((r) => [
        speciesCode(r.scientificName),
        r.scientificName,
        [r.commonName, r.localName].filter(Boolean).join(' / '),
        LAYER_LABELS[r.layer],
        r.size,
        `${r.spacingM} m`,
        `${boqQuantityLabel(r)}${r.stock ? ` ${r.stock}` : ''}`,
        r.rate ? r.rate.toLocaleString('en-IN') : '',
        r.amount ? r.amount.toLocaleString('en-IN') : '',
        r.zones.join(', '),
        r.notes.join('; '),
      ]),
      foot: boq.some((r) => r.amount) ? [['', '', '', '', '', '', '', 'Total', boq.reduce((a, r) => a + r.amount, 0).toLocaleString('en-IN'), '', '']] : undefined,
      styles: { fontSize: 7, cellPadding: 1.4, textColor: INK, lineColor: [230, 230, 226], lineWidth: 0.1 },
      headStyles: { fillColor: [240, 242, 238], textColor: INK, fontStyle: 'bold' },
      footStyles: { fillColor: [240, 242, 238], textColor: INK, fontStyle: 'bold' },
      columnStyles: { 1: { fontStyle: 'italic' }, 6: { halign: 'right' }, 7: { halign: 'right' }, 8: { halign: 'right' }, 10: { cellWidth: 52 } },
    });
    const warn = procurementWarnings(boq, speciesById);
    if (warn.length) {
      const y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 200) + 5;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.text(doc.splitTextToSize(`Procurement warning: ${warn.join(', ')} are rare or seed-only. Allow a lead time of two planting seasons.`, 280), 14, y);
      doc.setFont('helvetica', 'normal');
    }
    // right column: narrative + zones
    let ry = 66;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text('Design narrative', 310, ry);
    ry += 5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    const lines = doc.splitTextToSize(narrative || '—', 96);
    doc.text(lines, 310, ry);
    ry += lines.length * 3.6 + 6;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text('Intervention zones', 310, ry);
    autoTable(doc, {
      startY: ry + 2,
      margin: { left: 310, right: 12 },
      head: [['Zone', 'Intent', 'Soil', 'Area']],
      body: p.zones
        .filter((z) => z.kind === 'planting')
        .map((z) => [z.name, z.intent.map((i) => INTENT_LABELS[i]).join(', ') || '—', SOIL_LABELS[z.soilType], `${Math.round(p.palettes[z.id]?.profile.areaM2 ?? ringArea(z.polygon.map((pt) => frame.toLocal(pt)))).toLocaleString('en-IN')} m²`]),
      styles: { fontSize: 7, cellPadding: 1.2, textColor: INK, lineColor: [230, 230, 226], lineWidth: 0.1 },
      headStyles: { fillColor: [240, 242, 238], textColor: INK },
    });
  }

  // ===== Sheet 3: site analysis =====
  if (opts.includeAnalysis && ta) {
    opts.onProgress?.('Drawing analysis maps…');
    doc.addPage('a3', 'landscape');
    sheetFrame(doc, p.name, 'L-03 Site analysis', date, 'NTS');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...INK);
    doc.text('Terrain & climate analysis', 14, 20);
    const maps: [string, Parameters<typeof layerSnapshot>[2], string][] = [
      ['Elevation & contours', 'elevation', `${ta.elevationStats.min}–${ta.elevationStats.max} m`],
      ['Slope', 'slope', SLOPE_CLASSES.map((c) => c.label).join('  ')],
      ['Drainage & wetness', 'wetness', `${ta.drainageLines.length} flow paths`],
      ['Sun exposure', 'sun', 'blue = shaded · orange = hot'],
    ];
    const size = 86;
    maps.forEach(([title, layer, sub], i) => {
      const mx = 14 + (i % 2) * (size + 5), my = 26 + Math.floor(i / 2) * (size + 16);
      doc.addImage(layerSnapshot(grids, frame, layer, ta.drainageLines, 640), 'JPEG', mx, my, size, size * (frame.heightM / frame.widthM), undefined, 'FAST');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.text(title, mx, my + size + 4);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.5);
      doc.setTextColor(...MUTED);
      doc.text(sub, mx, my + size + 7.5);
      doc.setTextColor(...INK);
    });
    let ay = 26;
    const ax = 196;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text('Site read', ax, ay);
    ay += 5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    for (const n of ta.narrative) {
      const l = doc.splitTextToSize(`•  ${n}`, 104);
      doc.text(l, ax, ay);
      ay += l.length * 3.6 + 1.5;
    }
    const c = ta.climateProfile;
    if (c) {
      ay += 5;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.text('Climate', ax, ay);
      ay += 5;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      const cl = doc.splitTextToSize(`${c.annualRainfallMm} mm/yr · ${c.tempRangeC[0]}–${c.tempRangeC[1]} °C extremes · Köppen ${c.koppen ?? '—'}${c.agroClimaticZone ? ` · ${c.agroClimaticZone}` : ''}. ${c.rainfallPatternSummary}`, 104);
      doc.text(cl, ax, ay);
      ay += cl.length * 3.6 + 4;
      // rainfall chart
      const chartW = 104, chartH = 44;
      const maxR = Math.max(...c.monthlyRainfallMm, 1);
      const tMin = Math.min(...c.monthlyMeanTempC) - 2, tMax = Math.max(...c.monthlyMeanTempC) + 2;
      doc.setDrawColor(220);
      doc.line(ax, ay + chartH, ax + chartW, ay + chartH);
      c.monthlyRainfallMm.forEach((r, i) => {
        const bw = chartW / 12;
        const h = (r / maxR) * chartH;
        doc.setFillColor(127, 179, 213);
        doc.rect(ax + i * bw + 1.5, ay + chartH - h, bw - 3, h, 'F');
        doc.setFontSize(6);
        doc.setTextColor(...MUTED);
        doc.text(MONTHS_SHORT[i], ax + i * bw + bw / 2, ay + chartH + 3.5, { align: 'center' });
        if (r > maxR * 0.25) doc.text(String(r), ax + i * bw + bw / 2, ay + chartH - h - 1, { align: 'center' });
      });
      doc.setDrawColor(192, 122, 58);
      doc.setLineWidth(0.5);
      for (let i = 1; i < 12; i++) {
        const bw = chartW / 12;
        const y0 = ay + chartH - ((c.monthlyMeanTempC[i - 1] - tMin) / (tMax - tMin)) * chartH;
        const y1 = ay + chartH - ((c.monthlyMeanTempC[i] - tMin) / (tMax - tMin)) * chartH;
        doc.line(ax + (i - 0.5) * bw, y0, ax + (i + 0.5) * bw, y1);
      }
      doc.setLineWidth(0.2);
      doc.setTextColor(...MUTED);
      doc.text('bars: rainfall (mm) · line: mean temperature', ax, ay + chartH + 8);
      doc.setTextColor(...INK);
    }
  }

  opts.onProgress?.('Saving PDF…');
  doc.save(`${slugify(p.name)}-planting-plan.pdf`);
}

function legendRow(doc: jsPDF, sp: SpeciesRecord, y: number, qty: number, rowH: number) {
  const [r, g, b] = hexRgb(sp.foliageColorHex || '#4f7d3f');
  const tree = sp.layer === 'canopy' || sp.layer === 'sub_canopy';
  doc.setFillColor(Math.round(r + (255 - r) * 0.25), Math.round(g + (255 - g) * 0.25), Math.round(b + (255 - b) * 0.25));
  doc.setDrawColor(r * 0.55, g * 0.55, b * 0.55);
  doc.circle(312.5, y, tree ? 2 : 1.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(...ACCENT);
  doc.text(speciesCode(sp.scientificName), 316.5, y + 0.9);
  doc.setTextColor(...INK);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(rowH > 6 ? 7.5 : 6.8);
  doc.text(sp.commonName, 327, y + 0.2);
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(6);
  doc.setTextColor(...MUTED);
  doc.text(sp.scientificName, 327, y + 2.8);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(...INK);
  doc.text(qty.toLocaleString('en-IN'), 407, y + 0.9, { align: 'right' });
}

function sheetFrame(doc: jsPDF, project: string, sheet: string, date: string, scale: string) {
  doc.setDrawColor(...INK);
  doc.setLineWidth(0.5);
  doc.rect(8, 8, 404, 281);
  doc.setLineWidth(0.2);
  doc.line(306, 8, 306, 289);
  doc.setTextColor(...ACCENT);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('BHOOMI · LANDSCAPE INTELLIGENCE', 310, 16);
  doc.setTextColor(...INK);
  doc.setFontSize(15);
  const title = doc.splitTextToSize(project, 96);
  doc.text(title.slice(0, 2), 310, 25);
  const addr = useStudio.getState().project?.location.address;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...MUTED);
  if (addr) doc.text(doc.splitTextToSize(addr, 96).slice(0, 2), 310, 25 + title.slice(0, 2).length * 6);
  doc.setDrawColor(225);
  doc.line(310, 44, 408, 44);
  const cells: [string, string][] = [
    ['Sheet', sheet],
    ['Scale', scale],
    ['Date', date],
  ];
  cells.forEach(([k, v], i) => {
    doc.setFontSize(6.5);
    doc.setTextColor(...MUTED);
    doc.text(k, 310 + i * 33, 49);
    doc.setFontSize(8);
    doc.setTextColor(...INK);
    doc.setFont('helvetica', 'bold');
    doc.text(v, 310 + i * 33, 53.5);
    doc.setFont('helvetica', 'normal');
  });
  doc.line(310, 57, 408, 57);
  doc.setFontSize(5.8);
  doc.setTextColor(...MUTED);
  doc.text(doc.splitTextToSize(DISCLAIMER, 96), 310, 281);
}

export async function exportBoqPdf() {
  const s = useStudio.getState();
  const p = s.project!;
  const boq = computeBoq(p.plantPlacements, p.massPlantings, s.speciesById, new Map(p.zones.map((z) => [z.id, z.name])), p.boqRates, siteRulesOf(p).boqLanguage);
  const doc = makeDoc('a4', 'portrait');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(`${p.name} — Planting schedule`, 14, 18);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  doc.text(`${p.location.address || ''}  ·  ${new Date().toLocaleDateString('en-IN')}`, 14, 23);
  autoTable(doc, {
    startY: 28,
    head: [['#', 'Botanical name', 'Common / local name', 'Layer', 'Size', 'Qty', 'Rate (Rs.)', 'Amount (Rs.)', 'Notes']],
    body: boq.map((r, i) => [
      i + 1,
      r.scientificName,
      [r.commonName, r.localName].filter(Boolean).join(' / '),
      LAYER_LABELS[r.layer],
      r.size,
      `${boqQuantityLabel(r)}${r.stock ? ` ${r.stock}` : ''}`,
      r.rate || '',
      r.amount ? r.amount.toLocaleString('en-IN') : '',
      r.notes.join('; '),
    ]),
    foot: [['', '', '', '', 'Total', boq.reduce((a, r) => a + r.quantity, 0).toLocaleString('en-IN'), '', boq.reduce((a, r) => a + r.amount, 0).toLocaleString('en-IN'), '']],
    styles: { fontSize: 7.5, cellPadding: 1.5, lineColor: [230, 230, 226], lineWidth: 0.1, textColor: INK },
    headStyles: { fillColor: [240, 242, 238], textColor: INK },
    footStyles: { fillColor: [240, 242, 238], textColor: INK },
    columnStyles: { 1: { fontStyle: 'italic' }, 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right' }, 8: { cellWidth: 48 } },
  });
  const warn = procurementWarnings(boq, s.speciesById);
  if (warn.length) {
    const y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 250) + 6;
    doc.setFontSize(8);
    doc.setTextColor(...INK);
    doc.text(doc.splitTextToSize(`Procurement warning: ${warn.join(', ')} are rare or seed-only. Allow a lead time of two planting seasons.`, 180), 14, y);
  }
  doc.save(`${slugify(p.name)}-boq.pdf`);
}

export async function exportSnapshot(scale = 2) {
  const s = useStudio.getState();
  const p = s.project!;
  const c = viewportApi.canvas;
  if (!c || !viewportApi.snapshot) throw new Error('Viewport not ready');
  const sel = s.selection;
  s.select(null);
  await wait(80);
  const shot = await viewportApi.snapshot({ width: Math.round(c.clientWidth * scale), height: Math.round(c.clientHeight * scale), plan: false });
  s.select(sel);
  const blob = await (await fetch(shot.dataUrl)).blob();
  download(`${slugify(p.name)}-${s.viewMode}.png`, blob);
}

export async function exportGlb() {
  const s = useStudio.getState();
  const p = s.project!;
  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
  await withView('3d', async () => {
    const root = viewportApi.getExportRoot?.();
    if (!root) throw new Error('Scene not ready');
    const result = await new GLTFExporter().parseAsync(root, { binary: true, onlyVisible: true });
    download(`${slugify(p.name)}-massing.glb`, new Blob([result as ArrayBuffer], { type: 'model/gltf-binary' }));
  });
}
