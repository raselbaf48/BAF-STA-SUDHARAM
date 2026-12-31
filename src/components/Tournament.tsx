import React, { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Trophy, Crown, RotateCcw, Check, Settings, ChevronDown, X, Plus, CalendarDays, Clock3, Radio, Users, Layers, Swords } from 'lucide-react';
import { doc, getDoc, setDoc } from 'firebase/firestore/lite';
import { dbLite, ensureCloudAuth, isFirebaseConfigured } from '../firebase';
import { CustomDatePicker, CustomSelect, CustomTimePicker } from './CustomPickers';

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
interface LiveEvent { kind: 'point' | 'alter'; team: number; player: string; a: number; b: number; at: string; altered?: boolean; server?: string; receiver?: string; status?: 'Point' | 'Lose'; }
interface LiveMatch { a: number; b: number; serving: 'a' | 'b'; swappedA: boolean; swappedB: boolean; history: LiveEvent[]; finished: boolean; started?: boolean; firstServe?: 'a' | 'b'; aTeam?: number; bTeam?: number; }
interface TournamentSettings {
  teamSize: number; groupSize: number;
  pointsPerMatchWin: number; pointsPerSetWin: number; straightLossPenalty: number; rulesVersion: number;
  showSetPlayed: boolean; showSetWin: boolean; showSetLost: boolean; showAveragePoints: boolean;
  knockoutFormat: 'qualifier' | 'semifinal';
  winningPoints: number; winningMargin: number; pointCap: number;
}
const DEFAULT_SETTINGS: TournamentSettings = {
  teamSize: 2, groupSize: 3,
  pointsPerMatchWin: 0, pointsPerSetWin: 3, straightLossPenalty: 0, rulesVersion: 3,
  showSetPlayed: true, showSetWin: true, showSetLost: true, showAveragePoints: true,
  knockoutFormat: 'qualifier', winningPoints: 21, winningMargin: 2, pointCap: 30,
};
interface State { settings: TournamentSettings; teams: Team[]; fixtures: Fixture[]; knockout: Record<string, number>; knockoutScores: Record<string, string>; knockoutSchedule: Record<string, { date?: string; time?: string }>; customPlayers: string[]; liveMatches: Record<string, LiveMatch>; customLive: { a: string[]; b: string[] }; updatedAt: string; }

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
  const settings: TournamentSettings = { ...DEFAULT_SETTINGS, ...(p.settings && typeof p.settings === 'object' ? p.settings : {}) };
  // Rules v2 (2026-12-24): set win = 3 points, match win = no points,
  // Average Points = total scored / matches played, minus the optional
  // Straight-Loss Average Penalty (Settings, default 0).
  if (!p.settings || Number(p.settings.rulesVersion) < 2) {
    settings.pointsPerMatchWin = 0;
    settings.pointsPerSetWin = 3;
  }
  // Rules v3: penalty system returns as a Settings option, default 0 so
  // nothing applies until it is set and saved there. Any penalty value
  // saved by the short-lived earlier version is reset to 0 once.
  if (!p.settings || Number(p.settings.rulesVersion) < 3) {
    settings.straightLossPenalty = 0;
    settings.rulesVersion = 3;
  }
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
  // Knockout stage date/time (per stage key: qualifier1 / eliminator /
  // qualifier2 / grandFinal), set from the Fixtures card gear like group sets.
  const knockoutSchedule: State['knockoutSchedule'] = {};
  if (p.knockoutSchedule && typeof p.knockoutSchedule === 'object') {
    for (const [k, v] of Object.entries<any>(p.knockoutSchedule)) {
      if (v && typeof v === 'object') knockoutSchedule[k] = { date: typeof v.date === 'string' ? v.date : '', time: typeof v.time === 'string' ? v.time : '' };
    }
  }
  const isGroupFormat = p.format === FORMAT && Array.isArray(p.fixtures)
    && p.fixtures.every((f: any) => f && (f.group === 'A' || f.group === 'B') && f.setKey && f.matchInSet);
  if (isGroupFormat) {
    return { settings, teams, fixtures: p.fixtures, knockout: p.knockout || {}, knockoutScores: p.knockoutScores || {}, knockoutSchedule, customPlayers: Array.isArray(p.customPlayers) ? p.customPlayers.map(String) : [], liveMatches: (p.liveMatches && typeof p.liveMatches === 'object') ? p.liveMatches : {}, customLive: (p.customLive && Array.isArray(p.customLive.a) && Array.isArray(p.customLive.b)) ? p.customLive : { a: ['', ''], b: ['', ''] }, updatedAt: String(p.updatedAt || '') };
  }
  // Old single-league / winners-only data: keep team names, reset fixtures.
  return { settings, teams, fixtures: buildFixtures(teams), knockout: {}, knockoutScores: {}, knockoutSchedule: {}, customPlayers: Array.isArray(p.customPlayers) ? p.customPlayers.map(String) : [], liveMatches: (p.liveMatches && typeof p.liveMatches === 'object') ? p.liveMatches : {}, customLive: (p.customLive && Array.isArray(p.customLive.a) && Array.isArray(p.customLive.b)) ? p.customLive : { a: ['', ''], b: ['', ''] }, updatedAt: String(p.updatedAt || '') };
}

function loadState(): State {
  const base: State = { settings: DEFAULT_SETTINGS, teams: DEFAULT_TEAMS, fixtures: buildFixtures(DEFAULT_TEAMS), knockout: {}, knockoutScores: {}, knockoutSchedule: {}, customPlayers: [], liveMatches: {}, customLive: { a: ['', ''], b: ['', ''] }, updatedAt: '' };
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
  { id: 'live', label: 'Live Match' },
  { id: 'points', label: 'Points Table' },
  { id: 'knockout', label: 'Knockout' },
];

