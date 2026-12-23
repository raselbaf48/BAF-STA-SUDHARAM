import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, Check, ChevronDown, ChevronLeft, ChevronRight, Clock, Search } from 'lucide-react';

// App-wide custom pickers — no native dropdown / date / time / month lists.
// Every popover uses the app's dark emerald theme in both light and dark
// mode, renders in a portal (never clipped by cards/tables/modals), and
// keeps the same value formats as the native controls they replace:
// select = option value, date = YYYY-MM-DD, time = HH:MM,
// month = YYYY-MM, datetime-local = YYYY-MM-DDTHH:MM.
// onChange receives a native-like { target: { value } } event so existing
// handlers work unchanged.

export interface PickerChangeEvent { target: { value: string } }
type ChangeHandler = (e: PickerChangeEvent) => void;
const emit = (fn: ChangeHandler | undefined, value: string) => fn?.({ target: { value } });

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const pad = (n: number) => String(n).padStart(2, '0');
const isoOf = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const todayIso = () => { const d = new Date(); return isoOf(d.getFullYear(), d.getMonth(), d.getDate()); };
export const fmtPickerDate = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  if (!m) return iso || '';
  return `${m[3]} ${MONTHS_SHORT[Number(m[2]) - 1] || m[2]} ${m[1].slice(2)}`;
};
export const fmtPickerTime = (t: string) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(t || '');
  if (!m) return t || '';
  const h = Number(m[1]);
  return `${((h + 11) % 12) + 1}:${m[2]} ${h >= 12 ? 'PM' : 'AM'}`;
};

const popCls = 'rounded-2xl border border-emerald-400/25 bg-[#0a1f1a] text-emerald-50 shadow-[0_24px_50px_-12px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.08)] ring-1 ring-black/50 overflow-hidden';
const triggerBase = 'inline-flex items-center justify-between gap-2 text-left cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-emerald-500/60';

function usePopover(open: boolean, setOpen: (v: boolean) => void, minWidth = 220) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; maxHeight: number } | null>(null);
  const place = () => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const width = Math.min(Math.max(r.width, minWidth), window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    if (below >= 240 || below >= above) {
      setPos({ left, top: r.bottom + 6, width, maxHeight: Math.max(180, below) });
    } else {
      setPos({ left, top: Math.max(8, r.top - 6 - Math.min(420, above)), width, maxHeight: Math.max(180, above) });
    }
  };
  useLayoutEffect(() => { if (open) place(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t) || popRef.current?.contains(t)) return;
      // Nested custom popovers (e.g. month/year inside calendar) live in
      // their own portal — clicks there must not close the parent.
      if ((t as HTMLElement).closest?.('[data-custom-picker-popover]')) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const onScroll = () => place();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onScroll);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onScroll);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const portal = (node: React.ReactNode) => (open && pos ? createPortal(
    <div ref={popRef} data-custom-picker-popover="true" role="dialog"
      style={{ position: 'fixed', left: pos.left, top: pos.top, width: pos.width, maxHeight: pos.maxHeight, zIndex: 10000 }}
      className={popCls}>
      {node}
    </div>, document.body) : null);
  return { triggerRef, portal };
}

/* ---------------- CustomSelect ---------------- */
interface OptionItem { value: string; label: string; disabled?: boolean }
const flattenLabel = (node: React.ReactNode): string => {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(flattenLabel).join('');
  if (React.isValidElement(node)) return flattenLabel((node.props as any).children);
  return '';
};
const collectOptions = (children: React.ReactNode, out: OptionItem[] = []): OptionItem[] => {
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    const props: any = child.props;
    if (child.type === 'option') {
      const label = flattenLabel(props.children).trim();
      out.push({ value: props.value != null ? String(props.value) : label, label, disabled: !!props.disabled });
    } else if (props?.children) {
      collectOptions(props.children, out);
    }
  });
  return out;
};

