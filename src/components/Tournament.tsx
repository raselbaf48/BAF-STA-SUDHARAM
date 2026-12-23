import React, { Fragment, useEffect, useMemo, useState } from 'react';
import { Trophy, Crown, RotateCcw, Check, Settings, ChevronDown, X, Plus } from 'lucide-react';
import { doc, getDoc, setDoc } from 'firebase/firestore/lite';
import { dbLite, ensureCloudAuth, isFirebaseConfigured } from '../firebase';

// Tournament > Badminton — BAF STATION SUDHARAM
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
interface Team { id: number; name: string; players: string; members: string[]; maxStrength: number; group: Group; }
interface Fixture {
  id: string; no: number; time: string; date?: string; a: number; b: number;
  winner: number | null; score: string;
  group: Group; setKey: string; matchInSet: number; // 1..3
}
interface LiveEvent { kind: 'point' | 'alter'; team: number; player: string; a: number; b: number; at: string; altered?: boolean; }
interface LiveMatch { a: number; b: number; serving: 'a' | 'b'; swappedA: boolean; swappedB: boolean; history: LiveEvent[]; finished: boolean; started?: boolean; firstServe?: 'a' | 'b'; }
interface State { teams: Team[]; fixtures: Fixture[]; knockout: Record<string, number>; knockoutScores: Record<string, string>; customPlayers: string[]; liveMatches: Record<string, LiveMatch>; customLive: { a: string[]; b: string[] }; updatedAt: string; }

const DEFAULT_TEAMS: Team[] = [
  { id: 1, name: 'Team 1', players: 'Flt Lt Ahsan / Snk Hedayet', members: ['Flt Lt Ahsan','Snk Hedayet'], maxStrength: 2, group: 'A' },
  { id: 2, name: 'Team 2', players: 'LAC Rasel / Cpl Masum', members: ['LAC Rasel','Cpl Masum'], maxStrength: 2, group: 'A' },
  { id: 3, name: 'Team 3', players: 'LAC Tonmoy / Snk Joyonto', members: ['LAC Tonmoy','Snk Joyonto'], maxStrength: 2, group: 'A' },
  { id: 4, name: 'Team 4', players: 'AC Masum / LAC Nur Nabi', members: ['AC Masum','LAC Nur Nabi'], maxStrength: 2, group: 'B' },
  { id: 5, name: 'Team 5', players: 'Snk Jihad / Civ Nobir', members: ['Snk Jihad','Civ Nobir'], maxStrength: 2, group: 'B' },
  { id: 6, name: 'Team 6', players: 'Civ Rahmutullah / Sgt Razib', members: ['Civ Rahmutullah','Sgt Razib'], maxStrength: 2, group: 'B' },
];

const setKeyOf = (a: number, b: number) => [Math.min(a, b), Math.max(a, b)].join('-');