export const Tournament: React.FC<{ airmen?: { rank: string; name: string; fullName?: string; active?: boolean; serNo?: number; seniority?: number }[]; role?: string; active?: boolean }> = ({ airmen = [], role, active = true }) => {
  // Only Super Admin / Admin (incl. Master/Owner) can edit the tournament;
  // normal Users are view-only (no gear, settings, or point buttons).
  const canEdit = role === 'ADMIN' || role === 'SUPER_ADMIN' || role === 'OWNER' || role === 'master_owner';
  const [tab, setTab] = useState<Tab>('overview');
  // Edit mode is switched on/off only from Tournament Settings (no Edit
  // button on any tab). It enables Teams/Group editing; Fixtures are
  // edited per card via the gear icon on each card.
  const [editMode, setEditMode] = useState(false);
  const edit = canEdit && editMode && (tab === 'teams' || tab === 'group');
  const [cardEditKey, setCardEditKey] = useState<string | null>(null);
  const [expandedTeam, setExpandedTeam] = useState<number | null>(null);
  const [expandedSets, setExpandedSets] = useState<Set<string>>(new Set());
  const [state, setState] = useState<State>(loadState);
  // Voice announcement reaches every device currently INSIDE the Tournament
  // option: a point scored on another device arrives via the cloud poll
  // below and is announced here too. Visited tabs stay mounted (hidden) in
  // App.tsx, so `active` — not mount — decides "inside Tournament".
  const activeRef = useRef(active);
  activeRef.current = active;
  const stateRef = useRef(state);
  stateRef.current = state;
  const remoteAnnounceRef = useRef<((prev: State, cloud: State) => void) | null>(null);
  // First cloud snapshot after entering is only a baseline: points scored
  // before this device opened Tournament are never replayed.
  const cloudBaselineRef = useRef(false);
  const { teams, fixtures, knockout, knockoutScores } = state;
  const knockoutSchedule = state.knockoutSchedule || {};
  const settings: TournamentSettings = { ...DEFAULT_SETTINGS, ...(state.settings || {}) };
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Settings are edited as a draft: nothing applies until Save is pressed;
  // Cancel / close discards the draft.
  const [settingsDraft, setSettingsDraft] = useState<TournamentSettings | null>(null);
  const [editDraft, setEditDraft] = useState(false);
  const openSettings = () => { if (!canEdit) return; setSettingsDraft({ ...settings }); setEditDraft(editMode); setSettingsOpen(true); };
  const closeSettings = () => { setSettingsOpen(false); setSettingsDraft(null); };
  const teamById = (id?: number | null) => teams.find((t) => t.id === id) || null;
  const teamName = (id?: number | null, ph = '—') => teamById(id)?.name || ph;

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ format: FORMAT, ...state })); } catch { /* ignore */ }
  }, [state]);

  const pushCloud = (next: State) => {
    if (!canEdit) return; // view-only users never write tournament data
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
          tournament: JSON.stringify({ format: FORMAT, settings: next.settings, teams: next.teams, fixtures: next.fixtures, knockout: next.knockout, knockoutScores: next.knockoutScores, knockoutSchedule: next.knockoutSchedule || {}, customPlayers: next.customPlayers, liveMatches: next.liveMatches, customLive: next.customLive }),
          updatedAt: next.updatedAt,
        }, { merge: true });
      } catch (e) { console.warn('[Tournament] cloud push failed (kept local):', e); }
    })();
  };


  // A fresh device seeds default "Team 1..6" names; if cloud teams were
  // renamed on another device, cloud must win even if this device's local
  // updatedAt happens to be newer (e.g. PC opened Tournament before sync).
  const isDefaultTeamNames = (st: State) => st.teams.every((t) => /^Team \d+$/.test(t.name.trim()));
  const cloudWins = (cloud: State, cloudUpdated: string, cur: State) =>
    cloudUpdated > cur.updatedAt ||
    (isDefaultTeamNames(cur) && !isDefaultTeamNames(cloud));

  useEffect(() => {
    if (!isFirebaseConfigured || !dbLite) return;
    void (async () => {
      try {
        if (!(await ensureCloudAuth())) return;
        const snap = await getDoc(doc(dbLite, 'app_settings', 'badminton_v1'));
        if (!snap.exists()) {
          cloudBaselineRef.current = true;
          setState((cur) => { if (cur.updatedAt) pushCloud(cur); return cur; });
          return;
        }
        const c: any = snap.data();
        const cloudUpdated = String(c.updatedAt || '');
        let cloud: State | null = null;
        if (c.tournament) {
          cloud = normalise({ ...JSON.parse(c.tournament), updatedAt: cloudUpdated });
        }
        const cur = stateRef.current;
        if (cloud && cloudWins(cloud, cloudUpdated, cur)) {
          if (cloudBaselineRef.current) remoteAnnounceRef.current?.(cur, cloud);
          setState(cloud);
        } else if (cur.updatedAt > cloudUpdated && !isDefaultTeamNames(cur)) pushCloud(cur);
        cloudBaselineRef.current = true;
      } catch (e) { console.warn('[Tournament] cloud pull failed (kept local):', e); }
    })();
    // Realtime refresh: another device scoring a Live Match pushes to the
    // same cloud document; poll it so Overview/Live scores update without
    // a reload. Newer updatedAt wins, so local edits are never overwritten.
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          if (!(await ensureCloudAuth())) return;
          const snap = await getDoc(doc(dbLite, 'app_settings', 'badminton_v1'));
          if (!snap.exists()) return;
          const c: any = snap.data();
          const cloudUpdated = String(c.updatedAt || '');
          if (!c.tournament) return;
          const cloud = normalise({ ...JSON.parse(c.tournament), updatedAt: cloudUpdated });
          if (!cloud) return;
          const cur = stateRef.current;
          if (cloudWins(cloud, cloudUpdated, cur)) {
            // Point scored on another device: announce it here as well,
            // but only while this device is inside the Tournament option
            // (checked again in the handler) and never for the baseline.
            if (cloudBaselineRef.current) remoteAnnounceRef.current?.(cur, cloud);
            setState(cloud);
          }
          cloudBaselineRef.current = true;
        } catch { /* keep local */ }
      })();
    }, 2000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const apply = (patch: Partial<State>) => {
    if (!canEdit) return;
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
    // Fixtures are ordered by date, then time. Sets without a date keep
    // their alternating Group A/B order after the dated sets.
    const dateOf = (st: SetInfo) => st.matches.find((m) => m.date)?.date || '';
    const minsOf = (st: SetInfo) => {
      const t = st.matches.find((m) => m.time)?.time || '';
      const m = /^\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])?\s*$/.exec(t);
      if (!m) return Number.MAX_SAFE_INTEGER;
      let h = Number(m[1]); const ap = m[3]?.toUpperCase();
      if (ap === 'PM' && h < 12) h += 12;
      if (ap === 'AM' && h === 12) h = 0;
      return h * 60 + Number(m[2]);
    };
    return interleaved
      .map((st, i) => ({ st, i }))
      .sort((x, y) => {
        const dx = dateOf(x.st); const dy = dateOf(y.st);
        if (dx && dy) return dx.localeCompare(dy) || minsOf(x.st) - minsOf(y.st) || x.i - y.i;
        if (dx) return -1;
        if (dy) return 1;
        return x.i - y.i;
      })
      .map(({ st }) => st);
  }, [fixtures]);

  // ---- standings per group + Average Points ----
  const standingsOf = (g: Group) => {
    const rows = teams.filter((t) => t.group === g).map((t) => ({
      team: t, setPlayed: 0, setWin: 0, setLost: 0, straightLosses: 0, matchWin: 0, matchPlayed: 0, scored: 0, points: 0, pf: 0, pa: 0,
    }));
    const byId = new Map<number, typeof rows[number]>(rows.map((r) => [r.team.id, r]));
    for (const s of sets.filter((x) => x.group === g && x.decided)) {
      const ra = byId.get(s.a); const rb = byId.get(s.b);
      if (ra) ra.setPlayed++;
      if (rb) rb.setPlayed++;
      const w = s.winner != null ? byId.get(s.winner) : undefined;
      if (w) { w.setWin++; w.points += settings.pointsPerSetWin; }
      const l = s.winner != null ? byId.get(s.winner === s.a ? s.b : s.a) : undefined;
      if (l) { l.setLost++; if (Math.min(s.winsA, s.winsB) === 0) l.straightLosses++; }
    }
    for (const f of fixtures.filter((x) => x.group === g)) {
      if (f.winner !== f.a && f.winner !== f.b) continue;
      const loser = f.winner === f.a ? f.b : f.a;
      const rw = byId.get(f.winner); const rl = byId.get(loser);
      if (!rw || !rl) continue;
      rw.matchWin++; rw.points += settings.pointsPerMatchWin; rw.matchPlayed++; rl.matchPlayed++;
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
      // Avg = total points scored / matches played, minus the Settings
      // Straight-Loss Average Penalty for each straight 0-2 set loss
      // (default penalty 0 = no deduction). Ranking: Point, then Avg.
      .map((r) => ({ ...r, avgPoints: r.matchPlayed ? r.pf / r.matchPlayed - (settings.straightLossPenalty || 0) * r.straightLosses : 0 }))
      .sort((x, y) => y.points - x.points || (settings.showAveragePoints ? y.avgPoints - x.avgPoints : 0) || x.team.id - y.team.id);
  };
  // settings MUST be a dependency: Points/Average Points are computed
  // from settings, so a Settings Save
  // has to recompute the table immediately.
  const standingsA = useMemo(() => standingsOf('A'), [teams, fixtures, sets, settings]); // eslint-disable-line react-hooks/exhaustive-deps
  const standingsB = useMemo(() => standingsOf('B'), [teams, fixtures, sets, settings]); // eslint-disable-line react-hooks/exhaustive-deps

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
  // Knockout stages are also three-match sets like the group stage:
  // Match 1/2/3 stored as `${stage}-m1..m3` in knockout/knockoutScores,
  // first to win two matches wins the set (third match not needed at
  // 2-0). knockout[stage] / knockoutScores[stage] hold the set winner /
  // set score (e.g. 2-1) for the bracket and Fixtures card.
  const koMatchKey = (k: string, n: number) => `${k}-m${n}`;
  const koSetWins = (k: string, a: number | null, b: number | null, map: Record<string, number> = knockout) => ({
    winsA: [1, 2, 3].filter((n) => a != null && map[koMatchKey(k, n)] === a).length,
    winsB: [1, 2, 3].filter((n) => b != null && map[koMatchKey(k, n)] === b).length,
  });
  const syncKoAggregate = (next: Record<string, number>, scores: Record<string, string>, k: string, a: number | null, b: number | null) => {
    const { winsA, winsB } = koSetWins(k, a, b, next);
    if (winsA >= 2 && a != null) next[k] = a;
    else if (winsB >= 2 && b != null) next[k] = b;
    else delete next[k];
    if (winsA + winsB > 0) scores[k] = `${winsA}-${winsB}`;
    else delete scores[k];
  };
  const validWinner = (k: string, a: number | null, b: number | null) => {
    const { winsA, winsB } = koSetWins(k, a, b);
    if (winsA >= 2) return a;
    if (winsB >= 2) return b;
    if (winsA + winsB > 0) return null; // set in progress, not decided yet
    const w = knockout[k];
    return w != null && (w === a || w === b) ? w : null;
  };
  const isSemi = settings.knockoutFormat === 'semifinal';
  const qualifier1 = isSemi ? { a: aChampion, b: bRunner } : { a: aChampion, b: bChampion };
  const eliminator = isSemi ? { a: bChampion, b: aRunner } : { a: aRunner, b: bRunner };
  const qualifier1Winner = validWinner('qualifier1', qualifier1.a, qualifier1.b);
  const qualifier1Loser = qualifier1Winner == null ? null
    : qualifier1Winner === qualifier1.a ? qualifier1.b : qualifier1.a;
  const eliminatorWinner = validWinner('eliminator', eliminator.a, eliminator.b);
  const qualifier2 = { a: qualifier1Loser, b: eliminatorWinner };
  const qualifier2Winner = validWinner('qualifier2', qualifier2.a, qualifier2.b);
  const final = isSemi ? { a: qualifier1Winner, b: eliminatorWinner } : { a: qualifier1Winner, b: qualifier2Winner };
  const champion = validWinner('grandFinal', final.a, final.b);

  const setKnockoutWinner = (k: string, teamId: number) => {
    // Bracket click = manual set-winner override: clear the per-match
    // results so the set is decided by this pick alone.
    const next = { ...knockout };
    const scores = { ...knockoutScores };
    [1, 2, 3].forEach((n) => { delete next[koMatchKey(k, n)]; delete scores[koMatchKey(k, n)]; });
    if (next[k] === teamId) { delete next[k]; delete scores[k]; }
    else { delete scores[k]; next[k] = teamId; }
    apply({ knockout: next, knockoutScores: scores });
  };
  // Fixtures Match rows for knockout stages (after group sets, Match 7-10):
  // teams auto from standings/knockout winners; winner/result editable in
  // Fixtures edit mode with same validation; syncs with Knockout picks.
  const koStages = isSemi ? [
    { key: 'qualifier1', label: 'Semi Final 1', a: qualifier1.a, b: qualifier1.b, aPh: 'Group A Champion', bPh: 'Group B Runner-up' },
    { key: 'eliminator', label: 'Semi Final 2', a: eliminator.a, b: eliminator.b, aPh: 'Group B Champion', bPh: 'Group A Runner-up' },
    { key: 'grandFinal', label: 'Final', a: final.a, b: final.b, aPh: 'Winner Semi Final 1', bPh: 'Winner Semi Final 2' },
  ] : [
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
    const stageKey = key.replace(/-m[123]$/, '');
    if (stageKey !== key) syncKoAggregate(next, scores, stageKey, a, b);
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
  // Professional manage: group/teams change once per set (set-level
  // "Manage Teams" panel); each match row edits Winner + Result only.
  interface FixtureDraft { id: string; winner: string; score: string; origWinner: string; origScore: string; }
  const [draft, setDraft] = useState<FixtureDraft | null>(null);
  const [draftError, setDraftError] = useState('');
  const startEditFixture = (f: Fixture) => {
    setDraftError('');
    setDraft({ id: f.id, winner: f.winner ? String(f.winner) : '', score: f.score.replace('/', '-'), origWinner: f.winner ? String(f.winner) : '', origScore: f.score.replace('/', '-') });
  };
  interface SetDraft { key: string; group: Group; a: number | null; b: number | null; }
  const [manageDraft, setManageDraft] = useState<SetDraft | null>(null);

  // Result format: Team 1 points - Team 2 points (the team on the right
  // is right of the dash). The winner must have 21+ points and at least a
  // 2-point margin, and must match the higher score. Invalid entries warn
  // and are not saved.
  const validateScore = (score: string, winnerId: number | null, a: number, b: number): string => {
    if (!score) return '';
    const sc = parseScore(score);
    if (!sc) return 'Use the format Team 1 points - Team 2 points (for example 21-15, or 15-21 if Team 2 won).';
    const [pa, pb] = sc;
    if (winnerId != null && winnerId !== a && winnerId !== b) return 'The winner must be one of the two teams in this match.';
    if (winnerId != null) {
      const winnerPoint = winnerId === a ? pa : pb;
      const loserPoint = winnerId === a ? pb : pa;
      if (winnerPoint <= loserPoint) {
        return `If ${teamName(winnerId)} won, that team must have the higher score. Enter the result as Team 1 - Team 2 — for a ${teamName(b)} win, use a score such as ${pb > pa ? score : `${Math.min(pa, pb)}-${Math.max(pa, pb)}`}.`;
      }
      if (!((winnerPoint >= settings.winningPoints && winnerPoint - loserPoint >= settings.winningMargin) || winnerPoint === settings.pointCap)) {
        return `The winner must score at least ${settings.winningPoints} points with a margin of at least ${settings.winningMargin} points.`;
      }
      return '';
    }
    const hi = Math.max(pa, pb); const lo = Math.min(pa, pb);
    if (!((hi >= settings.winningPoints && hi - lo >= settings.winningMargin) || hi === settings.pointCap)) {
      return `The winner must score at least ${settings.winningPoints} points with a margin of at least ${settings.winningMargin} points.`;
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
    // If a score is entered, the selected winner must match the higher
    // score; otherwise warn and do not save.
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
    if (err) { setDraftError(err); return; } // invalid: warn, do not save
    setDraftError('');
    // Save a previously blocked winner selection together with the score.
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
      <button type="button" disabled={teamId == null || !canEdit}
        onClick={() => canEdit && teamId != null && setKnockoutWinner(matchKey, teamId)}
        style={{ ...barClip, background: isWinner
          ? 'linear-gradient(90deg,#064e3b 0%,#047857 55%,#059669 100%)'
          : teamId != null
            ? 'linear-gradient(90deg,#f1f5f9 0%,#dbe3ec 60%,#c3cedd 100%)'
            : 'rgba(148,163,184,0.14)' }}
        className={`w-full text-left pl-4 pr-7 py-3 font-black text-xs sm:text-sm tracking-wide transition-all ${
          isWinner ? 'text-white shadow-lg shadow-emerald-950/50'
            : teamId != null ? `text-slate-900 ${canEdit ? 'hover:brightness-105 cursor-pointer' : 'cursor-default'} ${isLoser ? 'opacity-45 saturate-50' : ''}`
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
          <span className={`text-[11px] sm:text-xs font-black uppercase tracking-[0.22em] ${matchKey === 'grandFinal' ? 'text-amber-300' : 'text-slate-100'}`}>{title}{(() => { const w = koSetWins(matchKey, a, b); return w.winsA + w.winsB > 0 ? ` • ${w.winsA}-${w.winsB}` : ''; })()}</span>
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
        Group {g}{done ? (isSemi ? ' — Complete: Champion and Runner-up to Semi Finals' : ' — Complete: Champion to Qualifier 1, Runner-up to Eliminator') : ''}
      </h3>
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full table-fixed text-[11px] sm:text-sm font-bold text-slate-800 dark:text-slate-100">
            <colgroup>
              <col className="w-[15%]" /><col className="w-[19%]" />
              {settings.showSetPlayed && <col className="w-[13%]" />}
              {settings.showSetWin && <col className="w-[11%]" />}
              {settings.showSetLost && <col className="w-[11%]" />}
              <col className="w-[12%]" />
              {settings.showAveragePoints && <col className="w-[17%]" />}
            </colgroup>
            <thead>
              <tr className="text-left text-white bg-emerald-700 dark:bg-emerald-800">
                <th className="px-1.5 sm:px-3 py-2.5">Position</th>
                <th className="px-1.5 sm:px-3 py-2.5">Team</th>
                {settings.showSetPlayed && <th className="px-1.5 sm:px-3 py-2.5 text-center">Set Played</th>}
                {settings.showSetWin && <th className="px-1.5 sm:px-3 py-2.5 text-center">Win</th>}
                {settings.showSetLost && <th className="px-1.5 sm:px-3 py-2.5 text-center">Lost</th>}
                <th className="px-1.5 sm:px-3 py-2.5 text-center">Point</th>
                {settings.showAveragePoints && <th className="px-1.5 sm:px-3 py-2.5 text-center">Avg</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.team.id} className={`border-t border-slate-100 dark:border-slate-800 ${i < 2 ? 'bg-emerald-50/70 dark:bg-emerald-900/20' : ''}`}>
                  <td className="px-1.5 sm:px-3 py-2.5 font-black text-emerald-700 dark:text-emerald-300">{g}{i + 1}</td>
                  <td className="px-1.5 sm:px-3 py-2.5 break-words">{r.team.name}</td>
                  {settings.showSetPlayed && <td className="px-1.5 sm:px-3 py-2.5 text-center">{r.setPlayed}</td>}
                  {settings.showSetWin && <td className="px-1.5 sm:px-3 py-2.5 text-center">{r.setWin}</td>}
                  {settings.showSetLost && <td className="px-1.5 sm:px-3 py-2.5 text-center">{r.setLost}</td>}
                  <td className="px-1.5 sm:px-3 py-2.5 text-center font-black">{r.points}</td>
                  {settings.showAveragePoints && <td className="px-1.5 sm:px-3 py-2.5 text-center font-black text-emerald-700 dark:text-emerald-300">
                    {r.avgPoints.toFixed(2)}
                  </td>}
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
  // Knockout stage date/time — same gear-edit pattern as group sets,
  // stored per stage key in knockoutSchedule (localStorage + cloud sync
  // ride along with the rest of the tournament state).
  const koDateOf = (key: string) => knockoutSchedule[key]?.date || '';
  const koTimeOf = (key: string) => knockoutSchedule[key]?.time || '';
  const setKoDateTime = (key: string, patch: { date?: string; time?: string }) =>
    apply({ knockoutSchedule: { ...knockoutSchedule, [key]: { ...knockoutSchedule[key], ...patch } } });
  const fmtDate = (iso: string) => {
    if (!iso) return '';
    const d = new Date(`${iso}T00:00:00`);
    return isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' });
  };
  // Parse any stored time form ("19:30", "7:30 PM", "7:30 pm", "19:30:00")
  // to minutes after midnight so sorting is truly chronological — string
  // compare breaks on unpadded / 12-hour values ("9:30" vs "19:30").
  const timeMinutes = (t: string): number => {
    const m = /^\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])?\s*$/.exec(t || '');
    if (!m) return Number.MAX_SAFE_INTEGER;
    let h = Number(m[1]); const min = Number(m[2]);
    const ap = m[3]?.toUpperCase();
    if (ap === 'PM' && h < 12) h += 12;
    if (ap === 'AM' && h === 12) h = 0;
    return h * 60 + min;
  };
  const fmtTime = (t: string) => {
    if (!t) return '';
    const mins = timeMinutes(t);
    if (mins === Number.MAX_SAFE_INTEGER) return t;
    const h = Math.floor(mins / 60); const m = mins % 60;
    return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
  };
  const todayIso = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
  const datedSets = sets.filter((st) => setDateOf(st)).sort((x, y) => setDateOf(x).localeCompare(setDateOf(y)) || timeMinutes(setTimeOf(x)) - timeMinutes(setTimeOf(y)));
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
    // Fixtures show team names only — no player names or initials avatars
    // (that would duplicate the same information).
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
        const cardEditing = canEdit && cardEditKey === st.key;
        const editingSet = cardEditing && draft != null && st.matches.some((m) => m.id === draft.id);
        const expanded = expandedSets.has(st.key);
        const squeezed = st.decided && !cardEditing && !expanded;
        return (
          <article key={st.key} className="overflow-hidden rounded-[22px] bg-gradient-to-b from-white via-white to-slate-100 dark:from-slate-800 dark:via-slate-900 dark:to-slate-950 ring-1 ring-slate-300/80 dark:ring-slate-700 border-b-4 border-slate-300/70 dark:border-black/60 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),inset_0_-10px_18px_-12px_rgba(15,23,42,0.35),0_22px_35px_-20px_rgba(15,23,42,0.55),0_10px_18px_-12px_rgba(15,23,42,0.45)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.14),inset_0_-10px_18px_-12px_rgba(0,0,0,0.8),0_22px_35px_-18px_rgba(0,0,0,0.9)]">
            {/* Card header */}
            <div className="flex flex-wrap items-center gap-2 px-3.5 sm:px-5 pt-3">
              {chip(`Set - ${String(setIdx + 1).padStart(2, '0')}`)}
              {!cardEditing && (setDateOf(st) || setTimeOf(st)) && (
                <span className="text-[11px] sm:text-xs font-black text-slate-500 dark:text-slate-300">
                  {[fmtDate(setDateOf(st)), fmtTime(setTimeOf(st))].filter(Boolean).join(' • ')}
                </span>
              )}
              {cardEditing && (
                <span className="flex items-center gap-1.5">
                  <CustomDatePicker  aria-label="Match date" value={setDateOf(st)}
                    onChange={(e) => setSetDateTime(st, { date: e.target.value })}
                    className="rounded-lg bg-white dark:bg-slate-800 px-2 py-1.5 text-[11px] sm:text-xs font-bold text-slate-800 dark:text-slate-100 ring-1 ring-slate-200 dark:ring-slate-700" />
                  <CustomTimePicker  aria-label="Match time" value={setTimeOf(st)}
                    onChange={(e) => setSetDateTime(st, { time: e.target.value })}
                    className="rounded-lg bg-white dark:bg-slate-800 px-2 py-1.5 text-[11px] sm:text-xs font-bold text-slate-800 dark:text-slate-100 ring-1 ring-slate-200 dark:ring-slate-700" />
                </span>
              )}
              {cardEditing && (
                <button type="button" onClick={() => setManageDraft(manageDraft?.key === st.key ? null : { key: st.key, group: st.group, a: st.a, b: st.b })}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[9px] sm:text-[10px] font-black uppercase tracking-[0.14em] ring-1 cursor-pointer ${manageDraft?.key === st.key ? 'bg-emerald-600 text-white ring-emerald-600' : 'bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-300 ring-slate-200 dark:ring-slate-700 hover:text-emerald-700'}`}>
                  <Settings className="h-3 w-3" /> Manage Teams
                </button>
              )}
              <span className="ml-auto flex items-center gap-1.5">
                {st.decided && !cardEditing && (
                  <ChevronDown className={`h-4 w-4 text-slate-400 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
                )}
                {chip(`Group ${st.group}`)}
                {canEdit && (
                <button type="button" title={cardEditing ? 'Close card edit' : 'Edit this set'} aria-label={cardEditing ? 'Close card edit' : 'Edit this set'} aria-pressed={cardEditing}
                  onClick={(e) => { e.stopPropagation(); if (cardEditing) { setCardEditKey(null); setDraft(null); setManageDraft(null); setDraftError(''); } else setCardEditKey(st.key); }}
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ring-1 cursor-pointer transition-colors ${cardEditing ? 'bg-emerald-600 text-white ring-emerald-600 shadow-md shadow-emerald-600/30' : 'bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-300 ring-slate-200 dark:ring-slate-700 hover:text-emerald-700 hover:ring-emerald-600/40'}`}>
                  <Settings className={`h-4 w-4 ${cardEditing ? 'animate-[spin_3s_linear_infinite]' : ''}`} />
                </button>
                )}
              </span>
            </div>
            {cardEditing && manageDraft?.key === st.key && (
              <div className="mx-3 mt-3 rounded-2xl border border-emerald-600/20 bg-emerald-600/[0.04] dark:bg-emerald-400/[0.06] px-3.5 sm:px-5 py-3" onClick={(e) => e.stopPropagation()}>
                <div className="grid grid-cols-3 gap-2.5">
                  <span>
                    <span className={labelCls}>Group</span>
                    <CustomSelect value={manageDraft.group} aria-label="Group" onChange={(e) => onSetGroup(e.target.value as Group)} className={selectCls}>
                      <option value="A">Group A</option>
                      <option value="B">Group B</option>
                    </CustomSelect>
                  </span>
                  {(['a', 'b'] as const).map((sideKey) => (
                    <span key={sideKey}>
                      <span className={labelCls}>{sideKey === 'a' ? 'Team 1' : 'Team 2'}</span>
                      <CustomSelect value={manageDraft[sideKey] ?? ''} aria-label={sideKey === 'a' ? 'Team 1' : 'Team 2'}
                        onChange={(e) => onSetTeam(sideKey, e.target.value ? Number(e.target.value) : null, st.matches[0].id)} className={selectCls}>
                        <option value="">— Team —</option>
                        {teams.filter((t) => t.group === manageDraft.group).map((t) => (
                          <option key={t.id} value={t.id} disabled={manageDraft[sideKey === 'a' ? 'b' : 'a'] === t.id}>{t.name}</option>
                        ))}
                      </CustomSelect>
                    </span>
                  ))}
                </div>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <p className="text-[10px] sm:text-[11px] font-semibold text-slate-400">Changing the teams once applies to all 3 matches in this set.</p>
                  <button type="button" onClick={() => setManageDraft(null)} className="shrink-0 rounded-lg px-4 py-2 text-xs font-black text-white bg-emerald-600 shadow-md shadow-emerald-600/30 cursor-pointer">Save</button>
                </div>
              </div>
            )}
            {/* Matchup */}
            <div
              role={st.decided && !cardEditing ? 'button' : undefined}
              aria-expanded={st.decided && !cardEditing ? expanded : undefined}
              title={st.decided && !cardEditing ? (expanded ? 'Hide match results' : 'View match results') : undefined}
              onClick={() => {
                if (st.decided && !cardEditing) {
                  setExpandedSets((prev) => { const next = new Set(prev); if (next.has(st.key)) next.delete(st.key); else next.add(st.key); return next; });
                }
              }}
              className={`grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-3.5 sm:px-5 py-3.5 ${st.decided && !cardEditing ? 'cursor-pointer' : ''}`}>
              {side(st.a, 'left', st.winner === st.a)}
              {st.decided && !editingSet ? centre(`${st.winsA}-${st.winsB}`, 'Result', true) : centre('VS')}
              {side(st.b, 'right', st.winner === st.b)}
            </div>
            {squeezed ? null : (
              <div className="mx-3 mb-3 overflow-hidden rounded-2xl bg-gradient-to-b from-slate-50 to-slate-100/70 dark:from-slate-800/70 dark:to-slate-950/60 ring-1 ring-slate-200/80 dark:ring-slate-800 shadow-[inset_0_2px_6px_rgba(15,23,42,0.10),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[inset_0_2px_8px_rgba(0,0,0,0.55)]">
                <div className="grid grid-cols-[52px_1fr_auto] sm:grid-cols-[64px_1fr_auto] items-center gap-2 px-3.5 sm:px-5 py-2 bg-slate-900/[0.04] dark:bg-white/[0.04] border-b border-slate-200/70 dark:border-slate-800 text-[9px] sm:text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">
                  <span>Match</span><span>Winner</span><span className="text-right">Result</span>
                </div>
                {st.matches.map((f, mi) => {
                  const notNeeded = !f.winner && st.decided && Math.min(st.winsA, st.winsB) === 0;
                  const editingRow = cardEditing && draft?.id === f.id;
                  const score = f.score ? f.score.replace('/', '-') : '';
                  return (
                    <Fragment key={f.id}>
                      <div
                        onClick={() => { if (cardEditing && draft?.id !== f.id) startEditFixture(f); }}
                        className={`grid grid-cols-[52px_1fr_auto] sm:grid-cols-[64px_1fr_auto] items-center gap-2 px-3.5 sm:px-5 py-2.5 ${mi > 0 ? 'border-t border-slate-50 dark:border-slate-800/60' : ''} ${notNeeded && !editingRow ? 'opacity-40' : ''} ${editingRow ? 'bg-emerald-600/[0.04] dark:bg-emerald-400/[0.06]' : ''} ${cardEditing ? 'cursor-pointer' : ''}`}>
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
                              <CustomSelect value={draft.winner} aria-label="Winner" onChange={(e) => onDraftWinner(e.target.value)} className={selectCls}>
                                <option value="">— Winner —</option>
                                <option value={f.a}>{teamName(f.a)}</option>
                                <option value={f.b}>{teamName(f.b)}</option>
                              </CustomSelect>
                            </span>
                            <span>
                              <span className={labelCls}>Result</span>
                              <input value={draft.score} aria-label="Result" inputMode="numeric" placeholder="21-15"
                                onChange={(e) => onDraftScore(e.target.value)} onBlur={() => commitScore(draft.score)}
                                className={`${selectCls} text-center tabular-nums`} />
                            </span>
                          </div>
                          {draftError && (
                            <p role="alert" className="mt-2.5 rounded-lg bg-red-50 dark:bg-red-900/25 px-3 py-2 text-[11px] sm:text-xs font-bold text-red-700 dark:text-red-300">⚠ {draftError} Not saved.</p>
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
        const { winsA, winsB } = koSetWins(st.key, st.a, st.b);
        const cardEditing = canEdit && cardEditKey === `ko:${st.key}`;
        return (
          <article key={st.key} className="overflow-hidden rounded-[22px] bg-gradient-to-b from-white via-white to-slate-100 dark:from-slate-800 dark:via-slate-900 dark:to-slate-950 ring-1 ring-amber-500/40 dark:ring-slate-700 border-b-4 border-slate-300/70 dark:border-black/60 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),inset_0_-10px_18px_-12px_rgba(15,23,42,0.35),0_22px_35px_-20px_rgba(15,23,42,0.55),0_10px_18px_-12px_rgba(15,23,42,0.45)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.14),inset_0_-10px_18px_-12px_rgba(0,0,0,0.8),0_22px_35px_-18px_rgba(0,0,0,0.9)]">
            <div className="flex flex-wrap items-center gap-2 px-3.5 sm:px-5 pt-3">
              {chip(st.label, true)}
              {!cardEditing && (koDateOf(st.key) || koTimeOf(st.key)) && (
                <span className="text-[11px] sm:text-xs font-black text-slate-500 dark:text-slate-300">
                  {[fmtDate(koDateOf(st.key)), fmtTime(koTimeOf(st.key))].filter(Boolean).join(' • ')}
                </span>
              )}
              {cardEditing && (
                <span className="flex items-center gap-1.5">
                  <CustomDatePicker  aria-label="Match date" value={koDateOf(st.key)}
                    onChange={(e) => setKoDateTime(st.key, { date: e.target.value })}
                    className="rounded-lg bg-white dark:bg-slate-800 px-2 py-1.5 text-[11px] sm:text-xs font-bold text-slate-800 dark:text-slate-100 ring-1 ring-slate-200 dark:ring-slate-700" />
                  <CustomTimePicker  aria-label="Match time" value={koTimeOf(st.key)}
                    onChange={(e) => setKoDateTime(st.key, { time: e.target.value })}
                    className="rounded-lg bg-white dark:bg-slate-800 px-2 py-1.5 text-[11px] sm:text-xs font-bold text-slate-800 dark:text-slate-100 ring-1 ring-slate-200 dark:ring-slate-700" />
                </span>
              )}
              {canEdit && (
              <button type="button" title={cardEditing ? 'Close card edit' : 'Edit this set'} aria-label={cardEditing ? 'Close card edit' : 'Edit this set'} aria-pressed={cardEditing}
                onClick={(e) => { e.stopPropagation(); if (cardEditing) { setCardEditKey(null); setKoDraft(null); setKoError(''); } else setCardEditKey(`ko:${st.key}`); }}
                className={`ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-full ring-1 cursor-pointer transition-colors ${cardEditing ? 'bg-emerald-600 text-white ring-emerald-600 shadow-md shadow-emerald-600/30' : 'bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-300 ring-slate-200 dark:ring-slate-700 hover:text-emerald-700 hover:ring-emerald-600/40'}`}>
                <Settings className={`h-4 w-4 ${cardEditing ? 'animate-[spin_3s_linear_infinite]' : ''}`} />
              </button>
              )}
            </div>
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-3.5 sm:px-5 py-3.5">
              {side(st.a, 'left', winner != null && winner === st.a, st.aPh)}
              {winner != null ? centre(`${winsA}-${winsB}`, 'Result', true) : centre('VS')}
              {side(st.b, 'right', winner != null && winner === st.b, st.bPh)}
            </div>
            <div className="mx-3 mb-3 overflow-hidden rounded-2xl bg-gradient-to-b from-slate-50 to-slate-100/70 dark:from-slate-800/70 dark:to-slate-950/60 ring-1 ring-slate-200/80 dark:ring-slate-800 shadow-[inset_0_2px_6px_rgba(15,23,42,0.10),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[inset_0_2px_8px_rgba(0,0,0,0.55)]">
              <div className="grid grid-cols-[52px_1fr_auto] sm:grid-cols-[64px_1fr_auto] items-center gap-2 px-3.5 sm:px-5 py-2 bg-slate-900/[0.04] dark:bg-white/[0.04] border-b border-slate-200/70 dark:border-slate-800 text-[9px] sm:text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">
                <span>Match</span><span>Winner</span><span className="text-right">Result</span>
              </div>
              {[1, 2, 3].map((n) => {
                const mk = koMatchKey(st.key, n);
                const mw = knockout[mk] != null && (knockout[mk] === st.a || knockout[mk] === st.b) ? knockout[mk] : null;
                const mScore = (knockoutScores[mk] || '').replace('/', '-');
                const notNeeded = !mw && winner != null;
                const editingRow = cardEditing && koDraft?.key === mk && st.a != null && st.b != null;
                return (
                  <Fragment key={mk}>
                    <div
                      onClick={() => { if (cardEditing && st.a != null && st.b != null && koDraft?.key !== mk) { setKoError(''); setKoDraft({ key: mk, winner: mw ? String(mw) : '', score: mScore }); } }}
                      className={`grid grid-cols-[52px_1fr_auto] sm:grid-cols-[64px_1fr_auto] items-center gap-2 px-3.5 sm:px-5 py-2.5 ${n > 1 ? 'border-t border-slate-50 dark:border-slate-800/60' : ''} ${notNeeded && !editingRow ? 'opacity-40' : ''} ${editingRow ? 'bg-emerald-600/[0.04] dark:bg-emerald-400/[0.06]' : ''} ${cardEditing && st.a != null ? 'cursor-pointer' : ''}`}>
                      <span className="text-[9px] sm:text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">Match {n}</span>
                      <span className="min-w-0 truncate text-xs sm:text-sm">
                        {mw ? (
                          <span className="font-black text-slate-800 dark:text-slate-100">{teamName(mw)} <span className="font-semibold text-slate-400">won</span></span>
                        ) : notNeeded ? (
                          <span className="font-semibold text-slate-400">Not needed</span>
                        ) : (
                          <span className="font-semibold text-slate-400"></span>
                        )}
                      </span>
                      <span className={`inline-flex items-center gap-1 text-base sm:text-lg font-black tabular-nums tracking-tight ${mScore ? 'text-slate-900 dark:text-white' : 'text-slate-300 dark:text-slate-600'}`}>
                        {mScore || '—'}
                      </span>
                    </div>
                    {editingRow && koDraft && (
                      <div className="border-t border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 px-3.5 sm:px-5 py-3" onClick={(e) => e.stopPropagation()}>
                        <div className="grid grid-cols-2 gap-2.5">
                          <span>
                            <span className={labelCls}>Winner</span>
                            <CustomSelect value={koDraft.winner} aria-label="Winner"
                              onChange={(e) => { const d = { ...koDraft, winner: e.target.value }; setKoDraft(d); commitKo(mk, d.winner, d.score, st.a, st.b); }} className={selectCls}>
                              <option value="">— Winner —</option>
                              <option value={st.a ?? ''}>{teamName(st.a)}</option>
                              <option value={st.b ?? ''}>{teamName(st.b)}</option>
                            </CustomSelect>
                          </span>
                          <span>
                            <span className={labelCls}>Result</span>
                            <input value={koDraft.score} aria-label="Result" inputMode="numeric" placeholder="21-15"
                              onChange={(e) => { const sc = formatPoints(e.target.value); const d = { ...koDraft, score: sc }; setKoDraft(d); if (sc.length === 5 || sc === '') commitKo(mk, d.winner, sc, st.a, st.b); else setKoError(''); }}
                              onBlur={() => commitKo(mk, koDraft.winner, koDraft.score, st.a, st.b)}
                              className={`${selectCls} text-center tabular-nums`} />
                          </span>
                        </div>
                        {koError && (
                          <p role="alert" className="mt-2.5 rounded-lg bg-red-50 dark:bg-red-900/25 px-3 py-2 text-[11px] sm:text-xs font-bold text-red-700 dark:text-red-300">⚠ {koError} Not saved.</p>
                        )}
                        <div className="mt-3 flex justify-end gap-2">
                          <button type="button" onClick={() => { setKoDraft(null); setKoError(''); }} className="rounded-lg px-3.5 py-2 text-xs font-black text-slate-500 ring-1 ring-slate-200 dark:ring-slate-700 bg-white dark:bg-slate-800 cursor-pointer">Cancel</button>
                          <button type="button" onClick={() => { if (!koError) setKoDraft(null); }} className="rounded-lg px-4 py-2 text-xs font-black text-white bg-emerald-600 shadow-md shadow-emerald-600/30 cursor-pointer">Save</button>
                        </div>
                      </div>
                    )}
                  </Fragment>
                );
              })}
            </div>
            {winner != null && st.key === 'grandFinal' && (
              <div className="mx-3 mb-3 flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-b from-amber-300 to-amber-500 px-4 py-2 text-xs sm:text-sm font-black text-amber-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.7),inset_0_-3px_5px_rgba(120,53,15,0.35),0_6px_12px_-6px_rgba(180,83,9,0.7)]">
                <Crown className="h-4 w-4" /> {teamName(winner)} — Champion
              </div>
            )}
          </article>
        );
      })}
    </div>
    );
  };

  const groupCard = (g: Group, rows: ReturnType<typeof standingsOf>, done: boolean) => (
    <div className="overflow-hidden rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-[0_16px_30px_-22px_rgba(15,23,42,0.55)]">
      <div className="flex items-center gap-2 bg-gradient-to-r from-emerald-700 to-emerald-600 px-4 py-2.5 text-[11px] font-black uppercase tracking-widest text-white">
        <Trophy className="h-3.5 w-3.5" /> Group {g}{done ? ' — Complete' : ''}
        <span className="ml-auto text-[10px] font-bold normal-case tracking-normal text-emerald-100">{isSemi ? 'Semi Finals' : 'Qualifier 1 / Eliminator'}</span>
      </div>
      <div className="space-y-2 px-4 py-3">
      {rows.map((r, i) => (
        <div key={r.team.id} className="flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-100">
          <span className={`w-7 shrink-0 font-black ${i < 2 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}`}>{g}{i + 1}</span>
          <span className="truncate">{r.team.name}</span>
          <span className="ml-auto shrink-0 text-xs font-black text-slate-400">{r.points} pts</span>
        </div>
      ))}
      </div>
    </div>
  );


  // ---- Live Match ----
  const [liveFixtureId, setLiveFixtureId] = useState<string>('');
  // Knockout stages join the Live Match list once the group matches are
  // finished: Qualifier 1, Eliminator, Qualifier 2, then Final (full
  // names). A stage is playable only when both its teams are known
  // (Qualifier 2 / Final wait for the earlier winners) and it has no
  // winner yet.
  const groupStageDone = doneA && doneB;
  const koLiveStages = koStages.flatMap((st, i) => [1, 2, 3].map((n) => {
    const mk = koMatchKey(st.key, n);
    const stageWinner = validWinner(st.key, st.a, st.b);
    const matchWinner = knockout[mk] != null && (knockout[mk] === st.a || knockout[mk] === st.b) ? knockout[mk] : null;
    return {
      ...st,
      id: `ko:${mk}`,
      matchKey: mk,
      matchInSet: n,
      order: 100 + i * 10 + n,
      winner: matchWinner,
      stageWinner,
      noNeeded: !matchWinner && stageWinner != null,
      playable: groupStageDone && st.a != null && st.b != null && matchWinner == null && stageWinner == null,
    };
  }));
  const koStageById = (id: string) => koLiveStages.find((st) => st.id === id);
  // A started, unfinished live match is the one and only live match: it is
  // restored after tab/app navigation and no other match can go live until
  // it finishes or is reset.
  const activeLiveEntry = Object.entries((state.liveMatches || {}) as Record<string, LiveMatch>)
    .filter(([k, v]) => !!v?.started && !v.finished && (k === 'custom' || fixtures.some((f) => f.id === k && !f.winner) || !!koStageById(k)?.playable))
    .sort(([ka], [kb]) => (ka === 'custom' ? 999 : fixtures.find((f) => f.id === ka)?.no ?? koStageById(ka)?.order ?? 998) - (kb === 'custom' ? 999 : fixtures.find((f) => f.id === kb)?.no ?? koStageById(kb)?.order ?? 998))[0];
  const activeLiveKey = activeLiveEntry?.[0] || '';
  const activeLive = activeLiveEntry?.[1] || null;
  const activeLiveFixture = activeLiveKey && activeLiveKey !== 'custom' ? fixtures.find((f) => f.id === activeLiveKey) : undefined;
  const activeLiveKo = activeLiveKey ? koStageById(activeLiveKey) : undefined;
  const effectiveLiveFixtureId = activeLiveKey || liveFixtureId;
  const isCustomLive = effectiveLiveFixtureId === 'custom';
  const isNoNeeded = (f: Fixture) => !f.winner && f.matchInSet === 3 && !!sets.find((st) => st.matches.some((m) => m.id === f.id))?.decided;
  const nextPlayableFixture = sets.flatMap((st) => [...st.matches].sort((x, y) => x.matchInSet - y.matchInSet)).find((f) => !f.winner && !isNoNeeded(f));
  const nextPlayableKo = nextPlayableFixture ? undefined : koLiveStages.find((st) => st.playable);
  const nextPlayableId = nextPlayableFixture?.id || nextPlayableKo?.id || '';
  const selectedLiveFixture = fixtures.find((f) => f.id === effectiveLiveFixtureId);
  const selectedKoStage = koStageById(effectiveLiveFixtureId);
  const liveKoStage = isCustomLive ? undefined
    : selectedKoStage && (selectedKoStage.playable || selectedKoStage.winner != null || state.liveMatches?.[selectedKoStage.id]?.started)
      ? selectedKoStage
      : (!selectedLiveFixture && !nextPlayableFixture ? nextPlayableKo : undefined);
  const liveFixture = isCustomLive || liveKoStage ? undefined : (selectedLiveFixture && !selectedLiveFixture.winner && !isNoNeeded(selectedLiveFixture) ? selectedLiveFixture : (nextPlayableFixture || selectedLiveFixture || fixtures[0]));
  const goLive = (fixtureId: string) => {
    if (activeLiveKey && activeLiveKey !== fixtureId) return;
    setLiveFixtureId(fixtureId);
    setTab('live');
  };
  const liveKey = isCustomLive ? 'custom' : liveKoStage ? liveKoStage.id : liveFixture?.id;
  const live: LiveMatch = (liveKey && state.liveMatches?.[liveKey]) || { a: 0, b: 0, serving: 'a', swappedA: false, swappedB: false, history: [], finished: false };
  const customLive = state.customLive || { a: ['', ''], b: ['', ''] };
  const liveTeamId = (side: 'a' | 'b') => isCustomLive ? (side === 'a' ? -1 : -2) : liveKoStage ? ((side === 'a' ? liveKoStage.a : liveKoStage.b) ?? (side === 'a' ? -1 : -2)) : (side === 'a' ? liveFixture!.a : liveFixture!.b);
  const liveMembers = (side: 'a' | 'b'): string[] => isCustomLive ? [...(customLive[side] || [])] : [...(teamById(liveTeamId(side))?.members || [])];
  const liveTeamName = (side: 'a' | 'b') => isCustomLive ? (side === 'a' ? 'Practice A' : 'Practice B') : teamName(liveTeamId(side));
  const liveTeamNameById = (id: number) => id === -1 ? 'Practice A' : id === -2 ? 'Practice B' : teamName(id);
  const [customNameInput, setCustomNameInput] = useState('');
  const [congratsKey, setCongratsKey] = useState('');
  const congratsShownRef = useRef<Set<string>>(new Set());
  const [voiceAnnounce, setVoiceAnnounce] = useState(() => { try { return localStorage.getItem('baf_badminton_voice_announce') !== 'off'; } catch { return true; } });
  const [voiceChoice, setVoiceChoice] = useState<number>(() => { try { const v = Number(localStorage.getItem('baf_badminton_voice_choice')); return [1,2,3,4,5].includes(v) ? v : 3; } catch { return 3; } });
  const voiceChoiceRef = useRef(3); voiceChoiceRef.current = voiceChoice;
  const selectVoice = (v: number) => { setVoiceChoice(v); voiceChoiceRef.current = v; try { localStorage.setItem('baf_badminton_voice_choice', String(v)); } catch { /* ignore */ } unlockVoice(); window.setTimeout(() => playClips(['voice-on'], 'Voice announcement on.'), 50); };
  // Android WebView speechSynthesis is often present but paused / voiceless
  // until unlocked inside a user gesture. Unlock on toggle-on and on Start,
  // resume() before speaking, pick an English voice when one exists, never
  // cancel() immediately before speak() (that swallows the utterance on
  // some WebViews), and fall back to an online TTS audio clip if the
  // utterance never actually starts.
  const speakText = (text: string) => {
    if (typeof window === 'undefined') return;
    // Native Android TTS bridge (APK v1.3+): WebView speechSynthesis is
    // silent on many devices and the online fallback clip is often
    // blocked, so the shell's TextToSpeech is the reliable route.
    try {
      const bridge = (window as unknown as { OfficeMateDownloader?: { speak?: (t: string) => boolean } }).OfficeMateDownloader;
      if (bridge?.speak && bridge.speak(text)) return;
    } catch { /* fall through to web speech */ }
    const fallbackAudio = () => {
      try {
        const audio = new Audio(`https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=en&q=${encodeURIComponent(text)}`);
        audio.volume = 1;
        void audio.play().catch(() => { /* offline: stay silent */ });
      } catch { /* ignore */ }
    };
    try {
      const synth = window.speechSynthesis;
      if (!synth || typeof SpeechSynthesisUtterance === 'undefined') { fallbackAudio(); return; }
      const doSpeak = () => {
        try {
          synth.resume();
          const u = new SpeechSynthesisUtterance(text);
          u.lang = 'en-US'; u.rate = 0.85; u.pitch = 0.75; u.volume = 1;
          const voices = synth.getVoices ? synth.getVoices() : [];
          const voice = voices.find((v) => /^en[-_]/i.test(v.lang) && v.default) || voices.find((v) => /^en[-_]/i.test(v.lang)) || voices[0];
          if (voice) u.voice = voice;
          let started = false;
          u.onstart = () => { started = true; };
          u.onerror = () => { if (!started) fallbackAudio(); };
          synth.speak(u);
          window.setTimeout(() => { try { synth.resume(); } catch { /* ignore */ } if (!started && !synth.speaking && !synth.pending) fallbackAudio(); }, 600);
        } catch { fallbackAudio(); }
      };
      if (synth.speaking || synth.pending) { synth.cancel(); window.setTimeout(doSpeak, 80); } else doSpeak();
    } catch { fallbackAudio(); }
  };
  const unlockVoice = () => {
    try {
      const synth = window.speechSynthesis;
      if (synth) { synth.resume(); if (synth.getVoices) synth.getVoices(); }
    } catch { /* ignore */ }
  };
  const toggleVoiceAnnounce = () => setVoiceAnnounce((v) => { try { localStorage.setItem('baf_badminton_voice_announce', v ? 'off' : 'on'); } catch { /* ignore */ } if (v) { stopClips(); } else { unlockVoice(); window.setTimeout(() => playClips(['voice-on'], 'Voice announcement on.'), 50); } return !v; });
  // Announce names only, never the rank ("LAC Rasel" -> "Rasel").
  const speakName = (name: string) => name.replace(/^(Flt Lt|Snk|SNK|LAC|Cpl|Sgt|AC|Civ|WO|TM)\s+/i, '').trim();
  // Bundled Voice-3 (deep male) clips: exact sample voice, works offline.
  // Refs (not a fresh object per render) so a new point can cancel the
  // announce that is still playing from the previous point.
  // Clip URLs carry a version query: the phone's WebView HTTP-caches the
  // mp3s, so a replaced clip at the same URL keeps playing the old audio
  // (Rahmatullah fix never reached the device). Bump this whenever any
  // clip file changes so every clip is fetched fresh.
  const VOICE_CLIP_VERSION = 2;
  const announcedSigRef = useRef<Set<string>>(new Set());
  const clipToken = useRef(0);
  const clipAudio = useRef<HTMLAudioElement | null>(null);
  const clipTimer = useRef<number | null>(null);
  const stopClips = () => {
    clipToken.current++;
    if (clipTimer.current !== null) { window.clearTimeout(clipTimer.current); clipTimer.current = null; }
    if (clipAudio.current) { try { clipAudio.current.pause(); clipAudio.current.removeAttribute('src'); } catch { /* ignore */ } clipAudio.current = null; }
    try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
  };
  const KNOWN_CLIPS = new Set(['ahsan','mehedee','yusuf','halim','masum','rasel','shohel','asadullah','touhidul','tonmoy','nur-nabi','jayanta','joyonto','hedayet','jihad','sazzad','jakir','anowar','habib','rahmat','rahmatullah','rahmutullah','alauddin','nobir','razib','practice-a','practice-b']);
  const nameClip = (name: string): string | null => { const slug = speakName(name).toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, ''); if (KNOWN_CLIPS.has(slug)) return `name-${slug}`; const m = slug.match(/^team-([1-6])$/); return m ? `team-${m[1]}` : null; };
  const playClips = (seq: (string | number | null)[], fallbackText: string) => {
    // Latest announce wins: stop whatever is still playing first.
    stopClips();
    if (seq.some((x) => x === null)) { speakText(fallbackText); return; }
    const token = clipToken.current;
    const items = seq.filter((x): x is string | number => x !== null && x !== '');
    const next = (i: number) => {
      if (token !== clipToken.current || i >= items.length) return;
      const it = items[i];
      if (typeof it === 'number') { clipTimer.current = window.setTimeout(() => next(i + 1), it); return; }
      const vc = voiceChoiceRef.current; const audio = new Audio(`/voice/${vc === 3 ? '' : `v${vc}-`}${it}.mp3?v=${VOICE_CLIP_VERSION}`);
      clipAudio.current = audio;
      audio.volume = 1;
      let done = false;
      const adv = () => { if (!done && token === clipToken.current) { done = true; next(i + 1); } };
      audio.onended = adv; audio.onerror = adv;
      void audio.play().catch(adv);
      clipTimer.current = window.setTimeout(adv, 4000);
    };
    next(0);
  };
  const announcePoint = (a: number, b: number, finished: boolean, status: 'Point' | 'Lose', nextServer: string, nextReceiver: string, servingSide: 'a' | 'b') => {
    if (!voiceAnnounce) return;
    // Points only, no team names. The serving team's point is announced
    // first, then the opposite team's point, then Serve [name].
    const first = servingSide === 'a' ? a : b;
    const second = servingSide === 'a' ? b : a;
    const fallback = `${status}... ${first}...... ${second}...... ${finished ? `${speakName(liveTeamName(liveWin(a, b) ? 'a' : 'b'))} wins the match.` : `Serve ${speakName(nextServer)}.`}`;
    const seq: (string | number | null)[] = [status.toLowerCase(), 200, `n${first}`, 400, `n${second}`, 350];
    if (finished) seq.push(nameClip(liveTeamName(liveWin(a, b) ? 'a' : 'b')), 'wins');
    else seq.push('serve', nameClip(nextServer));
    playClips(seq, fallback);
  };
  // Announce a point that arrived from another device through the cloud.
  // Only while this device is inside the Tournament option; the scoring
  // device already announced locally and its signature is skipped, so no
  // device hears a point twice. Undo/reset (history shrinking) is silent.
  remoteAnnounceRef.current = (prev: State, cloud: State) => {
    if (!voiceAnnounce || !activeRef.current) return;
    for (const [key, cm] of Object.entries(cloud.liveMatches || {})) {
      if (!cm || !Array.isArray(cm.history) || !cm.history.length) continue;
      const prevLen = prev.liveMatches?.[key]?.history?.length || 0;
      if (cm.history.length <= prevLen) continue;
      const last = cm.history[cm.history.length - 1];
      if (!last || last.kind !== 'point') continue;
      const sig = `${key}|${cm.history.length}|${last.a}-${last.b}`;
      if (announcedSigRef.current.has(sig)) continue;
      announcedSigRef.current.add(sig);
      const fixture = cloud.fixtures.find((f) => f.id === key);
      const teamOf = (side: 'a' | 'b') => key === 'custom' ? null : cloud.teams.find((t) => t.id === (side === 'a' ? (fixture?.a ?? cm.aTeam) : (fixture?.b ?? cm.bTeam))) || null;
      const nameA = key === 'custom' ? 'Practice A' : teamOf('a')?.name;
      const nameB = key === 'custom' ? 'Practice B' : teamOf('b')?.name;
      if (!nameA || !nameB) continue;
      const membersOf = (side: 'a' | 'b'): string[] => key === 'custom'
        ? [...(cloud.customLive?.[side] || [])]
        : [...(teamOf(side)?.members || [])];
      // Next server from the cloud match state (same court rules as local).
      const serveSide: 'a' | 'b' = cm.serving === 'b' ? 'b' : 'a';
      const m = membersOf(serveSide).length ? membersOf(serveSide) : [serveSide === 'a' ? nameA : nameB];
      const cols: (string | undefined)[] = serveSide === 'a' ? [m[0], m[1]] : [m[1], m[0]];
      if (serveSide === 'a' ? cm.swappedA : cm.swappedB) cols.reverse();
      const serveScore = serveSide === 'a' ? cm.a : cm.b;
      const rightCol = serveSide === 'a' ? 0 : 1;
      const sCol = serveScore % 2 === 0 ? rightCol : 1 - rightCol;
      const nextServer = cols[sCol] || '';
      const status: 'Point' | 'Lose' = last.status === 'Lose' ? 'Lose' : 'Point';
      const winnerName = cm.a > cm.b ? nameA : nameB;
      // Serving team's point first, then the opposite team's point.
      const first = serveSide === 'a' ? cm.a : cm.b;
      const second = serveSide === 'a' ? cm.b : cm.a;
      const fallback = `${status}... ${first}...... ${second}...... ${cm.finished ? `${speakName(winnerName)} wins the match.` : `Serve ${speakName(nextServer)}.`}`;
      const seq: (string | number | null)[] = [status.toLowerCase(), 200, `n${first}`, 400, `n${second}`, 350];
      if (cm.finished) seq.push(nameClip(winnerName), 'wins');
      else seq.push('serve', nameClip(nextServer));
      playClips(seq, fallback);
      break; // one announce per cloud update — the latest point
    }
  };
  // Browsers block audio until a user gesture on this device; unlock on the
  // first tap inside Tournament so remote announcements can play.
  useEffect(() => {
    const unlock = () => {
      unlockVoice();
      try {
        const a = new Audio(`/voice/point.mp3?v=${VOICE_CLIP_VERSION}`);
        a.volume = 0;
        void a.play().then(() => { a.pause(); }).catch(() => { /* ignore */ });
      } catch { /* ignore */ }
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => window.removeEventListener('pointerdown', unlock);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Leaving the Tournament option silences any announce still playing.
  useEffect(() => { if (!active) stopClips(); }, [active]);
  const setCustomPlayer = (side: 'a' | 'b', idx: number, name: string) => {
    const next = { a: [...customLive.a], b: [...customLive.b] };
    next[side][idx] = name;
    apply({ customLive: next });
  };
  const liveStarted = !!live.started || live.history.length > 0 || live.a + live.b > 0;
  const liveWin = (x: number, y: number) => (x >= settings.winningPoints && x - y >= settings.winningMargin) || x === settings.pointCap;
  const saveLive = (nextLive: LiveMatch) => {
    if (!canEdit || !liveKey) return;
    const stamped: LiveMatch = { ...nextLive, aTeam: liveTeamId('a'), bTeam: liveTeamId('b') };
    const patch: Partial<State> = { liveMatches: { ...(state.liveMatches || {}), [liveKey]: stamped } };
    if (liveFixture) {
      if (nextLive.finished) {
        const winner = liveWin(nextLive.a, nextLive.b) ? liveFixture.a : liveFixture.b;
        patch.fixtures = fixtures.map((f) => f.id === liveFixture.id ? { ...f, winner, score: `${nextLive.a}-${nextLive.b}` } : f);
      } else if (live.finished) {
        // Undo after the winning point reopens the fixture result.
        patch.fixtures = fixtures.map((f) => f.id === liveFixture.id ? { ...f, winner: null, score: '' } : f);
      }
    }
    if (liveKoStage && liveKoStage.a != null && liveKoStage.b != null) {
      // Knockout live result syncs to Fixtures + Knockout bracket.
      const nextKnockout = { ...knockout }; const nextScores = { ...knockoutScores };
      if (nextLive.finished) {
        nextKnockout[liveKoStage.matchKey] = liveWin(nextLive.a, nextLive.b) ? liveKoStage.a : liveKoStage.b;
        nextScores[liveKoStage.matchKey] = `${nextLive.a}-${nextLive.b}`;
      } else if (live.finished) {
        delete nextKnockout[liveKoStage.matchKey]; delete nextScores[liveKoStage.matchKey];
      }
      syncKoAggregate(nextKnockout, nextScores, liveKoStage.key, liveKoStage.a, liveKoStage.b);
      patch.knockout = nextKnockout; patch.knockoutScores = nextScores;
    }
    apply(patch);
  };
  const addPoint = (side: 'a' | 'b', player: string) => {
    if (!liveKey || live.finished || !liveStarted) return;
    if (liveFixture?.winner || liveKoStage?.winner != null) return; // a completed match cannot be played live again
    // Server / receiver at this moment, for the History description.
    const colsOf = (sd: 'a' | 'b') => {
      const m = liveMembers(sd).length ? liveMembers(sd) : [liveTeamName(sd)];
      const cols: (string | undefined)[] = sd === 'a' ? [m[0], m[1]] : [m[1], m[0]];
      if (sd === 'a' ? live.swappedA : live.swappedB) cols.reverse();
      return cols;
    };
    const serveScore = live.serving === 'a' ? live.a : live.b;
    const rightCol = live.serving === 'a' ? 0 : 1;
    const sCol = serveScore % 2 === 0 ? rightCol : 1 - rightCol;
    const server = colsOf(live.serving)[sCol] || '';
    const receiver = colsOf(live.serving === 'a' ? 'b' : 'a')[1 - sCol] || '';
    const a = live.a + (side === 'a' ? 1 : 0);
    const b = live.b + (side === 'b' ? 1 : 0);
    const teamId = liveTeamId(side);
    // Doubles rule: serving team wins the point -> partners alter left/right
    // boxes, same server serves from the other box. Receiving team wins ->
    // NO alter, only the serve changes; the player standing in the box
    // matching the new score parity (even = right court, odd = left court)
    // serves next.
    const ownServe = live.serving === side;
    const finishedNow = liveWin(a, b) || liveWin(b, a);
    const nextSwappedA = ownServe && side === 'a' ? !live.swappedA : live.swappedA;
    const nextSwappedB = ownServe && side === 'b' ? !live.swappedB : live.swappedB;
    // Next server / receiver after this point, for the announcement.
    const colsNext = (sd: 'a' | 'b') => {
      const m = liveMembers(sd).length ? liveMembers(sd) : [liveTeamName(sd)];
      const cols: (string | undefined)[] = sd === 'a' ? [m[0], m[1]] : [m[1], m[0]];
      if (sd === 'a' ? nextSwappedA : nextSwappedB) cols.reverse();
      return cols;
    };
    const nextServeScore = side === 'a' ? a : b;
    const nextRightCol = side === 'a' ? 0 : 1;
    const nextSCol = nextServeScore % 2 === 0 ? nextRightCol : 1 - nextRightCol;
    const nextServer = colsNext(side)[nextSCol] || '';
    const nextReceiver = colsNext(side === 'a' ? 'b' : 'a')[1 - nextSCol] || '';
    announcePoint(a, b, finishedNow, ownServe ? 'Point' : 'Lose', nextServer, nextReceiver, side);
    announcedSigRef.current.add(`${liveKey}|${live.history.length + 1}|${a}-${b}`);
    saveLive({ ...live, a, b, serving: side, finished: finishedNow,
      swappedA: nextSwappedA,
      swappedB: nextSwappedB,
      history: [...live.history, { kind: 'point', team: teamId, player, a, b, altered: ownServe, server, receiver, status: ownServe ? 'Point' : 'Lose', at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }] });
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
      <button key={`${side}-${col}`} type="button" disabled={!canEdit || live.finished || !liveStarted}
        data-live-side={side} data-live-col={col} data-live-role={serving ? 'serving' : receiving ? 'receiving' : ''}
        onClick={() => addPoint(side, name)}
        style={{ top, left }}
        className="absolute z-10 flex w-[42%] -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1 rounded-2xl px-1 py-2 cursor-pointer disabled:cursor-default">
        <span className={`relative flex items-center justify-center rounded-full font-black shadow-lg ${serving ? 'h-20 w-20 bg-amber-400 text-3xl text-amber-950 ring-4 ring-white shadow-[0_0_0_8px_rgba(251,191,36,0.6),0_0_44px_16px_rgba(251,191,36,0.95)] animate-pulse scale-110' : receiving ? 'h-11 w-11 bg-sky-100 text-base text-sky-900 ring-4 ring-sky-300/80' : 'h-11 w-11 bg-white text-base text-emerald-800 ring-4 ring-emerald-900/25'}`}>
          {name.replace(/^(Flt Lt|Snk|LAC|Cpl|Sgt|AC|Civ|WO|TM)\s+/i, '').charAt(0)}
          {serving && <span className="absolute inset-0 rounded-full ring-4 ring-amber-300 animate-ping" />}{serving && <span className="absolute -right-3 -top-3 flex h-9 w-9 items-center justify-center rounded-full bg-white text-lg shadow-lg ring-2 ring-amber-400">🏸</span>}
        </span>
        <span className={`max-w-full truncate rounded-md px-2 py-0.5 text-center font-black leading-tight text-white ${serving ? 'bg-amber-500 text-base shadow-[0_0_22px_rgba(245,158,11,0.95)] ring-2 ring-white' : 'bg-black/55 text-[11px] sm:text-xs'}`}>{name}</span>
        {serving && <span className="block rounded-full bg-amber-400 px-4 py-1.5 text-sm font-black tracking-widest text-amber-950 shadow-[0_0_18px_rgba(251,191,36,0.9)] ring-2 ring-white animate-pulse">🏸 SERVING</span>}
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
  const startLive = () => {
    if (liveFixture?.winner || liveKoStage?.winner != null) return; // completed matches cannot be played live again
    unlockVoice();
    saveLive({ ...live, a: 0, b: 0, history: [], finished: false, started: true, firstServe: live.serving });
    if (voiceAnnounce) {
      const server = courtOf(live.serving, 1);
      window.setTimeout(() => playClips(['started', 200, nameClip(liveTeamName('a')), 'nil', 400, nameClip(liveTeamName('b')), 'nil', ...(server ? [350, 'serve', nameClip(server)] : [])], `Match started... ${speakName(liveTeamName('a'))} nil... ${speakName(liveTeamName('b'))} nil${server ? `... Serve ${speakName(server)}` : ''}.`), 60);
    }
  };
  useEffect(() => {
    if (live.finished && liveKey) {
      const k = `${liveKey}|${live.a}-${live.b}|${live.history.length}`;
      if (!congratsShownRef.current.has(k)) { congratsShownRef.current.add(k); setCongratsKey(k); }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.finished, live.a, live.b, liveKey]);
  const renderLive = () => {
    if (!liveKey) return null;
    const tA = { name: liveTeamName('a'), members: liveMembers('a') };
    const tB = { name: liveTeamName('b'), members: liveMembers('b') };
    const customReady = [...customLive.a, ...customLive.b].every(Boolean) && new Set([...customLive.a, ...customLive.b]).size === 4;
    const playerOptions = [...nominalList, ...state.customPlayers.filter((c) => !nominalList.includes(c))];
    const oppSide: 'a' | 'b' = live.serving === 'a' ? 'b' : 'a';
    const serverName = courtPlayers(live.serving)[serverCol(live.serving)] || '';
    const receiverName = courtPlayers(oppSide)[receiverCol()] || '';
    const liveSetIdx = liveFixture ? sets.findIndex((st) => st.matches.some((m) => m.id === liveFixture.id)) : -1;
    const liveInProgress = liveStarted && !live.finished;
    const liveCompleted = !!liveFixture?.winner || liveKoStage?.winner != null;
    return (
      <div className="space-y-4">
        {(
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white dark:bg-slate-900 px-3 py-2 ring-1 ring-slate-200 dark:ring-slate-800">
            <span className="text-xs font-black text-slate-600 dark:text-slate-300">Voice Announcement</span>
            <div className="flex items-center gap-1" role="group" aria-label="Select voice">
              {[1,2,3,4,5].map((v) => (
                <button key={v} type="button" onClick={() => selectVoice(v)} aria-pressed={voiceChoice === v} title={`Voice ${v}`}
                  className={`rounded-full px-2.5 py-1.5 text-[11px] font-black cursor-pointer ${voiceChoice === v ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'}`}>Voice {v}</button>
              ))}
            </div>
            <button type="button" onClick={toggleVoiceAnnounce} aria-pressed={voiceAnnounce}
              className={`rounded-full px-3 py-1.5 text-[11px] font-black cursor-pointer ${voiceAnnounce ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-500 dark:bg-slate-800 dark:text-slate-400'}`}>{voiceAnnounce ? '🔊 On' : '🔇 Off'}</button>
          </div>
        )}
        {!liveInProgress && canEdit && (
          <CustomSelect value={isCustomLive ? 'custom' : liveKoStage ? liveKoStage.id : liveFixture!.id} onChange={(e) => setLiveFixtureId(e.target.value)} aria-label="Select live match"
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2.5 text-sm font-black text-slate-800 dark:text-white">
            {[...fixtures].sort((x, y) => x.no - y.no).map((f) => {
              const setIdx = sets.findIndex((st) => st.matches.some((m) => m.id === f.id));
              const noNeeded = isNoNeeded(f);
              return <option key={f.id} value={f.id} disabled={!!f.winner || noNeeded}>Set {String(setIdx + 1).padStart(2, '0')} / Match {String(f.matchInSet).padStart(2, '0')}{noNeeded ? ' — No Needed' : ''}</option>;
            })}
            {groupStageDone && koLiveStages.map((st) => (
              <option key={st.id} value={st.id} disabled={!st.playable}>{st.label} / Match {st.matchInSet}{st.noNeeded ? ' — No Needed' : ''}</option>
            ))}
            <option value="custom">Custom</option>
          </CustomSelect>
        )}

        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-3xl bg-slate-950 px-4 py-4 text-white shadow-xl">
          <div className={`rounded-2xl px-1 py-1 text-center ${live.serving === 'a' && !live.finished ? 'bg-amber-400/15 ring-2 ring-amber-400' : ''}`}><div className="truncate text-sm font-black">{tA?.name}</div><div className="text-5xl font-black tabular-nums text-emerald-400">{live.a}</div>{live.serving === 'a' && !live.finished && <div className="mx-auto mt-1 w-fit rounded-full bg-amber-400 px-2.5 py-0.5 text-[10px] font-black tracking-widest text-amber-950 animate-pulse">🏸 SERVE</div>}</div>
          <div className="text-center"><span className="rounded-full bg-red-600 px-2.5 py-1 text-[11px] font-black animate-pulse">● LIVE</span><div className="mt-1 text-[11px] font-bold text-slate-400">{isCustomLive ? 'Custom • Practice Match' : liveKoStage ? <>{`${liveKoStage.label} • Match - ${String(liveKoStage.matchInSet).padStart(2, '0')}`}<div>Knockout</div></> : <>{`Set - ${String(liveSetIdx + 1).padStart(2, '0')} • Match - ${String(liveFixture!.matchInSet).padStart(2, '0')}`}<div>{`Group - ${liveFixture!.group}`}</div></>}</div>{!isCustomLive && ((liveKoStage && liveKoStage.matchInSet > 1) || (!liveKoStage && liveFixture!.matchInSet > 1)) && (() => { const st = liveKoStage ? koSetWins(liveKoStage.key, liveKoStage.a, liveKoStage.b) : sets[liveSetIdx]; return st ? <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-slate-200 ring-1 ring-white/15">Set Score <span className="text-sm tabular-nums text-white">{st.winsA}-{st.winsB}</span></div> : null; })()}</div>
          <div className={`rounded-2xl px-1 py-1 text-center ${live.serving === 'b' && !live.finished ? 'bg-amber-400/15 ring-2 ring-amber-400' : ''}`}><div className="truncate text-sm font-black">{tB?.name}</div><div className="text-5xl font-black tabular-nums text-sky-400">{live.b}</div>{live.serving === 'b' && !live.finished && <div className="mx-auto mt-1 w-fit rounded-full bg-amber-400 px-2.5 py-0.5 text-[10px] font-black tracking-widest text-amber-950 animate-pulse">🏸 SERVE</div>}</div>
        </div>
        {live.finished && <div className="rounded-2xl bg-gradient-to-b from-amber-300 to-amber-500 px-4 py-3 text-center text-sm font-black text-amber-950 shadow">🏆 {liveTeamName(liveWin(live.a, live.b) ? 'a' : 'b')} won {live.a}-{live.b}{isCustomLive ? ' — Practice match complete' : ' — Result saved to Fixtures'}</div>}
        {live.finished && congratsKey && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-label="Congratulations">
            <div className="w-full max-w-sm rounded-3xl bg-gradient-to-b from-amber-300 to-amber-500 px-6 py-8 text-center shadow-2xl">
              <div className="text-5xl">🏆</div>
              <div className="mt-2 text-2xl font-black text-amber-950">Congratulations!</div>
              <div className="mt-1 text-lg font-black text-amber-900">{liveTeamName(liveWin(live.a, live.b) ? 'a' : 'b')}</div>
              <div className="mt-1 text-sm font-bold text-amber-800">Won {live.a}-{live.b}</div>
              <div className="mt-5 flex gap-2">
                <button type="button" onClick={() => setCongratsKey('')} className="flex-1 rounded-2xl bg-white/80 px-3 py-3 text-sm font-black text-amber-950 cursor-pointer">Close</button>
                {canEdit && nextPlayableId && <button type="button" onClick={() => { setCongratsKey(''); setLiveFixtureId(nextPlayableId); }} className="flex-1 rounded-2xl bg-emerald-700 px-3 py-3 text-sm font-black text-white cursor-pointer">Next Match ▶</button>}
              </div>
            </div>
          </div>
        )}
        {canEdit && live.finished && nextPlayableId && (
          <button type="button" onClick={() => setLiveFixtureId(nextPlayableId)} className="w-full rounded-2xl bg-emerald-600 px-4 py-3.5 text-sm font-black text-white shadow-lg shadow-emerald-600/30 cursor-pointer">Next Match ▶</button>
        )}
        {liveCompleted && !liveStarted && <p className="rounded-2xl bg-slate-100 dark:bg-slate-900 px-4 py-3 text-center text-sm font-bold text-slate-500 dark:text-slate-400">This match is complete and cannot be played live again. Select another match.</p>}

{canEdit && isCustomLive && !liveStarted && (
          <div className="rounded-3xl bg-white dark:bg-slate-900 p-4 ring-1 ring-slate-200 dark:ring-slate-800 space-y-4">
            <div className="text-sm font-black text-slate-800 dark:text-white">Custom Practice Match — Select Players (2 vs 2)</div>
            {(['a', 'b'] as const).map((side) => (
              <div key={side} className="space-y-2">
                <div className="text-xs font-black uppercase tracking-widest text-slate-400">{side === 'a' ? 'Practice A' : 'Practice B'}</div>
                <div className="grid grid-cols-2 gap-2">
                  {[0, 1].map((idx) => {
                    const chosen = [...customLive.a, ...customLive.b];
                    return (
                      <CustomSelect key={idx} value={customLive[side][idx] || ''} onChange={(e) => setCustomPlayer(side, idx, e.target.value)}
                        aria-label={`${side === 'a' ? 'Practice A' : 'Practice B'} player ${idx + 1}`}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2.5 text-sm font-black text-slate-800 dark:text-white">
                        <option value="">— Player {idx + 1} —</option>
                        {playerOptions.map((n) => <option key={n} value={n} disabled={chosen.includes(n) && customLive[side][idx] !== n}>{n}</option>)}
                      </CustomSelect>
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
            {!customReady && <p className="text-[11px] font-bold text-amber-600 dark:text-amber-400">Select four different players to start.</p>}
          </div>
        )}

        {canEdit && !liveStarted && !liveCompleted && (
          <div className="rounded-3xl bg-white dark:bg-slate-900 p-4 ring-1 ring-slate-200 dark:ring-slate-800 space-y-4">
            <div className="text-sm font-black text-slate-800 dark:text-white">Match Setup — Set Court Positions and First Serve</div>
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
                        <CustomSelect value={courtOf(side, court)} onChange={(e) => setCourtPlayer(side, court, e.target.value)} aria-label={`${team?.name} ${court} court player`}
                          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2.5 text-sm font-black text-slate-800 dark:text-white">
                          {members.map((n) => <option key={n} value={n}>{n}</option>)}
                        </CustomSelect>
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
            <div className="space-y-2">
              <div className="text-xs font-black uppercase tracking-widest text-slate-400">First Serve — From the Right Court (one of the two 1st Court players)</div>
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
        </div>

        {canEdit && (
        <div className="grid grid-cols-2 gap-2.5">
          <button type="button" disabled={live.finished || !liveStarted} onClick={() => addPoint(live.serving, serverName)}
            className="rounded-2xl bg-emerald-600 px-3 py-4 text-base font-black text-white shadow-lg shadow-emerald-600/30 cursor-pointer disabled:opacity-40">🏸 Point</button>
          <button type="button" disabled={live.finished || !liveStarted} onClick={() => addPoint(oppSide, receiverName)}
            className="rounded-2xl bg-red-600 px-3 py-4 text-base font-black text-white shadow-lg shadow-red-600/30 cursor-pointer disabled:opacity-40">✕ Lose</button>
        </div>
        )}
        {canEdit && !liveInProgress && (
          <div className="grid grid-cols-2 gap-2.5">
            {(['a', 'b'] as const).map((side) => {
              const team = side === 'a' ? tA : tB;
              return (
                <button key={side} type="button" onClick={() => alterPlayers(side)}
                  className="w-full rounded-2xl bg-white dark:bg-slate-900 px-3 py-2.5 text-xs font-black text-slate-600 dark:text-slate-300 ring-1 ring-slate-200 dark:ring-slate-700 cursor-pointer">⇄ Player Alter — {team?.name}</button>
              );
            })}
          </div>
        )}
        {canEdit && (
        <div className="flex gap-2">
          <button type="button" onClick={undoLive} disabled={!live.history.length} className="flex-1 rounded-xl bg-white dark:bg-slate-900 px-3 py-2.5 text-xs font-black text-slate-600 dark:text-slate-300 ring-1 ring-slate-200 dark:ring-slate-700 cursor-pointer disabled:opacity-40">↩ Undo</button>
          <button type="button" disabled={liveCompleted} onClick={() => { if (window.confirm('Reset this live match?')) saveLive({ a: 0, b: 0, serving: live.firstServe || 'a', firstServe: live.firstServe || 'a', swappedA: live.swappedA, swappedB: live.swappedB, history: [], finished: false, started: false }); }} className="flex-1 rounded-xl bg-white dark:bg-slate-900 px-3 py-2.5 text-xs font-black text-red-600 ring-1 ring-slate-200 dark:ring-slate-700 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">Reset Live</button>
        </div>
        )}

        <div className="rounded-2xl bg-white dark:bg-slate-900 p-4 ring-1 ring-slate-200 dark:ring-slate-800">
          <div className="text-[11px] font-black uppercase tracking-widest text-slate-400">History</div>
          {live.history.length === 0 ? <p className="mt-2 text-sm font-bold text-slate-400">No points yet.</p> : (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-sm font-bold text-slate-700 dark:text-slate-200">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">
                    <th className="py-2 pr-2">Description</th>
                    <th className="py-2 px-2 text-center">Status</th>
                    <th className="py-2 pl-2 text-right">Point</th>
                  </tr>
                </thead>
                <tbody>
                  {[...live.history].reverse().map((e, i) => (
                    <tr key={live.history.length - 1 - i} className="border-b border-slate-100 dark:border-slate-800/60 last:border-0">
                      <td className="py-2 pr-2">{e.kind === 'point' && e.server && e.receiver ? `${e.server} to ${e.receiver}` : e.player}</td>
                      <td className={`py-2 px-2 text-center font-black ${e.kind === 'alter' ? 'text-slate-400' : (e.status || (e.altered ? 'Point' : 'Lose')) === 'Point' ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                        {e.kind === 'alter' ? 'Alter' : (e.status || (e.altered ? 'Point' : 'Lose'))}
                      </td>
                      <td className="py-2 pl-2 text-right tabular-nums font-black">{e.a}-{e.b}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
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
        {canEdit && (
        <button type="button" title="Tournament Settings" aria-label="Tournament Settings" onClick={openSettings}
          className="ml-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-300 shadow-xs cursor-pointer transition-colors hover:border-emerald-600 hover:text-emerald-700 dark:hover:text-emerald-300">
          <Settings className="w-5 h-5" />
        </button>
        )}
      </div>

      {/* Tabs side by side — visible even while a match is live; switching
          tabs never disturbs the live match state. */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {TABS.map((t) => (
          <button key={t.id} type="button" onClick={() => setTab(t.id)}
            className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-black whitespace-nowrap cursor-pointer transition-colors ${
              tab === t.id ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/30'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-emerald-600 hover:text-emerald-700 dark:hover:text-emerald-300'}`}>
            {t.id === 'live' && <span aria-hidden="true" className={`mr-1.5 inline-block h-2.5 w-2.5 rounded-full bg-red-500 align-middle ${activeLive ? 'animate-pulse shadow-[0_0_0_4px_rgba(239,68,68,0.25)]' : ''}`} />}
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="space-y-4">
          {champion != null && (
            <div className="flex items-center gap-3 px-4 py-3 rounded-2xl bg-emerald-600 text-white shadow-lg shadow-emerald-600/30">
              <Crown className="w-7 h-7 shrink-0" />
              <div>
                <div className="text-[11px] font-black uppercase tracking-widest text-emerald-100">Champion</div>
                <div className="text-base sm:text-lg font-black">{teamName(champion)}</div>
              </div>
            </div>
          )}
          {activeLive && (
            <div className="overflow-hidden rounded-3xl bg-slate-950 text-white shadow-xl ring-1 ring-red-500/40">
              <div className="flex items-center gap-2 px-4 pt-3">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2.5 py-1 text-[10px] font-black uppercase tracking-widest animate-pulse"><Radio className="h-3 w-3" /> Live Now</span>
                <span className="text-[11px] font-bold text-slate-400">
                  {activeLiveFixture ? `Set - ${String(sets.findIndex((st) => st.matches.some((m) => m.id === activeLiveFixture.id)) + 1).padStart(2, '0')} • Match - ${String(activeLiveFixture.matchInSet).padStart(2, '0')} • Group - ${activeLiveFixture.group}` : activeLiveKo ? `${activeLiveKo.label} • Match - ${String(activeLiveKo.matchInSet).padStart(2, '0')} • Knockout` : 'Custom • Practice Match'}
                </span>
                <button type="button" onClick={() => setTab('live')} className="ml-auto rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-black text-white ring-1 ring-white/20 cursor-pointer hover:bg-white/20">View Live</button>
              </div>
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 pb-4 pt-2">
                <div className="min-w-0 text-center">
                  <div className="truncate text-xs sm:text-sm font-black">{activeLiveFixture ? teamName(activeLiveFixture.a) : activeLiveKo ? teamName(activeLiveKo.a) : 'Practice A'}</div>
                  <div className="text-4xl sm:text-5xl font-black tabular-nums text-emerald-400">{activeLive.a}</div>
                </div>
                <div className="text-[10px] font-black uppercase tracking-[0.25em] text-slate-500">vs</div>
                <div className="min-w-0 text-center">
                  <div className="truncate text-xs sm:text-sm font-black">{activeLiveFixture ? teamName(activeLiveFixture.b) : activeLiveKo ? teamName(activeLiveKo.b) : 'Practice B'}</div>
                  <div className="text-4xl sm:text-5xl font-black tabular-nums text-sky-400">{activeLive.b}</div>
                </div>
              </div>
            </div>
          )}
          {(() => {
            const isToday = todaySets.length > 0;
            const upcomingDate = upcomingSets[0] ? setDateOf(upcomingSets[0]) : '';
            const rows = [...(isToday ? todaySets : upcomingSets.filter((st) => setDateOf(st) === upcomingDate))]
              .sort((x, y) => timeMinutes(setTimeOf(x)) - timeMinutes(setTimeOf(y)));
            const headerDate = isToday ? todayIso : upcomingDate;
            return (
              <section className="overflow-hidden rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-[0_18px_35px_-24px_rgba(15,23,42,0.6)]">
                <header className="flex items-center gap-2.5 bg-gradient-to-r from-emerald-700 via-emerald-600 to-teal-600 px-4 py-3 text-white">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/25"><CalendarDays className="h-4.5 w-4.5" /></span>
                  <h2 className="text-sm sm:text-base font-black uppercase tracking-wider">{isToday || !upcomingSets.length ? "Today's Match" : 'Upcoming Match'}</h2>
                  <span className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-black/20 px-3 py-1.5 text-[11px] sm:text-xs font-black ring-1 ring-white/25">
                    <CalendarDays className="h-3.5 w-3.5" /> {headerDate ? fmtDate(headerDate) : fmtDate(todayIso)}
                  </span>
                </header>
                {rows.length ? (
                  <div>
                    <div className="grid grid-cols-[62px_46px_minmax(0,1fr)_92px] sm:grid-cols-[88px_72px_minmax(0,1fr)_140px] items-center gap-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 px-3 sm:px-4 py-2 text-[9px] sm:text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">
                      <span>Time</span><span>Group</span><span>Team</span><span className="text-right">Results</span>
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {rows.map((st) => {
                        const setIdx = sets.findIndex((x) => x.key === st.key);
                        const nextFixture = st.matches.find((m) => !m.winner);
                        const liveHere = !!activeLiveFixture && st.matches.some((m) => m.id === activeLiveFixture.id);
                        const blocked = !!activeLiveKey && !liveHere;
                        return (
                          <div key={st.key} className={`grid grid-cols-[62px_46px_minmax(0,1fr)_92px] sm:grid-cols-[88px_72px_minmax(0,1fr)_140px] items-center gap-2 px-3 sm:px-4 py-3 ${liveHere ? 'bg-red-50/70 dark:bg-red-950/25' : ''}`}>
                            <span className="inline-flex items-center gap-1 text-[11px] sm:text-xs font-black tabular-nums text-slate-600 dark:text-slate-300">
                              <Clock3 className="hidden h-3.5 w-3.5 text-emerald-600 sm:block" />{setTimeOf(st) ? fmtTime(setTimeOf(st)) : '—'}
                            </span>
                            <span><span className="inline-flex rounded-full bg-emerald-600/10 px-2 py-1 text-[10px] font-black text-emerald-700 ring-1 ring-emerald-600/15 dark:text-emerald-300">{st.group}</span></span>
                            <span className="min-w-0">
                              <span className="block text-xs sm:text-sm font-black leading-tight text-slate-900 dark:text-white">
                                <span className="block truncate sm:inline">{teamName(st.a)}</span>
                                <span className="block text-[9px] font-black uppercase tracking-widest text-slate-400 sm:mx-1 sm:inline">Vs</span>
                                <span className="block truncate sm:inline">{teamName(st.b)}</span>
                              </span>
                              <span className="mt-0.5 block text-[10px] font-bold text-slate-400">Set - {String(setIdx + 1).padStart(2, '0')}{nextFixture && !st.decided ? ` • Match - ${String(nextFixture.matchInSet).padStart(2, '0')}` : ''}</span>
                            </span>
                            <span className="text-right">
                              {liveHere && activeLive ? (
                                <button type="button" onClick={() => setTab('live')} title="View live match"
                                  className="inline-flex flex-col items-end rounded-xl bg-red-600 px-2.5 py-1.5 text-white shadow-md shadow-red-600/30 cursor-pointer">
                                  <span className="text-[8px] font-black uppercase tracking-widest">● Live</span>
                                  <span className="text-sm font-black tabular-nums leading-none">{activeLive.a}-{activeLive.b}</span>
                                </button>
                              ) : st.decided ? (
                                <span className="inline-flex flex-col items-end">
                                  <span className="text-base sm:text-lg font-black tabular-nums text-slate-900 dark:text-white">{st.winsA}-{st.winsB}</span>
                                  <span className="max-w-[92px] truncate text-[9px] font-black uppercase tracking-wide text-emerald-600 dark:text-emerald-400 sm:max-w-[140px]">{teamName(st.winner)} won</span>
                                </span>
                              ) : nextFixture ? (
                                <span className="inline-flex flex-col items-end gap-1">
                                  {(st.winsA + st.winsB) > 0 && <span className="text-xs font-black tabular-nums text-slate-500 dark:text-slate-400">Set {st.winsA}-{st.winsB}</span>}
                                  <button type="button" disabled={blocked} onClick={() => goLive(nextFixture.id)}
                                    title={blocked ? 'Another match is live. Finish or reset it before starting a new live match.' : canEdit ? 'Go live with this match' : 'View this match'}
                                    className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2.5 py-1.5 text-[10px] sm:text-[11px] font-black uppercase tracking-wide text-white shadow-md shadow-red-600/30 cursor-pointer disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-500 disabled:shadow-none dark:disabled:bg-slate-700 dark:disabled:text-slate-400">
                                    <Radio className="h-3 w-3" /> {canEdit ? 'Go Live' : 'View'}
                                  </button>
                                </span>
                              ) : <span className="text-sm font-black text-slate-300">—</span>}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <p className="px-4 py-4 text-sm font-bold text-slate-500 dark:text-slate-400">No match is scheduled for today. Set a date and time for a set with the gear icon on its Fixtures card and it will appear here.</p>
                )}
              </section>
            );
          })()}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: 'Teams', value: `${teams.length}`, sub: 'Group A + B', Icon: Users },
              { label: 'Sets Decided', value: `${setsDecided} / ${sets.length}`, sub: 'Group stage', Icon: Layers },
              { label: 'Matches Played', value: `${matchesPlayed} / ${fixtures.length}`, sub: 'All sets', Icon: Swords },
              { label: 'Champion', value: champion != null ? teamName(champion) : '—', sub: champion != null ? 'Tournament winner' : 'To be decided', Icon: Crown },
            ].map(({ label, value, sub, Icon }) => (
              <div key={label} className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-4 py-3.5 shadow-[0_16px_30px_-24px_rgba(15,23,42,0.6)]">
                <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-emerald-700 dark:text-emerald-300">
                  <Icon className="h-3.5 w-3.5" /> {label}
                </div>
                <div className="mt-1 truncate text-xl font-black text-slate-900 dark:text-white">{value}</div>
                <div className="text-[11px] font-bold text-slate-400">{sub}</div>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {groupCard('A', standingsA, doneA)}
            {groupCard('B', standingsB, doneB)}
          </div>
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Groups A and B have {settings.groupSize} teams each. Every pair in a group plays a three-match set; the first team to win two matches wins the set (the third match is not needed at 2-0). {isSemi ? 'Each group champion and runner-up advance to the Semi Finals.' : 'Each group champion advances to Qualifier 1 and each runner-up to the Eliminator.'}
          </p>
        </div>
      )}

      {tab === 'teams' && (
        <div className="space-y-3">
          {(teams.filter((t) => t.group === 'A').length !== settings.groupSize || teams.filter((t) => t.group === 'B').length !== settings.groupSize) && (
            <p className="text-xs font-bold text-red-600">
              Each group should have {settings.groupSize} teams — Group A currently has {teams.filter((t) => t.group === 'A').length} and Group B has {teams.filter((t) => t.group === 'B').length}.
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
                                  {owner ? <span className="text-[10px] font-black uppercase">{owner.id === t.id ? 'In this team' : owner.name}</span>
                                    : full ? <span className="text-[10px] font-black uppercase text-red-500">Team full</span>
                                    : <Plus className="w-4 h-4 text-emerald-600" strokeWidth={3} />}
                                </button>
                              );
                            })}
                            {nominalList.length === 0 && <p className="px-3 py-2 text-xs font-bold text-slate-400">The Nominal Roll has not loaded.</p>}
                            {/* Custom members — at the bottom of the list */}
                            {state.customPlayers.map((label) => {
                              const owner = teamOfMember(label);
                              const full = t.members.length >= t.maxStrength;
                              return (
                                <div key={label} className="flex items-center gap-2 px-3 py-2 bg-amber-50/70 dark:bg-amber-900/15">
                                  <button type="button" disabled={!!owner || full} onClick={() => addMember(t, label)}
                                    className={`flex-1 min-w-0 flex items-center gap-2 text-left text-xs font-bold ${owner || full ? 'text-slate-400 cursor-not-allowed' : 'text-slate-800 dark:text-slate-100 cursor-pointer'}`}>
                                    <span className="truncate">{label}</span>
                                    <span className="shrink-0 px-1.5 py-0.5 rounded bg-amber-500 text-white text-[9px] font-black uppercase">Custom</span>
                                    {owner && <span className="text-[10px] font-black uppercase">{owner.id === t.id ? 'In this team' : owner.name}</span>}
                                  </button>
                                  <button type="button" title="Remove from custom list"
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
            Select a team to view its players. With Edit Mode on (Tournament Settings) you can change the team name and Max Strength and add or remove members — the same person cannot be in two teams. Groups can only be changed from the Group tab.
          </p>
        </div>
      )}

      {tab === 'group' && (
        <div className="space-y-3">
          {(teams.filter((t) => t.group === 'A').length !== settings.groupSize || teams.filter((t) => t.group === 'B').length !== settings.groupSize) && (
            <p className="text-xs font-bold text-red-600">
              Each group should have {settings.groupSize} teams — Group A currently has {teams.filter((t) => t.group === 'A').length} and Group B has {teams.filter((t) => t.group === 'B').length}.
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
                          <CustomSelect value={t.group} onChange={(e) => changeGroup(t.id, e.target.value as Group)} className={`${inputCls} w-[104px] shrink-0`}>
                            <option value="A">Group A</option>
                            <option value="B">Group B</option>
                          </CustomSelect>
                        )}
                      </div>
                    ))}
                    {groupTeams.length === 0 && (
                      <p className="px-4 py-3 text-xs font-semibold text-slate-400">No teams in this group.</p>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
          <p className="text-[11px] font-semibold text-slate-400">
            Turn on Edit Mode in Tournament Settings to change a team's group.
          </p>
        </div>
      )}

      {tab === 'fixtures' && (
        <div className="space-y-4">
          {fixturesCards()}
          <p className="text-[11px] font-semibold text-slate-400">
            Sets alternate between Group A and Group B. Three matches make one set (Match 1, 2 and 3); the first team to win two matches wins the set. Once a set is decided it collapses to a single row showing the result (2-1 or 2-0) — select the card to view the match results.
            {' Use the gear icon on a card to edit that card: date and time, Manage Teams (group or teams, once for all three matches), and each match row for the winner and result only. Cards are ordered by date and time. Result format is Team 1 points - Team 2 points (15-21 if Team 2 won); the winner must score at least 21 points with a margin of at least 2.'}
          </p>
        </div>
      )}

      {tab === 'live' && renderLive()}

      {tab === 'points' && (
        <div className="space-y-4">
          {pointsTable('A', standingsA, doneA)}
          {pointsTable('B', standingsB, doneB)}
          <p className="text-[11px] font-semibold text-slate-400">
            One set win = {settings.pointsPerSetWin} points, match win = {settings.pointsPerMatchWin} points.{settings.showAveragePoints ? ` Avg = total points scored ÷ matches played${settings.straightLossPenalty ? `, minus ${settings.straightLossPenalty} for each straight 0-2 set loss` : ''}.` : ''} {isSemi ? 'The group champion and runner-up advance to the Semi Finals.' : 'The group champion advances to Qualifier 1 and the runner-up to the Eliminator.'}
          </p>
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
              {isSemi ? 'Semi Final' : 'Qualifier 1 and Eliminator'} teams will be placed automatically when all group sets are complete. (Group A: {doneA ? 'complete' : 'in progress'}, Group B: {doneB ? 'complete' : 'in progress'} — {setsDecided}/{sets.length} sets complete)
            </p>
          )}
          <div className="overflow-x-auto"><div className="relative p-6 py-10 min-w-[980px]">
            {/* Connector lines (desktop): flow lines with labels above each line */}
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
                {bracketMatch(isSemi ? 'Semi Final 1' : 'Qualifier 1', 'qualifier1', qualifier1.a, qualifier1.b,
                  'Group A Champion', isSemi ? 'Group B Runner-up' : 'Group B Champion', 'A Champion', isSemi ? 'B Runner-up' : 'B Champion', 'Winner → Final')}
                {bracketMatch(isSemi ? 'Semi Final 2' : 'Eliminator', 'eliminator', eliminator.a, eliminator.b,
                  isSemi ? 'Group B Champion' : 'Group A Runner-up', isSemi ? 'Group A Runner-up' : 'Group B Runner-up', isSemi ? 'B Champion' : 'A Runner-up', isSemi ? 'A Runner-up' : 'B Runner-up', isSemi ? 'Winner → Final' : 'Loser out')}
              </div>
              <div>
                {isSemi ? flowLabel('Semi Final Winners') : (<>
                {flowLabel('Loser Qualifier 1 + Winner Eliminator')}
                {bracketMatch('Qualifier 2', 'qualifier2', qualifier2.a, qualifier2.b,
                  'Loser Qualifier 1', 'Winner Eliminator', 'Loser Qualifier 1', 'Winner Eliminator', 'Winner → Final')}
                </>)}
              </div>
              <div>
                {flowLabel(isSemi ? 'Winner Semi Final 1 + Winner Semi Final 2' : 'Qualifier 1 Winner + Winner Qualifier 2')}
                {bracketMatch('Final', 'grandFinal', final.a, final.b,
                  isSemi ? 'Winner Semi Final 1' : 'Winner Qualifier 1', isSemi ? 'Winner Semi Final 2' : 'Winner Qualifier 2', isSemi ? 'Winner Semi Final 1' : 'Winner Qualifier 1', isSemi ? 'Winner Semi Final 2' : 'Winner Qualifier 2', 'Champion')}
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
            {isSemi
              ? 'Semi Final 1: Group A Champion vs Group B Runner-up. Semi Final 2: Group B Champion vs Group A Runner-up. The two winners meet in the Final. Select a team to set the winner.'
              : 'Qualifier 1: Group A Champion vs Group B Champion — the winner advances to the Final and the loser to Qualifier 2. Eliminator: Group A Runner-up vs Group B Runner-up — the winner advances to Qualifier 2 and the loser is eliminated. The Qualifier 2 winner meets the Qualifier 1 winner in the Final. Every knockout stage is a three-match set — first to win two matches wins the set.'}
          </p>
        </div>
      )}

      {settingsOpen && canEdit && (() => {
        const numCls = 'w-20 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-2 text-center text-sm font-black text-slate-800 dark:text-slate-100';
        const rowCls = 'flex items-center justify-between gap-3 py-2.5';
        const labCls = 'text-sm font-bold text-slate-700 dark:text-slate-200';
        const subCls = 'block text-[11px] font-semibold text-slate-400';
        const headCls = 'pt-4 pb-1 text-[11px] font-black uppercase tracking-widest text-emerald-700 dark:text-emerald-300';
        const draft = settingsDraft ?? settings;
        const set = (patch: Partial<TournamentSettings>) => setSettingsDraft({ ...draft, ...patch });
        const saveSettings = () => {
          const patchState: Partial<State> = { settings: draft };
          if (draft.teamSize !== settings.teamSize) {
            patchState.teams = teams.map((t) => ({ ...t, maxStrength: Math.max(t.members.length, draft.teamSize) }));
          }
          if (draft.knockoutFormat !== settings.knockoutFormat) {
            patchState.knockout = {}; patchState.knockoutScores = {};
          }
          apply(patchState);
          setEditMode(editDraft);
          if (!editDraft) { setMemberEditTeam(null); }
          closeSettings();
        };
        const num = (label: string, sub: string, value: number, min: number, max: number, fn: (v: number) => void) => (
          <div className={rowCls}>
            <span className={labCls}>{label}<span className={subCls}>{sub}</span></span>
            <input type="number" min={min} max={max} value={value} aria-label={label}
              onChange={(e) => { const v = Math.max(min, Math.min(max, Number(e.target.value) || min)); fn(v); }} className={numCls} />
          </div>
        );
        const toggle = (label: string, value: boolean, fn: (v: boolean) => void) => (
          <div className={rowCls}>
            <span className={labCls}>{label}</span>
            <button type="button" role="switch" aria-checked={value} aria-label={label} onClick={() => fn(!value)}
              className={`relative h-7 w-12 shrink-0 rounded-full transition-colors cursor-pointer ${value ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'}`}>
              <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${value ? 'left-6' : 'left-1'}`} />
            </button>
          </div>
        );
        return (
          <div className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4" onClick={closeSettings}>
            <div role="dialog" aria-label="Tournament Settings" onClick={(e) => e.stopPropagation()}
              className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 shadow-2xl ring-1 ring-slate-200 dark:ring-slate-700">
              <header className="sticky top-0 z-10 flex items-center gap-2.5 bg-gradient-to-r from-emerald-700 to-emerald-600 px-5 py-4 text-white">
                <Settings className="h-5 w-5" />
                <h2 className="text-base font-black">Tournament Settings</h2>
                <button type="button" aria-label="Close settings" onClick={closeSettings}
                  className="ml-auto flex h-9 w-9 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/25 cursor-pointer hover:bg-white/25">
                  <X className="h-5 w-5" />
                </button>
              </header>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 px-5 pb-5">
                <section>
                  <h3 className={headCls}>Edit Mode</h3>
                  {toggle('Edit Mode', editDraft, setEditDraft)}
                  <p className="pb-2 text-[11px] font-semibold text-slate-400">Turn Edit Mode on and press Save to edit teams and groups. Fixture cards are edited with the gear icon on each card. Changes in this window apply everywhere only after Save; Cancel discards them.</p>
                </section>
                <section>
                  <h3 className={headCls}>Teams &amp; Groups</h3>
                  {num('Team Size', 'Players per team (Max Strength for every team)', draft.teamSize, 1, 10, (v) => set({ teamSize: v }))}
                  {num('Group Size', 'Teams in each group (Group A / Group B)', draft.groupSize, 2, 6, (v) => set({ groupSize: v }))}
                </section>
                <section>
                  <h3 className={headCls}>Points Table Rules</h3>
                  {num('Points per Match Win', 'Added to the table for every match win', draft.pointsPerMatchWin, 0, 10, (v) => set({ pointsPerMatchWin: v }))}
                  {num('Points per Set Win', 'Points for winning a set', draft.pointsPerSetWin, 0, 10, (v) => set({ pointsPerSetWin: v }))}
                  {num('Straight-Loss Average Penalty', 'Deducted from Avg for each 0-2 set loss (0 = off)', draft.straightLossPenalty ?? 0, 0, 10, (v) => set({ straightLossPenalty: v }))}
                  {toggle('Show Set Played', draft.showSetPlayed, (v) => set({ showSetPlayed: v }))}
                  {toggle('Show Win', draft.showSetWin, (v) => set({ showSetWin: v }))}
                  {toggle('Show Lost', draft.showSetLost, (v) => set({ showSetLost: v }))}
                  {toggle('Show Avg', draft.showAveragePoints, (v) => set({ showAveragePoints: v }))}
                  <p className="pb-2 text-[11px] font-semibold text-slate-400">Ranking: Point{draft.showAveragePoints ? ', then Avg (total points scored ÷ matches played)' : ''}. When Avg is off it is also removed from the tiebreak.</p>
                </section>
                <section>
                  <h3 className={headCls}>Match Rules</h3>
                  {num('Winning Points', 'Points needed to win a match', draft.winningPoints, 5, 50, (v) => set({ winningPoints: v }))}
                  {num('Winning Margin', 'Minimum point difference at the end', draft.winningMargin, 1, 10, (v) => set({ winningMargin: v }))}
                  {num('Point Cap', 'Match ends at this score (deuce cap)', draft.pointCap, 5, 60, (v) => set({ pointCap: v }))}
                </section>
                <section>
                  <h3 className={headCls}>Knockout Rules</h3>
                  <div className="grid grid-cols-2 gap-2 py-2.5">
                    {([
                      { id: 'qualifier' as const, label: 'Qualifier Format', sub: 'Qualifier 1 • Eliminator • Qualifier 2 • Final' },
                      { id: 'semifinal' as const, label: 'Semi Final Format', sub: 'Semi Final 1 • Semi Final 2 • Final' },
                    ]).map((o) => (
                      <button key={o.id} type="button" onClick={() => set({ knockoutFormat: o.id })}
                        className={`rounded-2xl px-3 py-3 text-left cursor-pointer ring-1 ${draft.knockoutFormat === o.id ? 'bg-emerald-600 text-white ring-emerald-600 shadow-md shadow-emerald-600/30' : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 ring-slate-200 dark:ring-slate-700'}`}>
                        <span className="block text-sm font-black">{o.label}</span>
                        <span className={`mt-0.5 block text-[11px] font-semibold ${draft.knockoutFormat === o.id ? 'text-emerald-100' : 'text-slate-400'}`}>{o.sub}</span>
                      </button>
                    ))}
                  </div>
                  <p className="pb-2 text-[11px] font-semibold text-slate-400">
                    {draft.knockoutFormat === 'qualifier'
                      ? 'Qualifier 1: Group A Champion vs Group B Champion (winner to Final, loser to Qualifier 2). Eliminator: runners-up (loser out). Qualifier 2 winner meets Qualifier 1 winner in the Final. Every knockout stage is a three-match set (2 wins = set winner).'
                      : 'Semi Final 1: Group A Champion vs Group B Runner-up. Semi Final 2: Group B Champion vs Group A Runner-up. Winners meet in the Final.'}
                    {' '}Changing the format resets knockout picks.
                  </p>
                </section>
                <section>
                  <h3 className={headCls}>Tournament</h3>
                  <div className={rowCls}>
                    <span className={labCls}>Reset Tournament<span className={subCls}>Clear all winners, scores and knockout picks</span></span>
                    <button type="button"
                      onClick={() => { if (window.confirm('Reset the tournament and clear all winners and scores?')) { apply({ fixtures: buildFixtures(teams), knockout: {}, knockoutScores: {}, knockoutSchedule: {}, liveMatches: {} }); closeSettings(); } }}
                      className="flex shrink-0 items-center gap-1.5 rounded-lg border border-red-200 dark:border-red-900 px-3 py-2 text-xs font-black text-red-600 cursor-pointer hover:bg-red-50 dark:hover:bg-red-950/40">
                      <RotateCcw className="h-3.5 w-3.5" /> Reset
                    </button>
                  </div>
                </section>
              </div>
              <footer className="sticky bottom-0 z-10 flex items-center justify-end gap-2 border-t border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-3.5">
                <button type="button" onClick={closeSettings}
                  className="rounded-xl px-4 py-2.5 text-sm font-black text-slate-500 ring-1 ring-slate-200 dark:ring-slate-700 bg-white dark:bg-slate-800 cursor-pointer">Cancel</button>
                <button type="button" onClick={saveSettings}
                  className="rounded-xl px-6 py-2.5 text-sm font-black text-white bg-emerald-600 shadow-md shadow-emerald-600/30 cursor-pointer">Save</button>
              </footer>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
