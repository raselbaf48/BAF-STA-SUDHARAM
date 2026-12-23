import React, { Fragment, useEffect, useMemo, useState } from 'react';
import { Trophy, Crown, RotateCcw, Check, Pencil, Settings, ChevronDown } from 'lucide-react';
import { doc, getDoc, setDoc } from 'firebase/firestore/lite';
import { dbLite, ensureCloudAuth, isFirebaseConfigured } from '../firebase';

// Tournament > Badminton — BAF STA SUDHARAM
// Format: Group A / Group B (3 teams each). Within a group every pair plays
// a 3-match set; first to win 2 matches is the set winner (3rd match not
// needed at 2-0). Knockout: Qualifier 1 = Group A Champion vs Group B
// Champion; Eliminator = A Runner-up vs B Runner-up; Qualifier 2 = Loser
// Qualifier 1 vs Winner Eliminator; Final = Winner Qualifier 1 vs Winner Qualifier 2.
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
interface State { teams: Team[]; fixtures: Fixture[]; knockout: Record<string, number>; knockoutScores: Record<string, string>; updatedAt: string; }

const DEFAULT_TEAMS: Team[] = [
  { id: 1, name: 'Team 1', players: 'Flt Lt Ahsan / Snk Hedayet', group: 'A' },
  { id: 2, name: 'Team 2', players: 'LAC Rasel / Cpl Masum', group: 'A' },
  { id: 3, name: 'Team 3', players: 'LAC Tonmoy / Snk Joyonto', group: 'A' },
  { id: 4, name: 'Team 4', players: 'AC Masum / LAC Nur Nabi', group: 'B' },
  { id: 5, name: 'Team 5', players: 'Snk Jihad / Civ Nobir', group: 'B' },
  { id: 6, name: 'Team 6', players: 'Civ Rahmutullah / Sgt Razib', group: 'B' },
];

const setKeyOf = (a: number, b: number) => [Math.min(a, b), Math.max(a, b)].join('-');

/**
 * All pair-sets inside each group, 3 matches per set. Ser order alternates
 * groups with a gap — Group A set, Group B set, A, B... — so the same
 * group's sets are never consecutive.
 */
function buildFixtures(teams: Team[], prev: Fixture[] = []): Fixture[] {
  const pairsOf = (g: Group) => {
    const ids = teams.filter((t) => t.group === g).map((t) => t.id);
    const pairs: { a: number; b: number }[] = [];
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) pairs.push({ a: ids[i], b: ids[j] });
    }
    return pairs;
  };
  const byGroup: Record<Group, { a: number; b: number }[]> = { A: pairsOf('A'), B: pairsOf('B') };
  const ordered: { group: Group; a: number; b: number }[] = [];
  for (let i = 0; i < Math.max(byGroup.A.length, byGroup.B.length); i++) {
    if (byGroup.A[i]) ordered.push({ group: 'A', ...byGroup.A[i] });
    if (byGroup.B[i]) ordered.push({ group: 'B', ...byGroup.B[i] });
  }
  const out: Fixture[] = [];
  let no = 0;
  ordered.forEach(({ group: g, a, b }) => {
    const key = setKeyOf(a, b);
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
    return { teams, fixtures: p.fixtures, knockout: p.knockout || {}, knockoutScores: p.knockoutScores || {}, updatedAt: String(p.updatedAt || '') };
  }
  // Old single-league / winners-only data: keep team names, reset fixtures.
  return { teams, fixtures: buildFixtures(teams), knockout: {}, knockoutScores: {}, updatedAt: String(p.updatedAt || '') };
}

function loadState(): State {
  const base: State = { teams: DEFAULT_TEAMS, fixtures: buildFixtures(DEFAULT_TEAMS), knockout: {}, knockoutScores: {}, updatedAt: '' };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    return normalise(JSON.parse(raw)) || base;
  } catch { return base; }
}

