import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileText, FileType, Printer } from 'lucide-react';
import { PageSetupBar } from './PageSetupBar';
import type { PageSetupConfig } from '../utils/pageSetup';
import { triggerFileDownload } from '../utils/nativeBridge';
import { recordDownload } from '../services/downloads';

// Security Duty Roster — BAF STA SUDHARAM
// Seeded from Google Sheet "Duty Roster - Sudharam" (19 Dec 26 – 02 Jan 27).
// Duty Offr = Adjutant (WO Mehedee). Patrol: Sta Cdr / Adjt / SSO.

type Row = { date: string; bd1: string; first: string; bd2: string; second: string; sby: string };

const MT: Row[] = [
  ['19 Dec 26','474455','LAC Rasel','477017','AC Masum','Sgt Halim'],
  ['20 Dec 26','475708','LAC Touhidul','474533','LAC Shohel','Sgt Halim'],
  ['21 Dec 26','476404','LAC Nur Nabi','475117','LAC Asadullah','Sgt Halim'],
  ['22 Dec 26','477017','AC Masum','474533','LAC Shohel','Cpl Masum'],
  ['23 Dec 26','469278','Sgt Halim','474455','LAC Rasel','LAC Asadullah'],
  ['24 Dec 26','472602','Cpl Masum','475708','LAC Touhidul','LAC Shohel'],
  ['25 Dec 26','469278','Sgt Halim','477017','AC Masum','LAC Shohel'],
  ['26 Dec 26','472602','Cpl Masum','476404','LAC Nur Nabi','LAC Asadullah'],
  ['27 Dec 26','474455','LAC Rasel','474533','LAC Shohel','LAC Asadullah'],
  ['28 Dec 26','469278','Sgt Halim','477017','AC Masum','Cpl Masum'],
  ['29 Dec 26','475708','LAC Touhidul','475117','LAC Asadullah','Cpl Masum'],
  ['30 Dec 26','476404','LAC Nur Nabi','474533','LAC Shohel','Cpl Masum'],
  ['31 Dec 26','469278','Sgt Halim','474455','LAC Rasel','Cpl Masum'],
  ['01 Jan 27','477017','AC Masum','475117','LAC Asadullah','LAC Shohel'],
  ['02 Jan 27','472602','Cpl Masum','475708','LAC Touhidul','Sgt Halim'],
].map(([date,bd1,first,bd2,second,sby]) => ({date,bd1,first,bd2,second,sby}));

const ARMORY: Row[] = [
  ['19 Dec 26','502744','SNK Jayanta','503167','SNK Jihad','SNK Hedayet'],
  ['20 Dec 26','503167','SNK Jihad','502929','SNK Hedayet','SNK Jayanta'],
  ['21 Dec 26','502929','SNK Hedayet','502744','SNK Jayanta','SNK Jihad'],
  ['22 Dec 26','502744','SNK Jayanta','503167','SNK Jihad','SNK Hedayet'],
  ['23 Dec 26','503167','SNK Jihad','502929','SNK Hedayet','SNK Jayanta'],
  ['24 Dec 26','502929','SNK Hedayet','502744','SNK Jayanta','SNK Jihad'],
  ['25 Dec 26','502744','SNK Jayanta','503167','SNK Jihad','SNK Hedayet'],
  ['26 Dec 26','503167','SNK Jihad','502929','SNK Hedayet','SNK Jayanta'],
  ['27 Dec 26','502929','SNK Hedayet','502744','SNK Jayanta','SNK Jihad'],
  ['28 Dec 26','502744','SNK Jayanta','503167','SNK Jihad','SNK Hedayet'],
  ['29 Dec 26','503167','SNK Jihad','502929','SNK Hedayet','SNK Jayanta'],
  ['30 Dec 26','502929','SNK Hedayet','502744','SNK Jayanta','SNK Jihad'],
  ['31 Dec 26','502744','SNK Jayanta','503167','SNK Jihad','SNK Hedayet'],
  ['01 Jan 27','503167','SNK Jihad','502929','SNK Hedayet','SNK Jayanta'],
  ['02 Jan 27','502929','SNK Hedayet','502744','SNK Jayanta','SNK Jihad'],
].map(([date,bd1,first,bd2,second,sby]) => ({date,bd1,first,bd2,second,sby}));

