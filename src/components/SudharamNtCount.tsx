import React, { useMemo, useState } from 'react';
import { INITIAL_AIRMEN } from '../data/initialAirmen';
import { CustomDatePicker } from './CustomPickers';

// Nt Count State — BAF STATION SUDHARAM: sobar (22 jon) info
export const SudharamNtCount: React.FC<any> = ({ airmen = [], selectedDate, setSelectedDate }) => {
  const [date, setDate] = useState(selectedDate || new Date().toISOString().slice(0, 10));
  const people = useMemo(() => {
    const byBd = new Map<string, any>();
    for (const a of INITIAL_AIRMEN as any[]) byBd.set(String(a.bdNo), a);
    for (const a of airmen as any[]) if (byBd.has(String(a.bdNo))) byBd.set(String(a.bdNo), { ...byBd.get(String(a.bdNo)), ...a });
    return Array.from(byBd.values()).sort((x, y) => (x.serNo || 0) - (y.serNo || 0));
  }, [airmen]);
  const fmt = (iso: string) => { const d = new Date(iso + 'T00:00:00'); const m = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getMonth()]; return `${String(d.getDate()).padStart(2,'0')} ${m} ${String(d.getFullYear()).slice(2)}`; };
  const cell: React.CSSProperties = { border: '1px solid #000', padding: '3px 5px', fontFamily: 'Arial, Helvetica, sans-serif', fontSize: '12pt', lineHeight: 1.15, color: '#000', background: '#fff' };
  const head: React.CSSProperties = { ...cell, fontWeight: 700, textAlign: 'center' };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-black text-slate-900 dark:text-white">Nt Count State</h1>
        <label className="text-[11px] font-bold">Date<CustomDatePicker  value={date} onChange={e => { setDate(e.target.value); setSelectedDate?.(e.target.value); }} className="block mt-1 px-2 py-1.5 rounded-lg border border-[#e2e8f0] dark:border-[#334155] bg-white dark:bg-[#1e293b] text-xs font-bold" /></label>
      </div>
      <div className="overflow-x-auto rounded-xl shadow" style={{ background: '#fff', padding: '8mm 10mm', fontFamily: 'Arial, Helvetica, sans-serif', color: '#000' }}>
        <div style={{ textAlign: 'center', fontWeight: 700, letterSpacing: '2px' }}>CONFIDENTIAL</div>
        <div style={{ textAlign: 'center', fontWeight: 700, fontSize: '16pt', textDecoration: 'underline', marginTop: '1mm' }}>NT COUNT STATE</div>
        <div style={{ textAlign: 'center', fontWeight: 700, fontSize: '12pt' }}>BAF STATION SUDHARAM</div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, marginTop: '2mm' }}>
          <span>DT: {fmt(date)}</span><span>Total Strength: {people.length}</span><span>Present: {people.length}</span>
        </div>
        <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', marginTop: '2mm' }}>
          <thead><tr>
            <th style={head}>Ser No</th><th style={head}>BD NO</th><th style={head}>Rank</th><th style={head}>Name</th>
            <th style={head}>Br/Trade</th><th style={head}>Wing</th><th style={head}>Mobile</th><th style={head}>Appointment</th><th style={head}>Night Status</th>
          </tr></thead>
          <tbody>
            {people.map((a: any, i: number) => (
              <tr key={a.bdNo}>
                <td style={{ ...cell, textAlign: 'center' }}>{i + 1}</td>
                <td style={cell}>{a.bdNo}</td><td style={cell}>{a.rank}</td>
                <td style={cell}>{a.fullName || a.name}</td><td style={cell}>{a.trade}</td>
                <td style={cell}>{a.addressBlock || a.flightName}</td><td style={cell}>{a.mobileNo}</td>
                <td style={cell}>{a.remarks || '-'}</td><td style={{ ...cell, textAlign: 'center', fontWeight: 700 }}>Present</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
