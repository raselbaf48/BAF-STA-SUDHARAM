import React, { useEffect, useMemo, useState } from 'react';
import { Trophy, Crown, RotateCcw, Check } from 'lucide-react';
import { doc, getDoc, setDoc } from 'firebase/firestore/lite';
import { dbLite, ensureCloudAuth, isFirebaseConfigured } from '../firebase';

// Tournament > Badminton — BAF STA SUDHARAM
// 6 doubles team, single group round-robin (5 round, 15 match, sheet order),
// Points Table auto (Win = 2 points), Top 4 IPL-style playoff.
// Winner localStorage cache + Firestore app_settings/badminton_v1 cloud sync
// (approved per-user login only, updatedAt LWW merge).

const STORAGE_KEY = 'baf_sta_sudharam_badminton_v1';

interface Team { id: number; players: string; }
const TEAMS: Team[] = [
  { id: 1, players: 'Flt Lt Ahsan / Snk Hedayet' },
  { id: 2, players: 'LAC Rasel / Cpl Masum' },
  { id: 3, players: 'LAC Tonmoy / Snk Joyonto' },
  { id: 4, players: 'AC Masum / LAC Nur Nabi' },
  { id: 5, players: 'Snk Jihad / Civ Nobir' },
  { id: 6, players: 'Civ Rahmutullah / Sgt Razib' },
];
const teamById = (id?: number | null) => TEAMS.find((t) => t.id === id) || null;
const teamLabel = (id?: number | null) => {
  const t = teamById(id);
  return t ? `Team ${t.id} (${t.players})` : '';
};

// Sheet "Batminton Team" Fixture tab-er order-ei 15 match.
const LEAGUE: { id: string; round: number; a: number; b: number }[] = [
  { id: 'm1', round: 1, a: 1, b: 6 }, { id: 'm2', round: 1, a: 2, b: 5 }, { id: 'm3', round: 1, a: 3, b: 4 },
  { id: 'm4', round: 2, a: 1, b: 5 }, { id: 'm5', round: 2, a: 6, b: 4 }, { id: 'm6', round: 2, a: 2, b: 3 },
  { id: 'm7', round: 3, a: 1, b: 4 }, { id: 'm8', round: 3, a: 5, b: 3 }, { id: 'm9', round: 3, a: 6, b: 2 },
  { id: 'm10', round: 4, a: 1, b: 3 }, { id: 'm11', round: 4, a: 4, b: 2 }, { id: 'm12', round: 4, a: 5, b: 6 },
  { id: 'm13', round: 5, a: 1, b: 2 }, { id: 'm14', round: 5, a: 3, b: 6 }, { id: 'm15', round: 5, a: 4, b: 5 },
];

type Winners = Record<string, number>;

interface WinnersState { winners: Winners; updatedAt: string; }
function loadWinners(): WinnersState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === 'object' && parsed.winners && typeof parsed.winners === 'object') {
      return { winners: parsed.winners, updatedAt: String(parsed.updatedAt || '') };
    }
    // Old format: plain winners map.
    return { winners: parsed && typeof parsed === 'object' ? parsed : {}, updatedAt: '' };
  } catch { return { winners: {}, updatedAt: '' }; }
}