const GATE: Row[] = [
  ['19 Dec 26','','Civ Jakir','','Civ Anwar','-'],
  ['20 Dec 26','','Civ Rahmatullah','','TM Sajjad','-'],
  ['21 Dec 26','','Civ Anwar','','Civ Jakir','-'],
  ['22 Dec 26','','TM Sajjad','','Civ Rahmatullah','-'],
  ['23 Dec 26','','Civ Jakir','','Civ Anwar','-'],
  ['24 Dec 26','','Civ Rahmatullah','','TM Sajjad','-'],
  ['25 Dec 26','','Civ Anwar','','Civ Jakir','-'],
  ['26 Dec 26','','TM Sajjad','','Civ Rahmatullah','-'],
  ['27 Dec 26','','Civ Jakir','','Civ Anwar','-'],
  ['28 Dec 26','','Civ Rahmatullah','','TM Sajjad','-'],
  ['29 Dec 26','','Civ Anwar','','Civ Jakir','-'],
  ['30 Dec 26','','TM Sajjad','','Civ Rahmatullah','-'],
  ['31 Dec 26','','Civ Jakir','','Civ Anwar','-'],
  ['01 Jan 27','','Civ Rahmatullah','','TM Sajjad','-'],
  ['02 Jan 27','','Civ Anwar','','Civ Jakir','-'],
].map(([date,bd1,first,bd2,second,sby]) => ({date,bd1,first,bd2,second,sby}));


const BASE = new Date('2026-12-19T00:00:00').getTime();
const fmtDt = (iso: string) => {
  if (!iso) return '';
  const d = new Date(iso + 'T00:00:00');
  const mon = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getMonth()];
  return `${String(d.getDate()).padStart(2,'0')} ${mon} ${String(d.getFullYear()).slice(2)}`;
};
// Generate rows for full From-To range by continuing the settled patterns:
// MT 15-day cycle (remarks/gap/Sby), Armory 3-day rotation, Main Gate 4-day rotation.
const gen = (pattern: Row[], from: string, to: string): Row[] => {
  if (!from || !to) return [];
  const start = new Date(from + 'T00:00:00').getTime();
  const end = new Date(to + 'T00:00:00').getTime();
  const rows: Row[] = [];
  for (let t = start; t <= end; t += 86400000) {
    const idx = Math.round((t - BASE) / 86400000);
    const base = pattern[((idx % pattern.length) + pattern.length) % pattern.length];
    const d = new Date(t);
    const iso = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    rows.push({ ...base, date: fmtDt(iso) });
  }
  return rows;
};

// Print font: Arial 12 by default (settable in Page Setup above preview).
const makeCell = (fontSize: number): React.CSSProperties => ({ border: '1px solid #000', padding: '3.5px 6px', fontFamily: 'Arial, Helvetica, sans-serif', fontSize: `${fontSize}pt`, lineHeight: 1.3, color: '#000', background: '#fff', whiteSpace: 'nowrap', verticalAlign: 'middle', boxSizing: 'border-box' });
// Only 1st/2nd Shift name cells (and the long Rmks note) may wrap.
const wrapCell = (fontSize: number): React.CSSProperties => ({ ...makeCell(fontSize), whiteSpace: 'normal', wordBreak: 'normal', overflowWrap: 'break-word' });
// Header as two clean lines: "1st Shift Duty" / "(1800-0000)"
const ShiftHead: React.FC<{ label: string }> = ({ label }) => { const m = label.match(/^(.*?)\s*(\(.*\))$/); return m ? <>{m[1]}<br />{m[2]}</> : <>{label}</>; };

type Section = { title: string; rows: Row[]; firstLabel: string; secondLabel: string; rmks: string; showBd: boolean };
type Chunk = Section & { cont: boolean };