const parseScore = (s: string): [number, number] | null => {
  // Dash format 21-15; old stored slash scores (21/15) still parse.
  const m = String(s || '').trim().match(/^(\d+)\s*[-/]\s*(\d+)$/);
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
  const { teams, fixtures, knockout, knockoutScores } = state;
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
          tournament: JSON.stringify({ format: FORMAT, teams: next.teams, fixtures: next.fixtures, knockout: next.knockout, knockoutScores: next.knockoutScores }),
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
    // Ser order alternates groups (A, B, A, B...) even for stored data
    // created before interleaving, and after an edit changes a set's group.
    const all = [...map.values()];
    const groupA = all.filter((s) => s.group === 'A');
    const groupB = all.filter((s) => s.group === 'B');
    const interleaved: SetInfo[] = [];
    for (let i = 0; i < Math.max(groupA.length, groupB.length); i++) {
      if (groupA[i]) interleaved.push(groupA[i]);
      if (groupB[i]) interleaved.push(groupB[i]);
    }
    return interleaved;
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
      if (w) { w.setWin++; }
    }
    for (const f of fixtures.filter((x) => x.group === g)) {
      if (f.winner !== f.a && f.winner !== f.b) continue;
      const loser = f.winner === f.a ? f.b : f.a;
      const rw = byId.get(f.winner); const rl = byId.get(loser);
      if (!rw || !rl) continue;
      rw.matchWin++; rw.points += 2; rw.matchPlayed++; rl.matchPlayed++;
      const sc = parseScore(f.score);
      if (sc) {
        // score = Team 1 point - Team 2 point (left/right of dash).
        // Team 2 winner 15-21 means Team 1 scored 15, Team 2 scored 21.
        const ra = byId.get(f.a); const rb = byId.get(f.b);
        if (ra) { ra.pf += sc[0]; ra.pa += sc[1]; ra.scored++; }
        if (rb) { rb.pf += sc[1]; rb.pa += sc[0]; rb.scored++; }
      }
    }
    return rows
      // Average Points = total points scored / total matches played.
      .map((r) => ({ ...r, avgPoints: r.matchPlayed ? r.pf / r.matchPlayed : 0 }))
      .sort((x, y) => y.points - x.points || y.matchWin - x.matchWin || y.avgPoints - x.avgPoints || x.team.id - y.team.id);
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

  // ---- knockout (IPL-style playoff) ----
  // Qualifier 1: Group A Champion vs Group B Champion (winner -> Final)
  // Eliminator:  Group A Runner-up vs Group B Runner-up (loser out)
  // Qualifier 2: Loser Qualifier 1 vs Winner Eliminator (winner -> Final)
  // Final:       Winner Qualifier 1 vs Winner Qualifier 2
  const aChampion = doneA ? standingsA[0]?.team.id ?? null : null;
  const aRunner = doneA ? standingsA[1]?.team.id ?? null : null;
  const bChampion = doneB ? standingsB[0]?.team.id ?? null : null;
  const bRunner = doneB ? standingsB[1]?.team.id ?? null : null;
  const validWinner = (k: string, a: number | null, b: number | null) => {
    const w = knockout[k];
    return w != null && (w === a || w === b) ? w : null;
  };
  const qualifier1 = { a: aChampion, b: bChampion };
  const eliminator = { a: aRunner, b: bRunner };
  const qualifier1Winner = validWinner('qualifier1', qualifier1.a, qualifier1.b);
  const qualifier1Loser = qualifier1Winner == null ? null
    : qualifier1Winner === qualifier1.a ? qualifier1.b : qualifier1.a;
  const eliminatorWinner = validWinner('eliminator', eliminator.a, eliminator.b);
  const qualifier2 = { a: qualifier1Loser, b: eliminatorWinner };
  const qualifier2Winner = validWinner('qualifier2', qualifier2.a, qualifier2.b);
  const final = { a: qualifier1Winner, b: qualifier2Winner };
  const champion = validWinner('grandFinal', final.a, final.b);

  const setKnockoutWinner = (k: string, teamId: number) => {
    const next = { ...knockout };
    const scores = { ...knockoutScores };
    if (next[k] === teamId) { delete next[k]; delete scores[k]; }
    else { if (next[k] != null) delete scores[k]; next[k] = teamId; }
    apply({ knockout: next, knockoutScores: scores });
  };
  // Fixtures Ser rows for knockout stages (after group sets, Ser 7-10):
  // teams auto from standings/knockout winners; winner/result editable in
  // Fixtures edit mode with same validation; syncs with Knockout picks.
  const koStages = [
    { key: 'qualifier1', label: 'Qualifier 1', a: qualifier1.a, b: qualifier1.b, aPh: 'Group A Champion', bPh: 'Group B Champion' },
    { key: 'eliminator', label: 'Eliminator', a: eliminator.a, b: eliminator.b, aPh: 'Group A Runner-up', bPh: 'Group B Runner-up' },
    { key: 'qualifier2', label: 'Qualifier 2', a: qualifier2.a, b: qualifier2.b, aPh: 'Loser Qualifier 1', bPh: 'Winner Eliminator' },
    { key: 'grandFinal', label: 'Final', a: final.a, b: final.b, aPh: 'Winner Qualifier 1', bPh: 'Winner Qualifier 2' },
  ];
  const [koDraft, setKoDraft] = useState<{ key: string; winner: string; score: string } | null>(null);
  const [koError, setKoError] = useState('');
  const commitKo = (key: string, winner: string, score: string, a: number | null, b: number | null) => {
    if (a == null || b == null) return;
    const winnerId = winner ? Number(winner) : null;
    const err = validateScore(score, winnerId, a, b);
    if (err) { setKoError(err); return; }
    setKoError('');
    const next = { ...knockout }; const scores = { ...knockoutScores };
    if (winnerId) next[key] = winnerId; else delete next[key];
    if (score) scores[key] = score; else delete scores[key];
    apply({ knockout: next, knockoutScores: scores });
  };

  // ---- teams / group assignment ----
  const changeGroup = (teamId: number, g: Group) => {
    const nextTeams = teams.map((t) => t.id === teamId ? { ...t, group: g } : t);
    // Rebuild pair-sets for the new groups, keeping results of pairs that
    // still meet; knockout picks may no longer be valid, so clear them.
    apply({ teams: nextTeams, fixtures: buildFixtures(nextTeams, fixtures), knockout: {}, knockoutScores: {} });
  };

  // ---- fixture inline edit (gear edit mode: click a row) ----
  // Terminology: 3 matches make 1 set. Group/Teams are set-level (merged
  // cells); Winner/Result are per match. Draft holds the row being edited;
  // every valid change saves immediately (cloud sync via apply()).
  interface FixtureDraft { id: string; group: Group; a: number | null; b: number | null; winner: string; score: string; }
  const [draft, setDraft] = useState<FixtureDraft | null>(null);
  const [draftError, setDraftError] = useState('');
  const startEditFixture = (f: Fixture) => {
    setDraftError('');
    setDraft({ id: f.id, group: f.group, a: f.a, b: f.b, winner: f.winner ? String(f.winner) : '', score: f.score.replace('/', '-') });
  };

  // Result format: Team 1 point - Team 2 point (right side team is right
  // of dash). Winner-er point 21+ ar kompokkhe 2 point difference thakte
  // hobe; winner dropdown-er selection higher score side-er sathe milte
  // hobe. Invalid hole warning, save hobe na.
  const validateScore = (score: string, winnerId: number | null, a: number, b: number): string => {
    if (!score) return '';
    const sc = parseScore(score);
    if (!sc) return 'Result format hobe Team 1 point - Team 2 point (jemon 21-15 ba Team 2 winner hole 15-21).';
    const [pa, pb] = sc;
    if (winnerId != null && winnerId !== a && winnerId !== b) return 'Winner ei match-er 2 team-er ekjon hote hobe.';
    if (winnerId != null) {
      const winnerPoint = winnerId === a ? pa : pb;
      const loserPoint = winnerId === a ? pb : pa;
      if (winnerPoint <= loserPoint) {
        return `Winner ${teamName(winnerId)} hole tar point beshi hote hobe. Result hobe Team 1 - Team 2 format-e — ${teamName(b)} winner hole likho ${pb > pa ? score : `${Math.min(pa, pb)}-${Math.max(pa, pb)}`} type-er score.`;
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
      knockout: {}, knockoutScores: {},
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
  // Result: type 2 digits, "-" auto, then 2 digits (21-15).
  const formatPoints = (raw: string) => {
    const d = raw.replace(/\D/g, '').slice(0, 4);
    return d.length > 2 ? `${d.slice(0, 2)}-${d.slice(2)}` : d;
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

  // Premium muted palette: deep navy panel, metallic silver team bars
  // with the angled (skewed) edge of the original Road to the Final
  // bracket, emerald only for the winner, gold only for Final/champion
  // and the connector lines. No rainbow stage colours.
  const barClip = { clipPath: 'polygon(0 0, 100% 0, calc(100% - 16px) 100%, 0 100%)' } as React.CSSProperties;
  const bracketTeam = (matchKey: string, teamId: number | null, placeholder: string, tag: string) => {
    const picked = knockout[matchKey];
    const isWinner = teamId != null && picked === teamId;
    const isLoser = teamId != null && picked != null && picked !== teamId;
    return (
      <button type="button" disabled={teamId == null}
        onClick={() => teamId != null && setKnockoutWinner(matchKey, teamId)}
        style={{ ...barClip, background: isWinner
          ? 'linear-gradient(90deg,#064e3b 0%,#047857 55%,#059669 100%)'
          : teamId != null
            ? 'linear-gradient(90deg,#f1f5f9 0%,#dbe3ec 60%,#c3cedd 100%)'
            : 'rgba(148,163,184,0.14)' }}
        className={`w-full text-left pl-4 pr-7 py-3 font-black text-xs sm:text-sm tracking-wide transition-all ${
          isWinner ? 'text-white shadow-lg shadow-emerald-950/50'
            : teamId != null ? `text-slate-900 hover:brightness-105 cursor-pointer ${isLoser ? 'opacity-45 saturate-50' : ''}`
            : 'text-slate-400 cursor-not-allowed'}`}>
        <span className="flex items-center gap-2">
          <span className={`w-1 self-stretch rounded-full shrink-0 ${isWinner ? 'bg-amber-300' : teamId != null ? 'bg-emerald-700/70' : 'bg-slate-500/50'}`} />
          {isWinner && <Check className="w-4 h-4 shrink-0 text-amber-300" strokeWidth={3.5} />}
          <span className="truncate uppercase flex-1 min-w-0">{teamId != null ? teamName(teamId) : placeholder}</span>
          {teamId != null && (
            <span className={`shrink-0 px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wider ${isWinner ? 'bg-white/20 text-white' : 'bg-slate-900/10 text-slate-600'}`}>{tag}</span>
          )}
        </span>
      </button>
    );
  };
  const bracketMatch = (title: string, matchKey: string, a: number | null, b: number | null,
    aPh: string, bPh: string, aTag: string, bTag: string, note: string) => (
    <div className="space-y-2">
      <div className="flex items-end justify-between gap-2 px-0.5">
        <span className="flex items-center gap-2">
          <span className={`w-5 h-[3px] rounded-full ${matchKey === 'grandFinal' ? 'bg-amber-400' : 'bg-emerald-400/80'}`} />
          <span className={`text-[11px] sm:text-xs font-black uppercase tracking-[0.22em] ${matchKey === 'grandFinal' ? 'text-amber-300' : 'text-slate-100'}`}>{title}</span>
        </span>
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 text-right">{note}</span>
      </div>
      {bracketTeam(matchKey, a, aPh, aTag)}
      <div className="text-center text-[10px] font-black uppercase tracking-[0.3em] text-slate-500">vs</div>
      {bracketTeam(matchKey, b, bPh, bTag)}
    </div>
  );
  // Connector line label sitting above its line (desktop bracket).
  const lineLabel = (text: string, left: string, top: string) => (
    <span className="hidden lg:block absolute z-10 -translate-x-1/2 -translate-y-full px-2 py-0.5 rounded-full bg-[#0c1d38] border border-amber-300/30 text-[9px] font-black uppercase tracking-[0.18em] text-amber-200 whitespace-nowrap pointer-events-none"
      style={{ left, top }}>{text}</span>
  );
  const flowLabel = (text: string) => (
    <div className="lg:hidden flex flex-col items-center gap-1 py-1 select-none">
      <span className="w-px h-4 bg-amber-300/60" />
      <span className="px-2 py-0.5 rounded-full border border-amber-300/30 text-[9px] font-black uppercase tracking-[0.18em] text-amber-200">{text}</span>
      <span className="text-amber-300 text-xs leading-none">▼</span>
    </div>
  );

  const pointsTable = (g: Group, rows: ReturnType<typeof standingsOf>, done: boolean) => (
    <div className="space-y-2">
      <h3 className="text-sm font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
        Group {g}{done ? ' — sesh, Champion Qualifier 1-e, Runner-up Eliminator-e' : ''}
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

  // Fixtures: merged-row layout (Ser No | Group | Teams | Winner | Result;
  // Ser No/Group/Teams merged across the match rows), styled soft — rounded
  // set blocks, gentle tint, no hard table grid. Ser order alternates
  // Group A / Group B sets. No "Match 1/2/3" labels. 3 matches make 1 set
  // = 1 Ser No; set winner = 2 match wins. Once a set is decided it
  // squeezes to a single row: Winner = set winner, Result = 2-1 / 2-0.
  // Edit mode (gear): click a row -> inline dropdowns: Group list,
  // Teams list (only that group's teams), Winner list (the 2 teams),
  // Result input (2 digits, "-" auto, 2 digits), validation warning.
  // Clicking a squeezed decided row in edit mode expands its match rows.
  const fixturesCards = () => {
    const cols = 'grid-cols-[34px_46px_minmax(76px,1.2fr)_minmax(70px,1fr)_60px] sm:grid-cols-[64px_88px_1.3fr_1fr_96px]';
    return (
    <div className="space-y-3">
      {/* Column labels */}
      <div className={`grid ${cols} gap-1.5 sm:gap-2 px-3 sm:px-4 text-[9px] sm:text-[10px] font-black uppercase tracking-[0.14em] text-slate-400 dark:text-slate-500`}>
        <span>Ser No</span><span>Group</span><span>Teams</span><span>Winner</span><span className="text-right">Result</span>
      </div>
      {sets.map((st, si) => {
        const editingSet = editTabs.fixtures && draft != null && st.matches.some((m) => m.id === draft.id);
        const squeezed = st.decided && !editingSet;
        const rowSpan = squeezed ? 1 : 3;
        return (
          <article key={st.key}
            className="rounded-[1.6rem] bg-gradient-to-br from-white to-emerald-50/60 dark:from-slate-900 dark:to-emerald-950/40 shadow-[0_12px_32px_-16px_rgba(6,78,59,0.45)] px-2 py-2 sm:px-3">
            <div className={`grid ${cols} gap-1.5 sm:gap-2 items-stretch`}>
              {/* Ser No — merged across match rows, 1 row when squeezed */}
              <div style={{ gridRow: `span ${rowSpan}` }} className="flex flex-col items-center justify-center gap-1 rounded-3xl bg-emerald-600/10 dark:bg-emerald-500/10 py-2">
                <span className="text-lg sm:text-2xl font-black text-emerald-700 dark:text-emerald-300 leading-none">{si + 1}</span>
              </div>
              {/* Group — merged across match rows, 1 row when squeezed */}
              <div style={{ gridRow: `span ${rowSpan}` }} className="flex items-center justify-center rounded-3xl bg-slate-500/[0.06] dark:bg-white/[0.04] px-1 py-2 text-center">
                {editingSet && draft ? (
                  <select value={draft.group} aria-label="Group" onClick={(e) => e.stopPropagation()}
                    onChange={(e) => onDraftGroup(e.target.value as Group)}
                    className="w-full px-1 py-1.5 rounded-full bg-white dark:bg-slate-800 text-[11px] sm:text-xs font-black text-emerald-800 dark:text-emerald-200 cursor-pointer shadow-sm">
                    <option value="A">Group A</option>
                    <option value="B">Group B</option>
                  </select>
                ) : (
                  <span className="px-2 py-1 rounded-full bg-emerald-600 text-white text-[10px] sm:text-[11px] font-black uppercase tracking-wide whitespace-nowrap">
                    Group {st.group}
                  </span>
                )}
              </div>
              {/* Teams — merged across match rows, 1 row when squeezed */}
              <div style={{ gridRow: `span ${rowSpan}` }} className="flex flex-col items-center justify-center gap-1 rounded-3xl bg-slate-500/[0.06] dark:bg-white/[0.04] px-1.5 py-2 text-center min-w-0">
                {editingSet && draft ? (
                  <div className="w-full space-y-1" onClick={(e) => e.stopPropagation()}>
                    {(['a', 'b'] as const).map((side) => (
                      <span key={side} className="block">
                        {side === 'b' && <span className="block text-[9px] font-black uppercase tracking-widest text-slate-400">Vs</span>}
                        <select value={draft[side] ?? ''} aria-label={side === 'a' ? 'Team 1' : 'Team 2'}
                          onChange={(e) => onDraftTeam(side, e.target.value ? Number(e.target.value) : null)}
                          className="w-full px-1 py-1.5 rounded-full bg-white dark:bg-slate-800 text-[11px] sm:text-xs font-black text-slate-800 dark:text-slate-100 cursor-pointer shadow-sm">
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
                    <span className={`text-xs sm:text-base font-black leading-tight break-words ${st.winner === st.a ? 'text-emerald-600 dark:text-emerald-300' : 'text-slate-800 dark:text-slate-100'}`}>{teamName(st.a)}</span>
                    <span className="text-[9px] font-black uppercase tracking-[0.2em] text-slate-400">Vs</span>
                    <span className={`text-xs sm:text-base font-black leading-tight break-words ${st.winner === st.b ? 'text-emerald-600 dark:text-emerald-300' : 'text-slate-800 dark:text-slate-100'}`}>{teamName(st.b)}</span>
                    {!squeezed && (
                      <span className="mt-1 px-2 py-0.5 rounded-full bg-slate-900/85 dark:bg-white/90 text-white dark:text-slate-900 text-[10px] sm:text-[11px] font-black tabular-nums">{st.winsA}–{st.winsB}</span>
                    )}
                  </>
                )}
              </div>
              {squeezed ? (
                <>
                  {/* Decided set squeezed to 1 row: set winner + final result */}
                  <div onClick={() => { if (editTabs.fixtures && st.matches[0]) startEditFixture(st.matches[0]); }}
                    className={`flex items-center min-h-[52px] px-2 py-1.5 rounded-l-3xl bg-emerald-500/10 dark:bg-emerald-500/10 min-w-0 ${editTabs.fixtures ? 'cursor-pointer' : ''}`}>
                    <span className="inline-flex items-center gap-1 max-w-full px-2 py-1 rounded-full bg-emerald-600 text-white text-[11px] sm:text-sm font-black shadow-sm shadow-emerald-600/30">
                      <Crown className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{teamName(st.winner)}</span>
                    </span>
                  </div>
                  <div onClick={() => { if (editTabs.fixtures && st.matches[0]) startEditFixture(st.matches[0]); }}
                    className={`flex items-center min-h-[52px] px-2 py-1.5 rounded-r-3xl justify-end bg-emerald-500/10 dark:bg-emerald-500/10 ${editTabs.fixtures ? 'cursor-pointer' : ''}`}>
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-sm sm:text-base font-black tabular-nums whitespace-nowrap">
                      {st.winsA}-{st.winsB}
                      {editTabs.fixtures && <Pencil className="w-3 h-3 shrink-0 opacity-60" />}
                    </span>
                  </div>
                </>
              ) : st.matches.map((f) => {
                const notNeeded = !f.winner && st.decided && Math.min(st.winsA, st.winsB) === 0;
                const editingRow = editTabs.fixtures && draft?.id === f.id;
                const rowCls = `flex items-center min-h-[44px] px-2 py-1.5 ${notNeeded && !editingRow ? 'opacity-45' : ''}`;
                return (
                  <Fragment key={f.id}>
                    <div onClick={() => { if (editTabs.fixtures && draft?.id !== f.id) startEditFixture(f); }}
                      className={`${rowCls} rounded-l-3xl min-w-0 ${editingRow ? 'bg-emerald-500/15' : 'bg-slate-500/[0.05] dark:bg-white/[0.03]'} ${editTabs.fixtures ? 'cursor-pointer' : ''}`}>
                      {editingRow && draft ? (
                        <select value={draft.winner} aria-label="Winner" onClick={(e) => e.stopPropagation()}
                          onChange={(e) => onDraftWinner(e.target.value)}
                          className="w-full px-1.5 py-1.5 rounded-full bg-white dark:bg-slate-800 text-[11px] sm:text-sm font-black text-emerald-800 dark:text-emerald-200 cursor-pointer shadow-sm">
                          <option value="">— Winner —</option>
                          <option value={f.a}>{teamName(f.a)}</option>
                          <option value={f.b}>{teamName(f.b)}</option>
                        </select>
                      ) : (
                        <span className="min-w-0">
                          {f.winner ? (
                            <span className="inline-flex items-center gap-1 max-w-full px-2 py-1 rounded-full bg-emerald-600/10 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[11px] sm:text-sm font-black">
                              <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={3.5} />
                              <span className="truncate">{teamName(f.winner)}</span>
                            </span>
                          ) : notNeeded ? (
                            <span className="text-[10px] sm:text-xs font-bold text-slate-400">Not needed</span>
                          ) : (
                            <span className="text-xs font-bold text-slate-400">—</span>
                          )}
                          {f.time && <span className="block text-[9px] font-semibold text-slate-400 leading-tight mt-0.5">{f.time}</span>}
                        </span>
                      )}
                    </div>
                    <div onClick={() => { if (editTabs.fixtures && draft?.id !== f.id) startEditFixture(f); }}
                      className={`${rowCls} rounded-r-3xl justify-end ${editingRow ? 'bg-emerald-500/15' : 'bg-slate-500/[0.05] dark:bg-white/[0.03]'} ${editTabs.fixtures ? 'cursor-pointer' : ''}`}>
                      {editingRow && draft ? (
                        <input value={draft.score} aria-label="Result" inputMode="numeric" placeholder="21-15"
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => onDraftScore(e.target.value)}
                          onBlur={() => commitScore(draft.score)}
                          className="w-[52px] sm:w-[72px] px-1.5 py-1.5 rounded-full bg-white dark:bg-slate-800 text-[11px] sm:text-sm font-black text-center text-emerald-800 dark:text-emerald-200 shadow-sm" />
                      ) : (
                        <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] sm:text-sm font-black tabular-nums whitespace-nowrap ${f.score ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900' : 'text-slate-400'}`}>
                          {f.score ? f.score.replace('/', '-') : '—'}
                          {editTabs.fixtures && <Pencil className="w-3 h-3 shrink-0 opacity-60" />}
                        </span>
                      )}
                    </div>
                    {editingRow && draftError && (
                      <p role="alert" style={{ gridColumn: '4 / -1' }} className="px-3 py-2 rounded-2xl bg-red-50 dark:bg-red-900/25 text-[11px] sm:text-xs font-bold text-red-700 dark:text-red-300">
                        ⚠ {draftError} Save hoy ni.
                      </p>
                    )}
                  </Fragment>
                );
              })}
            </div>
          </article>
        );
      })}
      {koStages.map((st, ki) => {
        const winner = validWinner(st.key, st.a, st.b);
        const score = (knockoutScores[st.key] || '').replace('/', '-');
        const editing = editTabs.fixtures && koDraft?.key === st.key && st.a != null && st.b != null;
        return (
          <article key={st.key} className="rounded-[1.6rem] bg-gradient-to-br from-amber-50 to-white dark:from-amber-950/40 dark:to-slate-900 shadow-[0_12px_32px_-16px_rgba(146,64,14,0.45)] px-2 py-2 sm:px-3">
            <div className={`grid ${cols} gap-1.5 sm:gap-2 items-stretch`}>
              <div className="flex flex-col items-center justify-center rounded-3xl bg-amber-500/15 py-2">
                <span className="text-lg sm:text-2xl font-black text-amber-700 dark:text-amber-300 leading-none">{sets.length + ki + 1}</span>
              </div>
              <div className="flex items-center justify-center rounded-3xl bg-slate-500/[0.06] dark:bg-white/[0.04] px-1 py-2 text-center">
                <span className="px-2 py-1 rounded-full bg-amber-500 text-white text-[9px] sm:text-[11px] font-black uppercase tracking-wide">{st.label}</span>
              </div>
              <div className="flex flex-col items-center justify-center gap-1 rounded-3xl bg-slate-500/[0.06] dark:bg-white/[0.04] px-1.5 py-2 text-center min-w-0">
                <span className={`text-xs sm:text-base font-black leading-tight break-words ${winner != null && winner === st.a ? 'text-emerald-600 dark:text-emerald-300' : 'text-slate-800 dark:text-slate-100'}`}>{st.a != null ? teamName(st.a) : st.aPh}</span>
                <span className="text-[9px] font-black uppercase tracking-[0.2em] text-slate-400">Vs</span>
                <span className={`text-xs sm:text-base font-black leading-tight break-words ${winner != null && winner === st.b ? 'text-emerald-600 dark:text-emerald-300' : 'text-slate-800 dark:text-slate-100'}`}>{st.b != null ? teamName(st.b) : st.bPh}</span>
              </div>
              <div onClick={() => { if (editTabs.fixtures && st.a != null && st.b != null && !editing) { setKoError(''); setKoDraft({ key: st.key, winner: winner ? String(winner) : '', score }); } }}
                className={`flex items-center min-h-[52px] px-2 py-1.5 rounded-l-3xl min-w-0 ${editing ? 'bg-emerald-500/15' : 'bg-slate-500/[0.05] dark:bg-white/[0.03]'} ${editTabs.fixtures && st.a != null ? 'cursor-pointer' : ''}`}>
                {editing && koDraft ? (
                  <select value={koDraft.winner} aria-label="Winner" onClick={(e) => e.stopPropagation()}
                    onChange={(e) => { const d = { ...koDraft, winner: e.target.value }; setKoDraft(d); commitKo(st.key, d.winner, d.score, st.a, st.b); }}
                    className="w-full px-1.5 py-1.5 rounded-full bg-white dark:bg-slate-800 text-[11px] sm:text-sm font-black text-emerald-800 dark:text-emerald-200 cursor-pointer shadow-sm">
                    <option value="">— Winner —</option>
                    <option value={st.a ?? ''}>{teamName(st.a)}</option>
                    <option value={st.b ?? ''}>{teamName(st.b)}</option>
                  </select>
                ) : winner != null ? (
                  <span className="inline-flex items-center gap-1 max-w-full px-2 py-1 rounded-full bg-emerald-600 text-white text-[11px] sm:text-sm font-black shadow-sm">
                    {st.key === 'grandFinal' ? <Crown className="w-3.5 h-3.5 shrink-0" /> : <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={3.5} />}
                    <span className="truncate">{teamName(winner)}</span>
                  </span>
                ) : <span className="text-xs font-bold text-slate-400">—</span>}
              </div>
              <div onClick={() => { if (editTabs.fixtures && st.a != null && st.b != null && !editing) { setKoError(''); setKoDraft({ key: st.key, winner: winner ? String(winner) : '', score }); } }}
                className={`flex items-center min-h-[52px] px-2 py-1.5 rounded-r-3xl justify-end ${editing ? 'bg-emerald-500/15' : 'bg-slate-500/[0.05] dark:bg-white/[0.03]'} ${editTabs.fixtures && st.a != null ? 'cursor-pointer' : ''}`}>
                {editing && koDraft ? (
                  <input value={koDraft.score} aria-label="Result" inputMode="numeric" placeholder="21-15"
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => { const sc = formatPoints(e.target.value); const d = { ...koDraft, score: sc }; setKoDraft(d); if (sc.length === 5 || sc === '') commitKo(st.key, d.winner, sc, st.a, st.b); else setKoError(''); }}
                    onBlur={() => commitKo(st.key, koDraft.winner, koDraft.score, st.a, st.b)}
                    className="w-[52px] sm:w-[72px] px-1.5 py-1.5 rounded-full bg-white dark:bg-slate-800 text-[11px] sm:text-sm font-black text-center text-emerald-800 dark:text-emerald-200 shadow-sm" />
                ) : (
                  <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] sm:text-sm font-black tabular-nums whitespace-nowrap ${score ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900' : 'text-slate-400'}`}>
                    {score || '—'}{editTabs.fixtures && st.a != null && <Pencil className="w-3 h-3 shrink-0 opacity-60" />}
                  </span>
                )}
              </div>
              {editing && koError && (
                <p role="alert" style={{ gridColumn: '4 / -1' }} className="px-3 py-2 rounded-2xl bg-red-50 dark:bg-red-900/25 text-[11px] sm:text-xs font-bold text-red-700 dark:text-red-300">⚠ {koError} Save hoy ni.</p>
              )}
            </div>
          </article>
        );
      })}
    </div>
    );
  };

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
          onClick={() => { if (window.confirm('Sob winner/score muche tournament reset korba?')) apply({ fixtures: buildFixtures(teams), knockout: {}, knockoutScores: {} }); }}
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
            Group A ar Group B — proti group-e 3 team. Group-er vitore proti pair 3 match-er set khelbe, 2 match win hole set winner (2-0 hole 3rd match lagbe na). Proti group-er Champion Qualifier 1-e ar Runner-up Eliminator-e jabe.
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
            Ser order-e Group A ar Group B-er set ekta kore gap diye asbe. 3 match mile 1 set, 1 set = 1 Ser No. 2 match win holei set winner — final result ele oi set squeeze hoye 1 row-te Result 2-1 ba 2-0 dekhabe.
            {edit && ' Row-te click korlei oi row-te Group / Teams / Winner list theke select kore change kora jabe. Result = Team 1 point - Team 2 point (Team 2 winner hole 15-21); winner-er point 21+ ar kompokkhe 2 difference na hole save hobe na.'}
          </p>
        </div>
      )}

      {tab === 'points' && (
        <div className="space-y-4">
          {gearBar('points')}
          {pointsTable('A', standingsA, doneA)}
          {pointsTable('B', standingsB, doneB)}
          {edit && (<p className="text-[11px] font-semibold text-slate-400">
            1 match win = 2 points. Average Points = total points scored ÷ total matches played. Group Champion Qualifier 1-e, Runner-up Eliminator-e jabe.
          </p>)}
        </div>
      )}

      {tab === 'knockout' && (
        <div className="rounded-2xl overflow-hidden shadow-lg border border-slate-800" style={{ background: 'linear-gradient(135deg,#081426 0%,#0c1f3d 55%,#0a2a24 135%)' }}>
          <div className="px-4 sm:px-6 pt-5 pb-2 flex items-center gap-3">
            <Trophy className="w-7 h-7 text-amber-400" />
            <h2 className="text-lg sm:text-2xl font-black uppercase tracking-wide text-white">Road to the Final</h2>
          </div>
          {(!doneA || !doneB) && (
            <p className="px-4 sm:px-6 text-xs font-bold text-slate-300/80">
              Group-er sob set sesh hole Qualifier 1 ar Eliminator-er team auto bosbe. (Group A: {doneA ? 'sesh' : 'baki'}, Group B: {doneB ? 'sesh' : 'baki'} — {setsDecided}/{sets.length} set sesh)
            </p>
          )}
          <div className="relative p-4 sm:p-6 lg:py-10">
            {/* Connector lines (desktop): dag tene flow dekhano, label line-er opore */}
            <svg className="hidden lg:block absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 1000 520" preserveAspectRatio="none" aria-hidden="true">
              <defs>
                <marker id="koArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M0 0L10 5L0 10z" fill="#fbbf24" />
                </marker>
              </defs>
              <g fill="none" stroke="#fbbf24" strokeOpacity="0.75" strokeWidth="2" vectorEffect="non-scaling-stroke">
                {/* Qualifier 1 Winner -> Final (top bar) */}
                <path d="M282 78 H678 V218 H718" markerEnd="url(#koArrow)" />
                {/* Loser Qualifier 1 -> Qualifier 2 */}
                <path d="M282 138 H322 V238 H358" markerEnd="url(#koArrow)" />
                {/* Winner Eliminator -> Qualifier 2 */}
                <path d="M282 402 H322 V292 H358" markerEnd="url(#koArrow)" />
                {/* Winner Qualifier 2 -> Final (bottom bar) */}
                <path d="M642 262 H680 V312 H718" markerEnd="url(#koArrow)" />
              </g>
            </svg>
            {lineLabel('Qualifier 1 Winner', '48%', '72px')}
            {lineLabel('Loser Qualifier 1', '32.2%', '232px')}
            {lineLabel('Winner Eliminator', '32.2%', '286px')}
            {lineLabel('Winner Qualifier 2', '66%', '256px')}
            <div className="relative grid grid-cols-1 lg:grid-cols-3 gap-4 lg:gap-x-24 items-center">
              <div className="space-y-10 lg:space-y-16">
                {bracketMatch('Qualifier 1', 'qualifier1', qualifier1.a, qualifier1.b,
                  'Group A Champion', 'Group B Champion', 'A Champion', 'B Champion', 'Winner → Final')}
                {bracketMatch('Eliminator', 'eliminator', eliminator.a, eliminator.b,
                  'Group A Runner-up', 'Group B Runner-up', 'A Runner-up', 'B Runner-up', 'Loser out')}
              </div>
              <div>
                {flowLabel('Loser Qualifier 1 + Winner Eliminator')}
                {bracketMatch('Qualifier 2', 'qualifier2', qualifier2.a, qualifier2.b,
                  'Loser Qualifier 1', 'Winner Eliminator', 'Loser Qualifier 1', 'Winner Eliminator', 'Winner → Final')}
              </div>
              <div>
                {flowLabel('Qualifier 1 Winner + Winner Qualifier 2')}
                {bracketMatch('Final', 'grandFinal', final.a, final.b,
                  'Winner Qualifier 1', 'Winner Qualifier 2', 'Winner Qualifier 1', 'Winner Qualifier 2', 'Champion')}
                {champion != null && (
                  <div className="mt-5 flex items-center justify-center gap-2 px-3 py-3 text-slate-900 font-black text-sm sm:text-base shadow-lg"
                    style={{ ...barClip, background: 'linear-gradient(90deg,#f59e0b,#fbbf24 55%,#fde68a)' }}>
                    <Crown className="w-5 h-5 shrink-0" /> Champion: {teamName(champion)}
                  </div>
                )}
              </div>
            </div>
          </div>
          <p className="px-4 sm:px-6 pb-5 text-[11px] font-semibold text-slate-300/70">
            Qualifier 1: Group A Champion vs Group B Champion — winner Final-e, loser Qualifier 2-te. Eliminator: A Runner-up vs B Runner-up — winner Qualifier 2-te, loser out. Qualifier 2-r winner Final-e Winner Qualifier 1-er sathe khelbe. Winner select korte team-e click koro.
          </p>
        </div>
      )}
    </div>
  );
};
