import React, { useEffect, useMemo, useState } from 'react';
import { Trophy, Crown, RotateCcw, Check, Pencil, Settings, ChevronDown } from 'lucide-react';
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

  // ---- standings per group + Average Points ----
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
        // score = Team 1 point / Team 2 point (left/right of slash).
        // Team 2 winner 15/21 means Team 1 scored 15, Team 2 scored 21.
        const ra = byId.get(f.a); const rb = byId.get(f.b);
        if (ra) { ra.pf += sc[0]; ra.pa += sc[1]; ra.scored++; }
        if (rb) { rb.pf += sc[1]; rb.pa += sc[0]; rb.scored++; }
      }
    }
    return rows
      // Average Points = total points scored / total matches played.
      .map((r) => ({ ...r, avgPoints: r.matchPlayed ? r.pf / r.matchPlayed : 0 }))
      .sort((x, y) => y.points - x.points || y.setWin - x.setWin || y.matchWin - x.matchWin || y.avgPoints - x.avgPoints || x.team.id - y.team.id);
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

  // ---- fixture inline edit (gear edit mode: click a row) ----
  // Terminology: 3 matches make 1 set. Group/Teams are set-level (merged
  // cells); Winner/Points are per match. Draft holds the row being edited;
  // every valid change saves immediately (cloud sync via apply()).
  interface FixtureDraft { id: string; group: Group; a: number | null; b: number | null; winner: string; score: string; }
  const [draft, setDraft] = useState<FixtureDraft | null>(null);
  const [draftError, setDraftError] = useState('');
  const startEditFixture = (f: Fixture) => {
    setDraftError('');
    setDraft({ id: f.id, group: f.group, a: f.a, b: f.b, winner: f.winner ? String(f.winner) : '', score: f.score });
  };

  // Points format: Team 1 point / Team 2 point (right side team is right
  // of slash). Winner-er point 21+ ar kompokkhe 2 point difference thakte
  // hobe; winner dropdown-er selection higher score side-er sathe milte
  // hobe. Invalid hole warning, save hobe na.
  const validateScore = (score: string, winnerId: number | null, a: number, b: number): string => {
    if (!score) return '';
    const sc = parseScore(score);
    if (!sc) return 'Points format hobe Team 1 point / Team 2 point (jemon 21/15 ba Team 2 winner hole 15/21).';
    const [pa, pb] = sc;
    if (winnerId != null && winnerId !== a && winnerId !== b) return 'Winner ei match-er 2 team-er ekjon hote hobe.';
    if (winnerId != null) {
      const winnerPoint = winnerId === a ? pa : pb;
      const loserPoint = winnerId === a ? pb : pa;
      if (winnerPoint <= loserPoint) {
        return `Winner ${teamName(winnerId)} hole tar point beshi hote hobe. Points hobe Team 1 / Team 2 format-e — ${teamName(b)} winner hole likho ${pb > pa ? score : `${Math.min(pa, pb)}/${Math.max(pa, pb)}`} type-er score.`;
      }
      if (winnerPoint < 21 || winnerPoint - loserPoint < 2) {
        return 'Winner-er point kompokkhe 21 hote hobe ar kompokkhe 2 point difference thakte hobe.';
      }
      return '';
    }
    const hi = Math.max(pa, pb); const lo = Math.min(pa, pb);
    if (hi < 21 || hi - lo < 2) {
      return 'Winner-er point kompokkhe 21 hote hobe ar kompokkhe 2 point difference thakte hobe.';
    }
    return '';
  };

  // Change a whole set's group/pairing (all 3 matches). If another set
  // already has that group+pairing, the two sets swap pairings so the
  // fixture list stays 6 sets x 3 matches with no duplicates.
  const commitSetPairing = (fixtureId: string, group: Group, a: number, b: number) => {
    const cur = fixtures.find((f) => f.id === fixtureId);
    if (!cur || (cur.group === group && setKeyOf(cur.a, cur.b) === setKeyOf(a, b) && cur.a === a)) return;
    const oldGroup = cur.group; const oldA = cur.a; const oldB = cur.b; const oldKey = cur.setKey;
    const newKey = setKeyOf(a, b);
    const swap = fixtures.some((f) => f.group === group && f.setKey === newKey && !(f.group === oldGroup && f.setKey === oldKey));
    const remap = (f: Fixture, g: Group, x: number, y: number): Fixture => ({
      ...f, group: g, a: x, b: y, setKey: setKeyOf(x, y),
      winner: f.winner === x || f.winner === y ? f.winner : null,
      score: f.winner === x || f.winner === y ? f.score : '',
    });
    apply({
      fixtures: fixtures.map((f) => {
        if (f.group === oldGroup && f.setKey === oldKey) return remap(f, group, a, b);
        if (swap && f.group === group && f.setKey === newKey) return remap(f, oldGroup, oldA, oldB);
        return f;
      }),
      knockout: {},
    });
  };

  const onDraftGroup = (g: Group) => {
    if (!draft) return;
    // Group only filters the Teams list until a pair from that group is picked.
    const inGroup = (id: number | null) => id != null && teamById(id)?.group === g;
    setDraft({ ...draft, group: g, a: inGroup(draft.a) ? draft.a : null, b: inGroup(draft.b) ? draft.b : null, winner: '' });
  };
  const onDraftTeam = (side: 'a' | 'b', id: number | null) => {
    if (!draft) return;
    const next = { ...draft, [side]: id };
    if (next.a != null && next.b != null && next.a !== next.b) {
      commitSetPairing(next.id, next.group, next.a, next.b);
      next.winner = next.winner === String(next.a) || next.winner === String(next.b) ? next.winner : '';
    }
    setDraft(next);
  };
  const onDraftWinner = (w: string) => {
    if (!draft) return;
    const f = fixtures.find((x) => x.id === draft.id);
    setDraft({ ...draft, winner: w });
    // Score deya thakle winner selection higher score side-er sathe
    // milte hobe; na mille warning, save hobe na.
    const err = f ? validateScore(draft.score, w ? Number(w) : null, f.a, f.b) : '';
    if (err) { setDraftError(err); return; }
    setDraftError('');
    apply({ fixtures: fixtures.map((x) => x.id === draft.id ? { ...x, winner: w ? Number(w) : null } : x) });
  };
  // Points: type 2 digits, "/" auto, then 2 digits (21/15).
  const formatPoints = (raw: string) => {
    const d = raw.replace(/\D/g, '').slice(0, 4);
    return d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
  };
  const commitScore = (score: string) => {
    if (!draft) return;
    const f = fixtures.find((x) => x.id === draft.id);
    if (!f) return;
    const winnerId = draft.winner ? Number(draft.winner) : null;
    const err = validateScore(score, winnerId, f.a, f.b);
    if (err) { setDraftError(err); return; } // invalid: warning, save hobe na
    setDraftError('');
    // Winner selection agey score-er jonno atke thakle ekhon eksathe save.
    apply({ fixtures: fixtures.map((x) => x.id === draft.id ? { ...x, score, winner: winnerId } : x) });
  };
  const onDraftScore = (raw: string) => {
    if (!draft) return;
    const score = formatPoints(raw);
    setDraft({ ...draft, score });
    if (score.length === 5 || score === '') commitScore(score);
    else setDraftError('');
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
          <table className="w-full table-fixed text-[11px] sm:text-sm font-bold text-slate-800 dark:text-slate-100">
            <colgroup>
              <col className="w-[15%]" /><col className="w-[19%]" /><col className="w-[13%]" />
              <col className="w-[11%]" /><col className="w-[13%]" /><col className="w-[12%]" /><col className="w-[17%]" />
            </colgroup>
            <thead>
              <tr className="text-left text-white bg-emerald-700 dark:bg-emerald-800">
                <th className="px-1.5 sm:px-3 py-2.5">Position</th>
                <th className="px-1.5 sm:px-3 py-2.5">Team</th>
                <th className="px-1.5 sm:px-3 py-2.5 text-center">Set Played</th>
                <th className="px-1.5 sm:px-3 py-2.5 text-center">Set Win</th>
                <th className="px-1.5 sm:px-3 py-2.5 text-center">Match Win</th>
                <th className="px-1.5 sm:px-3 py-2.5 text-center">Points</th>
                <th className="px-1.5 sm:px-3 py-2.5 text-center">Average Points</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.team.id} className={`border-t border-slate-100 dark:border-slate-800 ${i < 2 ? 'bg-emerald-50/70 dark:bg-emerald-900/20' : ''}`}>
                  <td className="px-1.5 sm:px-3 py-2.5 font-black text-emerald-700 dark:text-emerald-300">{g}{i + 1}</td>
                  <td className="px-1.5 sm:px-3 py-2.5 break-words">{r.team.name}</td>
                  <td className="px-1.5 sm:px-3 py-2.5 text-center">{r.setPlayed}</td>
                  <td className="px-1.5 sm:px-3 py-2.5 text-center">{r.setWin}</td>
                  <td className="px-1.5 sm:px-3 py-2.5 text-center">{r.matchWin}</td>
                  <td className="px-1.5 sm:px-3 py-2.5 text-center font-black">{r.points}</td>
                  <td className="px-1.5 sm:px-3 py-2.5 text-center font-black text-emerald-700 dark:text-emerald-300">
                    {r.avgPoints.toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );

  // Fixtures: professional CARD per set — not a table/box grid.
  // 3 matches make 1 set, and 1 set = 1 Ser No (Ser No spans the card).
  // Card header: Ser No | Group | Teams (Vs) | set score + Set Winner.
  // Inside: Match | Winner | Points rows (Match 1/2/3).
  // Edit mode (gear): click a match row -> inline dropdowns: Group list,
  // Teams list (only that group's teams), Winner list (the 2 teams),
  // Points input (2 digits, "/" auto, 2 digits).
  const fixturesCards = () => (
    <div className="space-y-4">
      {sets.map((st, si) => {
        const editingSet = editTabs.fixtures && draft != null && st.matches.some((m) => m.id === draft.id);
        return (
          <article key={st.key}
            className="rounded-3xl overflow-hidden bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-[0_10px_30px_-12px_rgba(6,78,59,0.35)]">
            {/* Card header: Ser No + Group + Teams + set score */}
            <header className="relative bg-gradient-to-r from-emerald-800 via-emerald-700 to-emerald-600 text-white px-4 py-3.5 sm:px-5">
              <div className="flex items-center gap-3 sm:gap-4">
                <div className="shrink-0 text-center">
                  <div className="text-[9px] font-black uppercase tracking-[0.18em] text-emerald-200">Ser No</div>
                  <div className="mt-0.5 w-10 h-10 mx-auto flex items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/30 text-lg font-black">
                    {si + 1}
                  </div>
                </div>
                <div className="flex-1 min-w-0">
                  {editingSet && draft ? (
                    <div className="flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                      <select value={draft.group} aria-label="Group"
                        onChange={(e) => onDraftGroup(e.target.value as Group)}
                        className="px-2 py-1.5 rounded-lg bg-white text-emerald-900 text-xs font-black cursor-pointer">
                        <option value="A">Group A</option>
                        <option value="B">Group B</option>
                      </select>
                      {(['a', 'b'] as const).map((side) => (
                        <span key={side} className="flex items-center gap-1.5">
                          {side === 'b' && <span className="text-[10px] font-black uppercase tracking-wider text-emerald-200">Vs</span>}
                          <select value={draft[side] ?? ''} aria-label={side === 'a' ? 'Team 1' : 'Team 2'}
                            onChange={(e) => onDraftTeam(side, e.target.value ? Number(e.target.value) : null)}
                            className="px-2 py-1.5 rounded-lg bg-white text-slate-900 text-xs font-black cursor-pointer max-w-[128px]">
                            <option value="">— Team —</option>
                            {teams.filter((t) => t.group === draft.group).map((t) => (
                              <option key={t.id} value={t.id} disabled={draft[side === 'a' ? 'b' : 'a'] === t.id}>{t.name}</option>
                            ))}
                          </select>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-full bg-white/15 ring-1 ring-white/25 text-[10px] font-black uppercase tracking-widest">
                          Group {st.group}
                        </span>
                        <span className="text-[10px] font-black uppercase tracking-widest text-emerald-200">Set</span>
                      </div>
                      <h3 className="mt-1 text-base sm:text-lg font-black leading-tight truncate">
                        <span className={st.winner === st.a ? 'text-amber-300' : ''}>{teamName(st.a)}</span>
                        <span className="mx-2 text-[11px] font-black uppercase tracking-widest text-emerald-300">Vs</span>
                        <span className={st.winner === st.b ? 'text-amber-300' : ''}>{teamName(st.b)}</span>
                      </h3>
                    </>
                  )}
                </div>
                <div className="shrink-0 text-center">
                  <div className="px-3 py-1.5 rounded-2xl bg-slate-950/35 ring-1 ring-white/20 text-xl font-black tabular-nums leading-none">
                    {st.winsA}–{st.winsB}
                  </div>
                  {st.decided && (
                    <div className="mt-1.5 flex items-center justify-center gap-1 text-[10px] font-black uppercase tracking-wide text-amber-300">
                      <Crown className="w-3.5 h-3.5 shrink-0" /> {teamName(st.winner)}
                    </div>
                  )}
                </div>
              </div>
            </header>

            {/* Match rows inside the card */}
            <div className="px-4 sm:px-5 pt-3 pb-1 grid grid-cols-[64px_1fr_76px] sm:grid-cols-[88px_1fr_96px] gap-2 text-[10px] font-black uppercase tracking-[0.16em] text-slate-400 dark:text-slate-500">
              <span>Match</span>
              <span>Winner</span>
              <span className="text-right">Points</span>
            </div>
            <div className="px-2 sm:px-3 pb-3 space-y-1">
              {st.matches.map((f) => {
                const notNeeded = !f.winner && st.decided && Math.min(st.winsA, st.winsB) === 0;
                const editingRow = editTabs.fixtures && draft?.id === f.id;
                return (
                  <div key={f.id}
                    onClick={() => { if (editTabs.fixtures && draft?.id !== f.id) startEditFixture(f); }}
                    className={`grid grid-cols-[64px_1fr_76px] sm:grid-cols-[88px_1fr_96px] gap-2 items-center px-2 sm:px-2.5 py-2.5 rounded-2xl transition-colors ${
                      editingRow
                        ? 'bg-emerald-50 dark:bg-emerald-900/30 ring-1 ring-emerald-500/60'
                        : 'bg-slate-50/80 dark:bg-slate-800/50'
                    } ${notNeeded && !editingRow ? 'opacity-45' : ''} ${editTabs.fixtures ? 'cursor-pointer hover:bg-emerald-50/70 dark:hover:bg-emerald-900/20' : ''}`}>
                    <span className="min-w-0">
                      <span className="block text-xs sm:text-sm font-black text-slate-700 dark:text-slate-200">Match {f.matchInSet}</span>
                      {f.time && <span className="block text-[10px] font-semibold text-slate-400 leading-tight">{f.time}</span>}
                    </span>
                    <span className="min-w-0">
                      {editingRow && draft ? (
                        <select value={draft.winner} aria-label="Winner"
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => onDraftWinner(e.target.value)}
                          className="w-full max-w-[220px] px-2 py-1.5 rounded-lg border border-emerald-600 bg-white dark:bg-slate-800 text-xs sm:text-sm font-black text-emerald-800 dark:text-emerald-200 cursor-pointer">
                          <option value="">— Winner —</option>
                          <option value={f.a}>{teamName(f.a)}</option>
                          <option value={f.b}>{teamName(f.b)}</option>
                        </select>
                      ) : f.winner ? (
                        <span className="inline-flex items-center gap-1.5 max-w-full px-2.5 py-1 rounded-full bg-emerald-600/10 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs sm:text-sm font-black">
                          <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={3.5} />
                          <span className="truncate">{teamName(f.winner)}</span>
                        </span>
                      ) : notNeeded ? (
                        <span className="text-xs font-bold text-slate-400">Not needed (2–0)</span>
                      ) : (
                        <span className="text-xs font-bold text-slate-400">—</span>
                      )}
                    </span>
                    <span className="text-right">
                      {editingRow && draft ? (
                        <input value={draft.score} aria-label="Points" inputMode="numeric" placeholder="21/15"
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => onDraftScore(e.target.value)}
                          onBlur={() => commitScore(draft.score)}
                          className="w-[68px] sm:w-[84px] px-2 py-1.5 rounded-lg border border-emerald-600 bg-white dark:bg-slate-800 text-xs sm:text-sm font-black text-center text-emerald-800 dark:text-emerald-200" />
                      ) : (
                        <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs sm:text-sm font-black tabular-nums whitespace-nowrap ${
                          f.score
                            ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                            : 'text-slate-400'
                        }`}>
                          {f.score || '—'}
                          {editTabs.fixtures && <Pencil className="w-3 h-3 shrink-0 opacity-60" />}
                        </span>
                      )}
                    </span>
                    {editingRow && draftError && (
                      <p role="alert" className="col-span-3 px-2.5 py-2 rounded-xl bg-red-50 dark:bg-red-900/25 ring-1 ring-red-300 dark:ring-red-800 text-[11px] sm:text-xs font-bold text-red-700 dark:text-red-300">
                        ⚠ {draftError} Save hoy ni.
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
            {st.decided && (
              <footer className="px-4 sm:px-5 py-2.5 bg-emerald-50/80 dark:bg-emerald-900/20 border-t border-emerald-100 dark:border-emerald-900/40 flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={3.5} />
                Set Winner: {teamName(st.winner)}
              </footer>
            )}
          </article>
        );
      })}
    </div>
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
        onClick={() => { if (t === 'fixtures' && editTabs.fixtures) { setDraft(null); setDraftError(''); } setEditTabs((m) => ({ ...m, [t]: !m[t] })); }}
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
          {fixturesCards()}
          <p className="text-[11px] font-semibold text-slate-400">
            3 match mile 1 set, 1 set = 1 Ser No. 2 match win holei set winner — 2-0 hole Match 3 &quot;Not needed&quot; dekhabe (chaile edit kore khelano jabe).
            {edit && ' Row-te click korlei oi row-te Group / Teams / Winner list theke select kore change kora jabe. Points = Team 1 point / Team 2 point (Team 2 winner hole 15/21); winner-er point 21+ ar kompokkhe 2 difference na hole save hobe na.'}
          </p>
        </div>
      )}

      {tab === 'points' && (
        <div className="space-y-4">
          {gearBar('points')}
          {pointsTable('A', standingsA, doneA)}
          {pointsTable('B', standingsB, doneB)}
          {edit && (<p className="text-[11px] font-semibold text-slate-400">
            Set win = 2 points. Average Points = total points scored ÷ total matches played. Proti group-er Top 2 Semi Final-e jabe.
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
