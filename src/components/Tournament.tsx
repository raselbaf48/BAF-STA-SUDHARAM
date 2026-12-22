import React, { useEffect, useMemo, useState } from 'react';
import { Trophy, Crown, RotateCcw, Check, Plus, Pencil, Settings, ChevronDown } from 'lucide-react';
import { doc, getDoc, setDoc } from 'firebase/firestore/lite';
import { dbLite, ensureCloudAuth, isFirebaseConfigured } from '../firebase';

// Tournament > Badminton — BAF STA SUDHARAM
// Format: Group A / Group B (3 teams each). Within a group every pair plays
// a 3-match set; first to win 2 matches is the set winner (3rd match not
// needed at 2-0). Top 2 of each group -> Semi Finals -> Final.
// Tabs: Overview | Teams | Group | Fixtures | Points Table | Knockout
// Persist localStorage + Firestore app_settings/badminton_v1 (approved only).

const STORAGE_KEY = 'baf_sta_sudharam_badminton_v1';
const FORMAT = 'groups-v2';

type Group = 'A' | 'B';
interface Team { id: number; name: string; players: string; group: Group; }
interface Fixture {
  id: string; no: number; time: string; a: number; b: number;
  winner: number | null; score: string;
  group: Group; setKey: string; matchInSet: number; // 1..3
}
interface State { teams: Team[]; fixtures: Fixture[]; knockout: Record<string, number>; updatedAt: string; }

const DEFAULT_TEAMS: Team[] = [
  { id: 1, name: 'Team 1', players: 'Flt Lt Ahsan / Snk Hedayet', group: 'A' },
  { id: 2, name: 'Team 2', players: 'LAC Rasel / Cpl Masum', group: 'A' },
  { id: 3, name: 'Team 3', players: 'LAC Tonmoy / Snk Joyonto', group: 'A' },
  { id: 4, name: 'Team 4', players: 'AC Masum / LAC Nur Nabi', group: 'B' },
  { id: 5, name: 'Team 5', players: 'Snk Jihad / Civ Nobir', group: 'B' },
  { id: 6, name: 'Team 6', players: 'Civ Rahmutullah / Sgt Razib', group: 'B' },
];

const setKeyOf = (a: number, b: number) => [Math.min(a, b), Math.max(a, b)].join('-');

/** All pair-sets inside each group, 3 matches per set, numbered in order. */
function buildFixtures(teams: Team[], prev: Fixture[] = []): Fixture[] {
  const out: Fixture[] = [];
  let no = 0;
  (['A', 'B'] as Group[]).forEach((g) => {
    const ids = teams.filter((t) => t.group === g).map((t) => t.id);
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = ids[i]; const b = ids[j]; const key = setKeyOf(a, b);
        for (let m = 1; m <= 3; m++) {
          no++;
          const old = prev.find((f) => f.setKey === key && f.matchInSet === m);
          out.push({
            id: old?.id || `g${g}-${key}-m${m}`,
            no, time: old?.time || '', a, b,
            winner: old && (old.winner === a || old.winner === b) ? old.winner : null,
            score: old?.score || '', group: g, setKey: key, matchInSet: m,
          });
        }
      }
    }
  });
  return out;
}

/** Normalise any stored/cloud payload; old league data resets to group format. */
function normalise(p: any): State | null {
  if (!p || typeof p !== 'object') return null;
  const rawTeams = Array.isArray(p.teams) && p.teams.length ? p.teams : DEFAULT_TEAMS;
  const teams: Team[] = DEFAULT_TEAMS.map((d) => {
    const t = rawTeams.find((x: any) => x?.id === d.id) || {};
    return {
      id: d.id,
      name: typeof t.name === 'string' && t.name.trim() ? t.name : d.name,
      players: typeof t.players === 'string' && t.players ? t.players : d.players,
      group: t.group === 'A' || t.group === 'B' ? t.group : d.group,
    };
  });
  const isGroupFormat = p.format === FORMAT && Array.isArray(p.fixtures)
    && p.fixtures.every((f: any) => f && (f.group === 'A' || f.group === 'B') && f.setKey && f.matchInSet);
  if (isGroupFormat) {
    return { teams, fixtures: p.fixtures, knockout: p.knockout || {}, updatedAt: String(p.updatedAt || '') };
  }
  // Old single-league / winners-only data: keep team names, reset fixtures.
  return { teams, fixtures: buildFixtures(teams), knockout: {}, updatedAt: String(p.updatedAt || '') };
}

function loadState(): State {
  const base: State = { teams: DEFAULT_TEAMS, fixtures: buildFixtures(DEFAULT_TEAMS), knockout: {}, updatedAt: '' };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    return normalise(JSON.parse(raw)) || base;
  } catch { return base; }
}