export const Tournament: React.FC = () => {
  const [state, setState] = useState<WinnersState>(loadWinners);
  const winners = state.winners;

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* ignore */ }
  }, [state]);

  const pushCloud = (next: WinnersState) => {
    if (!isFirebaseConfigured || !dbLite) return;
    void (async () => {
      try {
        if (!(await ensureCloudAuth())) return;
        await setDoc(doc(dbLite, 'app_settings', 'badminton_v1'),
          { winners: JSON.stringify(next.winners), updatedAt: next.updatedAt }, { merge: true });
      } catch (e) { console.warn('[Tournament] cloud push failed (kept local):', e); }
    })();
  };

  useEffect(() => { // pull cloud winners on open, newer updatedAt wins
    if (!isFirebaseConfigured || !dbLite) return;
    void (async () => {
      try {
        if (!(await ensureCloudAuth())) return;
        const snap = await getDoc(doc(dbLite, 'app_settings', 'badminton_v1'));
        if (!snap.exists()) {
          // First approved device seeds cloud from local winners.
          setState((cur) => { if (Object.keys(cur.winners).length) pushCloud({ winners: cur.winners, updatedAt: cur.updatedAt || new Date().toISOString() }); return cur; });
          return;
        }
        const c: any = snap.data();
        const cloud: WinnersState = { winners: JSON.parse(c.winners || '{}'), updatedAt: String(c.updatedAt || '') };
        setState((cur) => {
          if (cloud.updatedAt > cur.updatedAt) return cloud;
          if (cur.updatedAt > cloud.updatedAt) pushCloud(cur);
          return cur;
        });
      } catch (e) { console.warn('[Tournament] cloud pull failed (kept local):', e); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyWinners = (nextWinners: Winners) => {
    const next: WinnersState = { winners: nextWinners, updatedAt: new Date().toISOString() };
    setState(next);
    pushCloud(next);
  };

  const setWinner = (matchId: string, teamId: number) => {
    const next = { ...winners };
    if (next[matchId] === teamId) delete next[matchId]; // abar click = winner bad
    else next[matchId] = teamId;
    applyWinners(next);
  };

  const standings = useMemo(() => {
    const rows = TEAMS.map((t) => ({ team: t, played: 0, win: 0, points: 0 }));
    const byId = new Map(rows.map((r) => [r.team.id, r]));
    for (const m of LEAGUE) {
      const w = winners[m.id];
      if (w !== m.a && w !== m.b) continue;
      byId.get(m.a)!.played++; byId.get(m.b)!.played++;
      byId.get(w)!.win++; byId.get(w)!.points += 2;
    }
    // Rank: Points, tarpor Win, tarpor head-to-head, tarpor Team number.
    return rows.sort((x, y) => {
      if (y.points !== x.points) return y.points - x.points;
      if (y.win !== x.win) return y.win - x.win;
      const h2h = LEAGUE.find((m) =>
        (m.a === x.team.id && m.b === y.team.id) || (m.a === y.team.id && m.b === x.team.id));
      if (h2h && winners[h2h.id] === x.team.id) return -1;
      if (h2h && winners[h2h.id] === y.team.id) return 1;
      return x.team.id - y.team.id;
    });
  }, [winners]);

  const leagueDone = LEAGUE.every((m) => winners[m.id] === m.a || winners[m.id] === m.b);
  const top4 = leagueDone ? standings.slice(0, 4).map((r) => r.team.id) : [null, null, null, null];

  // Playoff team/winner derive — standings bodle gele purono playoff winner
  // oi match-e na thakle auto bad (valid check).
  const validWinner = (matchId: string, a: number | null, b: number | null) => {
    const w = winners[matchId];
    return w != null && (w === a || w === b) ? w : null;
  };
  const q1 = { a: top4[0], b: top4[1] };
  const elim = { a: top4[2], b: top4[3] };
  const q1Winner = validWinner('q1', q1.a, q1.b);
  const elimWinner = validWinner('elim', elim.a, elim.b);
  const q1Loser = q1Winner == null ? null : (q1Winner === q1.a ? q1.b : q1.a);
  const q2 = { a: q1Loser, b: elimWinner };
  const q2Winner = validWinner('q2', q2.a, q2.b);
  const final = { a: q1Winner, b: q2Winner };
  const champion = validWinner('final', final.a, final.b);

  const teamBtn = (matchId: string, teamId: number | null, placeholder: string) => {
    const t = teamById(teamId);
    const isWinner = teamId != null && winners[matchId] === teamId;
    const decided = winners[matchId] != null && (t != null);
    return (
      <button
        type="button"
        disabled={!t}
        onClick={() => t && setWinner(matchId, t.id)}
        title={t ? 'Winner hisebe select koro' : placeholder}
        className={`flex-1 min-w-0 text-left px-3 py-2.5 rounded-xl border text-xs sm:text-sm font-bold transition-colors ${
          isWinner
            ? 'bg-emerald-600 border-emerald-600 text-white shadow-md shadow-emerald-600/30 cursor-pointer'
            : t
              ? `bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-600 text-slate-800 dark:text-slate-100 hover:border-emerald-600 hover:text-emerald-700 dark:hover:text-emerald-300 cursor-pointer ${decided ? 'opacity-55' : ''}`
              : 'bg-slate-50 dark:bg-slate-800/50 border-dashed border-slate-300 dark:border-slate-700 text-slate-400 dark:text-slate-500 cursor-not-allowed'
        }`}
      >
        <span className="flex items-center gap-1.5">
          {isWinner && <Check className="w-4 h-4 shrink-0" strokeWidth={3.5} />}
          <span className="truncate">{t ? `Team ${t.id}` : placeholder}</span>
        </span>
        {t && <span className={`block truncate text-[11px] font-semibold ${isWinner ? 'text-emerald-50' : 'text-slate-500 dark:text-slate-400'}`}>{t.players}</span>}
      </button>
    );
  };

  const matchRow = (matchId: string, label: string, a: number | null, b: number | null, aPh: string, bPh: string) => (
    <div key={matchId} className="flex items-stretch gap-2">
      <div className="w-20 sm:w-24 shrink-0 flex items-center justify-center text-[11px] sm:text-xs font-black text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/30 border border-emerald-100 dark:border-emerald-800/60 rounded-xl px-1 text-center">
        {label}
      </div>
      {teamBtn(matchId, a, aPh)}
      <div className="shrink-0 self-center text-[11px] font-black text-slate-400">vs</div>
      {teamBtn(matchId, b, bPh)}
    </div>
  );

  const sectionTitle = (text: string) => (
    <h2 className="text-sm font-black uppercase tracking-widest text-emerald-700 dark:text-emerald-300">{text}</h2>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-black text-slate-900 dark:text-white flex items-center gap-2">
          <Trophy className="w-6 h-6 text-emerald-600 dark:text-emerald-400" /> Tournament
        </h1>
        <span className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-black shadow-md shadow-emerald-600/30">
          Badminton
        </span>
        <button
          type="button"
          onClick={() => { if (window.confirm('Sob winner muche tournament reset korba?')) applyWinners({}); }}
          className="ml-auto flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 text-slate-500 dark:text-slate-400 text-xs font-bold hover:border-red-500 hover:text-red-600 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" /> Reset
        </button>
      </div>

      <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 -mt-3">
        Badminton Tournament Fixture — Single Group, proti team sobar sathe khelbe (League). Winner select korte team-e click koro, abar click korle bad jabe.
      </p>

      {champion != null && (
        <div className="flex items-center gap-3 px-4 py-3 rounded-2xl bg-emerald-600 text-white shadow-lg shadow-emerald-600/30">
          <Crown className="w-7 h-7 shrink-0" />
          <div>
            <div className="text-[11px] font-black uppercase tracking-widest text-emerald-100">Champion</div>
            <div className="text-base sm:text-lg font-black">{teamLabel(champion)}</div>
          </div>
        </div>
      )}

      {/* Teams */}
      <div className="space-y-2">
        {sectionTitle('Teams')}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {TEAMS.map((t) => (
            <div key={t.id} className="px-3 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
              <span className="text-xs font-black text-emerald-700 dark:text-emerald-300">Team {t.id}</span>
              <span className="block text-sm font-bold text-slate-800 dark:text-slate-100 truncate">{t.players}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
        {/* League */}
        <div className="space-y-3">
          {sectionTitle('League Stage')}
          {[1, 2, 3, 4, 5].map((round) => (
            <div key={round} className="space-y-2">
              <div className="text-xs font-black text-slate-500 dark:text-slate-400">Round {round}</div>
              {LEAGUE.filter((m) => m.round === round).map((m, i) =>
                matchRow(m.id, `Match ${(round - 1) * 3 + i + 1}`, m.a, m.b, '', ''))}
            </div>
          ))}
        </div>

        <div className="space-y-5">
          {/* Points Table */}
          <div className="space-y-2">
            {sectionTitle('Points Table (Top 4 Playoff)')}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100">
                  <thead>
                    <tr className="text-left text-white bg-emerald-700 dark:bg-emerald-800">
                      <th className="px-3 py-2.5">Position</th>
                      <th className="px-3 py-2.5">Team</th>
                      <th className="px-3 py-2.5 text-center">Played</th>
                      <th className="px-3 py-2.5 text-center">Win</th>
                      <th className="px-3 py-2.5 text-center">Points</th>
                    </tr>
                  </thead>
                  <tbody>
                    {standings.map((r, i) => (
                      <tr key={r.team.id} className={`border-t border-slate-100 dark:border-slate-800 ${i < 4 ? 'bg-emerald-50/70 dark:bg-emerald-900/20' : ''}`}>
                        <td className="px-3 py-2.5 font-black text-emerald-700 dark:text-emerald-300">{i + 1}</td>
                        <td className="px-3 py-2.5">
                          Team {r.team.id}
                          <span className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400">{r.team.players}</span>
                        </td>
                        <td className="px-3 py-2.5 text-center">{r.played}</td>
                        <td className="px-3 py-2.5 text-center">{r.win}</td>
                        <td className="px-3 py-2.5 text-center font-black">{r.points}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <p className="text-[11px] font-semibold text-slate-400">
              Win = 2 points. Som points hole head-to-head winner age thakbe. League sesh hole Top 4 playoff-e jabe.
            </p>
          </div>

          {/* Playoff */}
          <div className="space-y-2">
            {sectionTitle('Playoff (IPL Style)')}
            <div className="space-y-2">
              {matchRow('q1', 'Qualifier 1', q1.a, q1.b, 'Points Table 1', 'Points Table 2')}
              {matchRow('elim', 'Eliminator', elim.a, elim.b, 'Points Table 3', 'Points Table 4')}
              {matchRow('q2', 'Qualifier 2', q2.a, q2.b, 'Loser Qualifier 1', 'Winner Eliminator')}
              {matchRow('final', 'FINAL', final.a, final.b, 'Winner Qualifier 1', 'Winner Qualifier 2')}
            </div>
            <p className="text-[11px] font-semibold text-slate-400">
              Note: Qualifier 1 winner direct Final. Eliminator loser out. Qualifier 2 winner Final-e jabe.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