const PrintTable: React.FC<{ chunk: Chunk; fontSize: number }> = ({ chunk, fontSize }) => { const cell = makeCell(fontSize); const wrap = wrapCell(fontSize); const headCell: React.CSSProperties = { ...cell, fontWeight: 700, textAlign: 'center', lineHeight: 1.25 }; return (
  <div style={{ marginTop: '2.5mm' }}>
    <div style={{ fontWeight: 700, fontFamily: 'Arial, Helvetica, sans-serif', fontSize: `${fontSize}pt`, color: '#000', whiteSpace: 'nowrap' }}>Duty Post: {chunk.title}{chunk.cont ? ' (Contd)' : ''}</div>
    <table className="sudharam-roster-table" style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'auto', marginTop: '1mm' }}>
      <thead><tr>
        <th style={headCell}>Date</th>
        {chunk.showBd && <th style={headCell}>BD NO</th>}
        <th style={headCell} colSpan={chunk.showBd ? 1 : 2}><ShiftHead label={chunk.firstLabel} /></th>
        {chunk.showBd && <th style={headCell}>BD NO</th>}
        <th style={headCell} colSpan={chunk.showBd ? 1 : 2}><ShiftHead label={chunk.secondLabel} /></th>
        <th style={headCell}>S/by</th>
        <th style={{ ...headCell, width: '26mm' }}>Duty Offr</th><th style={{ ...headCell, width: '44mm' }}>Rmks</th>
      </tr></thead>
      <tbody>
        {chunk.rows.map((r, i) => (
          <tr key={r.date + i}>
            <td style={cell}>{r.date}</td>
            {chunk.showBd && <td style={cell}>{r.bd1}</td>}
            <td style={wrap} colSpan={chunk.showBd ? 1 : 2}>{r.first}</td>
            {chunk.showBd && <td style={cell}>{r.bd2}</td>}
            <td style={wrap} colSpan={chunk.showBd ? 1 : 2}>{r.second}</td>
            <td style={cell}>{r.sby}</td>
            {i === 0 && <td rowSpan={chunk.rows.length} style={{ ...cell, textAlign: 'center', fontWeight: 700 }}>WO Mehedee</td>}
            {i === 0 && <td rowSpan={chunk.rows.length} style={wrap}>{chunk.rmks}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
); };

// Paginate into pages exactly as print, per Page Setup (paper/orientation/margin/font).
const paginate = (sections: Section[], patrol: boolean, capMm: number, fontSize: number): { chunks: Chunk[]; patrol: boolean }[] => {
  const pages: { chunks: Chunk[]; patrol: boolean }[] = [];
  let page: { chunks: Chunk[]; patrol: boolean } = { chunks: [], patrol: false };
  // CONFIDENTIAL header (top) + footer (bottom) on EVERY page: reserve space.
  const HEADER = 7, FOOTER = 7;
  let used = HEADER + 22; // header + title block on page 1
  const CAP = capMm - FOOTER;
  const ROW = fontSize * 0.3528 * 1.3 + 2.6; // Arial line + 7px padding + border, mm (rows never cut)
  for (const sec of sections) {
    let rows = sec.rows; let cont = false;
    while (rows.length) {
      const room = Math.floor((CAP - used - 21) / ROW);
      if (room < 3) { pages.push(page); page = { chunks: [], patrol: false }; used = HEADER; continue; }
      const take = rows.slice(0, room);
      page.chunks.push({ ...sec, rows: take, cont });
      used += 21 + take.length * ROW;
      rows = rows.slice(take.length); cont = true;
      if (rows.length) { pages.push(page); page = { chunks: [], patrol: false }; used = HEADER; }
    }
  }
  if (patrol) {
    if (used + 18 > CAP) { pages.push(page); page = { chunks: [], patrol: false }; }
    page.patrol = true;
  }
  pages.push(page);
  return pages;
};

export const SudharamDutyRoster: React.FC<any> = () => {
  const [from, setFrom] = useState('2026-12-19');
  const [to, setTo] = useState('2027-01-02');
  const wrapRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [exportOpen, setExportOpen] = useState(false);
  const [pageSetup, setPageSetup] = useState<PageSetupConfig>(() => {
    try { return { paperSize: 'a4', orientation: 'landscape', margin: 'narrow', ...JSON.parse(localStorage.getItem('baf_sta_sudharam_roster_page_setup') || '{}') }; }
    catch { return { paperSize: 'a4', orientation: 'landscape', margin: 'narrow' }; }
  });
  const [fontSize, setFontSize] = useState<number>(() => {
    const saved = Number(localStorage.getItem('baf_sta_sudharam_roster_font_size'));
    return saved >= 10 && saved <= 14 ? saved : 12; // Arial 12 default
  });
  useEffect(() => { try { localStorage.setItem('baf_sta_sudharam_roster_page_setup', JSON.stringify(pageSetup)); } catch {} }, [pageSetup]);
  useEffect(() => { try { localStorage.setItem('baf_sta_sudharam_roster_font_size', String(fontSize)); } catch {} }, [fontSize]);
  const PAPER_MM: Record<string, [number, number]> = { a4: [210, 297], letter: [216, 279], legal: [216, 356], a3: [297, 420] };
  const [shortMm, longMm] = PAPER_MM[pageSetup.paperSize] || PAPER_MM.a4;
  const pageW = pageSetup.orientation === 'portrait' ? shortMm : longMm;
  const pageH = pageSetup.orientation === 'portrait' ? longMm : shortMm;
  const marginMm = pageSetup.margin === 'normal' ? 15 : 8;
  const cell = makeCell(fontSize);
  const headCell: React.CSSProperties = { ...cell, fontWeight: 700, textAlign: 'center' };
  const fileBase = `Security Duty Roster ${fmtDt(from)} to ${fmtDt(to)}`;
  const buildPdfBlob = async (): Promise<Blob> => {
    const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
    const pdf = new jsPDF({ orientation: pageSetup.orientation, unit: 'mm', format: pageSetup.paperSize });
    const pageEls = Array.from(document.querySelectorAll('.sudharam-print-page')) as HTMLElement[];
    for (let i = 0; i < pageEls.length; i++) {
      const el = pageEls[i]; const prev = el.style.transform; el.style.transform = 'none';
      const clip = el.parentElement as HTMLElement | null;
      const prevClip = clip ? { height: clip.style.height, overflow: clip.style.overflow } : null;
      if (clip) { clip.style.height = 'auto'; clip.style.overflow = 'visible'; }
      const canvas = await html2canvas(el, { scale: 2, backgroundColor: '#ffffff', width: el.offsetWidth, height: el.offsetHeight, windowWidth: el.offsetWidth + 40 });
      if (clip && prevClip) { clip.style.height = prevClip.height; clip.style.overflow = prevClip.overflow; }
      el.style.transform = prev;
      if (i > 0) pdf.addPage(pageSetup.paperSize, pageSetup.orientation);
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.95), 'JPEG', 0, 0, pageW, pageH);
    }
    return pdf.output('blob');
  };
  // Every Export is recorded in Downloads history (view / share / download again there).
  const exportPdf = async () => {
    setExportOpen(false);
    triggerFileDownload(await buildPdfBlob(), fileBase + '.pdf');
  };
  const exportPrint = async () => {
    setExportOpen(false);
    // Save the exact preview as PDF in Downloads history, then print the
    // same preview pages (WYSIWYG: preview = print).
    try { await recordDownload(await buildPdfBlob(), fileBase + ' (Print).pdf'); } catch {}
    window.print();
  };
  const exportWord = () => {
    setExportOpen(false);
    const pagesHtml = Array.from(document.querySelectorAll('.sudharam-print-page')).map(el => (el as HTMLElement).outerHTML).join('<br clear="all" style="page-break-before:always"/>');
    const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><style>@page{size:${pageW}mm ${pageH}mm;margin:${marginMm}mm}body{font-family:Arial;font-size:${fontSize}pt}table{border-collapse:collapse;width:100%}td,th{border:1px solid #000;padding:3.5px 6px;font-family:Arial;white-space:nowrap;vertical-align:middle;font-size:${fontSize}pt}</style></head><body>${pagesHtml}</body></html>`;
    triggerFileDownload(new Blob(['\ufeff' + html], { type: 'application/msword' }), fileBase + '.doc');
  };
  useEffect(() => {
    const el = wrapRef.current; if (!el) return;
    const update = () => setScale(Math.min(1, el.clientWidth / (pageW * 3.7795)));
    update();
    const ro = new ResizeObserver(update); ro.observe(el);
    return () => ro.disconnect();
  }, [pageW]);
  const rifle = '01xRifle (BD 08) with 08xRds Live & 02xRds Blank Cart for each shift';
  const shiftLabel = (post: string, shift: string, fallback: string) => {
    try {
      const duties = JSON.parse(localStorage.getItem('baf_stn_sudharam_duty_list_v1') || '[]');
      const d = Array.isArray(duties) && duties.find((x: any) => x.post === post && x.shift === shift);
      return d ? `${shift} Duty (${d.timing})` : fallback;
    } catch { return fallback; }
  };
  const pages = useMemo(() => paginate([
    { title: 'MT Garage', rows: gen(MT, from, to), firstLabel: shiftLabel('MT Garage', '1st Shift', '1st Shift Duty (1800-0000)'), secondLabel: shiftLabel('MT Garage', '2nd Shift', '2nd Shift Duty (0001-0600)'), rmks: rifle, showBd: true },
    { title: 'Armory', rows: gen(ARMORY, from, to), firstLabel: shiftLabel('Armory', '1st Shift', '1st Shift Duty (1800-0000)'), secondLabel: shiftLabel('Armory', '2nd Shift', '2nd Shift Duty (0001-0600)'), rmks: rifle, showBd: true },
    { title: 'Main Gate', rows: gen(GATE, from, to), firstLabel: shiftLabel('Main Gate', '1st Shift', '1st Shift Duty (0630-1300)'), secondLabel: shiftLabel('Main Gate', '2nd Shift', '2nd Shift Duty (1300-2000)'), rmks: '-', showBd: false },
  ], true, pageH - marginMm * 2, fontSize), [from, to, pageH, marginMm, fontSize]);
  return (
    <div className="space-y-4">
      <style>{`
        @page sudharam-roster-page { size: ${pageW}mm ${pageH}mm; margin: 0; }
        @media print {
          body * { visibility: hidden !important; }
          .sudharam-print-pages, .sudharam-print-pages * { visibility: visible !important; font-family: Arial, Helvetica, sans-serif !important; }
          .sudharam-print-pages { position: absolute !important; left: 0 !important; top: 0 !important; }
          .sudharam-print-page {
            page: sudharam-roster-page; transform: none !important; box-shadow: none !important;
            margin: 0 !important; page-break-after: always; break-after: page;
            -webkit-print-color-adjust: exact; print-color-adjust: exact;
          }
          .sudharam-print-page:last-child { page-break-after: auto; break-after: auto; }
          .sudharam-page-label { display: none !important; }
        }
      `}</style>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <h1 className="text-xl font-black text-slate-900 dark:text-white">Duty Roster</h1>
        <div className="flex items-end gap-2">
          <label className="text-[11px] font-bold">From<input type="date" value={from} onChange={e => setFrom(e.target.value)} className="block mt-1 px-2 py-1.5 rounded-lg border border-[#d6eadf] dark:border-[#0d5635] bg-white dark:bg-[#083822] text-xs font-bold" /></label>
          <label className="text-[11px] font-bold">To<input type="date" value={to} onChange={e => setTo(e.target.value)} className="block mt-1 px-2 py-1.5 rounded-lg border border-[#d6eadf] dark:border-[#0d5635] bg-white dark:bg-[#083822] text-xs font-bold" /></label>
          <div className="relative">
            <button type="button" onClick={() => setExportOpen(o => !o)} className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"><Download className="w-4 h-4" /> Export</button>
            {exportOpen && (
              <div className="absolute right-0 top-full mt-1 z-50 w-40 rounded-xl border border-[#d6eadf] dark:border-[#0d5635] bg-white dark:bg-[#083822] shadow-xl overflow-hidden">
                <button type="button" onClick={exportPdf} className="flex w-full items-center gap-2 px-3 py-2.5 text-xs font-bold hover:bg-emerald-50 dark:hover:bg-[#0c4e2f] cursor-pointer"><FileText className="w-4 h-4" /> PDF</button>
                <button type="button" onClick={exportWord} className="flex w-full items-center gap-2 px-3 py-2.5 text-xs font-bold hover:bg-emerald-50 dark:hover:bg-[#0c4e2f] cursor-pointer"><FileType className="w-4 h-4" /> Word</button>
                <button type="button" onClick={exportPrint} className="flex w-full items-center gap-2 px-3 py-2.5 text-xs font-bold hover:bg-emerald-50 dark:hover:bg-[#0c4e2f] cursor-pointer"><Printer className="w-4 h-4" /> Print</button>
              </div>
            )}
          </div>
        </div>
      </div>
      {/* Page Setup — above preview, preview/print update with it */}
      <div className="print:hidden">
        <PageSetupBar value={pageSetup} onChange={setPageSetup} showMargin fontSize={fontSize} onFontSizeChange={setFontSize} defaultLabel="Default: A4 Landscape • Narrow Margin • Arial 12" />
      </div>
      <div ref={wrapRef} className="w-full">
        <div className="sudharam-print-pages">
          {pages.map((page, pi) => (
            <div key={pi}>
              <div className="sudharam-page-label text-xs font-bold text-slate-500 dark:text-emerald-300/80 mb-1 print:hidden">Page {pi + 1} of {pages.length}</div>
              <div style={{ height: `${pageH * 3.7795 * scale}px`, marginBottom: '16px' }} className="overflow-hidden print:overflow-visible print:h-auto">
                <div className="sudharam-print-page" style={{
                  width: `${pageW}mm`, height: `${pageH}mm`, padding: `${marginMm}mm`, boxSizing: 'border-box',
                  background: '#fff', color: '#000', fontFamily: 'Arial, Helvetica, sans-serif', fontSize: `${fontSize}pt`,
                  transform: `scale(${scale})`, transformOrigin: 'top left',
                  boxShadow: '0 4px 24px rgba(0,0,0,0.25)',
                  display: 'flex', flexDirection: 'column',
                }}>
                  <div data-conf-header="true" style={{ textAlign: 'center', fontWeight: 700, fontFamily: 'Arial, Helvetica, sans-serif', fontSize: `${fontSize}pt`, letterSpacing: '2px', color: '#808080', flexShrink: 0 }}>CONFIDENTIAL</div>
                  <div style={{ flex: 1 }}>
                  {pi === 0 && (<>
                    <div style={{ textAlign: 'center', fontWeight: 700, fontSize: '16pt', textDecoration: 'underline', marginTop: '1mm' }}>SECURITY DUTY ROSTER</div>
                    <div style={{ textAlign: 'center', fontWeight: 700, fontSize: `${fontSize}pt` }}>BAF STA SUDHARAM</div>
                    <div style={{ fontWeight: 700, fontSize: `${fontSize}pt`, marginTop: '2mm' }}>DT: {fmtDt(from)} TO {fmtDt(to)}</div>
                  </>)}
                  {page.chunks.map((chunk, ci) => <PrintTable key={ci} chunk={chunk} fontSize={fontSize} />)}
                  {page.patrol && (
                    <div style={{ marginTop: '2.5mm' }}>
                      <div style={{ fontWeight: 700, fontSize: `${fontSize}pt` }}>Patrol Duty</div>
                      <table className="sudharam-roster-table" style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', marginTop: '1mm' }}>
                        <colgroup><col style={{ width: '22%' }} /><col style={{ width: '78%' }} /></colgroup>
                        <thead><tr><th style={{ ...headCell, textAlign: 'left' }}>Date</th><th style={{ ...headCell, textAlign: 'left' }}>Duty Pers</th></tr></thead>
                        <tbody><tr><td style={cell}>{fmtDt(from)} to {fmtDt(to)}</td><td style={cell}>Flt Lt Ahsan/WO Mehedee/Sgt Yusuf</td></tr></tbody>
                      </table>
                    </div>
                  )}
                  </div>
                  <div data-conf-footer="true" style={{ textAlign: 'center', fontWeight: 700, fontFamily: 'Arial, Helvetica, sans-serif', fontSize: `${fontSize}pt`, letterSpacing: '2px', color: '#808080', flexShrink: 0, marginTop: '2mm' }}>CONFIDENTIAL</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

// Duty persons for a date (BD NO -> label) for Nt Count State marking.
export const getSudharamDutyForDate = (iso: string): Map<string, string> => {
  const map = new Map<string, string>();
  const add = (bd: string, label: string) => { if (bd && !map.has(bd)) map.set(bd, label); };
  for (const [pattern, post] of [[MT, 'MT Garage'], [ARMORY, 'Armory']] as const) {
    const r = gen(pattern as Row[], iso, iso)[0];
    if (r) { add(r.bd1, `Duty - ${post} 1st`); add(r.bd2, `Duty - ${post} 2nd`); }
  }
  const gateBd: Record<string, string> = {
    'Civ Jakir': 'MES/380695', 'Civ Anwar': 'MS/7246', 'TM Sajjad': 'TS/2612',
  };
  const g = gen(GATE, iso, iso)[0];
  if (g) { add(gateBd[g.first] || '', 'Duty - Main Gate 1st'); add(gateBd[g.second] || '', 'Duty - Main Gate 2nd'); add((gateBd[g.first]||'').replace(/\D/g,''), 'Duty - Main Gate 1st'); add((gateBd[g.second]||'').replace(/\D/g,''), 'Duty - Main Gate 2nd'); }
  // Patrol Duty: Sta Cdr / Adjt / SSO
  add('10649', 'Duty - Patrol'); add('465911', 'Duty - Patrol'); add('468113', 'Duty - Patrol');
  // S/by (standby) MT + Armory
  const mt = gen(MT, iso, iso)[0]; const ar = gen(ARMORY, iso, iso)[0];
  const sbyBd: Record<string, string> = {
    'Sgt Halim': '469278', 'Cpl Masum': '472602', 'LAC Shohel': '474533', 'LAC Asadullah': '475117',
    'SNK Jayanta': '502744', 'SNK Hedayet': '502929', 'SNK Jihad': '503167',
  };
  if (mt) add(sbyBd[mt.sby] || '', 'Duty - S/by');
  if (ar) add(sbyBd[ar.sby] || '', 'Duty - S/by');
  return map;
};
