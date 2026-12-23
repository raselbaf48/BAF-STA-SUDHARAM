import React, { useEffect, useMemo, useState } from 'react';
import { Sliders, Settings, Power, Calendar, ArrowLeft } from 'lucide-react';
import { CustomSelect } from './CustomPickers';

// Duty Ratio Matrix — BAF STATION SUDHARAM
// Duty List > Distribution: Nominal Roll names with Days Interval (gap days between duties),
// Duty/Week (synced with Days Interval) + Shift.
// Pre-filled from Google Sheet "Duty Roster - Sudharam" Remarks column.

type Dist = { interval: string; perWeek: string; shift: string };

// Days Interval (gap g) <-> Duty/Week, exact mapping per Remarks:
// interval 6 = 1/week, 3 = 2/week, 2 = 3/week, 1 = 3.5/week, 0 = 7/week.
// Reverse: 1 -> 6, 2 -> 3, 3 -> 2, 3.5/4/5 -> 1, 7 -> 0.
// Other values fall back to duty/week = 7 / (g + 1).
const fmtNum = (n: number) => String(parseFloat(n.toFixed(2)));
const intervalToPerWeek = (interval: string): string => {
  if (interval.trim() === '') return '';
  const g = Number(interval);
  if (!Number.isFinite(g) || g < 0) return '';
  const exact: Record<number, string> = { 0: '7', 1: '3.5', 2: '3', 3: '2', 6: '1' };
  return exact[g] ?? fmtNum(7 / (g + 1));
};
const perWeekToInterval = (perWeek: string): string => {
  if (perWeek.trim() === '') return '';
  const p = Number(perWeek);
  if (!Number.isFinite(p) || p <= 0) return '';
  const exact: Record<number, string> = { 1: '6', 2: '3', 3: '2', 3.5: '1', 4: '1', 5: '1', 7: '0' };
  return exact[p] ?? String(Math.max(0, Math.round(7 / p - 1)));
};
// Fill in whichever of interval/perWeek is missing (older saved data has no perWeek).
const normalizeDist = (d: Partial<Dist> | undefined): Dist => {
  const interval = d?.interval ?? '';
  const perWeek = d?.perWeek ?? '';
  return {
    interval: interval !== '' ? interval : perWeekToInterval(perWeek),
    perWeek: perWeek !== '' ? perWeek : intervalToPerWeek(interval),
    shift: d?.shift ?? '-',
  };
};

const PREFILL: Record<string, Dist> = {
  '469278': { interval: '6', perWeek: '1', shift: '1st' },              // Sgt Halim
  '472602': { interval: '6', perWeek: '1', shift: '1st' },              // Cpl Masum
  '474455': { interval: '3', perWeek: '2', shift: '1st & 2nd' },        // LAC Rasel
  '474533': { interval: '6', perWeek: '1', shift: '2nd' },              // LAC Shohel
  '475093': { interval: '', perWeek: '', shift: '-' },                  // LAC Ahsan Habib (MT Ops)
  '475117': { interval: '6', perWeek: '1', shift: '2nd' },              // LAC Asadullah
  '475708': { interval: '3', perWeek: '2', shift: '1st & 2nd' },        // LAC Touhidul
  '476404': { interval: '2', perWeek: '3', shift: '1st & 2nd & 1st' },  // LAC Nur Nabi
  '477017': { interval: '2', perWeek: '3', shift: '2nd & 1st & 2nd' },  // AC Masum
  '502744': { interval: '1', perWeek: '3.5', shift: '1st & 2nd' },      // SNK Jayanta (Armory)
  '502929': { interval: '1', perWeek: '3.5', shift: '1st & 2nd' },      // SNK Hedayet (Armory)
  '503167': { interval: '1', perWeek: '3.5', shift: '1st & 2nd' },      // SNK Jihad (Armory)
  'TS/2612': { interval: '1', perWeek: '3.5', shift: '1st & 2nd' },     // TM Sazzad (Main Gate)
  'MES/380695': { interval: '1', perWeek: '3.5', shift: '1st & 2nd' },  // Civ Jakir (Main Gate)
  'MS/7246': { interval: '1', perWeek: '3.5', shift: '1st & 2nd' },     // Civ Anowar (Main Gate)
  'MS/9686': { interval: '1', perWeek: '3.5', shift: '1st & 2nd' },     // Civ Rahmat Ali (Main Gate)
};

