import React, { useEffect, useState } from 'react';
import { BookOpen, Plus, Trash2, LogOut, LogIn } from 'lucide-react';
import type { Airman } from '../types';

// Book Out Register — date-wise record of who went where, Time Out / Time In.
// Persisted locally; Dashboard widget and Register share the same storage.
export type BookOutEntry = {
  id: string; bdNo: string; rank: string; name: string;
  date: string; place: string; timeOut: string; timeIn: string;
};
const KEY = 'baf_stn_sudharam_book_out_v1';
export const loadBookOut = (): BookOutEntry[] => {
  try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
};
export const saveBookOut = (rows: BookOutEntry[]) => {
  try { localStorage.setItem(KEY, JSON.stringify(rows)); } catch {}
  window.dispatchEvent(new Event('baf_book_out_changed'));
};
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nowTime = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const fmtDate = (iso: string) => { const d = new Date(iso + 'T00:00:00'); return isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }); };

const useBookOut = () => {
  const [rows, setRows] = useState<BookOutEntry[]>(loadBookOut);
  useEffect(() => {
    const sync = () => setRows(loadBookOut());
    window.addEventListener('baf_book_out_changed', sync);
    window.addEventListener('storage', sync);
    return () => { window.removeEventListener('baf_book_out_changed', sync); window.removeEventListener('storage', sync); };
  }, []);
  const update = (next: BookOutEntry[]) => { setRows(next); saveBookOut(next); };
  return { rows, update };
};

const inputCls = 'px-2.5 py-2 rounded-lg border border-[#e2e8f0] dark:border-[#334155] bg-white dark:bg-[#1e293b] text-xs font-bold text-slate-900 dark:text-white';
const labelCls = 'flex flex-col gap-1 text-[11px] font-bold text-slate-500 dark:text-slate-400';

const AddForm: React.FC<{ airmen: Airman[]; defaultDate: string; onAdd: (e: BookOutEntry) => void; compact?: boolean }> = ({ airmen, defaultDate, onAdd, compact }) => {
  const [bdNo, setBdNo] = useState('');
  const [date, setDate] = useState(defaultDate);
  const [place, setPlace] = useState('');
  const [timeOut, setTimeOut] = useState(nowTime());
  const [timeIn, setTimeIn] = useState('');
  const person = airmen.find(a => a.bdNo === bdNo);
  const submit = () => {
    if (!person || !place.trim() || !date) return;
    onAdd({ id: `${Date.now()}`, bdNo: person.bdNo, rank: person.rank, name: person.fullName || person.name, date, place: place.trim(), timeOut, timeIn });
    setPlace(''); setTimeIn(''); setTimeOut(nowTime());
  };
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className={labelCls}>Person
        <select value={bdNo} onChange={e => setBdNo(e.target.value)} className={inputCls}>
          <option value="">Select person</option>
          {airmen.map(a => <option key={a.bdNo} value={a.bdNo}>{a.rank} {a.fullName || a.name} ({a.bdNo})</option>)}
        </select>
      </label>
      {!compact && <label className={labelCls}>Date<input type="date" value={date} onChange={e => setDate(e.target.value)} className={inputCls} /></label>}
      <label className={labelCls}>Place / Purpose<input value={place} onChange={e => setPlace(e.target.value)} placeholder="Kothay gese" className={inputCls} /></label>
      <label className={labelCls}>Time Out<input type="time" value={timeOut} onChange={e => setTimeOut(e.target.value)} className={inputCls} /></label>
      {!compact && <label className={labelCls}>Time In<input type="time" value={timeIn} onChange={e => setTimeIn(e.target.value)} className={inputCls} /></label>}
      <button type="button" onClick={submit} disabled={!person || !place.trim()}
        className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-black cursor-pointer">
        <Plus className="w-4 h-4" /> Book Out
      </button>
    </div>
  );
};

