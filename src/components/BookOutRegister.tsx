import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, Trash2, LogOut, LogIn, X, Check, Users, User } from 'lucide-react';
import type { Airman } from '../types';
import { DateNavigator } from './DateNavigator';
import { collection, doc, getDocs, setDoc } from 'firebase/firestore/lite';
import { dbLite, ensureCloudAuth, isFirebaseConfigured } from '../firebase';
import { CustomTimePicker } from './CustomPickers';

// Book Out — Dashboard-e History-er pase option. Click korle Place + Time Out
// (2 info). Individual = login kora user nije; Multiple = aksathe onek jon
// select kore book out. Submit dile Book Out Register-e update hoye jay.
// Register: date box (Dashboard-er moto) + 7/15 Days/Full Month preset,
// Time Out onujayi serial (same time-e seniority), delete sudhu master admin.
export type BookOutEntry = {
  id: string; bdNo: string; rank: string; name: string; trade?: string;
  date: string; place: string; timeOut: string; timeIn: string; updatedAt?: string;
};
export type BookOutUser = { bdNo: string; rank: string; name: string; trade?: string } | null;
const KEY = 'baf_stn_sudharam_book_out_v1';
export const loadBookOut = (): BookOutEntry[] => {
  try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
};
// ---- Cloud sync (Firestore book_out_entries, one doc per entry, tombstone on delete) ----
const BOOK_OUT_COLLECTION = 'book_out_entries';
let bookOutPullPromise: Promise<void> | null = null;
const stampRows = (rows: BookOutEntry[], prev: BookOutEntry[]): BookOutEntry[] => {
  const prevById = new Map(prev.map(r => [r.id, r]));
  const now = new Date().toISOString();
  return rows.map(r => {
    const p = prevById.get(r.id);
    const changed = !p || p.timeIn !== r.timeIn || p.place !== r.place || p.timeOut !== r.timeOut || p.date !== r.date;
    return changed ? { ...r, updatedAt: now } : r;
  });
};
const pushBookOutCloud = (rows: BookOutEntry[], prev: BookOutEntry[]) => {
  if (!isFirebaseConfigured || !dbLite) return;
  const nextIds = new Set(rows.map(r => r.id));
  const tombstones = prev.filter(r => !nextIds.has(r.id));
  void (async () => {
    try {
      if (!(await ensureCloudAuth())) return;
      const now = new Date().toISOString();
      await Promise.all([
        ...rows.map(r => setDoc(doc(dbLite, BOOK_OUT_COLLECTION, r.id), { ...r, updatedAt: r.updatedAt || now, isDeleted: false }, { merge: true })),
        ...tombstones.map(r => setDoc(doc(dbLite, BOOK_OUT_COLLECTION, r.id), { ...r, updatedAt: now, isDeleted: true }, { merge: true })),
      ]);
    } catch (e) { console.warn('[BookOut] cloud push failed (kept local):', e); }
  })();
};
// Pull + merge by id/updatedAt; local-only rows are uploaded, never wiped.
export const pullBookOutCloud = (): Promise<void> => {
  if (!isFirebaseConfigured || !dbLite) return Promise.resolve();
  if (bookOutPullPromise) return bookOutPullPromise;
  bookOutPullPromise = (async () => {
    try {
      if (!(await ensureCloudAuth())) return;
      const snap = await getDocs(collection(dbLite, BOOK_OUT_COLLECTION));
      const local = loadBookOut();
      const byId = new Map<string, BookOutEntry & { isDeleted?: boolean }>();
      local.forEach(r => byId.set(r.id, r));
      let changed = false;
      snap.forEach(d => {
        const c = d.data() as BookOutEntry & { isDeleted?: boolean };
        if (!c || !c.id) return;
        const l = byId.get(c.id);
        const cMs = Date.parse(c.updatedAt || '') || 0;
        const lMs = Date.parse(l?.updatedAt || '') || 0;
        if (!l || cMs > lMs) { byId.set(c.id, c); changed = true; }
      });
      const merged = [...byId.values()].filter(r => !r.isDeleted)
        .map(({ isDeleted, ...r }) => r as BookOutEntry);
      // Upload anything cloud does not have yet (first device seeds the register).
      const cloudIds = new Set<string>(); snap.forEach(d => cloudIds.add(d.id));
      const missing = merged.filter(r => !cloudIds.has(r.id));
      if (changed) {
        try { localStorage.setItem(KEY, JSON.stringify(merged)); } catch {}
        window.dispatchEvent(new Event('baf_book_out_changed'));
      }
      if (missing.length) pushBookOutCloud(merged, []);
    } catch (e) { console.warn('[BookOut] cloud pull failed (kept local):', e); }
    finally { bookOutPullPromise = null; }
  })();
  return bookOutPullPromise;
};
export const saveBookOut = (rows: BookOutEntry[]) => {
  const prev = loadBookOut();
  const stamped = stampRows(rows, prev);
  try { localStorage.setItem(KEY, JSON.stringify(stamped)); } catch {}
  window.dispatchEvent(new Event('baf_book_out_changed'));
  pushBookOutCloud(stamped, prev);
};
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nowTime = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const fmtDate = (iso: string) => { const d = new Date(iso + 'T00:00:00'); return isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }); };
const addDaysIso = (iso: string, days: number) => {
  const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const cleanBd = (bd: string) => String(bd || '').replace(/^BD\/?/i, '').trim();

// Saved Place list: ekbar location likhe submit korle list-e save thakbe,
// porer bar suggestion theke select kora jabe; pase x dile remove hoye jabe.
const LOC_KEY = 'baf_stn_sudharam_book_out_locations_v1';
const loadLocations = (): string[] => {
  try {
    const raw = localStorage.getItem(LOC_KEY);
    if (raw != null) { const v = JSON.parse(raw); return Array.isArray(v) ? v.filter(x => typeof x === 'string') : []; }
    // First time: ager register entry gula theke place niye list banano hoy.
    const seed = [...new Set(loadBookOut().map(r => (r.place || '').trim()).filter(Boolean))];
    localStorage.setItem(LOC_KEY, JSON.stringify(seed));
    return seed;
  } catch { return []; }
};
const saveLocations = (list: string[]) => { try { localStorage.setItem(LOC_KEY, JSON.stringify(list)); } catch {} };

// Seniority: explicit seniority field thakle seta, na hole rank order + BD No.
const RANK_ORDER = ['Flt Lt', 'MWO', 'SWO', 'WO', 'Sgt', 'Cpl', 'LAC', 'AC-1', 'AC', 'SNK', 'TM', 'Civ'];
const rankIdx = (rank: string) => { const i = RANK_ORDER.indexOf(rank); return i === -1 ? RANK_ORDER.length : i; };
const seniorityCmp = (a: { rank: string; bdNo: string; seniority?: number }, b: { rank: string; bdNo: string; seniority?: number }) => {
  if (a.seniority != null && b.seniority != null && a.seniority !== b.seniority) return a.seniority - b.seniority;
  const r = rankIdx(a.rank) - rankIdx(b.rank);
  if (r !== 0) return r;
  return cleanBd(a.bdNo).localeCompare(cleanBd(b.bdNo), undefined, { numeric: true });
};

const useBookOut = () => {
  const [rows, setRows] = useState<BookOutEntry[]>(loadBookOut);
  useEffect(() => { void pullBookOutCloud(); }, []);
  useEffect(() => {
    const sync = () => setRows(loadBookOut());
    window.addEventListener('baf_book_out_changed', sync);
    window.addEventListener('storage', sync);
    return () => { window.removeEventListener('baf_book_out_changed', sync); window.removeEventListener('storage', sync); };
  }, []);
  const update = (next: BookOutEntry[]) => { setRows(next); saveBookOut(next); };
  return { rows, update };
};

const inputCls = 'w-full px-2.5 py-2 rounded-lg border border-[#e2e8f0] dark:border-[#334155] bg-white dark:bg-[#1e293b] text-xs font-bold text-slate-900 dark:text-white';
const labelCls = 'flex flex-col gap-1 text-[11px] font-bold text-slate-500 dark:text-slate-400';

// Dashboard Book Out — History-er pase button, sobai dekhte parbe.
export const BookOutDashboard: React.FC<{ airmen: Airman[]; currentUser?: BookOutUser }> = ({ airmen, currentUser }) => {
  const { rows, update } = useBookOut();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'individual' | 'multiple'>('individual');
  const [place, setPlace] = useState('');
  const [timeOut, setTimeOut] = useState(nowTime());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [rankFilter, setRankFilter] = useState<string | null>(null);
  const [locations, setLocations] = useState<string[]>(loadLocations);
  const [msg, setMsg] = useState('');
  const today = todayIso();
  const todays = rows.filter(r => r.date === today).sort((a, b) => a.timeOut.localeCompare(b.timeOut));
  // Je already book out ase (Time In hoyni) take abar book out kora jbe na.
  const outBdNos = useMemo(
    () => new Set(rows.filter(r => !r.timeIn).map(r => cleanBd(r.bdNo))),
    [rows],
  );
  const isOut = (bdNo: string) => outBdNos.has(cleanBd(bdNo));
  const selfOut = !!currentUser && isOut(currentUser.bdNo);

  const sortedAirmen = useMemo(
    () => [...airmen].filter(a => a.active !== false).sort(seniorityCmp),
    [airmen],
  );
  // Rank filter chips: Nominal Roll-e je rank gula ase, seniority order-e.
  const rankChips = useMemo(
    () => RANK_ORDER.filter(r => sortedAirmen.some(a => a.rank === r)),
    [sortedAirmen],
  );
  const shownAirmen = sortedAirmen.filter(a =>
    (!rankFilter || a.rank === rankFilter) &&
    (!search.trim() || `${a.rank} ${a.fullName || a.name} ${a.bdNo} ${a.trade}`.toLowerCase().includes(search.trim().toLowerCase())));

  const openModal = () => { setTimeOut(nowTime()); setMsg(''); setLocations(loadLocations()); setOpen(true); };
  const toggleSelect = (bdNo: string) => {
    if (isOut(bdNo)) return; // already out — select kora jbe na
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(bdNo)) next.delete(bdNo); else next.add(bdNo);
      return next;
    });
  };
  const removeLocation = (loc: string) => {
    const next = locations.filter(l => l !== loc);
    setLocations(next); saveLocations(next);
  };

  const submit = () => {
    if (!place.trim() || !timeOut) return;
    const stamp = Date.now();
    let entries: BookOutEntry[] = [];
    if (mode === 'individual') {
      if (!currentUser || selfOut) return;
      const me = airmen.find(a => cleanBd(a.bdNo) === cleanBd(currentUser.bdNo));
      entries = [{
        id: `${stamp}`, bdNo: cleanBd(currentUser.bdNo), rank: currentUser.rank,
        name: currentUser.name, trade: currentUser.trade || me?.trade || '',
        date: today, place: place.trim(), timeOut, timeIn: '',
      }];
    } else {
      entries = sortedAirmen
        .filter(a => selected.has(a.bdNo) && !isOut(a.bdNo))
        .map((a, i) => ({
          id: `${stamp}-${i}`, bdNo: cleanBd(a.bdNo), rank: a.rank,
          name: a.fullName || a.name, trade: a.trade || '',
          date: today, place: place.trim(), timeOut, timeIn: '',
        }));
      if (!entries.length) return;
    }
    update([...rows, ...entries]);
    // Location list-e save thakbe — porer bar suggestion theke neya jabe.
    const loc = place.trim();
    if (loc && !locations.some(l => l.toLowerCase() === loc.toLowerCase())) {
      const next = [...locations, loc];
      setLocations(next); saveLocations(next);
    }
    setMsg(`Book Out save hoyeche — ${entries.length} jon Register-e update hoye gese.`);
    setPlace(''); setSelected(new Set());
  };

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        className="flex items-center space-x-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-xs px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 transition-all shadow-xs cursor-pointer"
        title="Book Out — Place + Time Out"
      >
        <BookOpen className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
        <span>Book Out</span>
        {todays.filter(r => !r.timeIn).length > 0 && (
          <span className="px-1.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-black">{todays.filter(r => !r.timeIn).length} out</span>
        )}
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4" onClick={() => setOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label="Book Out" onClick={e => e.stopPropagation()}
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-[#e2e8f0] dark:border-[#334155] bg-white dark:bg-[#1e293b] shadow-2xl">
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#e2e8f0] dark:border-[#334155]">
              <h2 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-emerald-600 dark:text-emerald-400" /> Book Out
                <span className="text-[11px] font-bold text-slate-500">{fmtDate(today)}</span>
              </h2>
              <button type="button" aria-label="Close" onClick={() => setOpen(false)} className="p-1.5 rounded-lg hover:bg-emerald-50 dark:hover:bg-[#064e3b] cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-4 space-y-3">
              {/* Individual / Multiple */}
              <div className="flex gap-2">
                <button type="button" aria-pressed={mode === 'individual'} onClick={() => setMode('individual')}
                  className={mode === 'individual'
                    ? 'flex-1 flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-black shadow-md shadow-emerald-600/30 cursor-pointer'
                    : 'flex-1 flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 text-slate-500 dark:text-slate-400 text-xs font-bold cursor-pointer'}>
                  <User className="w-4 h-4" /> Individual
                </button>
                <button type="button" aria-pressed={mode === 'multiple'} onClick={() => setMode('multiple')}
                  className={mode === 'multiple'
                    ? 'flex-1 flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-black shadow-md shadow-emerald-600/30 cursor-pointer'
                    : 'flex-1 flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 text-slate-500 dark:text-slate-400 text-xs font-bold cursor-pointer'}>
                  <Users className="w-4 h-4" /> Multiple
                </button>
              </div>

              {mode === 'individual' ? (
                <div className="rounded-xl bg-emerald-50 dark:bg-[#064e3b]/50 border border-emerald-200 dark:border-emerald-800 px-3 py-2.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                  {currentUser
                    ? <>{currentUser.rank} {currentUser.name} <span className="text-slate-500">({cleanBd(currentUser.bdNo)}){currentUser.trade ? ` • ${currentUser.trade}` : ''}</span>
                        {selfOut && <span className="ml-2 px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300 text-[10px] font-black">Already Book Out</span>}</>
                    : 'Login kora user pawa jayni.'}
                  {selfOut && <div className="mt-1 text-[11px] font-bold text-amber-700 dark:text-amber-300">Apni already book out asen — Time In na kore abar book out kora jbe na.</div>}
                </div>
              ) : (
                <div className="space-y-2">
                  <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search rank / name / BD No" className={inputCls} />
                  {/* Rank wise filter — search bar-er niche pasapasi rank chips */}
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Rank filter">
                    {[null, ...rankChips].map(r => {
                      const on = rankFilter === r;
                      return (
                        <button key={r || 'all'} type="button" aria-pressed={on} onClick={() => setRankFilter(on ? null : r)}
                          className={on
                            ? 'px-2.5 py-1 rounded-full bg-emerald-600 border border-emerald-600 text-white text-[11px] font-black shadow-sm shadow-emerald-600/30 cursor-pointer'
                            : 'px-2.5 py-1 rounded-full bg-transparent border border-slate-300 dark:border-slate-600 text-slate-500 dark:text-slate-400 text-[11px] font-bold hover:border-emerald-600 hover:text-emerald-700 dark:hover:text-emerald-300 cursor-pointer'}>
                          {r || 'All'}
                        </button>
                      );
                    })}
                  </div>
                  <div className="max-h-52 overflow-y-auto rounded-xl border border-[#e2e8f0] dark:border-[#334155] divide-y divide-slate-100 dark:divide-slate-800">
                    {shownAirmen.map(a => {
                      const out = isOut(a.bdNo);
                      const on = !out && selected.has(a.bdNo);
                      return (
                        <button key={a.bdNo} type="button" aria-pressed={on} disabled={out} onClick={() => toggleSelect(a.bdNo)}
                          title={out ? 'Already book out ase — abar book out kora jbe na' : undefined}
                          className={`flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-bold ${out ? 'opacity-50 cursor-not-allowed text-slate-500 dark:text-slate-400' : on ? 'bg-emerald-50 dark:bg-[#064e3b]/60 text-slate-900 dark:text-white cursor-pointer' : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer'}`}>
                          <span className={`flex w-4.5 h-4.5 shrink-0 items-center justify-center rounded border ${on ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-slate-300 dark:border-slate-600 text-transparent'}`} style={{ width: 18, height: 18 }}>
                            <Check className="w-3 h-3" strokeWidth={3.5} />
                          </span>
                          <span>{a.rank} {a.fullName || a.name}</span>
                          <span className="text-slate-400">({cleanBd(a.bdNo)}) • {a.trade}</span>
                          {out && <span className="ml-auto px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300 text-[10px] font-black whitespace-nowrap">Already Out</span>}
                        </button>
                      );
                    })}
                    {shownAirmen.length === 0 && <div className="px-3 py-2 text-xs font-bold text-slate-400">Keu pawa jayni.</div>}
                  </div>
                  <div className="text-[11px] font-bold text-slate-500">{[...selected].filter(bd => !isOut(bd)).length} jon select kora</div>
                </div>
              )}

              {/* Place + Time Out — sudhu ei 2 info */}
              <div className="flex flex-wrap gap-2">
                <label className={`${labelCls} flex-1 min-w-40`}>Place
                  <input value={place} onChange={e => setPlace(e.target.value)} className={inputCls} />
                </label>
                <label className={labelCls}>Time Out
                  <CustomTimePicker  value={timeOut} onChange={e => setTimeOut(e.target.value)} className={inputCls} />
                </label>
              </div>
              {/* Saved location list — click-e select, pase x dile remove */}
              {locations.length > 0 && (
                <div className="flex flex-wrap gap-1.5" aria-label="Saved places">
                  {locations.map(loc => {
                    const on = place.trim().toLowerCase() === loc.toLowerCase();
                    return (
                      <span key={loc} className={`inline-flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-full border text-[11px] font-bold ${on ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300'}`}>
                        <button type="button" onClick={() => setPlace(loc)} className="cursor-pointer">{loc}</button>
                        <button type="button" aria-label={`Remove ${loc}`} title="Remove" onClick={() => removeLocation(loc)}
                          className={`p-0.5 rounded-full cursor-pointer ${on ? 'hover:bg-emerald-500' : 'text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700 hover:text-rose-600'}`}>
                          <X className="w-3 h-3" strokeWidth={3} />
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}
              {msg && <div className="text-xs font-bold text-emerald-700 dark:text-emerald-300">{msg}</div>}

              {/* Ajker book out list + Time In */}
              {todays.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-black text-slate-500">Ajker Book Out</div>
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
              )}
            </div>
            <div className="flex items-center gap-2 px-4 py-3 border-t border-[#e2e8f0] dark:border-[#334155]">
              <button type="button" onClick={submit}
                disabled={!place.trim() || !timeOut || (mode === 'individual' ? !currentUser || selfOut : [...selected].filter(bd => !isOut(bd)).length === 0)}
                className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-black cursor-pointer">
                Submit
              </button>
              <button type="button" onClick={() => setOpen(false)} className="px-3 py-2.5 rounded-xl border border-slate-300 dark:border-[#334155] text-xs font-bold cursor-pointer ml-auto">Close</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

// Sidebar Book Out Register — date box + preset, Time Out serial.
export const BookOutRegister: React.FC<{ airmen: Airman[]; role?: string }> = ({ airmen, role }) => {
  const { rows, update } = useBookOut();
  const [date, setDate] = useState(todayIso());
  const [preset, setPreset] = useState<7 | 15 | 'month' | null>('month');
  // Delete sudhu master admin (OWNER / master_owner).
  const canDelete = role === 'OWNER' || role === 'master_owner';

  const range = useMemo((): [string, string] => {
    if (preset === 7) return [date, addDaysIso(date, 6)];
    if (preset === 15) return [date, addDaysIso(date, 14)];
    if (preset === 'month') {
      const d = new Date(date + 'T00:00:00');
      const first = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
      const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      return [first, `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`];
    }
    return [date, date];
  }, [date, preset]);

  const airmanByBd = useMemo(() => new Map(airmen.map(a => [cleanBd(a.bdNo), a])), [airmen]);
  const shown = rows
    .filter(r => r.date >= range[0] && r.date <= range[1])
    .map(r => ({ ...r, trade: r.trade || airmanByBd.get(cleanBd(r.bdNo))?.trade || '', seniority: airmanByBd.get(cleanBd(r.bdNo))?.seniority }))
    // Seniority maintain hbe na — Time Out jar age se age;
    // same date + same time hole seniority maintain hbe.
    .sort((a, b) =>
      a.date.localeCompare(b.date) ||
      (a.timeOut || '99:99').localeCompare(b.timeOut || '99:99') ||
      seniorityCmp(a, b));
  const multiDate = new Set(shown.map(r => r.date)).size > 1;

  const presetBtn = (value: 7 | 15 | 'month', label: string) => {
    const on = preset === value;
    return (
      <button key={label} type="button" aria-pressed={on}
        onClick={() => setPreset(on ? null : value)}
        className={on
          ? 'flex items-center gap-1 px-3 py-2 rounded-lg bg-emerald-600 border border-emerald-600 text-white text-xs font-black shadow-md shadow-emerald-600/30 cursor-pointer'
          : 'flex items-center gap-1 px-3 py-2 rounded-lg bg-transparent border border-slate-300 dark:border-slate-600 text-slate-400 dark:text-slate-500 text-xs font-bold opacity-70 hover:opacity-100 hover:border-emerald-600 hover:text-emerald-700 dark:hover:text-emerald-300 cursor-pointer'}>
        {on && <Check className="w-3.5 h-3.5" strokeWidth={3.5} />}{label}
      </button>
    );
  };

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-black text-slate-900 dark:text-white flex items-center gap-2">
        <BookOpen className="w-6 h-6 text-emerald-600 dark:text-emerald-400" /> Book Out Register
      </h1>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col items-center">
          <span className="text-[11px] font-bold text-center text-slate-500 dark:text-slate-400">Date</span>
          {/* Date box — Dashboard-er moto */}
          <div className="inline-flex items-center w-fit bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg px-1.5 py-1 mt-1 text-xs font-medium text-slate-700 dark:text-slate-200 shadow-xs">
            <DateNavigator
              value={date}
              onChange={(e) => setDate(e.target.value)}
              format="dd_mm_yy"
              className="bg-transparent border-none outline-none font-bold cursor-pointer text-slate-900 dark:text-slate-100 px-1.5"
            />
          </div>
        </div>
        <div className="flex gap-1.5 pb-0.5">
          {presetBtn(7, '7 Days')}
          {presetBtn(15, '15 Days')}
          {presetBtn('month', 'Full Month')}
        </div>
        <span className="pb-2 text-xs font-bold text-slate-500">{fmtDate(range[0])} to {fmtDate(range[1])} • {shown.length} entry</span>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-[11px] sm:text-xs font-bold text-slate-800 dark:text-slate-100">
            <thead>
              <tr className="text-left text-white bg-emerald-700 dark:bg-emerald-800">
                <th className="px-2 py-2.5 whitespace-nowrap">Ser No</th>
                {multiDate && <th className="px-2 py-2.5 whitespace-nowrap">Date</th>}
                <th className="px-2 py-2.5 whitespace-nowrap">BD No</th>
                <th className="px-2 py-2.5 whitespace-nowrap">Rank &amp; Name</th>
                <th className="px-2 py-2.5 whitespace-nowrap">Trade</th>
                <th className="px-2 py-2.5 whitespace-nowrap">Place</th>
                <th className="px-2 py-2.5 whitespace-nowrap">Time Out</th>
                <th className="px-2 py-2.5 whitespace-nowrap">Time In</th>
                {canDelete && <th className="px-2 py-2.5 whitespace-nowrap"></th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((r, i) => (
                <tr key={r.id} className="border-t border-slate-100 dark:border-slate-800">
                  <td className="px-2 py-2">{i + 1}</td>
                  {multiDate && <td className="px-2 py-2 whitespace-nowrap">{fmtDate(r.date)}</td>}
                  <td className="px-2 py-2">{cleanBd(r.bdNo)}</td>
                  <td className="px-2 py-2 whitespace-nowrap">{r.rank} {r.name}</td>
                  <td className="px-2 py-2 whitespace-nowrap">{r.trade || '-'}</td>
                  <td className="px-2 py-2">{r.place}</td>
                  <td className="px-2 py-2">{r.timeOut || '-'}</td>
                  <td className="px-2 py-2">{r.timeIn || (
                    <button type="button" onClick={() => update(rows.map(x => x.id === r.id ? { ...x, timeIn: nowTime() } : x))}
                      className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[11px] font-black cursor-pointer">Time In</button>
                  )}</td>
                  {canDelete && (
                    <td className="px-2 py-2">
                      <button type="button" aria-label="Delete entry" onClick={() => update(rows.filter(x => x.id !== r.id))}
                        className="p-1 rounded-md text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-900/30 cursor-pointer"><Trash2 className="w-4 h-4" /></button>
                    </td>
                  )}
                </tr>
              ))}
              {shown.length === 0 && (
                <tr className="border-t border-slate-100 dark:border-slate-800">
                  <td colSpan={9} className="px-3 py-4 text-center text-slate-400">Ei date range-e kono book out record nai.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