/**
 * All pair-sets inside each group, 3 matches per set. Match order alternates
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
        no, time: old?.time || '', date: old?.date || '', a, b,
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
    const members = Array.isArray(t.members) && t.members.length ? t.members.map(String)
      : (typeof t.players === 'string' && t.players ? t.players.split('/').map((x: string) => x.trim()).filter(Boolean) : d.members);
    return {
      id: d.id,
      name: typeof t.name === 'string' && t.name.trim() ? t.name : d.name,
      players: members.join(' / '),
      members,
      maxStrength: Math.max(members.length, Number(t.maxStrength) || d.maxStrength),
      group: t.group === 'A' || t.group === 'B' ? t.group : d.group,
    };
  });
  const isGroupFormat = p.format === FORMAT && Array.isArray(p.fixtures)
    && p.fixtures.every((f: any) => f && (f.group === 'A' || f.group === 'B') && f.setKey && f.matchInSet);
  if (isGroupFormat) {
    return { teams, fixtures: p.fixtures, knockout: p.knockout || {}, knockoutScores: p.knockoutScores || {}, customPlayers: Array.isArray(p.customPlayers) ? p.customPlayers.map(String) : [], liveMatches: (p.liveMatches && typeof p.liveMatches === 'object') ? p.liveMatches : {}, customLive: (p.customLive && Array.isArray(p.customLive.a) && Array.isArray(p.customLive.b)) ? p.customLive : { a: ['', ''], b: ['', ''] }, updatedAt: String(p.updatedAt || '') };
  }
  // Old single-league / winners-only data: keep team names, reset fixtures.
  return { teams, fixtures: buildFixtures(teams), knockout: {}, knockoutScores: {}, customPlayers: Array.isArray(p.customPlayers) ? p.customPlayers.map(String) : [], liveMatches: (p.liveMatches && typeof p.liveMatches === 'object') ? p.liveMatches : {}, customLive: (p.customLive && Array.isArray(p.customLive.a) && Array.isArray(p.customLive.b)) ? p.customLive : { a: ['', ''], b: ['', ''] }, updatedAt: String(p.updatedAt || '') };
}

function loadState(): State {
  const base: State = { teams: DEFAULT_TEAMS, fixtures: buildFixtures(DEFAULT_TEAMS), knockout: {}, knockoutScores: {}, customPlayers: [], liveMatches: {}, customLive: { a: ['', ''], b: ['', ''] }, updatedAt: '' };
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

type Tab = 'overview' | 'teams' | 'group' | 'fixtures' | 'live' | 'points' | 'knockout';
const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'teams', label: 'Teams' },
  { id: 'group', label: 'Group' },
  { id: 'fixtures', label: 'Fixtures' },
  { id: 'live', label: '🔴 Live Match' },
  { id: 'points', label: 'Points Table' },
  { id: 'knockout', label: 'Knockout' },
];

export const Tournament: React.FC<{ airmen?: { rank: string; name: string; fullName?: string; active?: boolean; serNo?: number; seniority?: number }[] }> = ({ airmen = [] }) => {
  const [tab, setTab] = useState<Tab>('overview');
  const [editTabs, setEditTabs] = useState<Record<Tab, boolean>>({ overview: false, teams: false, group: false, fixtures: false, live: false, points: false, knockout: false });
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
          tournament: JSON.stringify({ format: FORMAT, teams: next.teams, fixtures: next.fixtures, knockout: next.knockout, knockoutScores: next.knockoutScores, customPlayers: next.customPlayers, liveMatches: next.liveMatches, customLive: next.customLive }),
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
    // Match order alternates groups (A, B, A, B...) even for stored data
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
  // Fixtures Match rows for knockout stages (after group sets, Match 7-10):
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


  // ---- team members / max strength ----
  const [memberEditTeam, setMemberEditTeam] = useState<number | null>(null);
  const [customInput, setCustomInput] = useState('');
  const nominalList = useMemo(() => [...airmen].filter((a) => a.active !== false)
    .sort((x, y) => (x.seniority ?? x.serNo ?? 999) - (y.seniority ?? y.serNo ?? 999))
    .map((a) => `${a.rank} ${a.name}`.trim()), [airmen]);
  const teamOfMember = (label: string) => teams.find((t) => t.members.some((m) => m.toLowerCase() === label.toLowerCase())) || null;
  const updateTeam = (teamId: number, patch: Partial<Team>) =>
    apply({ teams: teams.map((t) => t.id === teamId ? { ...t, ...patch, players: (patch.members ?? t.members).join(' / ') } : t) });
  const addMember = (team: Team, label: string) => {
    const v = label.trim(); if (!v || teamOfMember(v) || team.members.length >= team.maxStrength) return;
    updateTeam(team.id, { members: [...team.members, v] });
  };
  const removeMember = (team: Team, label: string) =>
    updateTeam(team.id, { members: team.members.filter((m) => m !== label) });

  // ---- fixture inline edit (gear edit mode: click a row) ----
  // Terminology: 3 matches make 1 set. Group/Teams are set-level (merged
  // cells); Winner/Result are per match. Draft holds the row being edited;
  // every valid change saves immediately (cloud sync via apply()).
  // Professional manage: team/group change ekbar-i per set (set-level
  // "Manage Teams" panel); proti match row-te shudhu Winner + Result.
  interface FixtureDraft { id: string; winner: string; score: string; origWinner: string; origScore: string; }
  const [draft, setDraft] = useState<FixtureDraft | null>(null);
  const [draftError, setDraftError] = useState('');
  const startEditFixture = (f: Fixture) => {
    setDraftError('');
    setDraft({ id: f.id, winner: f.winner ? String(f.winner) : '', score: f.score.replace('/', '-'), origWinner: f.winner ? String(f.winner) : '', origScore: f.score.replace('/', '-') });
  };
  interface SetDraft { key: string; group: Group; a: number | null; b: number | null; }
  const [manageDraft, setManageDraft] = useState<SetDraft | null>(null);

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

  const onSetGroup = (g: Group) => {
    if (!manageDraft) return;
    const inGroup = (id: number | null) => id != null && teamById(id)?.group === g;
    setManageDraft({ ...manageDraft, group: g, a: inGroup(manageDraft.a) ? manageDraft.a : null, b: inGroup(manageDraft.b) ? manageDraft.b : null });
  };
  const onSetTeam = (side: 'a' | 'b', id: number | null, firstFixtureId: string) => {
    if (!manageDraft) return;
    const next = { ...manageDraft, [side]: id };
    if (next.a != null && next.b != null && next.a !== next.b) {
      commitSetPairing(firstFixtureId, next.group, next.a, next.b);
    }
    setManageDraft(next);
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
    <span className="block absolute z-10 -translate-x-1/2 -translate-y-full px-2 py-0.5 rounded-full bg-[#0c1d38] border border-amber-300/30 text-[9px] font-black uppercase tracking-[0.18em] text-amber-200 whitespace-nowrap pointer-events-none"
      style={{ left, top }}>{text}</span>
  );
  const flowLabel = (text: string) => (
    <div className="hidden flex-col items-center gap-1 py-1 select-none">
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

  // ---- fixture date/time (per set; stored on all 3 match rows) ----
  const setDateOf = (st: SetInfo) => st.matches.find((m) => m.date)?.date || '';
  const setTimeOf = (st: SetInfo) => st.matches.find((m) => m.time)?.time || '';
  const setSetDateTime = (st: SetInfo, patch: { date?: string; time?: string }) => {
    const ids = new Set(st.matches.map((m) => m.id));
    apply({ fixtures: fixtures.map((f) => ids.has(f.id) ? { ...f, ...patch } : f) });
  };
  const fmtDate = (iso: string) => {
    if (!iso) return '';
    const d = new Date(`${iso}T00:00:00`);
    return isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  };
  const fmtTime = (t: string) => {
    if (!t) return '';
    const [h, m] = t.split(':').map(Number);
    if (isNaN(h)) return t;
    const ap = h >= 12 ? 'PM' : 'AM';
    return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${ap}`;
  };
  const todayIso = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
  const datedSets = sets.filter((st) => setDateOf(st)).sort((x, y) => `${setDateOf(x)}${setTimeOf(x)}`.localeCompare(`${setDateOf(y)}${setTimeOf(y)}`));
  const todaySets = datedSets.filter((st) => setDateOf(st) === todayIso);
  const upcomingSets = datedSets.filter((st) => setDateOf(st) > todayIso);

  // Fixtures: professional sports fixture list (BWF/IPL style) — clean set
  // cards, team initials avatar circles, VS / score centre, subtle group
  // chip, no bulky blocks. Match No 1/2/3 inside each set (Group/Teams are
  // the card matchup); decided set squeezes to one row, Match No 1, Result
  // 2-1 / 2-0. Knockout rows are Match No 1. Edit mode (gear): click a match
  // row -> inline Winner / Result only; Group/Teams once per set via
  // the card-header Manage Teams panel (applies to all 3 matches).
  const fixturesCards = () => {
    // Fixture-এ শুধু team name — player name / initials avatar (same info
    // double) দেখানো হয় না।
    const side = (id: number | null, align: 'left' | 'right', isWinner: boolean, ph?: string) => (
      <div className={`flex min-w-0 items-center gap-1.5 ${align === 'left' ? 'justify-end text-right' : 'justify-start text-left'}`}>
        {align === 'right' && isWinner && <Check className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" strokeWidth={3.5} />}
        <span className={`min-w-0 truncate text-base sm:text-lg leading-tight ${isWinner ? 'font-black text-emerald-700 dark:text-emerald-300' : 'font-extrabold text-slate-800 dark:text-slate-100'}`}>
          {id != null ? teamName(id) : ph}
        </span>
        {align === 'left' && isWinner && <Check className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" strokeWidth={3.5} />}
      </div>
    );
    const centre = (main: string, sub?: string, big = false) => (
      <div className="flex w-[68px] sm:w-[88px] shrink-0 flex-col items-center justify-center text-center">
        <span className={`flex items-center justify-center rounded-full bg-gradient-to-b from-slate-700 via-slate-900 to-black text-white ring-1 ring-black/40 shadow-[inset_0_1px_0_rgba(255,255,255,0.45),inset_0_-3px_6px_rgba(0,0,0,0.55),0_5px_10px_-3px_rgba(15,23,42,0.55)] ${big ? 'min-h-12 min-w-16 px-3 text-2xl sm:text-3xl' : 'h-11 w-11 text-sm sm:text-base'} font-black tabular-nums tracking-tight`}>{main}</span>
        {sub && <span className="mt-1 text-[9px] font-black uppercase tracking-[0.18em] text-slate-400">{sub}</span>}
      </div>
    );
    const chip = (label: string, amber = false) => (
      <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-[9px] sm:text-[10px] font-black uppercase tracking-[0.14em] ring-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.65),inset_0_-2px_3px_rgba(15,23,42,0.12),0_3px_6px_-2px_rgba(15,23,42,0.35)] ${amber ? 'bg-amber-500/10 text-amber-700 ring-amber-500/25 dark:text-amber-300' : 'bg-emerald-600/[0.07] text-emerald-700 ring-emerald-600/15 dark:bg-emerald-400/10 dark:text-emerald-300 dark:ring-emerald-400/20'}`}>{label}</span>
    );
    const selectCls = 'w-full rounded-lg bg-white dark:bg-slate-800 px-2 py-2 text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100 ring-1 ring-slate-200 dark:ring-slate-700 cursor-pointer';
    const labelCls = 'mb-1 block text-[9px] font-black uppercase tracking-[0.14em] text-slate-400';

    return (
    <div className="grid items-start gap-5 xl:grid-cols-2">
      {sets.map((st, setIdx) => {
        const editingSet = editTabs.fixtures && draft != null && st.matches.some((m) => m.id === draft.id);
        const squeezed = st.decided && !editingSet;
        return (
          <article key={st.key} className="overflow-hidden rounded-[22px] bg-gradient-to-b from-white via-white to-slate-100 dark:from-slate-800 dark:via-slate-900 dark:to-slate-950 ring-1 ring-slate-300/80 dark:ring-slate-700 border-b-4 border-slate-300/70 dark:border-black/60 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),inset_0_-10px_18px_-12px_rgba(15,23,42,0.35),0_22px_35px_-20px_rgba(15,23,42,0.55),0_10px_18px_-12px_rgba(15,23,42,0.45)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.14),inset_0_-10px_18px_-12px_rgba(0,0,0,0.8),0_22px_35px_-18px_rgba(0,0,0,0.9)]">
            {/* Card header */}
            <div className="flex flex-wrap items-center gap-2 px-3.5 sm:px-5 pt-3">
              {chip(`Set - ${String(setIdx + 1).padStart(2, '0')}`)}
              {!editTabs.fixtures && (setDateOf(st) || setTimeOf(st)) && (
                <span className="text-[11px] sm:text-xs font-black text-slate-500 dark:text-slate-300">
                  {[fmtDate(setDateOf(st)), fmtTime(setTimeOf(st))].filter(Boolean).join(' • ')}
                </span>
              )}
              {editTabs.fixtures && (
                <span className="flex items-center gap-1.5">
                  <input type="date" aria-label="Match date" value={setDateOf(st)}
                    onChange={(e) => setSetDateTime(st, { date: e.target.value })}
                    className="rounded-lg bg-white dark:bg-slate-800 px-2 py-1.5 text-[11px] sm:text-xs font-bold text-slate-800 dark:text-slate-100 ring-1 ring-slate-200 dark:ring-slate-700" />
                  <input type="time" aria-label="Match time" value={setTimeOf(st)}
                    onChange={(e) => setSetDateTime(st, { time: e.target.value })}
                    className="rounded-lg bg-white dark:bg-slate-800 px-2 py-1.5 text-[11px] sm:text-xs font-bold text-slate-800 dark:text-slate-100 ring-1 ring-slate-200 dark:ring-slate-700" />
                </span>
              )}
              {editTabs.fixtures && (
                <button type="button" onClick={() => setManageDraft(manageDraft?.key === st.key ? null : { key: st.key, group: st.group, a: st.a, b: st.b })}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[9px] sm:text-[10px] font-black uppercase tracking-[0.14em] ring-1 cursor-pointer ${manageDraft?.key === st.key ? 'bg-emerald-600 text-white ring-emerald-600' : 'bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-300 ring-slate-200 dark:ring-slate-700 hover:text-emerald-700'}`}>
                  <Settings className="h-3 w-3" /> Manage Teams
                </button>
              )}
              <span className="ml-auto">{chip(`Group ${st.group}`)}</span>
            </div>
            {editTabs.fixtures && manageDraft?.key === st.key && (
              <div className="mx-3 mt-3 rounded-2xl border border-emerald-600/20 bg-emerald-600/[0.04] dark:bg-emerald-400/[0.06] px-3.5 sm:px-5 py-3" onClick={(e) => e.stopPropagation()}>
                <div className="grid grid-cols-3 gap-2.5">
                  <span>
                    <span className={labelCls}>Group</span>
                    <select value={manageDraft.group} aria-label="Group" onChange={(e) => onSetGroup(e.target.value as Group)} className={selectCls}>
                      <option value="A">Group A</option>
                      <option value="B">Group B</option>
                    </select>
                  </span>
                  {(['a', 'b'] as const).map((sideKey) => (
                    <span key={sideKey}>
                      <span className={labelCls}>{sideKey === 'a' ? 'Team 1' : 'Team 2'}</span>
                      <select value={manageDraft[sideKey] ?? ''} aria-label={sideKey === 'a' ? 'Team 1' : 'Team 2'}
                        onChange={(e) => onSetTeam(sideKey, e.target.value ? Number(e.target.value) : null, st.matches[0].id)} className={selectCls}>
                        <option value="">— Team —</option>
                        {teams.filter((t) => t.group === manageDraft.group).map((t) => (
                          <option key={t.id} value={t.id} disabled={manageDraft[sideKey === 'a' ? 'b' : 'a'] === t.id}>{t.name}</option>
                        ))}
                      </select>
                    </span>
                  ))}
                </div>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <p className="text-[10px] sm:text-[11px] font-semibold text-slate-400">Team ekbar change korlei 3 match-ei same team thakbe.</p>
                  <button type="button" onClick={() => setManageDraft(null)} className="shrink-0 rounded-lg px-4 py-2 text-xs font-black text-white bg-emerald-600 shadow-md shadow-emerald-600/30 cursor-pointer">Save</button>
                </div>
              </div>
            )}
            {/* Matchup */}
            <div
              onClick={() => { if (squeezed && editTabs.fixtures && st.matches[0]) startEditFixture(st.matches[0]); }}
              className={`grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-3.5 sm:px-5 py-3.5 ${squeezed && editTabs.fixtures ? 'cursor-pointer' : ''}`}>
              {side(st.a, 'left', st.winner === st.a)}
              {squeezed ? centre(`${st.winsA}-${st.winsB}`, 'Result', true) : centre('VS')}
              {side(st.b, 'right', st.winner === st.b)}
            </div>
            {squeezed ? null : (
              <div className="mx-3 mb-3 overflow-hidden rounded-2xl bg-gradient-to-b from-slate-50 to-slate-100/70 dark:from-slate-800/70 dark:to-slate-950/60 ring-1 ring-slate-200/80 dark:ring-slate-800 shadow-[inset_0_2px_6px_rgba(15,23,42,0.10),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[inset_0_2px_8px_rgba(0,0,0,0.55)]">
                <div className="grid grid-cols-[52px_1fr_auto] sm:grid-cols-[64px_1fr_auto] items-center gap-2 px-3.5 sm:px-5 py-2 bg-slate-900/[0.04] dark:bg-white/[0.04] border-b border-slate-200/70 dark:border-slate-800 text-[9px] sm:text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">
                  <span>Match</span><span>Winner</span><span className="text-right">Result</span>
                </div>
                {st.matches.map((f, mi) => {
                  const notNeeded = !f.winner && st.decided && Math.min(st.winsA, st.winsB) === 0;
                  const editingRow = editTabs.fixtures && draft?.id === f.id;
                  const score = f.score ? f.score.replace('/', '-') : '';
                  return (
                    <Fragment key={f.id}>
                      <div
                        onClick={() => { if (editTabs.fixtures && draft?.id !== f.id) startEditFixture(f); }}
                        className={`grid grid-cols-[52px_1fr_auto] sm:grid-cols-[64px_1fr_auto] items-center gap-2 px-3.5 sm:px-5 py-2.5 ${mi > 0 ? 'border-t border-slate-50 dark:border-slate-800/60' : ''} ${notNeeded && !editingRow ? 'opacity-40' : ''} ${editingRow ? 'bg-emerald-600/[0.04] dark:bg-emerald-400/[0.06]' : ''} ${editTabs.fixtures ? 'cursor-pointer' : ''}`}>
                        <span className="text-[9px] sm:text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">Match {mi + 1}</span>
                        <span className="min-w-0 truncate text-xs sm:text-sm">
                          {f.winner ? (
                            <span className="font-black text-slate-800 dark:text-slate-100">{teamName(f.winner)} <span className="font-semibold text-slate-400">won</span></span>
                          ) : notNeeded ? (
                            <span className="font-semibold text-slate-400">Not needed</span>
                          ) : (
                            <span className="font-semibold text-slate-400"></span>
                          )}
                        </span>
                        <span className={`inline-flex items-center gap-1 text-base sm:text-lg font-black tabular-nums tracking-tight ${score ? 'text-slate-900 dark:text-white' : 'text-slate-300 dark:text-slate-600'}`}>
                          {score || '—'}
                        </span>
                      </div>
                      {editingRow && draft && (
                        <div className="border-t border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 px-3.5 sm:px-5 py-3" onClick={(e) => e.stopPropagation()}>
                          <div className="grid grid-cols-2 gap-2.5">
                            <span>
                              <span className={labelCls}>Winner</span>
                              <select value={draft.winner} aria-label="Winner" onChange={(e) => onDraftWinner(e.target.value)} className={selectCls}>
                                <option value="">— Winner —</option>
                                <option value={f.a}>{teamName(f.a)}</option>
                                <option value={f.b}>{teamName(f.b)}</option>
                              </select>
                            </span>
                            <span>
                              <span className={labelCls}>Result</span>
                              <input value={draft.score} aria-label="Result" inputMode="numeric" placeholder="21-15"
                                onChange={(e) => onDraftScore(e.target.value)} onBlur={() => commitScore(draft.score)}
                                className={`${selectCls} text-center tabular-nums`} />
                            </span>
                          </div>
                          {draftError && (
                            <p role="alert" className="mt-2.5 rounded-lg bg-red-50 dark:bg-red-900/25 px-3 py-2 text-[11px] sm:text-xs font-bold text-red-700 dark:text-red-300">⚠ {draftError} Save hoy ni.</p>
                          )}
                          <div className="mt-3 flex justify-end gap-2">
                            <button type="button" onClick={() => { apply({ fixtures: fixtures.map((x) => x.id === draft.id ? { ...x, winner: draft.origWinner ? Number(draft.origWinner) : null, score: draft.origScore } : x) }); setDraft(null); setDraftError(''); }}
                              className="rounded-lg px-3.5 py-2 text-xs font-black text-slate-500 ring-1 ring-slate-200 dark:ring-slate-700 bg-white dark:bg-slate-800 cursor-pointer">Cancel</button>
                            <button type="button" onClick={() => { if (!draftError) { setDraft(null); } }}
                              className="rounded-lg px-4 py-2 text-xs font-black text-white bg-emerald-600 shadow-md shadow-emerald-600/30 cursor-pointer">Save</button>
                          </div>
                        </div>
                      )}
                    </Fragment>
                  );
                })}
              </div>
            )}
          </article>
        );
      })}
      {koStages.map((st) => {
        const winner = validWinner(st.key, st.a, st.b);
        const score = (knockoutScores[st.key] || '').replace('/', '-');
        const editing = editTabs.fixtures && koDraft?.key === st.key && st.a != null && st.b != null;
        const openEdit = () => { if (editTabs.fixtures && st.a != null && st.b != null && !editing) { setKoError(''); setKoDraft({ key: st.key, winner: winner ? String(winner) : '', score }); } };
        return (
          <article key={st.key} className="overflow-hidden rounded-[22px] bg-gradient-to-b from-white via-white to-slate-100 dark:from-slate-800 dark:via-slate-900 dark:to-slate-950 ring-1 ring-amber-500/40 dark:ring-slate-700 border-b-4 border-slate-300/70 dark:border-black/60 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),inset_0_-10px_18px_-12px_rgba(15,23,42,0.35),0_22px_35px_-20px_rgba(15,23,42,0.55),0_10px_18px_-12px_rgba(15,23,42,0.45)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.14),inset_0_-10px_18px_-12px_rgba(0,0,0,0.8),0_22px_35px_-18px_rgba(0,0,0,0.9)]">
            <div className="flex items-center gap-2 px-3.5 sm:px-5 pt-3">
              {chip(st.label, true)}
            </div>
            <div onClick={openEdit} className={`grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-3.5 sm:px-5 py-3.5 ${editTabs.fixtures && st.a != null ? 'cursor-pointer' : ''}`}>
              {side(st.a, 'left', winner != null && winner === st.a, st.aPh)}
              {score ? centre(score, 'Result', true) : centre('VS')}
              {side(st.b, 'right', winner != null && winner === st.b, st.bPh)}
            </div>
            {winner != null && !editing && st.key === 'grandFinal' && (
              <div className="mx-3 mb-3 flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-b from-amber-300 to-amber-500 px-4 py-2 text-xs sm:text-sm font-black text-amber-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.7),inset_0_-3px_5px_rgba(120,53,15,0.35),0_6px_12px_-6px_rgba(180,83,9,0.7)]">
                <Crown className="h-4 w-4" /> {teamName(winner)} — Champion
              </div>
            )}
            {editing && koDraft && (
              <div className="border-t border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 px-3.5 sm:px-5 py-3" onClick={(e) => e.stopPropagation()}>
                <div className="grid grid-cols-2 gap-2.5">
                  <span>
                    <span className={labelCls}>Winner</span>
                    <select value={koDraft.winner} aria-label="Winner"
                      onChange={(e) => { const d = { ...koDraft, winner: e.target.value }; setKoDraft(d); commitKo(st.key, d.winner, d.score, st.a, st.b); }} className={selectCls}>
                      <option value="">— Winner —</option>
                      <option value={st.a ?? ''}>{teamName(st.a)}</option>
                      <option value={st.b ?? ''}>{teamName(st.b)}</option>
                    </select>
                  </span>
                  <span>
                    <span className={labelCls}>Result</span>
                    <input value={koDraft.score} aria-label="Result" inputMode="numeric" placeholder="21-15"
                      onChange={(e) => { const sc = formatPoints(e.target.value); const d = { ...koDraft, score: sc }; setKoDraft(d); if (sc.length === 5 || sc === '') commitKo(st.key, d.winner, sc, st.a, st.b); else setKoError(''); }}
                      onBlur={() => commitKo(st.key, koDraft.winner, koDraft.score, st.a, st.b)}
                      className={`${selectCls} text-center tabular-nums`} />
                  </span>
                </div>
                {koError && (
                  <p role="alert" className="mt-2.5 rounded-lg bg-red-50 dark:bg-red-900/25 px-3 py-2 text-[11px] sm:text-xs font-bold text-red-700 dark:text-red-300">⚠ {koError} Save hoy ni.</p>
                )}
                <div className="mt-3 flex justify-end gap-2">
                  <button type="button" onClick={() => { setKoDraft(null); setKoError(''); }} className="rounded-lg px-3.5 py-2 text-xs font-black text-slate-500 ring-1 ring-slate-200 dark:ring-slate-700 bg-white dark:bg-slate-800 cursor-pointer">Cancel</button>
                  <button type="button" onClick={() => { if (!koError) setKoDraft(null); }} className="rounded-lg px-4 py-2 text-xs font-black text-white bg-emerald-600 shadow-md shadow-emerald-600/30 cursor-pointer">Save</button>
                </div>
              </div>
            )}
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
        onClick={() => { if (t === 'fixtures' && editTabs.fixtures) { setDraft(null); setManageDraft(null); setDraftError(''); } setEditTabs((m) => ({ ...m, [t]: !m[t] })); }}
        className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-black cursor-pointer transition-colors ${editTabs[t] ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/30' : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-300 hover:border-emerald-600 hover:text-emerald-700'}`}>
        <Settings className={`w-4 h-4 ${editTabs[t] ? 'animate-[spin_3s_linear_infinite]' : ''}`} />
        {editTabs[t] ? 'Edit Mode On' : 'Edit'}
      </button>
    </div>
  );

  // ---- Live Match ----
  const [liveFixtureId, setLiveFixtureId] = useState<string>('');
  const isCustomLive = liveFixtureId === 'custom';
  const liveFixture = isCustomLive ? undefined : (fixtures.find((f) => f.id === liveFixtureId) || fixtures.find((f) => !f.winner) || fixtures[0]);
  const liveKey = isCustomLive ? 'custom' : liveFixture?.id;
  const live: LiveMatch = (liveKey && state.liveMatches?.[liveKey]) || { a: 0, b: 0, serving: 'a', swappedA: false, swappedB: false, history: [], finished: false };
  const customLive = state.customLive || { a: ['', ''], b: ['', ''] };
  const liveTeamId = (side: 'a' | 'b') => isCustomLive ? (side === 'a' ? -1 : -2) : (side === 'a' ? liveFixture!.a : liveFixture!.b);
  const liveMembers = (side: 'a' | 'b'): string[] => isCustomLive ? [...(customLive[side] || [])] : [...(teamById(liveTeamId(side))?.members || [])];
  const liveTeamName = (side: 'a' | 'b') => isCustomLive ? (side === 'a' ? 'Practice A' : 'Practice B') : teamName(liveTeamId(side));
  const liveTeamNameById = (id: number) => id === -1 ? 'Practice A' : id === -2 ? 'Practice B' : teamName(id);
  const [customNameInput, setCustomNameInput] = useState('');
  const setCustomPlayer = (side: 'a' | 'b', idx: number, name: string) => {
    const next = { a: [...customLive.a], b: [...customLive.b] };
    next[side][idx] = name;
    apply({ customLive: next });
  };
  const liveStarted = !!live.started || live.history.length > 0 || live.a + live.b > 0;
  const liveWin = (x: number, y: number) => (x >= 21 && x - y >= 2) || x === 30;
  const saveLive = (nextLive: LiveMatch) => {
    if (!liveKey) return;
    const patch: Partial<State> = { liveMatches: { ...(state.liveMatches || {}), [liveKey]: nextLive } };
    if (nextLive.finished && liveFixture) {
      const winner = liveWin(nextLive.a, nextLive.b) ? liveFixture.a : liveFixture.b;
      patch.fixtures = fixtures.map((f) => f.id === liveFixture.id ? { ...f, winner, score: `${nextLive.a}-${nextLive.b}` } : f);
    }
    apply(patch);
  };
  const addPoint = (side: 'a' | 'b', player: string) => {
    if (!liveKey || live.finished || !liveStarted) return;
    const a = live.a + (side === 'a' ? 1 : 0);
    const b = live.b + (side === 'b' ? 1 : 0);
    const teamId = liveTeamId(side);
    // Doubles rule: serving team wins the point -> partners alter left/right
    // boxes, same server serves from the other box. Receiving team wins ->
    // NO alter, only the serve changes; the player standing in the box
    // matching the new score parity (even = right court, odd = left court)
    // serves next.
    const ownServe = live.serving === side;
    saveLive({ ...live, a, b, serving: side, finished: liveWin(a, b) || liveWin(b, a),
      swappedA: ownServe && side === 'a' ? !live.swappedA : live.swappedA,
      swappedB: ownServe && side === 'b' ? !live.swappedB : live.swappedB,
      history: [...live.history, { kind: 'point', team: teamId, player, a, b, altered: ownServe, at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }] });
  };
  const alterPlayers = (side: 'a' | 'b') => {
    if (!liveKey) return;
    const teamId = liveTeamId(side);
    const members = liveMembers(side);
    saveLive({ ...live, swappedA: side === 'a' ? !live.swappedA : live.swappedA, swappedB: side === 'b' ? !live.swappedB : live.swappedB,
      history: [...live.history, { kind: 'alter', team: teamId, player: members.join(' ⇄ '), a: live.a, b: live.b, at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }] });
  };
  const undoLive = () => {
    const h = [...live.history]; const last = h.pop(); if (!last || !liveKey) return;
    const prevPoints = h.filter((e) => e.kind === 'point');
    const prev = prevPoints[prevPoints.length - 1];
    const prevServing: 'a' | 'b' = prev ? (prev.team === liveTeamId('a') ? 'a' : 'b') : (live.firstServe || 'a');
    saveLive({ ...live, history: h, finished: false,
      a: last.kind === 'point' ? (prev?.a ?? 0) : live.a,
      b: last.kind === 'point' ? (prev?.b ?? 0) : live.b,
      serving: last.kind === 'point' ? prevServing : live.serving,
      swappedA: (last.kind === 'alter' && last.team === liveTeamId('a')) || (last.kind === 'point' && last.altered && last.team === liveTeamId('a')) ? !live.swappedA : live.swappedA,
      swappedB: (last.kind === 'alter' && last.team === liveTeamId('b')) || (last.kind === 'point' && last.altered && last.team === liveTeamId('b')) ? !live.swappedB : live.swappedB });
  };
  // Court positions: viewer columns [left, right]. Each pair starts with
  // members[0] in the RIGHT service court (1st Court), members[1] in the
  // LEFT (2nd Court). Top team faces down the court, so its right court is
  // the viewer's left; bottom team faces up, its right court is viewer's
  // right. swappedA/swappedB = partners have altered boxes.
  const courtPlayers = (side: 'a' | 'b'): (string | undefined)[] => {
    if (!liveKey) return [];
    const m = liveMembers(side).length ? liveMembers(side) : [liveTeamName(side)];
    const cols: (string | undefined)[] = side === 'a' ? [m[0], m[1]] : [m[1], m[0]];
    if (side === 'a' ? live.swappedA : live.swappedB) cols.reverse();
    return cols;
  };
  // Serve court rule: team point EVEN -> serve from RIGHT court,
  // ODD -> serve from LEFT court. Server position auto follows this.
  const serverCol = (side: 'a' | 'b') => {
    const score = side === 'a' ? live.a : live.b;
    const rightCourtCol = side === 'a' ? 0 : 1;
    return score % 2 === 0 ? rightCourtCol : 1 - rightCourtCol;
  };
  // Receive is diagonal: a team serving from its LEFT court is received by
  // the opponent standing in THEIR left court, and right-court serve by
  // their right-court player. On screen the two teams face opposite ways,
  // so same-named courts are opposite viewer columns — the receiver chip is
  // the diagonal box from the server, never the straight one.
  const receiverCol = () => 1 - serverCol(live.serving);
  const playerChip = (side: 'a' | 'b', col: number) => {
    if (!liveKey) return null;
    const name = courtPlayers(side)[col];
    if (!name) return null;
    const serving = live.serving === side && !live.finished && serverCol(side) === col;
    const receiving = live.serving !== side && !live.finished && receiverCol() === col;
    const top = side === 'a' ? '20.3%' : '79.7%';
    const left = col === 0 ? '25%' : '75%';
    return (
      <button key={`${side}-${col}`} type="button" disabled={live.finished || !liveStarted}
        data-live-side={side} data-live-col={col} data-live-role={serving ? 'serving' : receiving ? 'receiving' : ''}
        onClick={() => addPoint(side, name)}
        style={{ top, left }}
        className="absolute z-10 flex w-[42%] -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1 rounded-2xl px-1 py-2 cursor-pointer disabled:cursor-default">
        <span className={`flex h-11 w-11 items-center justify-center rounded-full text-base font-black shadow-lg ring-4 ${serving ? 'bg-amber-400 text-amber-950 ring-amber-200' : receiving ? 'bg-sky-100 text-sky-900 ring-sky-300/80' : 'bg-white text-emerald-800 ring-emerald-900/25'}`}>
          {name.replace(/^(Flt Lt|Snk|LAC|Cpl|Sgt|AC|Civ|WO|TM)\s+/i, '').charAt(0)}
        </span>
        <span className="max-w-full truncate rounded-md bg-black/55 px-2 py-0.5 text-center text-[11px] sm:text-xs font-black leading-tight text-white">{name}</span>
        {serving && <span className="block rounded-full bg-amber-400 px-2 py-0.5 text-[9px] font-black tracking-wide text-amber-950 shadow">🏸 SERVING</span>}
        {receiving && <span className="block rounded-full bg-sky-500 px-2 py-0.5 text-[9px] font-black tracking-wide text-white shadow">RECEIVING</span>}
      </button>
    );
  };
  // Compact badminton court: no inner singles sideline, narrow side tramline.
  const courtSvg = (
    <svg viewBox="0 0 610 900" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-label="Badminton court" role="img">
      <defs>
        <linearGradient id="courtShade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#16a34a" /><stop offset="50%" stopColor="#15803d" /><stop offset="100%" stopColor="#166534" />
        </linearGradient>
        <pattern id="netMesh" width="14" height="14" patternUnits="userSpaceOnUse">
          <path d="M0 0H14M0 0V14" stroke="rgba(255,255,255,0.55)" strokeWidth="1.6" />
        </pattern>
      </defs>
      <rect x="0" y="0" width="610" height="900" fill="url(#courtShade)" />
      <g stroke="#ffffff" strokeWidth="5" fill="none">
        <rect x="14" y="4" width="582" height="892" />
        <line x1="14" y1="48" x2="596" y2="48" />
        <line x1="14" y1="852" x2="596" y2="852" />
        <line x1="14" y1="317" x2="596" y2="317" />
        <line x1="14" y1="583" x2="596" y2="583" />
        <line x1="305" y1="48" x2="305" y2="317" />
        <line x1="305" y1="583" x2="305" y2="852" />
      </g>
      <rect x="-14" y="426" width="638" height="48" fill="url(#netMesh)" />
      <rect x="-14" y="426" width="638" height="10" fill="#f8fafc" />
      <rect x="-14" y="420" width="10" height="60" rx="4" fill="#0f172a" />
      <rect x="614" y="420" width="10" height="60" rx="4" fill="#0f172a" />
    </svg>
  );
  // ---- Match start setup ----
  // 1st Court = right service court, 2nd Court = left service court.
  const courtOf = (side: 'a' | 'b', court: 1 | 2): string => {
    if (!liveKey) return '';
    const m = liveMembers(side);
    const swapped = side === 'a' ? live.swappedA : live.swappedB;
    return (court === 1) !== swapped ? (m[0] || '') : (m[1] || m[0] || '');
  };
  const setCourtPlayer = (side: 'a' | 'b', court: 1 | 2, name: string) => {
    if (!liveKey || liveStarted) return;
    const m = liveMembers(side);
    const swapped = (court === 1) !== (name === m[0]);
    saveLive({ ...live, swappedA: side === 'a' ? swapped : live.swappedA, swappedB: side === 'b' ? swapped : live.swappedB });
  };
  // First serve always from the Right (1st) court: only choose WHICH of the
  // two 1st-Court players (one per team) serves first. No position swap.
  const setFirstServer = (side: 'a' | 'b') => {
    if (!liveKey || liveStarted) return;
    saveLive({ ...live, serving: side, firstServe: side });
  };
  const startLive = () => saveLive({ ...live, a: 0, b: 0, history: [], finished: false, started: true, firstServe: live.serving });
  const renderLive = () => {
    if (!liveKey) return null;
    const tA = { name: liveTeamName('a'), members: liveMembers('a') };
    const tB = { name: liveTeamName('b'), members: liveMembers('b') };
    const customReady = [...customLive.a, ...customLive.b].every(Boolean) && new Set([...customLive.a, ...customLive.b]).size === 4;
    const playerOptions = [...nominalList, ...state.customPlayers.filter((c) => !nominalList.includes(c))];
    const oppSide: 'a' | 'b' = live.serving === 'a' ? 'b' : 'a';
    const serverName = courtPlayers(live.serving)[serverCol(live.serving)] || '';
    const receiverName = courtPlayers(oppSide)[receiverCol()] || '';
    const pointCounts: Record<string, number> = {};
    live.history.filter((e) => e.kind === 'point').forEach((e) => { pointCounts[e.player] = (pointCounts[e.player] || 0) + 1; });
    return (
      <div className="space-y-4">
        <select value={isCustomLive ? 'custom' : liveFixture!.id} onChange={(e) => setLiveFixtureId(e.target.value)} aria-label="Live match select"
          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2.5 text-sm font-black text-slate-800 dark:text-white">
          {[...fixtures].sort((x, y) => x.no - y.no).map((f) => {
            const setIdx = sets.findIndex((st) => st.matches.some((m) => m.id === f.id));
            return <option key={f.id} value={f.id}>Set - {String(setIdx + 1).padStart(2, '0')} Match {String(f.matchInSet).padStart(2, '0')} — {teamName(f.a)} vs {teamName(f.b)} (Group {f.group}){f.date ? ` • ${f.date}` : ''}{f.time ? ` ${f.time}` : ''}{f.winner ? ` • Result ${f.score}` : ''}</option>;
          })}
          <option value="custom">Custom — Practice Match (2 vs 2)</option>
        </select>

        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-3xl bg-slate-950 px-4 py-4 text-white shadow-xl">
          <div className="text-center"><div className="truncate text-sm font-black">{tA?.name}</div><div className="text-5xl font-black tabular-nums text-emerald-400">{live.a}</div></div>
          <div className="text-center"><span className="rounded-full bg-red-600 px-2.5 py-1 text-[11px] font-black animate-pulse">● LIVE</span><div className="mt-1 text-[11px] font-bold text-slate-400">{isCustomLive ? 'Custom • Practice Match' : `Group ${liveFixture!.group} • Match ${liveFixture!.matchInSet}`}</div></div>
          <div className="text-center"><div className="truncate text-sm font-black">{tB?.name}</div><div className="text-5xl font-black tabular-nums text-sky-400">{live.b}</div></div>
        </div>
        {live.finished && <div className="rounded-2xl bg-gradient-to-b from-amber-300 to-amber-500 px-4 py-3 text-center text-sm font-black text-amber-950 shadow">🏆 {liveTeamName(liveWin(live.a, live.b) ? 'a' : 'b')} won {live.a}-{live.b}{isCustomLive ? ' — Practice match sesh' : ' — Fixtures-e result sync hoye gese'}</div>}

{isCustomLive && !liveStarted && (
          <div className="rounded-3xl bg-white dark:bg-slate-900 p-4 ring-1 ring-slate-200 dark:ring-slate-800 space-y-4">
            <div className="text-sm font-black text-slate-800 dark:text-white">Custom Practice Match — 2 vs 2 player select koro</div>
            {(['a', 'b'] as const).map((side) => (
              <div key={side} className="space-y-2">
                <div className="text-xs font-black uppercase tracking-widest text-slate-400">{side === 'a' ? 'Practice A' : 'Practice B'}</div>
                <div className="grid grid-cols-2 gap-2">
                  {[0, 1].map((idx) => {
                    const chosen = [...customLive.a, ...customLive.b];
                    return (
                      <select key={idx} value={customLive[side][idx] || ''} onChange={(e) => setCustomPlayer(side, idx, e.target.value)}
                        aria-label={`${side === 'a' ? 'Practice A' : 'Practice B'} player ${idx + 1}`}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2.5 text-sm font-black text-slate-800 dark:text-white">
                        <option value="">— Player {idx + 1} —</option>
                        {playerOptions.map((n) => <option key={n} value={n} disabled={chosen.includes(n) && customLive[side][idx] !== n}>{n}</option>)}
                      </select>
                    );
                  })}
                </div>
              </div>
            ))}
            <div className="flex gap-2">
              <input value={customNameInput} onChange={(e) => setCustomNameInput(e.target.value)} placeholder="Custom player name"
                className="min-w-0 flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2.5 text-sm font-bold text-slate-800 dark:text-white" />
              <button type="button" disabled={!customNameInput.trim() || playerOptions.some((n) => n.toLowerCase() === customNameInput.trim().toLowerCase())}
                onClick={() => { apply({ customPlayers: [...state.customPlayers, customNameInput.trim()] }); setCustomNameInput(''); }}
                className="shrink-0 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-black text-white cursor-pointer disabled:opacity-40">+ Add</button>
            </div>
            {!customReady && <p className="text-[11px] font-bold text-amber-600 dark:text-amber-400">4 jon alada player select korlei Start kora jabe.</p>}
          </div>
        )}

        {!liveStarted && (
          <div className="rounded-3xl bg-white dark:bg-slate-900 p-4 ring-1 ring-slate-200 dark:ring-slate-800 space-y-4">
            <div className="text-sm font-black text-slate-800 dark:text-white">Match Setup — court position ar first serve set kore Start dao</div>
            {(['a', 'b'] as const).map((side) => {
              const team = side === 'a' ? tA : tB;
              const members = team?.members || [];
              return (
                <div key={side} className="space-y-2">
                  <div className="text-xs font-black uppercase tracking-widest text-slate-400">{team?.name}</div>
                  <div className="grid grid-cols-2 gap-2">
                    {([1, 2] as const).map((court) => (
                      <label key={court} className="block">
                        <span className="mb-1 block text-[11px] font-black text-slate-500 dark:text-slate-400">{court === 1 ? '1st Court (Right)' : '2nd Court (Left)'}</span>
                        <select value={courtOf(side, court)} onChange={(e) => setCourtPlayer(side, court, e.target.value)} aria-label={`${team?.name} ${court} court player`}
                          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2.5 text-sm font-black text-slate-800 dark:text-white">
                          {members.map((n) => <option key={n} value={n}>{n}</option>)}
                        </select>
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
            <div className="space-y-2">
              <div className="text-xs font-black uppercase tracking-widest text-slate-400">First Serve — Right Court theke (1st Court-er 2 joner ekjon)</div>
              <div className="grid grid-cols-2 gap-2">
                {(['a', 'b'] as const).map((side) => {
                  const n = courtOf(side, 1);
                  const active = live.serving === side;
                  return (
                    <button key={side} type="button" onClick={() => setFirstServer(side)}
                      className={`rounded-2xl px-3 py-3 text-xs font-black cursor-pointer ${active ? 'bg-amber-400 text-amber-950 shadow' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 ring-1 ring-slate-200 dark:ring-slate-700'}`}>
                      🏸 {n}<span className="block text-[10px] font-bold opacity-70">{side === 'a' ? tA?.name : tB?.name} • 1st Court</span>
                    </button>
                  );
                })}
              </div>
            </div>
            <button type="button" onClick={startLive} disabled={isCustomLive && !customReady}
              className="w-full rounded-2xl bg-emerald-600 px-4 py-3.5 text-sm font-black text-white shadow-lg shadow-emerald-600/30 cursor-pointer disabled:opacity-40">▶ Start Match</button>
          </div>
        )}

        {/* Badminton court — original shape, true proportion */}
        <div className="mx-auto w-full sm:max-w-[600px]">
          <div className="relative aspect-[610/740] w-full overflow-hidden rounded-[10px] shadow-[0_24px_40px_-20px_rgba(6,78,59,0.8)] ring-1 ring-emerald-900/40">
            {courtSvg}
            {playerChip('a', 0)}{playerChip('a', 1)}
            {playerChip('b', 0)}{playerChip('b', 1)}
          </div>
          <p className="pt-2 text-center text-[11px] font-bold text-slate-500 dark:text-slate-400">Player-er upor tap korlei oi player-er point jog hobe • Even point-e Right court, Odd point-e Left court theke serve • Nijer serve-e point pele partner alter, opposite serve-e point pele alter hobe na</p>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button type="button" disabled={live.finished || !liveStarted} onClick={() => addPoint(live.serving, serverName)}
            className="rounded-2xl bg-emerald-600 px-3 py-4 text-base font-black text-white shadow-lg shadow-emerald-600/30 cursor-pointer disabled:opacity-40">🏸 Point</button>
          <button type="button" disabled={live.finished || !liveStarted} onClick={() => addPoint(oppSide, receiverName)}
            className="rounded-2xl bg-red-600 px-3 py-4 text-base font-black text-white shadow-lg shadow-red-600/30 cursor-pointer disabled:opacity-40">✕ Lose</button>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          {(['a', 'b'] as const).map((side) => {
            const team = side === 'a' ? tA : tB;
            return (
              <button key={side} type="button" onClick={() => alterPlayers(side)}
                className="w-full rounded-2xl bg-white dark:bg-slate-900 px-3 py-2.5 text-xs font-black text-slate-600 dark:text-slate-300 ring-1 ring-slate-200 dark:ring-slate-700 cursor-pointer">⇄ Player Alter — {team?.name}</button>
            );
          })}
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={undoLive} disabled={!live.history.length} className="flex-1 rounded-xl bg-white dark:bg-slate-900 px-3 py-2.5 text-xs font-black text-slate-600 dark:text-slate-300 ring-1 ring-slate-200 dark:ring-slate-700 cursor-pointer disabled:opacity-40">↩ Undo</button>
          <button type="button" onClick={() => { if (window.confirm('Live match reset korba?')) saveLive({ a: 0, b: 0, serving: live.firstServe || 'a', firstServe: live.firstServe || 'a', swappedA: live.swappedA, swappedB: live.swappedB, history: [], finished: false, started: false }); }} className="flex-1 rounded-xl bg-white dark:bg-slate-900 px-3 py-2.5 text-xs font-black text-red-600 ring-1 ring-slate-200 dark:ring-slate-700 cursor-pointer">Reset Live</button>
        </div>

        {Object.keys(pointCounts).length > 0 && (
          <div className="rounded-2xl bg-white dark:bg-slate-900 p-4 ring-1 ring-slate-200 dark:ring-slate-800">
            <div className="text-[11px] font-black uppercase tracking-widest text-slate-400">Player Points</div>
            <div className="mt-2 flex flex-wrap gap-1.5">{Object.entries(pointCounts).sort((x, y) => y[1] - x[1]).map(([n, c]) => <span key={n} className="rounded-full bg-emerald-50 dark:bg-emerald-900/30 px-2.5 py-1 text-xs font-black text-emerald-800 dark:text-emerald-200">{n}: {c}</span>)}</div>
          </div>
        )}
        <div className="rounded-2xl bg-white dark:bg-slate-900 p-4 ring-1 ring-slate-200 dark:ring-slate-800">
          <div className="text-[11px] font-black uppercase tracking-widest text-slate-400">Point / Alter History</div>
          {live.history.length === 0 ? <p className="mt-2 text-sm font-bold text-slate-400">Ekhono kono point nai.</p> : (
            <ul className="mt-2 space-y-1.5">{[...live.history].reverse().map((e, i) => (
              <li key={i} className="flex items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-200">
                <span>{e.kind === 'point' ? '🏸' : '⇄'}</span>
                <span className="min-w-0 flex-1 truncate">{e.kind === 'point' ? `${e.player} (${liveTeamNameById(e.team)}) point pelo${e.altered ? ' • partner alter' : ''}` : `${liveTeamNameById(e.team)} player alter: ${e.player}`}</span>
                <span className="shrink-0 tabular-nums font-black">{e.a}-{e.b}</span>
                <span className="shrink-0 text-[11px] text-slate-400">{e.at}</span>
              </li>))}</ul>
          )}
        </div>
      </div>
    );
  };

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
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-emerald-600/25 dark:border-emerald-400/25 shadow-xs px-4 py-3">
            <div className="text-[11px] font-black uppercase tracking-widest text-emerald-700 dark:text-emerald-300">
              {todaySets.length ? "Today's Match" : upcomingSets.length ? 'Upcoming Match' : "Today's Match"}
            </div>
            {(todaySets.length ? todaySets : upcomingSets.slice(0, 1)).map((st) => (
              <div key={st.key} className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm sm:text-base font-black text-slate-900 dark:text-white">
                <span>{teamName(st.a)}</span>
                <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">vs</span>
                <span>{teamName(st.b)}</span>
                <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  Group {st.group} • {[fmtDate(setDateOf(st)), fmtTime(setTimeOf(st))].filter(Boolean).join(' • ')}
                </span>
              </div>
            ))}
            {!todaySets.length && !upcomingSets.length && (
              <p className="mt-1.5 text-sm font-bold text-slate-500 dark:text-slate-400">Ajke kono match nai. Fixtures tab-e Edit kore set-er Date + Time bosale ekhane dekhabe.</p>
            )}
          </div>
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
                      </>
                    ) : (
                      <>
                        <button type="button" onClick={() => setExpandedTeam(open ? null : t.id)}
                          className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer">
                          <span className="truncate text-sm font-black text-slate-800 dark:text-slate-100">{t.name}</span>
                          <ChevronDown className={`w-4 h-4 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
                        </button>
                      </>
                    )}
                  </div>
                  {open && !edit && (
                    <div className="px-3 pb-3 -mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">{t.players}</div>
                  )}
                  {edit && (
                    <div className="px-3 pb-3 space-y-2">
                      <div className="flex flex-col gap-2">
                        <span className="flex flex-wrap gap-1.5">
                          {t.members.map((m) => (
                            <span key={m} className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-emerald-50 dark:bg-emerald-900/30 text-[11px] font-black text-emerald-800 dark:text-emerald-200">
                              {m}
                              <button type="button" title="Remove" onClick={() => removeMember(t, m)} className="cursor-pointer text-red-500"><X className="w-3.5 h-3.5" strokeWidth={3} /></button>
                            </span>
                          ))}
                          {t.members.length === 0 && <span className="text-[11px] font-bold text-slate-400">No member</span>}
                        </span>
                        <span className="flex items-center gap-2">
                        <label className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          Max Strength
                          <input type="number" min={t.members.length} max={20} value={t.maxStrength}
                            onChange={(e) => { const v = Math.max(t.members.length, Math.min(20, Number(e.target.value) || t.members.length)); updateTeam(t.id, { maxStrength: v }); }}
                            className="w-16 px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-sm font-black text-center text-slate-800 dark:text-slate-100" />
                        </label>
                        <button type="button" onClick={() => setMemberEditTeam(memberEditTeam === t.id ? null : t.id)}
                          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-black cursor-pointer">
                          <Plus className="w-3.5 h-3.5" strokeWidth={3} /> Member ({t.members.length}/{t.maxStrength})
                        </button>
                        </span>
                      </div>
                      {memberEditTeam === t.id && (
                        <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
                          <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                            {nominalList.map((label) => {
                              const owner = teamOfMember(label);
                              const full = t.members.length >= t.maxStrength;
                              const disabled = !!owner || full;
                              return (
                                <button key={label} type="button" disabled={disabled} onClick={() => addMember(t, label)}
                                  className={`w-full flex items-center gap-2 px-3 py-2 text-left text-xs font-bold ${disabled ? 'text-slate-400 cursor-not-allowed bg-slate-50 dark:bg-slate-800/50' : 'text-slate-800 dark:text-slate-100 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 cursor-pointer'}`}>
                                  <span className="flex-1 truncate">{label}</span>
                                  {owner ? <span className="text-[10px] font-black uppercase">{owner.id === t.id ? 'Ei team-e ase' : owner.name}</span>
                                    : full ? <span className="text-[10px] font-black uppercase text-red-500">Team full</span>
                                    : <Plus className="w-4 h-4 text-emerald-600" strokeWidth={3} />}
                                </button>
                              );
                            })}
                            {nominalList.length === 0 && <p className="px-3 py-2 text-xs font-bold text-slate-400">Nominal Roll load hoy ni.</p>}
                            {/* Custom members — list-er sobar niche */}
                            {state.customPlayers.map((label) => {
                              const owner = teamOfMember(label);
                              const full = t.members.length >= t.maxStrength;
                              return (
                                <div key={label} className="flex items-center gap-2 px-3 py-2 bg-amber-50/70 dark:bg-amber-900/15">
                                  <button type="button" disabled={!!owner || full} onClick={() => addMember(t, label)}
                                    className={`flex-1 min-w-0 flex items-center gap-2 text-left text-xs font-bold ${owner || full ? 'text-slate-400 cursor-not-allowed' : 'text-slate-800 dark:text-slate-100 cursor-pointer'}`}>
                                    <span className="truncate">{label}</span>
                                    <span className="shrink-0 px-1.5 py-0.5 rounded bg-amber-500 text-white text-[9px] font-black uppercase">Custom</span>
                                    {owner && <span className="text-[10px] font-black uppercase">{owner.id === t.id ? 'Ei team-e ase' : owner.name}</span>}
                                  </button>
                                  <button type="button" title="Custom list theke remove"
                                    onClick={() => apply({ customPlayers: state.customPlayers.filter((c) => c !== label) })}
                                    className="shrink-0 cursor-pointer text-red-500"><X className="w-4 h-4" strokeWidth={3} /></button>
                                </div>
                              );
                            })}
                          </div>
                          <div className="flex gap-2 p-2 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-200 dark:border-slate-700">
                            <input value={customInput} onChange={(e) => setCustomInput(e.target.value)} placeholder="Custom name (Rank & Name)"
                              className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-100" />
                            <button type="button" disabled={!customInput.trim() || !!teamOfMember(customInput) || state.customPlayers.some((c) => c.toLowerCase() === customInput.trim().toLowerCase())}
                              onClick={() => { const v = customInput.trim(); apply({ customPlayers: [...state.customPlayers, v] }); setCustomInput(''); }}
                              className="shrink-0 px-3 py-2 rounded-lg bg-amber-500 text-white text-[11px] font-black cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">
                              Custom Add
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <p className="text-[11px] font-semibold text-slate-400">
            Team-e click korle player-der nam dekhabe. Gear edit-e team name, Max Strength ar member add/remove kora jabe — same person 2 team-e thakbe na. Group change shudhu Group tab theke hobe.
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
            Match order-e Group A ar Group B-er set ekta kore gap diye asbe. 3 match mile 1 set, set-er bhetore Match No 1, 2, 3. 2 match win holei set winner — final result ele oi set squeeze hoye 1 row-te Result 2-1 ba 2-0 dekhabe.
            {edit && ' Card-er Manage Teams theke Group / Team ekbar change kora jabe (3 match-ei same thakbe); match row-te click korle shudhu Winner / Result bosano jabe. Result = Team 1 point - Team 2 point (Team 2 winner hole 15-21); winner-er point 21+ ar kompokkhe 2 difference na hole save hobe na.'}
          </p>
        </div>
      )}

      {tab === 'live' && renderLive()}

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
          <div className="overflow-x-auto"><div className="relative p-6 py-10 min-w-[980px]">
            {/* Connector lines (desktop): dag tene flow dekhano, label line-er opore */}
            <svg className="block absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 1000 520" preserveAspectRatio="none" aria-hidden="true">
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
            <div className="relative grid grid-cols-3 gap-4 gap-x-24 items-center">
              <div className="space-y-16">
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
          </div>
          <p className="px-4 sm:px-6 pb-5 text-[11px] font-semibold text-slate-300/70">
            Qualifier 1: Group A Champion vs Group B Champion — winner Final-e, loser Qualifier 2-te. Eliminator: A Runner-up vs B Runner-up — winner Qualifier 2-te, loser out. Qualifier 2-r winner Final-e Winner Qualifier 1-er sathe khelbe. Winner select korte team-e click koro.
          </p>
        </div>
      )}
    </div>
  );
};