const KEY = 'baf_stn_sudharam_distribution_v2';
const OLD_KEY = 'baf_stn_sudharam_distribution_v1';
const DUTY_KEY = 'baf_stn_sudharam_duty_list_v3';

type Eligible = { ranks: string[] };
type Duty = { enabled?: boolean; serNo: number; name: string; post: string; shift: string; timing: string; shiftTimings?: Record<string,string>; dailyReq: number; category: string; eligible: Eligible; stateRules?: { onParade?: boolean; dutyOff?: boolean; onPT?: boolean } };

const DEFAULT_DUTIES: Duty[] = [
  { serNo: 1, name: 'MT Garage Duty', post: 'MT Garage', shift: '1st Shift', timing: '1800-0000', shiftTimings: { '1st': '1800-0000', '2nd': '0001-0600', 'S/by': 'As Required' }, dailyReq: 2, category: 'Security', eligible: { ranks: ['Sgt', 'Cpl', 'LAC', 'AC'] } },
  { serNo: 2, name: 'Armory Duty', post: 'Armory', shift: '1st Shift', timing: '1800-0000', shiftTimings: { '1st': '1800-0000', '2nd': '0001-0600', 'S/by': 'As Required' }, dailyReq: 2, category: 'Security', eligible: { ranks: ['SNK'] } },
  { serNo: 3, name: 'Main Gate Duty', post: 'Main Gate', shift: '1st Shift', timing: '0630-1300', shiftTimings: { '1st': '0630-1300', '2nd': '1300-2000', 'S/by': 'As Required' }, dailyReq: 2, category: 'Security', eligible: { ranks: ['TM', 'Civ'] } },
];


