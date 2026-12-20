import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileText, FileType, Printer, X, Check } from 'lucide-react';
import { DateNavigator } from './DateNavigator';
import { PageSetupBar } from './PageSetupBar';
import type { PageSetupConfig } from '../utils/pageSetup';
import { triggerFileDownload } from '../utils/nativeBridge';
import { recordDownload } from '../services/downloads';
import { allocateStrict, type AllocPerson } from '../utils/allocateDuty';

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


// ---- Allocate: user sets 1st day 1st & 2nd shift per post; remaining dates
// auto-allocate STRICTLY maintaining the Distribution table (Duty/Week count,
// Days Interval, Shift box sequence). Distribution is read live from
// localStorage — edits there are what Allocate follows. Duty/Week blank
// (e.g. Ahsan) = no duty at all.
type Person = AllocPerson;
const POST_PEOPLE: Record<string, Person[]> = {
  'MT Garage': [
    { name: 'Sgt Halim', bd: '469278', interval: 6, perWeek: 1, seq: ['1st'] },
    { name: 'Cpl Masum', bd: '472602', interval: 6, perWeek: 1, seq: ['1st'] },
    { name: 'LAC Rasel', bd: '474455', interval: 3, perWeek: 2, seq: ['1st', '2nd'] },
    { name: 'LAC Shohel', bd: '474533', interval: 6, perWeek: 1, seq: ['2nd'] },
    { name: 'LAC Ahsan Habib', bd: '475093', interval: 0, perWeek: 0, seq: [] },
    { name: 'LAC Asadullah', bd: '475117', interval: 6, perWeek: 1, seq: ['2nd'] },
    { name: 'LAC Touhidul', bd: '475708', interval: 3, perWeek: 2, seq: ['1st', '2nd'] },
    { name: 'LAC Nur Nabi', bd: '476404', interval: 2, perWeek: 3, seq: ['1st', '2nd', '1st'] },
    { name: 'AC Masum', bd: '477017', interval: 2, perWeek: 3, seq: ['2nd', '1st', '2nd'] },
  ],
  'Armory': [
    { name: 'SNK Jayanta', bd: '502744', interval: 1, perWeek: 3.5, seq: ['2nd', '1st', 'S/by'] },
    { name: 'SNK Hedayet', bd: '502929', interval: 1, perWeek: 3.5, seq: ['2nd', '1st', 'S/by'] },
    { name: 'SNK Jihad', bd: '503167', interval: 1, perWeek: 3.5, seq: ['2nd', '1st', 'S/by'] },
  ],
  'Main Gate': [
    { name: 'Civ Jakir', bd: 'MES/380695', interval: 1, perWeek: 3.5, seq: ['1st', '2nd'] },
    { name: 'Civ Anwar', bd: 'MS/7246', interval: 1, perWeek: 3.5, seq: ['1st', '2nd'] },
    { name: 'TM Sajjad', bd: 'TS/2612', interval: 1, perWeek: 3.5, seq: ['1st', '2nd'] },
    { name: 'Civ Rahmatullah', bd: 'MS/9686', interval: 1, perWeek: 3.5, seq: ['1st', '2nd'] },
  ],
};
// Live Distribution values override the defaults above (same storage key as
// SudharamDutyRatio). Shift boxes: blank/'-' boxes are skipped in sequence.
const distributionPeople = (post: string): Person[] => {
  let saved: Record<string, any> = {};
  try { saved = JSON.parse(localStorage.getItem('baf_stn_sudharam_distribution_v2') || '{}'); } catch {}
  return POST_PEOPLE[post].map(person => {
    const d = saved[person.bd];
    if (!d) return person;
    const perWeek = d.perWeek === '' || d.perWeek == null ? 0 : Number(d.perWeek) || 0;
    const interval = d.interval === '' || d.interval == null ? 0 : Number(d.interval) || 0;
    const seq = String(d.shift || '-').split('&').map(x => x.trim()).filter(x => x === '1st' || x === '2nd');
    return { ...person, perWeek, interval, seq };
  });
};
const allocatePost = (post: string, pattern: Row[], from: string, to: string, firstName: string, secondName: string): Row[] => {
  const days = gen(pattern, from, to); // dates only
  if (!days.length) return [];
  if (post === 'Armory') {
    // Armory Duty Sequence option (Distribution-এর উপরে): exact rotation,
    // default 2nd-1st-S/by (3 MODC). Old defaults migrate to it.
    let seq: string[];
    try { const saved = localStorage.getItem('baf_sta_sudharam_armory_duty_sequence'); seq = (!saved || saved === '1st-2nd-1st-S/by' || saved === '1st-2nd-S/by' ? '2nd-1st-S/by' : saved).split('-').map(x => x.trim()).filter(Boolean); }
    catch { seq = ['2nd', '1st', 'S/by']; }
    const people = POST_PEOPLE[post];
    const pos = new Map<string, number>();
    const first = people.find(x => x.name === firstName) || people[0];
    const second = people.find(x => x.name === secondName && x.name !== first.name) || people[1];
    const rest = people.find(x => x.name !== first.name && x.name !== second.name)!;
    pos.set(first.name, Math.max(0, seq.indexOf('1st')));
    pos.set(second.name, Math.max(0, seq.indexOf('2nd')));
    pos.set(rest.name, Math.max(0, seq.indexOf('S/by')));
    return days.map(d => {
      const byShift = (shift: string) => people.find(x => seq[(pos.get(x.name) || 0) % seq.length] === shift);
      const f = byShift('1st') || first; const s2 = byShift('2nd') || second; const sb = byShift('S/by') || rest;
      people.forEach(x => pos.set(x.name, (pos.get(x.name) || 0) + 1));
      return { date: d.date, bd1: f.bd, first: f.name, bd2: s2.bd, second: s2.name, sby: sb.name };
    });
  }
  // MT Garage / Main Gate: strict Distribution solver (count + interval +
  // shift-box sequence; S/by only <=1 duty/week persons for MT Garage).
  const people = distributionPeople(post);
  const allocated = allocateStrict(people, days.length, firstName, secondName,
    post === 'MT Garage' ? (p => p.perWeek <= 1) : (() => false));
  if (allocated.length !== days.length) return days; // never blank the roster
  return allocated.map((r, i) => ({
    date: days[i].date,
    bd1: post === 'Main Gate' ? '' : r.first.bd, first: r.first.name,
    bd2: post === 'Main Gate' ? '' : r.second.bd, second: r.second.name,
    sby: r.sby,
  }));
};