// Dashboard Book Out — visible to everyone.
export const BookOutDashboard: React.FC<{ airmen: Airman[] }> = ({ airmen }) => {
  const { rows, update } = useBookOut();
  const today = todayIso();
  const todays = rows.filter(r => r.date === today).sort((a, b) => a.timeOut.localeCompare(b.timeOut));
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs">
      <div className="flex items-center gap-2 mb-3">
        <BookOpen className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
        <h2 className="text-sm font-black text-slate-900 dark:text-white">Book Out</h2>
        <span className="text-[11px] font-bold text-slate-500">{fmtDate(today)} • {todays.filter(r => !r.timeIn).length} out now</span>
      </div>
      <AddForm airmen={airmen} defaultDate={today} compact onAdd={e => update([...rows, e])} />
      <div className="mt-3 space-y-1.5">
        {todays.length === 0 && <div className="text-xs font-bold text-slate-400">Ajk keu book out nai.</div>}
        {todays.map(r => (
          <div key={r.id} className="flex flex-wrap items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-100 bg-slate-50 dark:bg-slate-800/60 rounded-lg px-3 py-2">
            <span>{r.rank} {r.name}</span>
            <span className="text-slate-500">→ {r.place}</span>
            <span className="inline-flex items-center gap-1"><LogOut className="w-3.5 h-3.5 text-amber-600" />{r.timeOut || '-'}</span>
            {r.timeIn
              ? <span className="inline-flex items-center gap-1"><LogIn className="w-3.5 h-3.5 text-emerald-600" />{r.timeIn}</span>
              : <button type="button" onClick={() => update(rows.map(x => x.id === r.id ? { ...x, timeIn: nowTime() } : x))}
                  className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[11px] font-black cursor-pointer">Time In</button>}
          </div>
        ))}
      </div>
    </div>
  );
};

// Sidebar Book Out Register — date-wise full record.
export const BookOutRegister: React.FC<{ airmen: Airman[] }> = ({ airmen }) => {
  const { rows, update } = useBookOut();
  const [filterDate, setFilterDate] = useState('');
  const shown = rows
    .filter(r => !filterDate || r.date === filterDate)
    .sort((a, b) => b.date.localeCompare(a.date) || a.timeOut.localeCompare(b.timeOut));
  const dates = [...new Set(shown.map(r => r.date))];
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-black text-slate-900 dark:text-white flex items-center gap-2">
        <BookOpen className="w-6 h-6 text-emerald-600 dark:text-emerald-400" /> Book Out Register
      </h1>
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs">
        <AddForm airmen={airmen} defaultDate={todayIso()} onAdd={e => update([...rows, e])} />
      </div>
      <div className="flex items-center gap-2">
        <label className={labelCls}>Date wise dekho
          <input type="date" value={filterDate} onChange={e => setFilterDate(e.target.value)} className={inputCls} />
        </label>
        {filterDate && <button type="button" onClick={() => setFilterDate('')} className="mt-4 px-3 py-2 rounded-lg border border-emerald-600 text-emerald-700 dark:text-emerald-300 text-xs font-bold cursor-pointer">Sob date</button>}
      </div>
      {dates.length === 0 && <div className="text-xs font-bold text-slate-400">Kono book out record nai.</div>}
      {dates.map(date => (
        <div key={date} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
          <div className="px-4 py-2 font-black text-xs text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-[#064e3b]/60">{fmtDate(date)}</div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs font-bold text-slate-800 dark:text-slate-100">
              <thead><tr className="text-left text-slate-500">
                <th className="px-4 py-2">BD NO</th><th className="px-2 py-2">Rank &amp; Name</th>
                <th className="px-2 py-2">Place / Purpose</th><th className="px-2 py-2">Time Out</th><th className="px-2 py-2">Time In</th><th className="px-2 py-2"></th>
              </tr></thead>
              <tbody>
                {shown.filter(r => r.date === date).map(r => (
                  <tr key={r.id} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="px-4 py-2">{r.bdNo}</td>
                    <td className="px-2 py-2">{r.rank} {r.name}</td>
                    <td className="px-2 py-2">{r.place}</td>
                    <td className="px-2 py-2">{r.timeOut || '-'}</td>
                    <td className="px-2 py-2">{r.timeIn || (
                      <button type="button" onClick={() => update(rows.map(x => x.id === r.id ? { ...x, timeIn: nowTime() } : x))}
                        className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[11px] font-black cursor-pointer">Time In</button>
                    )}</td>
                    <td className="px-2 py-2">
                      <button type="button" aria-label="Delete entry" onClick={() => update(rows.filter(x => x.id !== r.id))}
                        className="p-1 rounded-md text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-900/30 cursor-pointer"><Trash2 className="w-4 h-4" /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
};