export const SudharamDutyRatio: React.FC<{ airmen?: any[] }> = ({ airmen = [] }) => {
  const [tab, setTab] = useState<'duty-list' | 'distribution'>('duty-list');
  const [distSer, setDistSer] = useState<number>(1);
  const [armorySeq, setArmorySeq] = useState<string>(() => { try { const saved = localStorage.getItem('baf_sta_sudharam_armory_duty_sequence'); return !saved || saved === '1st-2nd-1st-S/by' || saved === '1st-2nd-S/by' ? '2nd-1st-S/by' : saved; } catch { return '2nd-1st-S/by'; } });
  useEffect(() => { try { localStorage.setItem('baf_sta_sudharam_armory_duty_sequence', armorySeq); } catch {} }, [armorySeq]);
  const [duties, setDuties] = useState<Duty[]>(() => {
    try { const saved = JSON.parse(localStorage.getItem(DUTY_KEY) || 'null'); return Array.isArray(saved) && saved.length ? saved.map((d:any)=>({...d, eligible:{ranks:d.eligible?.ranks||[]}})) : DEFAULT_DUTIES; }
    catch { return DEFAULT_DUTIES; }
  });
  const [editSer, setEditSer] = useState<number | null>(null);
  const [gearShift, setGearShift] = useState<string>('1st');
  const [timingSer, setTimingSer] = useState<number | null>(null);
  useEffect(() => { try { localStorage.setItem(DUTY_KEY, JSON.stringify(duties)); } catch {} }, [duties]);
  const [dist, setDist] = useState<Record<string, Dist>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (saved) {
        const merged: Record<string, Dist> = {};
        Object.entries({ ...PREFILL, ...saved }).forEach(([k, v]: any) => { merged[k] = normalizeDist(v); });
        return merged;
      }
      const oldSaved = JSON.parse(localStorage.getItem(OLD_KEY) || '{}');
      const migrated: Record<string, Dist> = {};
      const conv: Record<string,string> = { '0':'', '1':'6', '2':'3', '3':'2', '4':'1', '5':'1', '6':'0', '7':'0' };
      Object.entries(oldSaved).forEach(([k,v]: any) => {
        const perWeek = String(v?.perWeek ?? '');
        migrated[k] = normalizeDist({ interval: conv[perWeek] ?? perWeekToInterval(perWeek), perWeek: perWeek === '0' ? '' : perWeek, shift: v?.shift ?? '-' });
      });
      return { ...PREFILL, ...migrated };
    } catch { return { ...PREFILL }; }
  });

  useEffect(() => {
    try { localStorage.setItem(KEY, JSON.stringify(dist)); } catch {}
  }, [dist]);

  const rows = useMemo(
    () => [...airmen].sort((a, b) => (a.serNo || 0) - (b.serNo || 0)),
    [airmen],
  );

  // Shift boxes: Duty/Week যত, Shift-এ ততগুলা box (3.5 হলে 4টা)।
  // Box-এ 1 click = 1st, 2 click = 2nd, 3 click = reset (blank)।
  // Duty/Week nil/blank হলে Shift-এ শুধু '-'।
  const boxCount = (perWeek: string) => {
    const n = Number(perWeek);
    return Number.isFinite(n) && n > 0 ? Math.ceil(n) : 0;
  };
  const parseBoxes = (entry: Dist): string[] => {
    const count = boxCount(entry.perWeek);
    if (!count) return [];
    const tokens = entry.shift.split('&').map(x => x.trim()).map(x => (x === '1st' || x === '2nd' ? x : ''));
    return Array.from({ length: count }, (_, i) => tokens[i] || '');
  };
  const boxesToShift = (boxes: string[]) =>
    boxes.some(b => b) ? boxes.map(b => b || '-').join(' & ') : '-';
  const cycleBox = (bdNo: string, idx: number) =>
    setDist(prev => {
      const cur = normalizeDist(prev[bdNo]);
      const boxes = parseBoxes(cur);
      if (!boxes.length) return prev;
      boxes[idx] = boxes[idx] === '' ? '1st' : boxes[idx] === '1st' ? '2nd' : '';
      return { ...prev, [bdNo]: { ...cur, shift: boxesToShift(boxes) } };
    });

  // Editing Days Interval updates Duty/Week and vice versa (synced conversion).
  // Shift boxes resize with Duty/Week (existing box values kept in order).
  const setField = (bdNo: string, field: keyof Dist, value: string) =>
    setDist(prev => {
      const cur = normalizeDist(prev[bdNo]);
      let next: Dist = field === 'interval'
        ? { ...cur, interval: value, perWeek: intervalToPerWeek(value) }
        : field === 'perWeek'
          ? { ...cur, perWeek: value, interval: perWeekToInterval(value) }
          : { ...cur, shift: value };
      if (field !== 'shift' && boxCount(next.perWeek) > 0) {
        next = { ...next, shift: boxesToShift(parseBoxes({ ...next, shift: cur.shift })) };
      }
      return { ...prev, [bdNo]: next };
    });

  const allRanks = useMemo(() => {
    const cafeOrder = ['Flt Lt', 'MWO', 'SWO', 'WO', 'Sgt', 'Cpl', 'LAC', 'AC-1', 'AC', 'SNK', 'TM', 'Civ'];
    const present = [...new Set(rows.map(a => a.rank).filter(Boolean))];
    return [...cafeOrder.filter(r => present.includes(r)), ...present.filter(r => !cafeOrder.includes(r))];
  }, [rows]);
  const eligibleCount = (d: Duty) => rows.filter(a => d.eligible.ranks.includes(a.rank)).length;
  const eligibleSummary = (d: Duty) => d.eligible.ranks.length ? d.eligible.ranks.join(', ') : 'All Ranks';
  const updateDuty = (serNo: number, fn: (d: Duty) => Duty) =>
    setDuties(prev => prev.map(d => d.serNo === serNo ? fn(d) : d));
  const toggleIn = (list: string[], v: string) => list.includes(v) ? list.filter(x => x !== v) : [...list, v];
  const eligiblePersons = (d: Duty) => rows.filter(a => d.eligible.ranks.includes(a.rank));
  // Weekly requirement: Daily Req 2 = 1 per shift per day => 14/week (1st: 7, 2nd: 7).
  // Allocated: each eligible person's Duty/Week split by their shift pattern
  // ('1st & 2nd' 2/week = 1+1, '1st & 2nd & 1st' 3/week = 2+1, single shift = all to
  // that shift, '-' / blank = 0).
  const weeklySummary = (d: Duty) => {
    const required = (d.dailyReq || 0) * 7;
    const reqPerShift = required / 2;
    let first = 0, second = 0;
    eligiblePersons(d).forEach(a => {
      const entry = normalizeDist(dist[a.bdNo]);
      const perWeek = Number(entry.perWeek) || 0;
      const tokens = entry.shift.split('&').map(s => s.trim()).filter(s => s === '1st' || s === '2nd');
      if (!perWeek || tokens.length === 0) return;
      first += perWeek * tokens.filter(s => s === '1st').length / tokens.length;
      second += perWeek * tokens.filter(s => s === '2nd').length / tokens.length;
    });
    const allocated = first + second;
    const ok = Math.abs(allocated - required) < 0.001
      && Math.abs(first - reqPerShift) < 0.001
      && Math.abs(second - reqPerShift) < 0.001;
    return { required, reqPerShift, allocated, first, second, ok };
  };
  const renderWeeklySummary = (d: Duty) => {
    const w = weeklySummary(d);
    return (
      <div className={`flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5 rounded-lg border px-3 py-1.5 text-[11px] sm:text-xs font-black ${w.ok
        ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-[#1e293b] text-emerald-800 dark:text-emerald-200'
        : 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'}`}>
        <span>Required/week: {fmtNum(w.required)} (1st: {fmtNum(w.reqPerShift)}, 2nd: {fmtNum(w.reqPerShift)})</span>
        <span aria-hidden="true">•</span>
        <span>Allocated/week: {fmtNum(w.allocated)} (1st: {fmtNum(w.first)}, 2nd: {fmtNum(w.second)})</span>
        <span>{w.ok ? '✓ Exact' : '⚠ Mismatch'}</span>
      </div>
    );
  };
  const shiftTiming = (d: Duty, sh: string) => { const gate = d.post === 'Main Gate'; return sh === '1st Shift' ? (gate ? '0630-1300' : '1800-0000') : sh === '2nd Shift' ? (gate ? '1300-2000' : '0001-0600') : sh === 'S/by' ? 'As Required' : d.timing; };
  const reorderDuty = (serNo: number, target: number) => setDuties(prev => { const arr=[...prev].sort((a,b)=>a.serNo-b.serNo); const i=arr.findIndex(x=>x.serNo===serNo); const j=arr.findIndex(x=>x.serNo===target); if(i<0||j<0) return prev; const [m]=arr.splice(i,1); arr.splice(j,0,m); return arr.map((x,k)=>({...x,serNo:k+1})); });

  const inputCls = 'w-20 px-2 py-1.5 rounded-lg border border-[#e2e8f0] dark:border-[#334155] bg-white dark:bg-[#1e293b] text-xs font-bold text-center';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-xl font-black text-slate-900 dark:text-white">
          <Sliders className="w-5 h-5 text-emerald-600" /> Duty Ratio Matrix
        </h1>
      </div>

      {/* Duty List */}
      <div className="rounded-2xl border border-[#e2e8f0] dark:border-[#334155]/60 bg-white dark:bg-[#0f172a] overflow-hidden">
        <div className="flex items-stretch gap-2 px-3 sm:px-4 pt-3">
          <button type="button" onClick={() => setTab('duty-list')}
            className={`flex-1 px-4 py-3 sm:py-3.5 rounded-xl text-base sm:text-lg font-black cursor-pointer ${tab === 'duty-list' ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'}`}>
            Duty List
          </button>
          <button type="button" onClick={() => setTab('distribution')}
            className={`flex-1 px-4 py-3 sm:py-3.5 rounded-xl text-base sm:text-lg font-black cursor-pointer ${tab === 'distribution' ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'}`}>
            Distribution
          </button>
        </div>

        {tab === 'duty-list' ? (
          editSer !== null && duties.find(x=>x.serNo===editSer) ? (() => { const d = duties.find(x => x.serNo === editSer)!; const timings = d.shiftTimings || { '1st': d.timing, '2nd': '', 'S/by': 'As Required' }; return (
          <div className="fixed inset-0 z-[200] overflow-y-auto bg-slate-100 dark:bg-[#0b1120]">
            <div className="mx-auto flex min-h-full w-full max-w-[980px] flex-col px-2.5 py-2.5 sm:px-4 sm:py-3">
              <div className="mb-2.5 flex flex-nowrap items-center gap-2">
                <button type="button" onClick={()=>setEditSer(null)} className="flex shrink-0 items-center gap-1 px-2 py-1.5 sm:px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] sm:text-xs font-black cursor-pointer"><ArrowLeft className="w-4 h-4" /> Back<span className="hidden sm:inline">&nbsp;to Duty List</span></button>
                <h2 className="flex-1 min-w-0 truncate text-center text-sm sm:text-lg font-black tracking-wide text-slate-900 dark:text-white underline underline-offset-4">{d.serNo}. {d.name.toUpperCase()}</h2>
                <button type="button" onClick={()=>setEditSer(null)} className="shrink-0 px-3 sm:px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer">Done</button>
              </div>
              <div className="grid items-start gap-2.5 md:grid-cols-2">
                  <section className="flex flex-col justify-center rounded-xl border border-indigo-200 dark:border-indigo-900/70 bg-white dark:bg-[#111a2e] px-3 py-2.5 shadow-sm">
                    <div className="grid grid-cols-2 gap-2.5">
                      <label className="block text-xs font-black">1. Ser No * (Mandatory)
                        <CustomSelect value={d.serNo} onChange={e=>{const t=Number(e.target.value); reorderDuty(d.serNo,t); setEditSer(t);}} className="mt-1 w-full px-2 py-1.5 rounded-lg border border-[#e2e8f0] dark:border-[#334155] bg-white dark:bg-[#1e293b] text-sm font-bold">
                          {duties.map(x=><option key={x.serNo} value={x.serNo}>{x.serNo}{x.serNo===d.serNo?' (Current Position)':''}</option>)}
                        </CustomSelect>
                        <span className="mt-0.5 block text-[11px] font-bold text-indigo-500">Total Duties: {duties.length}</span></label>
                      <label className="block text-xs font-black">Daily Req
                        <input type="number" min="0" max="50" value={d.dailyReq} onChange={e=>updateDuty(d.serNo,x=>({...x,dailyReq:Number(e.target.value)||0}))} className="mt-1 w-full px-2 py-1.5 rounded-lg border border-[#e2e8f0] dark:border-[#334155] bg-white dark:bg-[#1e293b] text-sm font-bold" /></label>
                    </div>
                    <label className="mt-2 block text-xs font-black">2. Duty Name *
                      <input value={d.name} onChange={e=>updateDuty(d.serNo,x=>({...x,name:e.target.value}))} className="mt-1 w-full px-2 py-1.5 rounded-lg border border-[#e2e8f0] dark:border-[#334155] bg-white dark:bg-[#1e293b] text-sm font-bold" /></label>
                  </section>
                  <section className="flex flex-col justify-center rounded-xl border border-indigo-200 dark:border-indigo-900/70 bg-white dark:bg-[#111a2e] px-3 py-2.5 shadow-sm">
                    <div className="text-xs font-black mb-1.5">3. Shift <span className="font-bold text-slate-500">(shift-এ click করে timing change করা যাবে)</span></div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {['1st','2nd','S/by'].map(sh=>(
                        <button key={sh} type="button" onClick={()=>setGearShift(sh)} className={`px-1.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-black cursor-pointer ${gearShift===sh?'bg-indigo-600 text-white':'border border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300'}`}>{sh}{sh!=='S/by'?' Shift':''}<span className="block text-[10px] font-bold opacity-80">{timings[sh]||'-'}</span></button>
                      ))}
                    </div>
                    <label className="flex items-center gap-2 mt-2 text-xs font-bold">Timing ({gearShift})
                      <input value={timings[gearShift]||''} onChange={e=>updateDuty(d.serNo,x=>({...x,shiftTimings:{...(x.shiftTimings||timings),[gearShift]:e.target.value}}))} className="min-w-0 flex-1 px-2 py-1.5 rounded-lg border border-[#e2e8f0] dark:border-[#334155] bg-white dark:bg-[#1e293b] text-xs font-bold" placeholder="1800-0000" />
                    </label>
                  </section>
                  <section className="flex flex-col justify-center rounded-xl border border-indigo-200 dark:border-indigo-900/70 bg-white dark:bg-[#111a2e] px-3 py-2.5 shadow-sm">
                    <div className="mb-1.5 flex items-center justify-between text-xs font-black"><span>4. Eligible Rank</span><span className="text-[11px] font-bold text-slate-500">Eligible Pers: {eligibleCount(d)}</span></div>
                    <div className="flex flex-wrap gap-1.5">{allRanks.map(r=>(
                      <label key={r} className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border text-xs font-bold cursor-pointer ${d.eligible.ranks.includes(r)?'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200':'border-[#e2e8f0] dark:border-[#334155] bg-white dark:bg-[#0f172a]'}`}>
                        <input type="checkbox" checked={d.eligible.ranks.includes(r)} onChange={()=>updateDuty(d.serNo,x=>({...x,eligible:{ranks:toggleIn(x.eligible.ranks,r)}}))} />{r}</label>))}
                    </div>
                  </section>
                  <section className="flex flex-col justify-center rounded-xl border border-indigo-200 dark:border-indigo-900/70 bg-white dark:bg-[#111a2e] px-3 py-2.5 shadow-sm">
                    <div className="text-xs font-black mb-1.5">STATE RULES (PARADE & PT)</div>
                    <div className="grid grid-cols-3 gap-1.5">
                    {([['onParade','On Parade'],['dutyOff','Duty Off'],['onPT','On PT']] as const).map(([k,label])=>(
                      <label key={k} className={`flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg border text-[11px] sm:text-xs font-black cursor-pointer ${d.stateRules?.[k]?'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40':'border-slate-200 dark:border-slate-700'}`}>{label}
                        <input type="checkbox" checked={!!d.stateRules?.[k]} onChange={e=>updateDuty(d.serNo,x=>({...x,stateRules:{...x.stateRules,[k]:e.target.checked}}))} className="h-4 w-4 shrink-0 accent-emerald-600" /></label>
                    ))}
                    </div>
                  </section>
              </div>
            </div>
          </div>
          ); })() : (
          <div className="px-3 py-3 space-y-4 bg-slate-50 dark:bg-[#0b1120] rounded-b-2xl">
            <h2 className="text-center text-lg font-black tracking-wide text-slate-900 dark:text-white underline underline-offset-4">DUTY LIST</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-stretch">
            {[...duties].sort((a,b)=>a.serNo-b.serNo).slice(0,3).map((d) => (
              <div key={d.serNo} className="h-full flex flex-col rounded-2xl border border-indigo-200 dark:border-indigo-900/70 bg-white dark:bg-[#111a2e] px-4 py-4 shadow-md">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-base sm:text-lg font-black tracking-wide text-slate-900 dark:text-white">{d.serNo}. {d.name.toUpperCase()}</div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <button type="button" title={d.enabled === false ? 'Enable duty' : 'Disable duty'}
                      onClick={() => updateDuty(d.serNo, x => ({ ...x, enabled: x.enabled === false ? true : false }))}
                      className="cursor-pointer"><Power className={`w-5 h-5 ${d.enabled === false ? 'text-slate-500' : 'text-emerald-400'}`} /></button>
                    <button type="button" onClick={() => { setGearShift('1st'); setEditSer(d.serNo); }} className="cursor-pointer" title="Duty Settings" aria-label={`Settings ${d.name}`}>
                      <Settings className="w-5 h-5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white" />
                    </button>
                  </div>
                </div>
                <div className="mt-4 flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#0d1526] px-4 py-3">
                  <div>
                    <div className="text-[11px] font-black tracking-widest text-slate-500 dark:text-slate-400">DAILY REQ</div>
                    <div className="text-2xl font-black text-indigo-600 dark:text-indigo-400">{d.dailyReq}</div>
                  </div>
                  <div className="w-11 h-11 rounded-full bg-indigo-100 dark:bg-indigo-950 flex items-center justify-center"><Calendar className="w-5 h-5 text-indigo-600 dark:text-indigo-400" /></div>
                </div>
              </div>
            ))}
            </div>
          </div>
          )
        ) : (
          (() => { const sel = [...duties].sort((a,b)=>a.serNo-b.serNo).slice(0,3).find(x=>x.serNo===distSer) || [...duties].sort((a,b)=>a.serNo-b.serNo)[0]; const elig = sel ? eligiblePersons(sel) : []; return (
          <div className="px-3 py-3">
            <h2 className="pb-2 text-center text-lg font-black tracking-wide text-slate-900 dark:text-white underline underline-offset-4">DISTRIBUTION</h2>
            <div className="flex flex-wrap justify-center gap-2 pb-3">
              {[...duties].sort((a,b)=>a.serNo-b.serNo).slice(0,3).map(d=>(
                <button key={d.serNo} type="button" onClick={()=>setDistSer(d.serNo)}
                  className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-black cursor-pointer ${sel?.serNo===d.serNo ? 'bg-emerald-600 text-white shadow' : 'border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-[#1e293b] text-emerald-800 dark:text-emerald-200'}`}>
                  {d.serNo}. {d.name}
                </button>
              ))}
            </div>
            <p className="pb-2 text-center text-[11px] font-bold text-slate-500">{sel?.name} — Eligible Rank ({sel?.eligible.ranks.join(', ')}) অনুযায়ী Nominal Roll{sel?.post !== 'Armory' && ' • Days Interval = এক duty-র পর পরের duty পর্যন্ত gap দিন • Shift box: 1 click = 1st, 2 click = 2nd, 3 click = reset'}</p>
            {sel?.post === 'Armory' && (
              <div className="flex flex-wrap items-center justify-center gap-2 pb-3">
                <label className="text-xs font-black">Duty Sequence
                  <CustomSelect value={armorySeq} onChange={e => setArmorySeq(e.target.value)} className="ml-2 px-3 py-2 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-[#1e293b] text-xs sm:text-sm font-black">
                    <option value="2nd-1st-S/by">2nd → 1st → S/by (Exact)</option>
                    <option value="1st-2nd-S/by">1st → 2nd → S/by</option>
                    <option value="1st-2nd-1st-S/by">1st → 2nd → 1st → S/by</option>
                    <option value="2nd-1st-2nd-S/by">2nd → 1st → 2nd → S/by</option>
                    <option value="1st-S/by-2nd">1st → S/by → 2nd</option>
                  </CustomSelect>
                </label>
                <span className="text-[11px] font-bold text-slate-500">Allocate-এ এই sequence exact maintain হবে (৩ জন MODC)</span>
              </div>
            )}
            {sel && sel.post !== 'Armory' && <div className="pb-2">{renderWeeklySummary(sel)}</div>}
            <div className="overflow-x-auto">
            <table className="w-full text-xs" style={{ borderCollapse: 'collapse' }}>
              <thead>
                <tr className="bg-emerald-700 text-white">
                  <th className="px-2 py-2 text-left font-black">Ser No</th>
                  <th className="px-2 py-2 text-left font-black">BD NO</th>
                  <th className="px-2 py-2 text-left font-black">Rank</th>
                  <th className="px-2 py-2 text-left font-black">Name</th>
                  <th className="px-2 py-2 text-left font-black">Br/Trade</th>
                  {sel?.post !== 'Armory' && <>
                  <th className="px-2 py-2 text-center font-black">Days Interval</th>
                  <th className="px-2 py-2 text-center font-black">Duty/Week</th>
                  <th className="px-2 py-2 text-center font-black">Shift</th>
                  </>}
                </tr>
              </thead>
              <tbody>
                {elig.map((a, i) => (
                  <tr key={a.bdNo} className={i % 2 ? 'bg-emerald-50/60 dark:bg-[#1e293b]/50' : ''}>
                    <td className="px-2 py-1.5 font-bold">{a.serNo ?? i + 1}</td>
                    <td className="px-2 py-1.5 font-mono font-bold">{a.bdNo}</td>
                    <td className="px-2 py-1.5 font-bold">{a.rank}</td>
                    <td className="px-2 py-1.5 font-bold">{a.fullName || a.name}</td>
                    <td className="px-2 py-1.5 font-bold">{a.trade}</td>
                    {sel?.post !== 'Armory' && <>
                    <td className="px-2 py-1.5 text-center">
                      <input type="number" min="0" max="30" value={dist[a.bdNo]?.interval ?? ''}
                        onChange={e => setField(a.bdNo, 'interval', e.target.value)} className={inputCls} />
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      <input type="number" min="0" max="7" step="0.5" value={dist[a.bdNo]?.perWeek ?? ''}
                        onChange={e => setField(a.bdNo, 'perWeek', e.target.value)} className={inputCls} />
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      {(() => { const entry = normalizeDist(dist[a.bdNo]); const boxes = parseBoxes(entry); return boxes.length === 0
                        ? <span className="text-sm font-black text-slate-400">-</span>
                        : <div className="flex flex-nowrap justify-center gap-1.5">
                            {boxes.map((b, bi) => (
                              <button key={bi} type="button" onClick={() => cycleBox(a.bdNo, bi)}
                                title="1 click = 1st, 2 click = 2nd, 3 click = reset"
                                aria-label={`Shift box ${bi + 1}: ${b || 'blank'}`}
                                className={`min-w-[52px] px-2 py-2 rounded-lg border-2 text-xs font-black cursor-pointer transition-colors ${b === '1st'
                                  ? 'border-emerald-700 bg-emerald-700 text-white'
                                  : b === '2nd'
                                    ? 'border-slate-700 bg-slate-700 text-white dark:border-slate-200 dark:bg-slate-200 dark:text-slate-900'
                                    : 'border-dashed border-slate-300 dark:border-slate-600 bg-white dark:bg-transparent text-slate-400'}`}>
                                {b || '—'}
                              </button>
                            ))}
                          </div>; })()}
                    </td>
                    </>}
                  </tr>
                ))}
              </tbody>
            </table>
            {elig.length===0 && <div className="py-3 text-center text-xs font-bold text-red-500">No eligible person</div>}
            </div>
          </div>
          ); })()
        )}
      </div>
    </div>
  );
};