// Print font: Arial 12 by default (settable in Page Setup above preview).
const makeCell = (fontSize: number): React.CSSProperties => ({ border: '1px solid #000', padding: '4px 2px', fontFamily: 'Arial, Helvetica, sans-serif', fontSize: `${fontSize}pt`, lineHeight: 1, color: '#000', background: '#fff', whiteSpace: 'nowrap', verticalAlign: 'middle', boxSizing: 'border-box' });
// Only 1st/2nd Shift name cells (and the long Rmks note) may wrap.
const wrapCell = (fontSize: number): React.CSSProperties => ({ ...makeCell(fontSize), whiteSpace: 'normal', wordBreak: 'normal', overflowWrap: 'break-word' });
// Header as two clean lines: "1st Shift Duty" / "(1800-0000)"
const ShiftHead: React.FC<{ label: string }> = ({ label }) => { const m = label.match(/^(.*?)\s*(\(.*\))$/); return m ? <>{m[1]}<br />{m[2]}</> : <>{label}</>; };

type Section = { title: string; rows: Row[]; firstLabel: string; secondLabel: string; rmks: string; showBd: boolean };
type Chunk = Section & { cont: boolean };

// Column autofit: widths proportional to longest content in each column
// across ALL sections (so Main Gate stays inline with MT/Armory), filling
// exactly 100% of page width — no extra blank space in any column.
const textEm = (t: string): number => [...(t || '')].reduce((a, ch) => a + (/[0-9]/.test(ch) ? 0.556 : ch === ' ' ? 0.28 : /[A-Z]/.test(ch) ? 0.72 : /[iljtf.,'/()]/.test(ch) ? 0.32 : /[mwMW]/.test(ch) ? 0.88 : 0.52), 0);
const autofitWidths = (sections: Section[]): number[] => {
  const heads = ['Date', 'BD NO', '1st Shift Duty', 'BD NO', '2nd Shift Duty', 'S/by', 'Duty Offr', '02xRds Blank Cart'];
  const max = heads.map(h => textEm(h));
  for (const sec of sections) for (const r of sec.rows) {
    const vals = [r.date, r.bd1, r.first, r.bd2, r.second, r.sby, 'Mehedee', '02xRds Blank Cart'];
    vals.forEach((v, i) => { max[i] = Math.max(max[i], textEm(v || '')); });
  }
  // + padding/border allowance in em; BD NO columns get extra so 6 digits never clip.
  max[6] = Math.max(max[6], textEm('Duty Offr') * 1.14 + 0.3); // heading fully inside cell
  const weights = max.map((m, i) => m * (i === 2 || i === 4 ? 0.96 : 1.02) + (i === 1 || i === 3 ? 0.42 : i === 2 || i === 4 ? 0.18 : 0.26));
  const total = weights.reduce((a, b) => a + b, 0);
  return weights.map(w => (w / total) * 100);
};
const PrintTable: React.FC<{ chunk: Chunk; fontSize: number; colWidths: number[] }> = ({ chunk, fontSize, colWidths }) => {
  // Every body row exactly the same height (preview + PDF): fixed height +
  // overflow hidden, so merged-look WO/Rmks text in the middle rows can
  // never stretch its row taller than the others.
  const rowH = Math.round(fontSize * 4 / 3) + 9;
  const cell: React.CSSProperties = { ...makeCell(fontSize), height: `${rowH}px`, maxHeight: `${rowH}px`, overflow: 'hidden' };
  const wrap: React.CSSProperties = { ...wrapCell(fontSize), height: `${rowH}px`, maxHeight: `${rowH}px`, overflow: 'hidden' };
  const headCell: React.CSSProperties = { ...makeCell(fontSize), fontWeight: 700, textAlign: 'center', verticalAlign: 'middle', lineHeight: 1.12, overflow: 'hidden', whiteSpace: 'nowrap' };
  // Duty Offr / Rmks look vertically merged, but are rendered as one cell per
  // row (no rowSpan): html2canvas (PDF export) drops rowSpan text and its
  // right/bottom borders, leaving a blank faint area. Per-row cells with only
  // the outer border drawn render identically in preview, print, PDF & Word.
  const n = chunk.rows.length;
  const mid = Math.floor((n - 1) / 2);
  const rmksLines = chunk.rmks === '-' ? ['-'] : ['01xRifle (BD 08)', 'with 08xRds Live &', '02xRds Blank Cart', 'for each shift'];
  const rmksStart = Math.max(0, mid - Math.floor((rmksLines.length - 1) / 2));
  const mergedCell = (i: number, extra: React.CSSProperties = {}): React.CSSProperties => ({
    ...cell, textAlign: 'center', verticalAlign: 'middle', color: '#000', background: '#fff', opacity: 1,
    borderLeft: '1px solid #000', borderRight: '1px solid #000',
    borderTop: i === 0 ? '1px solid #000' : '1px solid transparent',
    borderBottom: i === n - 1 ? '1px solid #000' : '1px solid transparent',
    ...extra,
  });
  return (
  <div style={{ marginTop: '2.5mm' }}>
    <div style={{ fontWeight: 700, fontFamily: 'Arial, Helvetica, sans-serif', fontSize: `${fontSize}pt`, color: '#000', whiteSpace: 'nowrap' }}>Duty Post: {chunk.title}{chunk.cont ? ' (Contd)' : ''}</div>
    <table className="sudharam-roster-table" style={{ width: '100%', borderCollapse: 'collapse', border: '1px solid #000', tableLayout: 'fixed', marginTop: '1mm', background: '#fff', color: '#000' }}>
      <colgroup>{colWidths.map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}</colgroup>
      <thead><tr>
        <th style={headCell}>Date</th>
        {chunk.showBd && <th style={headCell}>BD NO</th>}
        <th style={headCell} colSpan={chunk.showBd ? 1 : 2}><ShiftHead label={chunk.firstLabel} /></th>
        {chunk.showBd && <th style={headCell}>BD NO</th>}
        <th style={headCell} colSpan={chunk.showBd ? 1 : 2}><ShiftHead label={chunk.secondLabel} /></th>
        <th style={headCell}>S/by</th>
        <th style={headCell}>Duty Offr</th><th style={headCell}>Rmks</th>
      </tr></thead>
      <tbody>
        {chunk.rows.map((r, i) => (
          <tr key={r.date + i} style={{ height: `${rowH}px` }}>
            <td style={cell}>{r.date}</td>
            {chunk.showBd && <td style={{ ...cell, textAlign: 'center' }}>{r.bd1}</td>}
            <td style={wrap} colSpan={chunk.showBd ? 1 : 2}>{r.first}</td>
            {chunk.showBd && <td style={{ ...cell, textAlign: 'center' }}>{r.bd2}</td>}
            <td style={wrap} colSpan={chunk.showBd ? 1 : 2}>{r.second}</td>
            <td style={cell}>{r.sby}</td>
            <td style={mergedCell(i, { fontWeight: 400, whiteSpace: 'nowrap', padding: '4px 2px' })}>{i === mid ? 'WO' : i === mid + 1 ? 'Mehedee' : ''}</td>
            <td style={mergedCell(i, { whiteSpace: 'nowrap', padding: '4px 2px' })}>{rmksLines[i - rmksStart] || ''}</td>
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
  const HEADER = 5, FOOTER = 5;
  let used = HEADER + 22; // header + title block on page 1
  const CAP = capMm - FOOTER;
  const ROW = (fontSize * 1.3333 + 9) / 3.7795; // line-height 1 + 4px top/bottom padding + border, mm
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
  const [preset, setPreset] = useState<7 | 15 | null>(15); // default range is 15 days
  const [allocOpen, setAllocOpen] = useState(false);
  const [allocMsg, setAllocMsg] = useState('');
  const [allocSel, setAllocSel] = useState<Record<string, [string, string]>>({ 'MT Garage': ['LAC Rasel', 'AC Masum'], 'Armory': ['SNK Jayanta', 'SNK Jihad'], 'Main Gate': ['Civ Jakir', 'Civ Anwar'] });
  const [allocRows, setAllocRows] = useState<Record<string, Row[]> | null>(null);
  // Allocate options = Distribution-eligible persons only (Duty/Week blank
  // persons like Ahsan are not offered and get no duty).
  const allocOptions = (post: string): Person[] => post === 'Armory'
    ? POST_PEOPLE[post]
    : distributionPeople(post).filter(person => person.perWeek > 0 && person.seq.length > 0);
  // Shift restriction from Distribution shift boxes: a person whose shift
  // sequence has only '1st' (e.g. Duty/Week 1, Shift 1st) can be selected
  // for 1st Shift only — in the 2nd Shift list they stay disabled
  // (unable to select), and vice versa.
  const canShift = (person: Person, idx: number) => person.seq.includes(idx === 0 ? '1st' : '2nd');
  const effectiveAlloc = (post: string): [string, string] => {
    const opts = allocOptions(post);
    const first = opts.find(o => o.name === allocSel[post][0] && canShift(o, 0))?.name
      || opts.find(o => canShift(o, 0))?.name || opts[0]?.name || '';
    const second = opts.find(o => o.name === allocSel[post][1] && o.name !== first && canShift(o, 1))?.name
      || opts.find(o => o.name !== first && canShift(o, 1))?.name
      || opts.find(o => o.name !== first)?.name || '';
    return [first, second];
  };
  const runAllocate = () => {
    setAllocRows({
      'MT Garage': allocatePost('MT Garage', MT, from, to, ...effectiveAlloc('MT Garage')),
      'Armory': allocatePost('Armory', ARMORY, from, to, ...effectiveAlloc('Armory')),
      'Main Gate': allocatePost('Main Gate', GATE, from, to, ...effectiveAlloc('Main Gate')),
    });
    setAllocMsg('Allocation Successful');
    setAllocOpen(false); // close window, back to preview with allocation applied
  };
  const rowsFor = (post: string, pattern: Row[]): Row[] => {
    const days = gen(pattern, from, to);
    const alloc = allocRows && allocRows[post];
    return alloc && alloc.length === days.length ? alloc.map((r, i) => ({ ...r, date: days[i].date })) : days;
  };
  // 7/15 Days preset toggle: selected = ON (filled + check), click again = OFF.
  const applyPreset = (days: 7 | 15) => {
    if (preset === days) { setPreset(null); return; }
    setPreset(days);
    const d = new Date(from + 'T00:00:00'); d.setDate(d.getDate() + days - 1);
    setTo(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`);
  };
  const changeFrom = (iso: string) => {
    setFrom(iso);
    if (preset) { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + preset - 1); setTo(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`); }
  };
  const changeTo = (iso: string) => { setTo(iso); setPreset(null); };
  const [pageSetup, setPageSetup] = useState<PageSetupConfig>(() => {
    try { return { paperSize: 'a4', orientation: 'landscape', margin: 'narrow', ...JSON.parse(localStorage.getItem('baf_sta_sudharam_roster_page_setup') || '{}') }; }
    catch { return { paperSize: 'a4', orientation: 'landscape', margin: 'narrow' }; }
  });
  const fontSize = 12; // Arial 12 fixed (font option removed)
  useEffect(() => { try { localStorage.setItem('baf_sta_sudharam_roster_page_setup', JSON.stringify(pageSetup)); } catch {} }, [pageSetup]);
  const PAPER_MM: Record<string, [number, number]> = { a4: [210, 297], letter: [216, 279], legal: [216, 356], a3: [297, 420] };
  const [shortMm, longMm] = PAPER_MM[pageSetup.paperSize] || PAPER_MM.a4;
  const pageW = pageSetup.orientation === 'portrait' ? shortMm : longMm;
  const pageH = pageSetup.orientation === 'portrait' ? longMm : shortMm;
  const marginMm = pageSetup.margin === 'normal' ? 15 : 8;
  const cell = makeCell(fontSize);
  const headCell: React.CSSProperties = { ...cell, fontWeight: 700, textAlign: 'center', verticalAlign: 'middle' };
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
      // html2canvas renders cell text lower than the browser preview
      // (baseline offset: text merges with the row's bottom line in the
      // actual PDF). Compensate in the PDF capture clone only: shift cell
      // text up by moving padding from top to bottom (total unchanged,
      // so row heights/pagination stay identical to preview).
      const canvas = await html2canvas(el, { scale: 2, backgroundColor: '#ffffff', width: el.offsetWidth, height: el.offsetHeight, windowWidth: el.offsetWidth + 40,
        onclone: (doc: Document) => {
          doc.querySelectorAll('.sudharam-print-page td, .sudharam-print-page th').forEach(node => {
            const c = node as HTMLElement;
            c.style.paddingTop = '0px';
            c.style.paddingBottom = '8px';
          });
        } });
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
    const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><style>@page{size:${pageW}mm ${pageH}mm;margin:${marginMm}mm}body{font-family:Arial;font-size:${fontSize}pt}table{border-collapse:collapse;width:100%}td,th{border:1px solid #000;padding:4px 2px;font-family:Arial;white-space:nowrap;vertical-align:middle;line-height:1;font-size:${fontSize}pt}</style></head><body>${pagesHtml}</body></html>`;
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
  const sections: Section[] = [
    { title: 'MT Garage', rows: rowsFor('MT Garage', MT), firstLabel: shiftLabel('MT Garage', '1st Shift', '1st Shift Duty (1800-0000)'), secondLabel: shiftLabel('MT Garage', '2nd Shift', '2nd Shift Duty (0001-0600)'), rmks: rifle, showBd: true },
    { title: 'Armory', rows: rowsFor('Armory', ARMORY), firstLabel: shiftLabel('Armory', '1st Shift', '1st Shift Duty (1800-0000)'), secondLabel: shiftLabel('Armory', '2nd Shift', '2nd Shift Duty (0001-0600)'), rmks: rifle, showBd: true },
    { title: 'Main Gate', rows: rowsFor('Main Gate', GATE), firstLabel: shiftLabel('Main Gate', '1st Shift', '1st Shift Duty (0630-1300)'), secondLabel: shiftLabel('Main Gate', '2nd Shift', '2nd Shift Duty (1300-2000)'), rmks: '-', showBd: false },
  ];
  const colWidths = autofitWidths(sections);
  const pages = useMemo(() => paginate(sections, true, pageH - marginMm * 2, fontSize), [from, to, pageH, marginMm, fontSize, allocRows]);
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
        <div className="flex flex-wrap items-end gap-2">
          {(['from', 'to'] as const).map(which => (
            <div key={which} className="flex flex-col items-center">
              <span className="text-[11px] font-bold text-center text-slate-500 dark:text-slate-400">{which === 'from' ? 'From' : 'To'}</span>
              {/* Date box — Dashboard-er moto sundor box (arrow soho, calendar icon nai) */}
              <div className="inline-flex items-center w-fit bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg px-1.5 py-1 mt-1 text-xs font-medium text-slate-700 dark:text-slate-200 shadow-xs">
                <DateNavigator
                  value={which === 'from' ? from : to}
                  onChange={(e) => (which === 'from' ? changeFrom(e.target.value) : changeTo(e.target.value))}
                  format="dd_mm_yy"
                  className="bg-transparent border-none outline-none font-bold cursor-pointer text-slate-900 dark:text-slate-100 px-1.5"
                />
              </div>
            </div>
          ))}
          <div className="flex gap-1.5 pb-0.5">
            {([7, 15] as const).map(days => {
              const on = preset === days;
              return (
                <button key={days} type="button" aria-pressed={on} onClick={() => applyPreset(days)}
                  className={on
                    ? 'flex items-center gap-1 px-3 py-2 rounded-lg bg-emerald-600 border border-emerald-600 text-white text-xs font-black shadow-md shadow-emerald-600/30 cursor-pointer'
                    : 'flex items-center gap-1 px-3 py-2 rounded-lg bg-transparent border border-slate-300 dark:border-slate-600 text-slate-400 dark:text-slate-500 text-xs font-bold opacity-70 hover:opacity-100 hover:border-emerald-600 hover:text-emerald-700 dark:hover:text-emerald-300 cursor-pointer'}>
                  {on && <Check className="w-3.5 h-3.5" strokeWidth={3.5} />}{days} Days
                </button>
              );
            })}
          </div>
        </div>
      </div>
      {/* Page Setup — above preview, preview/print update with it */}
      <div className="print:hidden">
        <PageSetupBar value={pageSetup} onChange={setPageSetup} showMargin defaultLabel="Default: A4 Landscape • Narrow Margin" />
      </div>
      {/* Allocate — button above preview; options open in a separate window */}
      <div className="print:hidden flex flex-wrap items-center justify-center gap-3 py-1">
        <button type="button" onClick={() => setAllocOpen(true)} className="px-10 py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] transition text-white text-base font-black tracking-wide shadow-lg shadow-emerald-600/30 cursor-pointer">Allocate</button>
        {/* Export — Allocate-er pase */}
        <div className="relative">
          <button type="button" onClick={() => setExportOpen(o => !o)} className="flex items-center gap-1.5 px-6 py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] transition text-white text-base font-black tracking-wide shadow-lg shadow-emerald-600/30 cursor-pointer"><Download className="w-5 h-5" /> Export</button>
          {exportOpen && (
            <div className="absolute right-0 top-full mt-1 z-50 w-40 rounded-xl border border-[#e2e8f0] dark:border-[#334155] bg-white dark:bg-[#1e293b] shadow-xl overflow-hidden">
              <button type="button" onClick={exportPdf} className="flex w-full items-center gap-2 px-3 py-2.5 text-xs font-bold hover:bg-emerald-50 dark:hover:bg-[#064e3b] cursor-pointer"><FileText className="w-4 h-4" /> PDF</button>
              <button type="button" onClick={exportWord} className="flex w-full items-center gap-2 px-3 py-2.5 text-xs font-bold hover:bg-emerald-50 dark:hover:bg-[#064e3b] cursor-pointer"><FileType className="w-4 h-4" /> Word</button>
              <button type="button" onClick={exportPrint} className="flex w-full items-center gap-2 px-3 py-2.5 text-xs font-bold hover:bg-emerald-50 dark:hover:bg-[#064e3b] cursor-pointer"><Printer className="w-4 h-4" /> Print</button>
            </div>
          )}
        </div>
        {allocMsg && <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300">{allocMsg}</span>}
      </div>
      {allocOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4 print:hidden" onClick={() => setAllocOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label="Allocate Duty" onClick={e => e.stopPropagation()}
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-[#e2e8f0] dark:border-[#334155] bg-white dark:bg-[#1e293b] shadow-2xl">
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#e2e8f0] dark:border-[#334155]">
              <h2 className="text-sm font-black text-slate-900 dark:text-white">Allocate Duty</h2>
              <button type="button" aria-label="Close" onClick={() => setAllocOpen(false)} className="p-1.5 rounded-lg hover:bg-emerald-50 dark:hover:bg-[#064e3b] cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-4 space-y-3">
              <div className="text-[11px] font-bold text-slate-500 dark:text-emerald-300/80">1st day ({fmtDt(from)}) 1st &amp; 2nd Shift select kore Allocate dile baki date gular duty rules maintain kore auto allocate hoye jbe.</div>
              {Object.keys(POST_PEOPLE).map(post => (
                <div key={post} className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-black w-24">{post}</span>
                  {[0, 1].map(idx => (
                    <label key={idx} className="text-[11px] font-bold">{idx === 0 ? '1st Shift' : '2nd Shift'}
                      <select value={effectiveAlloc(post)[idx]} onChange={e => setAllocSel(prev => ({ ...prev, [post]: idx === 0 ? [e.target.value, prev[post][1]] : [prev[post][0], e.target.value] as [string, string] }))}
                        className="block mt-1 px-2 py-1.5 rounded-lg border border-[#e2e8f0] dark:border-[#334155] bg-white dark:bg-[#1e293b] text-xs font-bold">
                        {allocOptions(post).map(person => { const allowed = canShift(person, idx); return <option key={person.name} value={person.name} disabled={!allowed}>{person.name}{allowed ? '' : idx === 0 ? ' (2nd Shift only)' : ' (1st Shift only)'}</option>; })}
                      </select>
                    </label>
                  ))}
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-t border-[#e2e8f0] dark:border-[#334155]">
              <button type="button" onClick={runAllocate} className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer">Allocate Now</button>
              {allocRows && <button type="button" onClick={() => { setAllocRows(null); setAllocMsg(''); setAllocOpen(false); }} className="px-3 py-2 rounded-xl border border-slate-300 dark:border-[#334155] text-xs font-bold cursor-pointer">Reset</button>}
              <button type="button" onClick={() => setAllocOpen(false)} className="px-3 py-2 rounded-xl border border-slate-300 dark:border-[#334155] text-xs font-bold cursor-pointer ml-auto">Cancel</button>
            </div>
          </div>
        </div>
      )}
      <div ref={wrapRef} className="w-full">
        <div className="sudharam-print-pages">
          {pages.map((page, pi) => (
            <div key={pi}>
              <div className="sudharam-page-label text-xs font-bold text-slate-500 dark:text-emerald-300/80 mb-1 print:hidden">Page {pi + 1} of {pages.length}</div>
              <div style={{ height: `${pageH * 3.7795 * scale}px`, marginBottom: '16px' }} className="overflow-hidden print:overflow-visible print:h-auto">
                <div className="sudharam-print-page" style={{
                  width: `${pageW}mm`, height: `${pageH}mm`, padding: `${Math.max(3, marginMm / 2)}mm ${marginMm}mm`, boxSizing: 'border-box',
                  background: '#fff', color: '#000', fontFamily: 'Arial, Helvetica, sans-serif', fontSize: `${fontSize}pt`,
                  transform: `scale(${scale})`, transformOrigin: 'top left',
                  boxShadow: '0 4px 24px rgba(0,0,0,0.25)',
                  display: 'flex', flexDirection: 'column',
                }}>
                  <div data-conf-header="true" style={{ textAlign: 'center', fontWeight: 700, fontFamily: 'Arial, Helvetica, sans-serif', fontSize: `${fontSize}pt`, letterSpacing: '2px', color: '#808080', flexShrink: 0, lineHeight: 1.1 }}>CONFIDENTIAL</div>
                  <div style={{ flex: 1 }}>
                  {pi === 0 && (<>
                    <div style={{ textAlign: 'center', fontWeight: 700, fontSize: '16pt', textDecoration: 'underline', marginTop: '0.5mm' }}>SECURITY DUTY ROSTER</div>
                    <div style={{ textAlign: 'center', fontWeight: 700, fontSize: `${fontSize}pt` }}>BAF STA SUDHARAM</div>
                    <div style={{ fontWeight: 700, fontSize: `${fontSize}pt`, marginTop: '1mm', textAlign: 'center' }}>DT: {fmtDt(from)} TO {fmtDt(to)}</div>
                  </>)}
                  {page.chunks.map((chunk, ci) => <PrintTable key={ci} chunk={chunk} fontSize={fontSize} colWidths={colWidths} />)}
                  {page.patrol && (
                    <div style={{ marginTop: '2.5mm' }}>
                      <div style={{ fontWeight: 700, fontSize: `${fontSize}pt` }}>Patrol Duty</div>
                      <table className="sudharam-roster-table" style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', marginTop: '1mm' }}>
                        <colgroup><col style={{ width: `${(textEm(fmtDt(from) + ' to ' + fmtDt(to)) + 0.5) / (textEm(fmtDt(from) + ' to ' + fmtDt(to)) + textEm('Flt Lt Ahsan/WO Mehedee/Sgt Yusuf') + 1) * 100}%` }} /><col /></colgroup>
                        <thead><tr><th style={{ ...headCell, textAlign: 'center', verticalAlign: 'middle' }}>Date</th><th style={{ ...headCell, textAlign: 'center', verticalAlign: 'middle' }}>Duty Pers</th></tr></thead>
                        <tbody><tr><td style={{ ...cell, textAlign: 'center', verticalAlign: 'middle' }}>{fmtDt(from)} to {fmtDt(to)}</td><td style={{ ...cell, textAlign: 'center', verticalAlign: 'middle' }}>Flt Lt Ahsan/WO Mehedee/Sgt Yusuf</td></tr></tbody>
                      </table>
                    </div>
                  )}
                  </div>
                  <div data-conf-footer="true" style={{ textAlign: 'center', fontWeight: 700, fontFamily: 'Arial, Helvetica, sans-serif', fontSize: `${fontSize}pt`, letterSpacing: '2px', color: '#808080', flexShrink: 0, marginTop: '0.5mm', lineHeight: 1.1 }}>CONFIDENTIAL</div>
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