export interface CustomSelectProps {
  value?: string | number | null;
  onChange?: ChangeHandler;
  onBlur?: () => void;
  className?: string;
  disabled?: boolean;
  required?: boolean;
  id?: string;
  name?: string;
  title?: string;
  placeholder?: string;
  'aria-label'?: string;
  children?: React.ReactNode;
}
export const CustomSelect: React.FC<CustomSelectProps> = (props) => {
  const { value, onChange, onBlur, className = '', disabled, required, id, name, title, placeholder } = props;
  const options = useMemo(() => collectOptions(props.children), [props.children]);
  const [open, setOpenState] = useState(false);
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState(0);
  const setOpen = (v: boolean) => { setOpenState(v); if (!v) { setQuery(''); if (onBlur) setTimeout(onBlur, 0); } };
  const { triggerRef, portal } = usePopover(open, setOpen, 200);
  const current = options.find((o) => o.value === String(value ?? ''));
  const shown = query ? options.filter((o) => o.label.toLowerCase().includes(query.toLowerCase())) : options;
  const choose = (o: OptionItem) => { if (o.disabled) return; emit(onChange, o.value); setOpen(false); triggerRef.current?.focus(); };
  return (
    <>
      <button ref={triggerRef} type="button" id={id} name={name} title={title} disabled={disabled}
        aria-label={props['aria-label']} aria-haspopup="listbox" aria-expanded={open}
        onClick={() => { if (!disabled) { setHighlight(Math.max(0, shown.findIndex((o) => o.value === String(value ?? '')))); setOpen(!open); } }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!open) setOpen(true); else setHighlight((h) => Math.max(0, Math.min(shown.length - 1, h + (e.key === 'ArrowDown' ? 1 : -1)))); }
          if (e.key === 'Enter' && open && shown[highlight]) { e.preventDefault(); choose(shown[highlight]); }
        }}
        className={`${triggerBase} ${className}`}>
        <span className={`min-w-0 flex-1 truncate ${current ? '' : 'opacity-50'}`}>{current?.label || placeholder || 'Select'}</span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-emerald-500 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {required && <input aria-hidden="true" tabIndex={-1} required readOnly value={String(value ?? '')} style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }} />}
      {portal(
        <div className="flex max-h-[inherit] flex-col" style={{ maxHeight: 'inherit' }}>
          {options.length > 8 && (
            <div className="flex items-center gap-2 border-b border-emerald-400/15 px-3 py-2">
              <Search className="h-4 w-4 shrink-0 text-emerald-400" />
              <input autoFocus value={query} onChange={(e) => { setQuery(e.target.value); setHighlight(0); }} placeholder="Search…"
                className="min-w-0 flex-1 bg-transparent text-sm font-bold text-emerald-50 placeholder:text-emerald-200/40 focus:outline-none" />
            </div>
          )}
          <ul role="listbox" className="overflow-y-auto p-1.5">
            {shown.length === 0 && <li className="px-3 py-2.5 text-sm font-bold text-emerald-200/50">No matches</li>}
            {shown.map((o, i) => {
              const selected = o.value === String(value ?? '');
              return (
                <li key={`${o.value}-${i}`}>
                  <button type="button" role="option" aria-selected={selected} disabled={o.disabled}
                    onMouseEnter={() => setHighlight(i)} onClick={() => choose(o)}
                    className={`flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-bold transition-colors ${
                      o.disabled ? 'cursor-not-allowed text-emerald-100/30'
                      : selected ? 'bg-emerald-600 text-white shadow-md shadow-emerald-950/50 cursor-pointer'
                      : i === highlight ? 'bg-emerald-400/15 text-emerald-50 cursor-pointer'
                      : 'text-emerald-50/90 hover:bg-emerald-400/10 cursor-pointer'}`}>
                    <span className="min-w-0 flex-1 truncate">{o.label}</span>
                    {selected && <Check className="h-4 w-4 shrink-0" strokeWidth={3.5} />}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>,
      )}
    </>
  );
};

/* ---------------- Calendar (shared) ---------------- */
const CalendarGrid: React.FC<{ value: string; min?: string; max?: string; onPick: (iso: string) => void }> = ({ value, min, max, onPick }) => {
  const base = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '');
  const now = new Date();
  const [year, setYear] = useState(base ? Number(base[1]) : now.getFullYear());
  const [month, setMonth] = useState(base ? Number(base[2]) - 1 : now.getMonth());
  const [view, setView] = useState<'days' | 'months' | 'years'>('days');
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDow = new Date(year, month, 1).getDay();
  const today = todayIso();
  const nav = (dir: number) => {
    if (view === 'years') { setYear((y) => y + dir * 12); return; }
    const d = new Date(year, month + dir, 1);
    setYear(d.getFullYear()); setMonth(d.getMonth());
  };
  return (
    <div className="p-3">
      <div className="mb-2 flex items-center justify-between gap-1">
        <button type="button" aria-label="Previous" onClick={() => nav(-1)} className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-400/10 text-emerald-300 hover:bg-emerald-400/20 cursor-pointer"><ChevronLeft className="h-4 w-4" strokeWidth={3} /></button>
        <button type="button" onClick={() => setView(view === 'days' ? 'months' : view === 'months' ? 'years' : 'days')}
          className="rounded-lg px-2 py-1 text-sm font-black text-emerald-50 hover:bg-emerald-400/10 cursor-pointer">
          {view === 'years' ? `${year - 5} – ${year + 6}` : `${MONTHS[month]} ${year}`}
        </button>
        <button type="button" aria-label="Next" onClick={() => nav(1)} className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-400/10 text-emerald-300 hover:bg-emerald-400/20 cursor-pointer"><ChevronRight className="h-4 w-4" strokeWidth={3} /></button>
      </div>
      {view === 'months' && (
        <div className="grid grid-cols-3 gap-1.5">
          {MONTHS_SHORT.map((m, i) => (
            <button key={m} type="button" onClick={() => { setMonth(i); setView('days'); }}
              className={`rounded-xl px-2 py-2.5 text-sm font-black cursor-pointer ${i === month ? 'bg-emerald-600 text-white' : 'bg-emerald-400/[0.07] text-emerald-50 hover:bg-emerald-400/15'}`}>{m}</button>
          ))}
        </div>
      )}
      {view === 'years' && (
        <div className="grid grid-cols-3 gap-1.5">
          {Array.from({ length: 12 }, (_, i) => year - 5 + i).map((y) => (
            <button key={y} type="button" onClick={() => { setYear(y); setView('months'); }}
              className={`rounded-xl px-2 py-2.5 text-sm font-black cursor-pointer ${y === year ? 'bg-emerald-600 text-white' : 'bg-emerald-400/[0.07] text-emerald-50 hover:bg-emerald-400/15'}`}>{y}</button>
          ))}
        </div>
      )}
      {view === 'days' && (
        <>
          <div className="mb-1 grid grid-cols-7 text-center">
            {WEEKDAYS.map((d) => <span key={d} className="py-1 text-[10px] font-black uppercase tracking-wider text-emerald-300/60">{d}</span>)}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {Array.from({ length: firstDow }).map((_, i) => <span key={`e${i}`} />)}
            {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((d) => {
              const iso = isoOf(year, month, d);
              const disabled = (!!min && iso < min) || (!!max && iso > max);
              const selected = iso === value;
              return (
                <button key={d} type="button" disabled={disabled} onClick={() => onPick(iso)}
                  className={`flex h-9 items-center justify-center rounded-xl text-sm font-black tabular-nums transition-colors ${
                    disabled ? 'cursor-not-allowed text-emerald-100/25'
                    : selected ? 'bg-emerald-600 text-white shadow-md shadow-emerald-950/60 cursor-pointer'
                    : iso === today ? 'bg-emerald-400/15 text-emerald-300 ring-1 ring-emerald-400/50 cursor-pointer'
                    : 'text-emerald-50 hover:bg-emerald-400/15 cursor-pointer'}`}>{d}</button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};

/* ---------------- Date / Time / Month / DateTime ---------------- */
export interface CustomDatePickerProps {
  value?: string; onChange?: ChangeHandler; onBlur?: () => void; className?: string;
  disabled?: boolean; min?: string; max?: string; title?: string; placeholder?: string;
  autoFocus?: boolean; autoOpen?: boolean; 'aria-label'?: string;
  onKeyDown?: (e: React.KeyboardEvent) => void;
}
export const CustomDatePicker: React.FC<CustomDatePickerProps> = (props) => {
  const [open, setOpenState] = useState(false);
  const setOpen = (v: boolean) => { setOpenState(v); if (!v && props.onBlur) setTimeout(props.onBlur, 0); };
  const { triggerRef, portal } = usePopover(open, setOpen, 300);
  useEffect(() => { if (props.autoFocus || props.autoOpen) setOpenState(true); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const value = props.value || '';
  return (
    <>
      <button ref={triggerRef} type="button" title={props.title} disabled={props.disabled} aria-label={props['aria-label'] || 'Select date'} aria-expanded={open}
        onClick={() => !props.disabled && setOpen(!open)} onKeyDown={props.onKeyDown} className={`${triggerBase} ${props.className || ''}`}>
        <span className={`min-w-0 flex-1 truncate tabular-nums ${value ? '' : 'opacity-50'}`}>{value ? fmtPickerDate(value) : (props.placeholder || 'Select date')}</span>
        <Calendar className="h-4 w-4 shrink-0 text-emerald-500" />
      </button>
      {portal(
        <div>
          <CalendarGrid value={value} min={props.min} max={props.max} onPick={(iso) => { emit(props.onChange, iso); setOpen(false); }} />
          <div className="flex gap-2 border-t border-emerald-400/15 p-2.5">
            <button type="button" onClick={() => { emit(props.onChange, todayIso()); setOpen(false); }} className="flex-1 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-black text-white cursor-pointer">Today</button>
            <button type="button" onClick={() => { emit(props.onChange, ''); setOpen(false); }} className="flex-1 rounded-xl bg-emerald-400/10 px-3 py-2 text-xs font-black text-emerald-200 cursor-pointer">Clear</button>
          </div>
        </div>,
      )}
    </>
  );
};

const TimeColumns: React.FC<{ value: string; onPick: (hhmm: string) => void }> = ({ value, onPick }) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(value || '');
  const h24 = m ? Number(m[1]) : 12;
  const minute = m ? Number(m[2]) : 0;
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h12 = ((h24 + 11) % 12) + 1;
  const minutes = Array.from(new Set([...Array.from({ length: 12 }, (_, i) => i * 5), minute])).sort((a, b) => a - b);
  const set = (nh12: number, nmin: number, nap: string) => {
    const hh = nap === 'AM' ? nh12 % 12 : (nh12 % 12) + 12;
    onPick(`${pad(hh)}:${pad(nmin)}`);
  };
  const col = (label: string, items: (string | number)[], active: string | number, pick: (v: any) => void) => (
    <div className="min-w-0 flex-1">
      <div className="pb-1 text-center text-[10px] font-black uppercase tracking-widest text-emerald-300/60">{label}</div>
      <div className="max-h-44 space-y-1 overflow-y-auto pr-0.5">
        {items.map((v) => (
          <button key={String(v)} type="button" onClick={() => pick(v)}
            className={`w-full rounded-lg px-2 py-2 text-sm font-black tabular-nums cursor-pointer ${v === active ? 'bg-emerald-600 text-white shadow-md shadow-emerald-950/60' : 'bg-emerald-400/[0.06] text-emerald-50 hover:bg-emerald-400/15'}`}>
            {typeof v === 'number' && label === 'Minute' ? pad(v) : v}
          </button>
        ))}
      </div>
    </div>
  );
  return (
    <div className="flex gap-2 p-3">
      {col('Hour', Array.from({ length: 12 }, (_, i) => i + 1), h12, (v) => set(v, minute, ampm))}
      {col('Minute', minutes, minute, (v) => set(h12, v, ampm))}
      {col('AM/PM', ['AM', 'PM'], ampm, (v) => set(h12, minute, v))}
    </div>
  );
};

export interface CustomTimePickerProps {
  value?: string; onChange?: ChangeHandler; onBlur?: () => void; className?: string;
  disabled?: boolean; title?: string; placeholder?: string; 'aria-label'?: string;
}
export const CustomTimePicker: React.FC<CustomTimePickerProps> = (props) => {
  const [open, setOpenState] = useState(false);
  const setOpen = (v: boolean) => { setOpenState(v); if (!v && props.onBlur) setTimeout(props.onBlur, 0); };
  const { triggerRef, portal } = usePopover(open, setOpen, 280);
  const value = props.value || '';
  return (
    <>
      <button ref={triggerRef} type="button" title={props.title} disabled={props.disabled} aria-label={props['aria-label'] || 'Select time'} aria-expanded={open}
        onClick={() => !props.disabled && setOpen(!open)} className={`${triggerBase} ${props.className || ''}`}>
        <span className={`min-w-0 flex-1 truncate tabular-nums ${value ? '' : 'opacity-50'}`}>{value ? fmtPickerTime(value) : (props.placeholder || 'Select time')}</span>
        <Clock className="h-4 w-4 shrink-0 text-emerald-500" />
      </button>
      {portal(
        <div>
          <TimeColumns value={value} onPick={(t) => emit(props.onChange, t)} />
          <div className="flex gap-2 border-t border-emerald-400/15 p-2.5">
            <button type="button" onClick={() => { const d = new Date(); emit(props.onChange, `${pad(d.getHours())}:${pad(d.getMinutes())}`); setOpen(false); }} className="flex-1 rounded-xl bg-emerald-400/10 px-3 py-2 text-xs font-black text-emerald-200 cursor-pointer">Now</button>
            <button type="button" onClick={() => { emit(props.onChange, ''); setOpen(false); }} className="flex-1 rounded-xl bg-emerald-400/10 px-3 py-2 text-xs font-black text-emerald-200 cursor-pointer">Clear</button>
            <button type="button" onClick={() => setOpen(false)} className="flex-1 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-black text-white cursor-pointer">Done</button>
          </div>
        </div>,
      )}
    </>
  );
};

export const CustomMonthPicker: React.FC<CustomTimePickerProps> = (props) => {
  const [open, setOpenState] = useState(false);
  const setOpen = (v: boolean) => { setOpenState(v); if (!v && props.onBlur) setTimeout(props.onBlur, 0); };
  const { triggerRef, portal } = usePopover(open, setOpen, 280);
  const value = props.value || '';
  const m = /^(\d{4})-(\d{2})/.exec(value);
  const [year, setYear] = useState(m ? Number(m[1]) : new Date().getFullYear());
  useEffect(() => { if (open && m) setYear(Number(m[1])); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <button ref={triggerRef} type="button" title={props.title} disabled={props.disabled} aria-label={props['aria-label'] || 'Select month'} aria-expanded={open}
        onClick={() => !props.disabled && setOpen(!open)} className={`${triggerBase} ${props.className || ''}`}>
        <span className={`min-w-0 flex-1 truncate tabular-nums ${value ? '' : 'opacity-50'}`}>{m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : (props.placeholder || 'Select month')}</span>
        <Calendar className="h-4 w-4 shrink-0 text-emerald-500" />
      </button>
      {portal(
        <div className="p-3">
          <div className="mb-2 flex items-center justify-between">
            <button type="button" aria-label="Previous year" onClick={() => setYear((y) => y - 1)} className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-400/10 text-emerald-300 hover:bg-emerald-400/20 cursor-pointer"><ChevronLeft className="h-4 w-4" strokeWidth={3} /></button>
            <span className="text-sm font-black text-emerald-50">{year}</span>
            <button type="button" aria-label="Next year" onClick={() => setYear((y) => y + 1)} className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-400/10 text-emerald-300 hover:bg-emerald-400/20 cursor-pointer"><ChevronRight className="h-4 w-4" strokeWidth={3} /></button>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {MONTHS_SHORT.map((label, i) => {
              const v = `${year}-${pad(i + 1)}`;
              return (
                <button key={label} type="button" onClick={() => { emit(props.onChange, v); setOpen(false); }}
                  className={`rounded-xl px-2 py-2.5 text-sm font-black cursor-pointer ${v === value ? 'bg-emerald-600 text-white shadow-md shadow-emerald-950/60' : 'bg-emerald-400/[0.07] text-emerald-50 hover:bg-emerald-400/15'}`}>{label}</button>
              );
            })}
          </div>
        </div>,
      )}
    </>
  );
};

export const CustomDateTimePicker: React.FC<CustomTimePickerProps> = (props) => {
  const [open, setOpenState] = useState(false);
  const setOpen = (v: boolean) => { setOpenState(v); if (!v && props.onBlur) setTimeout(props.onBlur, 0); };
  const { triggerRef, portal } = usePopover(open, setOpen, 320);
  const value = props.value || '';
  const [datePart, timePart] = value.split('T');
  const emitBoth = (d: string, t: string) => emit(props.onChange, d ? `${d}T${t || '00:00'}` : '');
  return (
    <>
      <button ref={triggerRef} type="button" title={props.title} disabled={props.disabled} aria-label={props['aria-label'] || 'Select date and time'} aria-expanded={open}
        onClick={() => !props.disabled && setOpen(!open)} className={`${triggerBase} ${props.className || ''}`}>
        <span className={`min-w-0 flex-1 truncate tabular-nums ${value ? '' : 'opacity-50'}`}>{value ? `${fmtPickerDate(datePart)} • ${fmtPickerTime(timePart || '')}` : (props.placeholder || 'Select date & time')}</span>
        <Calendar className="h-4 w-4 shrink-0 text-emerald-500" />
      </button>
      {portal(
        <div className="max-h-[inherit] overflow-y-auto" style={{ maxHeight: 'inherit' }}>
          <CalendarGrid value={datePart || ''} onPick={(iso) => emitBoth(iso, timePart || '00:00')} />
          <div className="border-t border-emerald-400/15">
            <TimeColumns value={timePart || ''} onPick={(t) => emitBoth(datePart || todayIso(), t)} />
          </div>
          <div className="flex gap-2 border-t border-emerald-400/15 p-2.5">
            <button type="button" onClick={() => { emit(props.onChange, ''); setOpen(false); }} className="flex-1 rounded-xl bg-emerald-400/10 px-3 py-2 text-xs font-black text-emerald-200 cursor-pointer">Clear</button>
            <button type="button" onClick={() => setOpen(false)} className="flex-1 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-black text-white cursor-pointer">Done</button>
          </div>
        </div>,
      )}
    </>
  );
};