const parseScore = (s: string): [number, number] | null => {
  const m = String(s || '').trim().match(/^(\d+)\s*\/\s*(\d+)$/);
  return m ? [Number(m[1]), Number(m[2])] : null;
};

interface SetInfo {
  key: string; group: Group; a: number; b: number; matches: Fixture[];
  winsA: number; winsB: number; winner: number | null; decided: boolean;
}

type Tab = 'overview' | 'teams' | 'group' | 'fixtures' | 'points' | 'knockout';
const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'teams', label: 'Teams' },
  { id: 'group', label: 'Group' },
  { id: 'fixtures', label: 'Fixtures' },
  { id: 'points', label: 'Points Table' },
  { id: 'knockout', label: 'Knockout' },
];

export const Tournament: React.FC = () => {
  const [tab, setTab] = useState<Tab>('overview');
  const [editTabs, setEditTabs] = useState<Record<Tab, boolean>>({ overview: false, teams: false, group: false, fixtures: false, points: false, knockout: false });
  const edit = editTabs[tab];
  const [expandedTeam, setExpandedTeam] = useState<number | null>(null);
  const [state, setState] = useState<State>(loadState);
  const { teams, fixtures, knockout } = state;
  const teamById = (id?: number | null) => teams.find((t) => t.id === id) || null;
  const teamName = (id?: number | null, ph = '—') => teamById(id)?.name || ph;

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ format: FORMAT, ...state })); } catch { /* ignore */ }
  }, [state]);

  const pushCloud = (next: State) => {
    if (!isFirebaseConfigured || !dbLite) return;
    void (async () => {
      try {
        if (!(await ensureCloudAuth())) return;
        await setDoc(doc(dbLite, 'app_settings', 'badminton_v1'), {
          // winners kept for backward compat with older bundle
          winners: JSON.stringify({
            ...Object.fromEntries(next.fixtures.filter((f) => f.winner).map((f) => [f.id, f.winner])),
            ...next.knockout,
          }),
          tournament: JSON.stringify({ format: FORMAT, teams: next.teams, fixtures: next.fixtures, knockout: next.knockout }),
          updatedAt: next.updatedAt,
        }, { merge: true });
      } catch (e) { console.warn('[Tournament] cloud push failed (kept local):', e); }
    })();
  };

  useEffect(() => {
    if (!isFirebaseConfigured || !dbLite) return;
    void (async () => {
      try {
        if (!(await ensureCloudAuth())) return;
        const snap = await getDoc(doc(dbLite, 'app_settings', 'badminton_v1'));
        if (!snap.exists()) {
          setState((cur) => { if (cur.updatedAt) pushCloud(cur); return cur; });
          return;
        }
        const c: any = snap.data();
        const cloudUpdated = String(c.updatedAt || '');
        let cloud: State | null = null;
        if (c.tournament) {
          cloud = normalise({ ...JSON.parse(c.tournament), updatedAt: cloudUpdated });
        }
        setState((cur) => {
          if (cloud && cloudUpdated > cur.updatedAt) return cloud;
          if (cur.updatedAt > cloudUpdated) pushCloud(cur);
          return cur;
        });
      } catch (e) { console.warn('[Tournament] cloud pull failed (kept local):', e); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const apply = (patch: Partial<State>) => {
    const next: State = { ...state, ...patch, updatedAt: new Date().toISOString() };
    setState(next);
    pushCloud(next);
  };

  // ---- sets ----
  const sets = useMemo<SetInfo[]>(() => {
    const map = new Map<string, SetInfo>();
    for (const f of [...fixtures].sort((x, y) => x.no - y.no)) {
      const k = `${f.group}:${f.setKey}`;
      if (!map.has(k)) {
        map.set(k, { key: k, group: f.group, a: f.a, b: f.b, matches: [], winsA: 0, winsB: 0, winner: null, decided: false });
      }
      const s = map.get(k)!;
      s.matches.push(f);
      if (f.winner === s.a) s.winsA++;
      else if (f.winner === s.b) s.winsB++;
    }
    for (const s of map.values()) {
      s.winner = s.winsA >= 2 ? s.a : s.winsB >= 2 ? s.b : null;
      s.decided = s.winner != null;
    }
    return [...map.values()];
  }, [fixtures]);

  // ---- standings per group + PD ----
  const standingsOf = (g: Group) => {
    const rows = teams.filter((t) => t.group === g).map((t) => ({
      team: t, setPlayed: 0, setWin: 0, matchWin: 0, matchPlayed: 0, scored: 0, points: 0, pf: 0, pa: 0,
    }));
    const byId = new Map<number, typeof rows[number]>(rows.map((r) => [r.team.id, r]));
    for (const s of sets.filter((x) => x.group === g && x.decided)) {
      const ra = byId.get(s.a); const rb = byId.get(s.b);
      if (ra) ra.setPlayed++;
      if (rb) rb.setPlayed++;
      const w = s.winner != null ? byId.get(s.winner) : undefined;
      if (w) { w.setWin++; w.points += 2; }
    }
    for (const f of fixtures.filter((x) => x.group === g)) {
      if (f.winner !== f.a && f.winner !== f.b) continue;
      const loser = f.winner === f.a ? f.b : f.a;
      const rw = byId.get(f.winner); const rl = byId.get(loser);
      if (!rw || !rl) continue;
      rw.matchWin++; rw.matchPlayed++; rl.matchPlayed++;
      const sc = parseScore(f.score);
      if (sc) {
        // score = winner points / loser points (21/15)
        rw.pf += sc[0]; rw.pa += sc[1]; rw.scored++;
        rl.pf += sc[1]; rl.pa += sc[0]; rl.scored++;
      }
    }
    return rows
      .map((r) => ({ ...r, nrr: r.scored ? (r.pf - r.pa) / r.scored : 0 }))
      .sort((x, y) => y.points - x.points || y.setWin - x.setWin || y.matchWin - x.matchWin || y.nrr - x.nrr || x.team.id - y.team.id);
  };
  const standingsA = useMemo(() => standingsOf('A'), [teams, fixtures, sets]); // eslint-disable-line react-hooks/exhaustive-deps
  const standingsB = useMemo(() => standingsOf('B'), [teams, fixtures, sets]); // eslint-disable-line react-hooks/exhaustive-deps

  const groupDone = (g: Group) => {
    const gs = sets.filter((s) => s.group === g);
    return gs.length > 0 && gs.every((s) => s.decided);
  };
  const doneA = groupDone('A'); const doneB = groupDone('B');
  const setsDecided = sets.filter((s) => s.decided).length;
  const matchesPlayed = fixtures.filter((f) => f.winner).length;

  // ---- knockout: Semi1 A1 vs B2, Semi2 B1 vs A2, Final ----
  const a1 = doneA ? standingsA[0]?.team.id ?? null : null;
  const a2 = doneA ? standingsA[1]?.team.id ?? null : null;
  const b1 = doneB ? standingsB[0]?.team.id ?? null : null;
  const b2 = doneB ? standingsB[1]?.team.id ?? null : null;
  const validWinner = (k: string, a: number | null, b: number | null) => {
    const w = knockout[k];
    return w != null && (w === a || w === b) ? w : null;
  };
  const semi1 = { a: a1, b: b2 };
  const semi2 = { a: b1, b: a2 };
  const semi1Winner = validWinner('semi1', semi1.a, semi1.b);
  const semi2Winner = validWinner('semi2', semi2.a, semi2.b);
  const final = { a: semi1Winner, b: semi2Winner };
  const champion = validWinner('final', final.a, final.b);

  const setKnockoutWinner = (k: string, teamId: number) => {
    const next = { ...knockout };
    if (next[k] === teamId) delete next[k]; else next[k] = teamId;
    apply({ knockout: next });
  };

  // ---- teams / group assignment ----
  const changeGroup = (teamId: number, g: Group) => {
    const nextTeams = teams.map((t) => t.id === teamId ? { ...t, group: g } : t);
    // Rebuild pair-sets for the new groups, keeping results of pairs that
    // still meet; knockout picks may no longer be valid, so clear them.
    apply({ teams: nextTeams, fixtures: buildFixtures(nextTeams, fixtures), knockout: {} });
  };

  // ---- fixture entry form ----
  const [form, setForm] = useState({ id: '', time: '', a: 1, b: 2, winner: '' as string, score: '' });
  const [formErr, setFormErr] = useState('');
  const editFixture = (f: Fixture) =>
    setForm({ id: f.id, time: f.time, a: f.a, b: f.b, winner: f.winner ? String(f.winner) : '', score: f.score });
  const saveFixture = () => {
    if (form.a === form.b) { setFormErr('Team 1 ar Team 2 alada hote hobe.'); return; }
    if (form.score && !parseScore(form.score)) { setFormErr('Point Difference 21/15 format-e dao.'); return; }
    setFormErr('');
    const winner = form.winner ? Number(form.winner) : null;
    const group = teamById(form.a)?.group || 'A';
    if (form.id) {
      apply({
        fixtures: fixtures.map((f) => f.id === form.id
          ? { ...f, time: form.time, a: form.a, b: form.b, winner, score: form.score, group, setKey: setKeyOf(form.a, form.b) }
          : f),
      });
    } else {
      const no = fixtures.length ? Math.max(...fixtures.map((f) => f.no)) + 1 : 1;
      const key = setKeyOf(form.a, form.b);
      const matchInSet = fixtures.filter((f) => f.setKey === key).length + 1;
      apply({
        fixtures: [...fixtures, {
          id: `m${Date.now()}`, no, time: form.time, a: form.a, b: form.b,
          winner, score: form.score, group, setKey: key, matchInSet,
        }],
      });
    }
    setForm({ id: '', time: '', a: 1, b: 2, winner: '', score: '' });
  };

  const inputCls = 'px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-sm font-bold text-slate-800 dark:text-slate-100';
  const labelCls = 'block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1';

  const bracketTeam = (matchKey: string, teamId: number | null, placeholder: string) => {
    const isWinner = teamId != null && knockout[matchKey] === teamId;
    return (
      <button type="button" disabled={teamId == null || !editTabs.knockout}
        onClick={() => teamId != null && setKnockoutWinner(matchKey, teamId)}
        className={`w-full text-left px-3 py-2.5 font-black text-xs sm:text-sm tracking-wide transition-colors ${
          isWinner ? 'bg-emerald-500 text-white' : teamId != null
            ? 'bg-[#12294d] text-white hover:bg-[#1a3a6b] cursor-pointer'
            : 'bg-[#0d1f3c] text-slate-400 cursor-not-allowed'}`}
        style={{ clipPath: 'polygon(0 0, calc(100% - 14px) 0, 100% 100%, 0 100%)' }}>
        <span className="flex items-center gap-1.5">
          {isWinner && <Check className="w-4 h-4 shrink-0" strokeWidth={3.5} />}
          <span className="truncate uppercase">{teamId != null ? teamName(teamId) : placeholder}</span>
        </span>
      </button>
    );
  };
  const bracketMatch = (title: string, matchKey: string, a: number | null, b: number | null, aPh: string, bPh: string) => (
    <div className="space-y-1.5">
      {bracketTeam(matchKey, a, aPh)}
      <div className="text-center text-[11px] sm:text-xs font-black uppercase tracking-widest text-amber-400">{title}</div>
      {bracketTeam(matchKey, b, bPh)}
    </div>
  );
  const arrow = <div className="hidden md:flex items-center justify-center text-sky-300 font-black text-xl select-none">──▶</div>;

  const pointsTable = (g: Group, rows: ReturnType<typeof standingsOf>, done: boolean) => (
    <div className="space-y-2">
      <h3 className="text-sm font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
        Group {g}{done ? ' — sesh, Top 2 Semi Final-e' : ''}
      </h3>
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100">
            <thead>
              <tr className="text-left text-white bg-emerald-700 dark:bg-emerald-800">
                <th className="px-3 py-2.5">Position</th>
                <th className="px-3 py-2.5">Team</th>
                <th className="px-3 py-2.5 text-center">Set Played</th>
                <th className="px-3 py-2.5 text-center">Set Win</th>
                <th className="px-3 py-2.5 text-center">Match Win</th>
                <th className="px-3 py-2.5 text-center">Points</th>
                <th className="px-3 py-2.5 text-center">PD</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.team.id} className={`border-t border-slate-100 dark:border-slate-800 ${i < 2 ? 'bg-emerald-50/70 dark:bg-emerald-900/20' : ''}`}>
                  <td className="px-3 py-2.5 font-black text-emerald-700 dark:text-emerald-300">{g}{i + 1}</td>
                  <td className="px-3 py-2.5">{r.team.name}</td>
                  <td className="px-3 py-2.5 text-center">{r.setPlayed}</td>
                  <td className="px-3 py-2.5 text-center">{r.setWin}</td>
                  <td className="px-3 py-2.5 text-center">{r.matchWin}</td>
                  <td className="px-3 py-2.5 text-center font-black">{r.points}</td>
                  <td className={`px-3 py-2.5 text-center font-black ${r.nrr > 0 ? 'text-emerald-600 dark:text-emerald-400' : r.nrr < 0 ? 'text-red-500' : ''}`}>
                    {r.nrr > 0 ? '+' : ''}{r.nrr.toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );

  // Fixtures: one professional table.
  // Heading: Match No | Group | Teams | Set | Winner | Points
  // Group + Teams cells are vertically merged (rowSpan) across the 3 set matches.
  const fixturesTable = () => (
    <section className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
      <div className="overflow-x-auto">
        <table className="w-full table-fixed border-collapse text-[11px] sm:text-sm font-bold text-slate-800 dark:text-slate-100">
          <colgroup>
            <col className="w-[11%]" />
            <col className="w-[14%]" />
            <col className="w-[28%]" />
            <col className="w-[11%]" />
            <col className="w-[22%]" />
            <col className="w-[14%]" />
          </colgroup>
          <thead>
            <tr className="bg-emerald-700 dark:bg-emerald-800 text-white text-center">
              <th className="px-1 py-3 border-r border-emerald-600/60 dark:border-emerald-700/60">Match No</th>
              <th className="px-1 py-3 border-r border-emerald-600/60 dark:border-emerald-700/60">Group</th>
              <th className="px-1 py-3 border-r border-emerald-600/60 dark:border-emerald-700/60">Teams</th>
              <th className="px-1 py-3 border-r border-emerald-600/60 dark:border-emerald-700/60">Set</th>
              <th className="px-1 py-3 border-r border-emerald-600/60 dark:border-emerald-700/60">Winner</th>
              <th className="px-1 py-3">Points</th>
            </tr>
          </thead>
          <tbody>
            {sets.map((st) => st.matches.map((f, mi) => {
              const notNeeded = !f.winner && st.decided && Math.min(st.winsA, st.winsB) === 0;
              const firstOfSet = mi === 0;
              const lastOfSet = mi === st.matches.length - 1;
              const rowBorder = lastOfSet
                ? 'border-b-2 border-slate-200 dark:border-slate-700'
                : 'border-b border-slate-100 dark:border-slate-800';
              return (
                <tr key={f.id}
                  onClick={() => { if (editTabs.fixtures) editFixture(f); }}
                  className={`${rowBorder} ${notNeeded ? 'opacity-45' : ''} ${editTabs.fixtures ? 'cursor-pointer hover:bg-emerald-50/60 dark:hover:bg-emerald-900/20' : ''}`}>
                  <td className="px-1 py-2.5 text-center align-middle border-r border-slate-100 dark:border-slate-800">
                    <span className="font-black text-emerald-700 dark:text-emerald-300">{f.no}</span>
                    {f.time && <span className="block text-[9px] font-semibold text-slate-400 leading-tight">{f.time}</span>}
                  </td>
                  {firstOfSet && (
                    <td rowSpan={st.matches.length}
                      className="px-1 py-2.5 text-center align-middle border-r border-slate-100 dark:border-slate-800 bg-emerald-50/70 dark:bg-emerald-900/20">
                      <span className="font-black text-emerald-800 dark:text-emerald-200">Group {st.group}</span>
                    </td>
                  )}
                  {firstOfSet && (
                    <td rowSpan={st.matches.length}
                      className="px-1.5 py-2.5 text-center align-middle border-r border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
                      <span className="block leading-snug">
                        <span className={st.winner === st.a ? 'font-black text-emerald-700 dark:text-emerald-300' : ''}>{teamName(st.a)}</span>
                        <span className="block text-[10px] font-black uppercase tracking-wider text-slate-400">Vs</span>
                        <span className={st.winner === st.b ? 'font-black text-emerald-700 dark:text-emerald-300' : ''}>{teamName(st.b)}</span>
                      </span>
                      <span className="mt-1.5 inline-block px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-black">{st.winsA}–{st.winsB}</span>
                      {st.decided && (
                        <span className="mt-1 flex items-center justify-center gap-1 text-[10px] font-black text-emerald-700 dark:text-emerald-300">
                          <Check className="w-3 h-3 shrink-0" strokeWidth={3.5} />{teamName(st.winner)}
                        </span>
                      )}
                    </td>
                  )}
                  <td className="px-1 py-2.5 text-center align-middle border-r border-slate-100 dark:border-slate-800 whitespace-nowrap">
                    Set {f.matchInSet}
                  </td>
                  <td className="px-1 py-2.5 text-center align-middle border-r border-slate-100 dark:border-slate-800">
                    {f.winner
                      ? <span className="inline-flex items-center justify-center gap-1 font-black text-emerald-700 dark:text-emerald-300"><Check className="w-3.5 h-3.5 shrink-0" strokeWidth={3.5} /><span className="break-words">{teamName(f.winner)}</span></span>
                      : notNeeded ? <span className="text-slate-400">Not needed</span> : <span className="text-slate-400">—</span>}
                  </td>
                  <td className="px-1 py-2.5 text-center align-middle">
                    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md font-black whitespace-nowrap ${f.score ? 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-200' : 'text-slate-400'}`}>
                      {f.score || '—'}
                      {editTabs.fixtures && <Pencil className="w-3 h-3 shrink-0 text-slate-400" />}
                    </span>
                  </td>
                </tr>
              );
            }))}
          </tbody>
        </table>
      </div>
    </section>
  );

  const groupCard = (g: Group, rows: ReturnType<typeof standingsOf>, done: boolean) => (
    <div className="px-4 py-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs space-y-2">
      <div className="text-[11px] font-black uppercase tracking-widest text-emerald-700 dark:text-emerald-300">
        Group {g}{done ? ' — sesh' : ''}
      </div>
      {rows.map((r, i) => (
        <div key={r.team.id} className="flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-100">
          <span className={`w-7 shrink-0 font-black ${i < 2 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}`}>{g}{i + 1}</span>
          <span className="truncate">{r.team.name}</span>
          <span className="ml-auto shrink-0 text-xs font-black text-slate-400">{r.points} pts</span>
        </div>
      ))}
    </div>
  );

  const gearBar = (t: Tab) => (
    <div className="flex items-center justify-end">
      <button type="button" title={editTabs[t] ? 'View mode' : 'Edit mode'}
        onClick={() => setEditTabs((m) => ({ ...m, [t]: !m[t] }))}
        className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-black cursor-pointer transition-colors ${editTabs[t] ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/30' : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-300 hover:border-emerald-600 hover:text-emerald-700'}`}>
        <Settings className={`w-4 h-4 ${editTabs[t] ? 'animate-[spin_3s_linear_infinite]' : ''}`} />
        {editTabs[t] ? 'Edit Mode On' : 'Edit'}
      </button>
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-black text-slate-900 dark:text-white flex items-center gap-2">
          <Trophy className="w-6 h-6 text-emerald-600 dark:text-emerald-400" /> Tournament
        </h1>
        <span className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-black shadow-md shadow-emerald-600/30">Badminton</span>
        {tab === 'overview' && edit && (<button type="button"
          onClick={() => { if (window.confirm('Sob winner/score muche tournament reset korba?')) apply({ fixtures: buildFixtures(teams), knockout: {} }); }}
          className="ml-auto flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 text-slate-500 dark:text-slate-400 text-xs font-bold hover:border-red-500 hover:text-red-600 cursor-pointer">
          <RotateCcw className="w-3.5 h-3.5" /> Reset
        </button>)}
      </div>

      {/* Tabs side by side */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {TABS.map((t) => (
          <button key={t.id} type="button" onClick={() => setTab(t.id)}
            className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-black whitespace-nowrap cursor-pointer transition-colors ${
              tab === t.id ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/30'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-emerald-600 hover:text-emerald-700 dark:hover:text-emerald-300'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="space-y-4">
          {gearBar('overview')}
          {champion != null && (
            <div className="flex items-center gap-3 px-4 py-3 rounded-2xl bg-emerald-600 text-white shadow-lg shadow-emerald-600/30">
              <Crown className="w-7 h-7 shrink-0" />
              <div>
                <div className="text-[11px] font-black uppercase tracking-widest text-emerald-100">Champion</div>
                <div className="text-base sm:text-lg font-black">{teamName(champion)}</div>
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              ['Teams', `${teams.length} (Group A + B)`],
              ['Sets Decided', `${setsDecided} / ${sets.length}`],
              ['Matches Played', `${matchesPlayed} / ${fixtures.length}`],
              ['Champion', champion != null ? teamName(champion) : '—'],
            ].map(([k, v]) => (
              <div key={k} className="px-4 py-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
                <div className="text-[11px] font-black uppercase tracking-widest text-emerald-700 dark:text-emerald-300">{k}</div>
                <div className="text-lg font-black text-slate-900 dark:text-white truncate">{v}</div>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {groupCard('A', standingsA, doneA)}
            {groupCard('B', standingsB, doneB)}
          </div>
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Group A ar Group B — proti group-e 3 team. Group-er vitore proti pair 3 match-er set khelbe, 2 match win hole set winner (2-0 hole 3rd match lagbe na). Proti group-er Top 2 Semi Final-e jabe: A1 vs B2, B1 vs A2.
          </p>
        </div>
      )}

      {tab === 'teams' && (
        <div className="space-y-3">
          {gearBar('teams')}
          {(teams.filter((t) => t.group === 'A').length !== 3 || teams.filter((t) => t.group === 'B').length !== 3) && (
            <p className="text-xs font-bold text-red-600">
              Proti group-e 3 ta kore team thaka uchit — ekhon Group A-te {teams.filter((t) => t.group === 'A').length} ta, Group B-te {teams.filter((t) => t.group === 'B').length} ta.
            </p>
          )}
          <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs divide-y divide-slate-100 dark:divide-slate-800">
            {teams.map((t) => {
              const open = expandedTeam === t.id;
              return (
                <div key={t.id}>
                  <div className="flex items-center gap-2 px-3 py-2.5">
                    {edit ? (
                      <>
                        <input value={t.name} className={`${inputCls} flex-1 min-w-0`}
                          onChange={(e) => setState((st) => ({ ...st, teams: st.teams.map((x) => x.id === t.id ? { ...x, name: e.target.value } : x) }))}
                          onBlur={() => apply({ teams })} />
                        <select value={t.group} onChange={(e) => changeGroup(t.id, e.target.value as Group)} className={`${inputCls} w-[104px] shrink-0`}>
                          <option value="A">Group A</option>
                          <option value="B">Group B</option>
                        </select>
                      </>
                    ) : (
                      <>
                        <button type="button" onClick={() => setExpandedTeam(open ? null : t.id)}
                          className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer">
                          <span className="truncate text-sm font-black text-slate-800 dark:text-slate-100">{t.name}</span>
                          <ChevronDown className={`w-4 h-4 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
                        </button>
                        <span className="shrink-0 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-black">Group {t.group}</span>
                      </>
                    )}
                  </div>
                  {open && !edit && (
                    <div className="px-3 pb-3 -mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">{t.players}</div>
                  )}
                  {edit && (
                    <div className="px-3 pb-3 -mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">{t.players}</div>
                  )}
                </div>
              );
            })}
          </div>
          <p className="text-[11px] font-semibold text-slate-400">
            Team-e click korle player-der nam dekhabe. Gear icon-e edit mode on kore team name ar group change kora jabe.
          </p>
        </div>
      )}

      {tab === 'group' && (
        <div className="space-y-3">
          {gearBar('group')}
          {(teams.filter((t) => t.group === 'A').length !== 3 || teams.filter((t) => t.group === 'B').length !== 3) && (
            <p className="text-xs font-bold text-red-600">
              Proti group-e 3 ta kore team thaka uchit — ekhon Group A-te {teams.filter((t) => t.group === 'A').length} ta, Group B-te {teams.filter((t) => t.group === 'B').length} ta.
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {(['A', 'B'] as Group[]).map((g) => {
              const groupTeams = teams.filter((t) => t.group === g);
              return (
                <section key={g} className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
                  <header className="flex items-center gap-2 px-4 py-3 bg-gradient-to-r from-emerald-700 to-emerald-600 text-white">
                    <Trophy className="w-4 h-4" />
                    <h3 className="text-sm font-black uppercase tracking-widest">Group {g}</h3>
                    <span className="ml-auto text-[11px] font-bold text-emerald-100">{groupTeams.length} team</span>
                  </header>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {groupTeams.map((t, i) => (
                      <div key={t.id} className="flex items-center gap-3 px-4 py-3">
                        <span className="w-6 h-6 shrink-0 flex items-center justify-center rounded-full bg-emerald-50 dark:bg-emerald-900/30 text-[11px] font-black text-emerald-700 dark:text-emerald-300">{i + 1}</span>
                        <span className="flex-1 min-w-0 truncate text-sm font-black text-slate-800 dark:text-slate-100">{t.name}</span>
                        {edit && (
                          <select value={t.group} onChange={(e) => changeGroup(t.id, e.target.value as Group)} className={`${inputCls} w-[104px] shrink-0`}>
                            <option value="A">Group A</option>
                            <option value="B">Group B</option>
                          </select>
                        )}
                      </div>
                    ))}
                    {groupTeams.length === 0 && (
                      <p className="px-4 py-3 text-xs font-semibold text-slate-400">Ei group-e kono team nai.</p>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
          <p className="text-[11px] font-semibold text-slate-400">
            Gear icon-e edit mode on kore team-er group change kora jabe.
          </p>
        </div>
      )}

      {tab === 'fixtures' && (
        <div className="space-y-4">
          {gearBar('fixtures')}
          {/* Entry form — edit mode only */}
          {edit && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs">
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 items-end">
              <div>
                <label className={labelCls}>Time</label>
                <input value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} placeholder="e.g. 4:00 PM" className={`${inputCls} w-full`} />
              </div>
              <div>
                <label className={labelCls}>Team 1</label>
                <select value={form.a} onChange={(e) => setForm({ ...form, a: Number(e.target.value), winner: '' })} className={`${inputCls} w-full`}>
                  {teams.map((t) => <option key={t.id} value={t.id}>{t.name} (Group {t.group})</option>)}
                </select>
              </div>
              <div>
                <label className={labelCls}>vs Team 2</label>
                <select value={form.b} onChange={(e) => setForm({ ...form, b: Number(e.target.value), winner: '' })} className={`${inputCls} w-full`}>
                  {teams.map((t) => <option key={t.id} value={t.id}>{t.name} (Group {t.group})</option>)}
                </select>
              </div>
              <div>
                <label className={labelCls}>Winner</label>
                <select value={form.winner} onChange={(e) => setForm({ ...form, winner: e.target.value })} className={`${inputCls} w-full`}>
                  <option value="">— Select —</option>
                  <option value={form.a}>{teamName(form.a)}</option>
                  <option value={form.b}>{teamName(form.b)}</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>Point Difference</label>
                <input value={form.score} onChange={(e) => setForm({ ...form, score: e.target.value })} placeholder="21/15" className={`${inputCls} w-full`} />
              </div>
              <button type="button" onClick={saveFixture}
                className="flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-black shadow-md shadow-emerald-600/30 cursor-pointer">
                {form.id ? <><Check className="w-4 h-4" /> Save Match</> : <><Plus className="w-4 h-4" /> Add Match</>}
              </button>
            </div>
            {formErr && <p className="mt-2 text-xs font-bold text-red-600">{formErr}</p>}
            {form.id && (
              <button type="button" className="mt-2 text-xs font-bold text-slate-500 underline cursor-pointer"
                onClick={() => setForm({ id: '', time: '', a: 1, b: 2, winner: '', score: '' })}>Edit bad dao</button>
            )}
          </div>
          )}

          {fixturesTable()}
          <p className="text-[11px] font-semibold text-slate-400">
            Proti pair 3 match-er set khelbe. 2 match win holei set winner — 2-0 hole 3rd match &quot;Not needed&quot; dekhabe (chaile edit kore khelano jabe).
          </p>
        </div>
      )}

      {tab === 'points' && (
        <div className="space-y-4">
          {gearBar('points')}
          {pointsTable('A', standingsA, doneA)}
          {pointsTable('B', standingsB, doneB)}
          {edit && (<p className="text-[11px] font-semibold text-slate-400">
            Set win = 2 points. PD = (points scored − points conceded) ÷ score deya match. Proti group-er Top 2 Semi Final-e jabe.
          </p>)}
        </div>
      )}

      {tab === 'knockout' && (
        <div className="space-y-3">
          {gearBar('knockout')}
        <div className="rounded-2xl overflow-hidden shadow-lg" style={{ background: 'linear-gradient(135deg,#0a1a38 0%,#0d2450 55%,#0a3d2e 130%)' }}>
          <div className="px-4 sm:px-6 pt-5 pb-2 flex items-center gap-3">
            <Trophy className="w-7 h-7 text-amber-400" />
            <h2 className="text-lg sm:text-2xl font-black uppercase tracking-wide text-white">Road to the Final</h2>
          </div>
          {(!doneA || !doneB) && (
            <p className="px-4 sm:px-6 text-xs font-bold text-sky-200/80">
              Group-er sob set sesh hole Semi Final-er team auto bosbe. (Group A: {doneA ? 'sesh' : 'baki'}, Group B: {doneB ? 'sesh' : 'baki'} — {setsDecided}/{sets.length} set sesh)
            </p>
          )}
          <div className="p-4 sm:p-6 grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-4 md:gap-2 items-center">
            <div className="space-y-8">
              {bracketMatch('Semi Final 1', 'semi1', semi1.a, semi1.b, 'Group A 1st (A1)', 'Group B 2nd (B2)')}
              {bracketMatch('Semi Final 2', 'semi2', semi2.a, semi2.b, 'Group B 1st (B1)', 'Group A 2nd (A2)')}
            </div>
            {arrow}
            <div>
              {bracketMatch('Final', 'final', final.a, final.b, 'Winner Semi 1', 'Winner Semi 2')}
              {champion != null && (
                <div className="mt-4 flex items-center gap-2 px-3 py-2.5 rounded-xl bg-amber-400 text-slate-900 font-black text-sm">
                  <Crown className="w-5 h-5 shrink-0" /> Champion: {teamName(champion)}
                </div>
              )}
            </div>
          </div>
          <p className="px-4 sm:px-6 pb-5 text-[11px] font-semibold text-sky-200/70">
            Semi Final 1: A1 vs B2. Semi Final 2: B1 vs A2. Dui semi-r winner Final khelbe. {edit ? 'Winner select korte team-e click koro.' : 'Winner select korte gear icon-e edit mode on koro.'}
          </p>
        </div>
        </div>
      )}
    </div>
  );
};
